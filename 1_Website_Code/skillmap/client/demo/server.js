// The skillmap API, running inside the browser for the offline demo.
//
// It answers the same routes as server/src/routes with the same JSON shapes
// and error codes, and it reuses the server's own scoring, badge, plan and CSV
// modules, so results match the real platform. Data is kept in this browser's
// localStorage only; nothing is sent anywhere. Passwords are stored as typed:
// this is a local demo, never a real deployment.
import {
  TRACKS,
  TRACK_IDS,
  findTask,
  getTrack,
  getTrackContent,
  isTrack,
  publicLevelTest,
  publicStep,
  publicTrackQuiz,
} from './content.js';
import {
  explainTrack,
  levelRetakeAt,
  pickLevelTest,
  scoreLevelTest,
  scoreTrackQuiz,
  ScoringError,
} from '../../server/src/services/scoring.js';
import { computeBadges } from '../../server/src/services/badges.js';
import {
  hardestTopics,
  personalPlan,
  planSnapshot,
  planSummary,
  topicScores,
  weakTopics,
  withinLevel,
} from '../../server/src/services/plan.js';
import { toCsv } from '../../server/src/utils/csv.js';
import { writeLevelTest } from '../../server/src/ai/levelTest.js';
import {
  ASSISTANT_SYSTEM,
  CODE_REVIEWER,
  REVIEW_SCHEMA,
  assistantContext,
  checkReview,
  readChatMessages,
  reviewPrompt,
} from '../../server/src/ai/prompts.js';
import { markAnswers, writeExplainQuestions } from '../../server/src/ai/explain.js';
import { askChecked, costOf } from '../../server/src/ai/anthropic.js';
import { readCodeFiles } from '../../server/src/services/codeFiles.js';
import { parseGithubUrl, readGithubCode } from '../../server/src/services/github.js';
import { HttpError, badRequest, conflict, notFound, unauthorized } from '../../server/src/utils/httpError.js';
import { VERSION, samplePicture, seedDemo } from './seed.js';
import { demoAi, demoKey, onAiCall, setDemoKey } from './ai.js';
import { addOversightRoutes, forgetSubmitted, notify, reviewOf } from './oversight.js';
import { addCertificateRoutes, awardCertificate, certificateAfterReview, certificatesOf } from './certificates.js';

const VARIANT = [import.meta.env.VITE_DEMO_TRACKS, import.meta.env.VITE_DEMO_GUEST && 'guest']
  .filter(Boolean)
  .join('.');
const STORAGE_KEY = `skillmap.demo.db${VARIANT ? `.${VARIANT}` : ''}`;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const SEEN_EVERY_MS = 60 * 60 * 1000;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const STATUSES = ['pending', 'approved', 'needs_revision'];

// ---------- storage ----------

let memory = null; // used when the browser blocks localStorage

function load() {
  if (memory) return memory;
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (saved?.version >= 1 && saved.version <= VERSION) {
      memory = saved.version < VERSION ? upgrade(saved) : saved;
      dropWaitingUploads(memory); // a page load ends whatever was being written
      save();
      return memory;
    }
  } catch {
    /* fall through to a fresh demo */
  }
  memory = seedDemo();
  save();
  return memory;
}

// Saved by an earlier version of the demo: the sample students start again with
// the new sample data, and the accounts made in this browser keep what they did.
function upgrade(old) {
  const db = seedDemo();
  const ids = new Set(old.users.map((u) => u.id).filter((id) => id.startsWith('d')));
  const keep = (key, ok = () => true) => {
    const theirs = (old[key] ?? []).filter((x) => ids.has(key === 'users' ? x.id : x.user) && ok(x));
    db[key].push(...theirs);
    return new Set(theirs.map((x) => x.id));
  };
  for (const key of ['users', 'trackResults', 'levelResults', 'certificates', 'questionReports', 'files']) keep(key);
  const submissions = keep('submissions');
  const posts = keep('posts');
  keep('likes', (l) => posts.has(l.post));
  const comments = keep('comments', (c) => posts.has(c.post) && !c.parentId);
  // The sample people's old ids are gone, so only news without one of them stays.
  keep('notifications', (n) => !n.actor && (!n.comment || comments.has(n.comment)));
  for (const key of ['submissionCode', 'explainKeys'])
    for (const id of submissions) if (old[key]?.[id]) db[key][id] = old[key][id];
  for (const key of ['aiUsage', 'aiDrafts', 'aiSeen'])
    for (const [k, value] of Object.entries(old[key] ?? {})) if (ids.has(k.split(':')[0])) db[key][k] = value;
  db.aiCalls = old.aiCalls ?? [];
  db.seq = Math.max(db.seq, old.seq);
  return db;
}

// Files uploaded for a post that was never published only take up room.
function dropWaitingUploads(db, olderThanMs = 0) {
  const limit = Date.now() - olderThanMs;
  db.files = db.files.filter((f) => f.post || f.comment || new Date(f.createdAt).getTime() > limit);
}

/** Saves the demo; false when the browser has no room for it (or blocks storage). */
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(memory));
    return true;
  } catch {
    return false; // the demo keeps working until the tab closes
  }
}

export function resetDemo() {
  memory = null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

const now = () => new Date().toISOString();
const newId = (db) => `d${(db.seq += 1).toString(36)}${Math.random().toString(36).slice(2, 8)}`;

// ---------- errors, shaped like server/src/middleware/errors.js ----------

const forbidden = () => new HttpError(403, 'ADMIN_ONLY', 'Admins only');

// ---------- serialization, matching the models' toJSON ----------

function publicUser(u) {
  if (!u) return null;
  const { password: _p, tokenVersion: _v, planDone: _d, ...rest } = u;
  return rest;
}
const withoutAnswers = ({ answers: _a, questions: _q, voided: _v, ...rest }) => rest;
// A level result as the API sends it, with the date the test opens again.
// Null when a supervisor opened the next attempt: then there is nothing to wait for.
const retakeAfter = (r) => (r.reopenedAt ? null : levelRetakeAt(r.createdAt));
const levelOut = (r) => ({ ...withoutAnswers(r), retakeAt: retakeAfter(r) });
const tokenFor = (u) => `demo.${u.id}.${u.tokenVersion}`;

/** Session token of the built-in visitor, for the no-login demo (VITE_DEMO_GUEST). */
export function guestToken(email) {
  const user = load().users.find((u) => u.email === email);
  return user ? tokenFor(user) : null;
}

function withReasons(result) {
  if (!result) return null;
  const { answers, ...rest } = result;
  return { ...rest, reasons: explainTrack(answers, rest.recommendedTrack) };
}

// ---------- queries ----------

const byNewest = (field) => (a, b) => (a[field] < b[field] ? 1 : -1);
const mine = (list, userId) => list.filter((x) => x.user === userId);

function latestLevels(db, userId) {
  const latest = {};
  for (const r of mine(db.levelResults, userId).sort(byNewest('createdAt'))) latest[r.track] ??= levelOut(r);
  return latest;
}

function badgesFor(db, userId) {
  return computeBadges({
    trackResults: mine(db.trackResults, userId),
    levelResults: mine(db.levelResults, userId),
    submissions: mine(db.submissions, userId),
  });
}

function isQuiet(db, user, approvedUsers) {
  const last = new Date(user.lastSeenAt || user.createdAt).getTime();
  return user.role === 'student' && !approvedUsers.has(user.id) && Date.now() - last > WEEK_MS;
}

const approvedSet = (db) => new Set(db.submissions.filter((s) => s.status === 'approved').map((s) => s.user));

function paging(query) {
  const pageSize = Math.min(100, Math.max(1, Number.parseInt(query.get('pageSize'), 10) || 20));
  const page = Math.max(1, Number.parseInt(query.get('page'), 10) || 1);
  return { page, pageSize, skip: (page - 1) * pageSize };
}
const pageInfo = ({ page, pageSize }, total) => ({
  page,
  pageSize,
  total,
  pages: Math.max(1, Math.ceil(total / pageSize)),
});

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function currentPlan(db, user, query) {
  const track = query.get('track') || user.chosenTrack;
  if (!track) return { needs: 'track' };
  if (!isTrack(track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
  const levelResult = latestLevels(db, user.id)[track];
  if (!levelResult) return { needs: 'level', track };
  const content = getTrackContent(track);
  const plan = content.plans[levelResult.level];
  return { track, levelResult, content, plan, done: doneSteps(user, track, levelResult.level) };
}

// The ids of the steps a student finished in one plan.
function doneSteps(user, track, level) {
  const prefix = `${track}:${level}:`;
  return (user.planDone || []).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
}

// The ticks as the plan page gets them: their own level in the plan's order,
// and the steps of lower levels as "level:id".
function ticksOf(user, track, level) {
  const done = doneSteps(user, track, level);
  return {
    done: getTrackContent(track)
      .plans[level].steps.map((s) => s.id)
      .filter((id) => done.includes(id)),
    reviewDone: (user.planDone || [])
      .filter((k) => k.startsWith(`${track}:`) && !k.startsWith(`${track}:${level}:`))
      .map((k) => k.slice(track.length + 1)),
  };
}

// How the latest attempt in a track went in each topic (a topic is a plan step).
function latestTopics(db, userId, track) {
  const latest = mine(db.levelResults, userId)
    .filter((r) => r.track === track)
    .sort(byNewest('createdAt'))[0];
  return latest ? topicScores(reviewOf(latest)) : [];
}

// ---------- routes ----------

const routes = [];
const route = (method, pattern, handler, access = 'public') => {
  const keys = [];
  const re = new RegExp(`^${pattern.replace(/:(\w+)/g, (_m, k) => (keys.push(k), '([^/]+)'))}$`);
  routes.push({ method, re, keys, handler, access });
};

// Auth
route('POST', '/auth/register', ({ db, body }) => {
  const name = String(body?.name || '').trim();
  const email = String(body?.email || '')
    .trim()
    .toLowerCase();
  const password = String(body?.password || '');
  const fields = [];
  if (name.length < 2 || name.length > 80) fields.push('name');
  if (!EMAIL_RE.test(email) || email.length > 120) fields.push('email');
  if (password.length < 8 || password.length > 72) fields.push('password');
  if (fields.length) throw badRequest('VALIDATION', 'Invalid data', { fields });
  if (db.users.some((u) => u.email === email)) throw conflict('EMAIL_TAKEN', 'This email is already registered');

  const at = now();
  const user = {
    id: newId(db),
    name,
    email,
    password,
    role: 'student',
    university: String(body?.university || '').trim(),
    academicYear: String(body?.academicYear || '').trim(),
    recommendedTrack: null,
    chosenTrack: null,
    tokenVersion: 0,
    mustChangePassword: false,
    lastSeenAt: at,
    planDone: [],
    createdAt: at,
    updatedAt: at,
  };
  db.users.push(user);
  return [201, { token: tokenFor(user), user: publicUser(user) }];
});

route('POST', '/auth/login', ({ db, body }) => {
  const email = String(body?.email || '')
    .trim()
    .toLowerCase();
  const password = String(body?.password || '');
  if (!email || !password)
    throw badRequest('VALIDATION', 'Email and password are required', { fields: ['email', 'password'] });
  const user = db.users.find((u) => u.email === email);
  if (!user || user.password !== password) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Wrong email or password');
  user.lastSeenAt = now();
  return { token: tokenFor(user), user: publicUser(user) };
});

route('POST', '/auth/forgot-password', ({ db, body }) => {
  const email = String(body?.email || '')
    .trim()
    .toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw badRequest('VALIDATION', 'Please enter a valid email', { fields: ['email'] });
  const student = db.users.find((u) => u.email === email && u.role === 'student');
  if (student) student.resetRequestedAt = now();
  return [202, { ok: true }];
});

route('GET', '/auth/me', ({ user }) => ({ user: publicUser(user) }), 'user');

route(
  'PATCH',
  '/auth/me',
  ({ user, body }) => {
    const name = String(body?.name ?? user.name).trim();
    const university = String(body?.university ?? user.university ?? '').trim();
    const academicYear = String(body?.academicYear ?? user.academicYear ?? '').trim();
    const fields = [];
    if (name.length < 2 || name.length > 80) fields.push('name');
    if (university.length > 120) fields.push('university');
    if (academicYear.length > 40) fields.push('academicYear');
    if (fields.length) throw badRequest('VALIDATION', 'Invalid data', { fields });
    Object.assign(user, { name, university, academicYear, updatedAt: now() });
    return { user: publicUser(user) };
  },
  'user'
);

route(
  'POST',
  '/auth/change-password',
  ({ user, body }) => {
    const currentPassword = String(body?.currentPassword || '');
    const newPassword = String(body?.newPassword || '');
    if (newPassword.length < 8 || newPassword.length > 72)
      throw badRequest('VALIDATION', 'Invalid data', { fields: ['newPassword'] });
    if (currentPassword !== user.password)
      throw badRequest('WRONG_PASSWORD', 'Current password is wrong', { fields: ['currentPassword'] });
    if (newPassword === user.password) {
      throw badRequest('SAME_PASSWORD', 'Choose a password different from the current one', {
        fields: ['newPassword'],
      });
    }
    Object.assign(user, {
      password: newPassword,
      tokenVersion: user.tokenVersion + 1,
      mustChangePassword: false,
      updatedAt: now(),
    });
    return { token: tokenFor(user), user: publicUser(user) };
  },
  'user'
);

// Public content
route('GET', '/tracks', () => ({ tracks: TRACKS }));
route('GET', '/track-quiz', () => publicTrackQuiz());
route('GET', '/tracks/:track/resources', ({ params }) => {
  if (!isTrack(params.track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
  return { resources: getTrackContent(params.track).resources };
});

// Student
route(
  'POST',
  '/track-quiz/submit',
  ({ db, user, body }) => {
    const result = scoreTrackQuiz(body?.answers);
    const at = now();
    const saved = { id: newId(db), user: user.id, ...result, createdAt: at, updatedAt: at };
    db.trackResults.push(saved);
    user.recommendedTrack = result.recommendedTrack;
    user.chosenTrack ||= result.recommendedTrack;
    return [201, { result: withReasons(saved), user: publicUser(user) }];
  },
  'user'
);

route(
  'PUT',
  '/me/track',
  ({ user, body }) => {
    if (!isTrack(body?.track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
    user.chosenTrack = body.track;
    return { user: publicUser(user) };
  },
  'user'
);

// Same rule as the server: a level test reopens LEVEL_RETAKE_DAYS after the last attempt.
function assertCanTakeLevelTest(db, user, track) {
  const last = mine(db.levelResults, user.id)
    .filter((r) => r.track === track)
    .sort(byNewest('createdAt'))[0];
  const retakeAt = last && retakeAfter(last);
  if (retakeAt && retakeAt > new Date()) {
    throw new HttpError(429, 'RETAKE_TOO_SOON', 'You can retake this level test later', { retakeAt });
  }
}

// Same rule as the real server: the student, the track and the attempt number
// decide which 15 questions of the bank are drawn.
function nextLevelTest(db, user, track) {
  const attempt = db.levelResults.filter((r) => r.user === user.id && r.track === track).length;
  return pickLevelTest(track, `demo:${user.id}:${track}:${attempt}`);
}

// With an AI key, every attempt gets a new test written by the AI (the same
// rule as the real server); without one, or if writing fails, the bank is used.
const attemptNoOf = (db, user, track) =>
  db.levelResults.filter((r) => r.user === user.id && r.track === track).length + 1;
const writingTests = new Map();

function prepareDemoTest(db, user, track) {
  const key = `${user.id}:${track}:${attemptNoOf(db, user, track)}`;
  if (db.aiDrafts[key]) return Promise.resolve(db.aiDrafts[key]);
  const ai = demoAi();
  if (!ai) return Promise.resolve(null);
  if (!writingTests.has(key)) {
    const seen = db.aiSeen[`${user.id}:${track}`] || [];
    const job = writeLevelTest(ai, { track: getTrack(track), content: getTrackContent(track), seen })
      .then((questions) => {
        db.aiDrafts[key] ??= questions.map((q) => ({ ...q, id: `ai${newId(db)}` }));
        save();
        return db.aiDrafts[key];
      })
      .finally(() => writingTests.delete(key));
    writingTests.set(key, job);
  }
  return writingTests.get(key);
}

route(
  'GET',
  '/tracks/:track/level-test',
  async ({ db, user, params }) => {
    if (!isTrack(params.track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
    assertCanTakeLevelTest(db, user, params.track);
    let written = null;
    try {
      written = await prepareDemoTest(db, user, params.track);
    } catch (err) {
      console.warn('The AI could not write a level test, using the question bank', err);
    }
    return {
      track: getTrack(params.track),
      source: written ? 'ai' : 'bank',
      questions: publicLevelTest(params.track, written || nextLevelTest(db, user, params.track)),
    };
  },
  'user'
);

route(
  'POST',
  '/tracks/:track/level-test/prepare',
  ({ db, user, params }) => {
    if (!isTrack(params.track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
    if (!demoAi()) return { preparing: false };
    try {
      assertCanTakeLevelTest(db, user, params.track);
    } catch {
      return { preparing: false };
    }
    prepareDemoTest(db, user, params.track).catch(() => {});
    return [202, { preparing: true }];
  },
  'user'
);

route(
  'POST',
  '/tracks/:track/level-test/submit',
  ({ db, user, params, body }) => {
    const { track } = params;
    if (!isTrack(track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
    assertCanTakeLevelTest(db, user, track);
    const source = body?.source === 'ai' ? 'ai' : 'bank';
    const draft = db.aiDrafts[`${user.id}:${track}:${attemptNoOf(db, user, track)}`];
    if (source === 'ai' && !draft) throw conflict('TEST_CHANGED', 'This test is no longer available; open it again');
    const questions = source === 'ai' ? draft : nextLevelTest(db, user, track);
    const { review, ...result } = scoreLevelTest(track, body?.answers, questions);
    const at = now();
    const saved = { id: newId(db), user: user.id, track, ...result, source, createdAt: at, updatedAt: at };
    if (source === 'ai') saved.questions = questions; // kept for the review
    db.levelResults.push(saved);
    if (source === 'ai') {
      (db.aiSeen[`${user.id}:${track}`] ??= []).push(...questions.map((q) => q.q.en));
    }
    for (const k of Object.keys(db.aiDrafts)) if (k.startsWith(`${user.id}:${track}:`)) delete db.aiDrafts[k];
    return [201, { result: levelOut(saved), review }];
  },
  'user'
);

route(
  'GET',
  '/tracks/:track/tasks',
  ({ db, user, params }) => {
    if (!isTrack(params.track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
    const byTask = Object.fromEntries(mine(db.submissions, user.id).map((s) => [s.taskId, s]));
    const tasks = getTrackContent(params.track).tasks.map((t) => ({ ...t, submission: byTask[t.id] || null }));
    return { track: getTrack(params.track), tasks, ai: !!demoAi() };
  },
  'user'
);

// Replaces the code of a submission; the review and the explanation were about
// the old code, so they go too.
function setCode(db, submission, files, source) {
  db.submissionCode[submission.id] = files;
  Object.assign(submission, {
    files: files.map((f) => ({ name: f.name, size: f.content.length })),
    codeSource: files.length ? source : null,
    codeVersion: (submission.codeVersion || 0) + 1,
    review: null,
    explanation: null,
  });
}

route(
  'POST',
  '/tasks/:taskId/submissions',
  ({ db, user, params, body }) => {
    const task = findTask(params.taskId);
    if (!task) throw notFound('UNKNOWN_TASK', 'Unknown task');
    const link = String(body?.link || '').trim();
    const notes = String(body?.notes || '')
      .trim()
      .slice(0, 1000);
    let submission = db.submissions.find((s) => s.user === user.id && s.taskId === task.id);
    // Without `files` the uploaded code stays; code read from GitHub is always read again.
    const files = body?.files ? readCodeFiles(body.files) : undefined;
    const kept = !files && submission?.codeSource === 'upload';
    if ((link || !(files?.length || kept)) && (!isHttpUrl(link) || link.length > 500))
      throw badRequest('INVALID_LINK', 'Please add a valid link that starts with http or https');

    const at = now();
    if (!submission) {
      submission = { id: newId(db), user: user.id, taskId: task.id, createdAt: at };
      db.submissions.push(submission);
    }
    Object.assign(submission, {
      track: task.track,
      level: task.level,
      link,
      notes,
      status: 'pending',
      feedback: '',
      reviewedBy: null,
      reviewedAt: null,
      seenByStudent: true,
      updatedAt: at,
    });
    if (!kept) setCode(db, submission, files ?? [], 'upload');
    forgetSubmitted(db, submission.id);
    for (const boss of db.users.filter((u) => u.role === 'admin'))
      notify(db, { userId: boss.id, actorId: user.id, kind: 'task_submitted', submission: submission.id });
    return [201, { submission, ai: !!demoAi() }];
  },
  'user'
);

// ---------- AI (the visitor's own key, see demo/ai.js) ----------

const AI_LIMITS = { chat: 40, review: 10, explain: 10 };
const today = () => new Date().toISOString().slice(0, 10);

function takeQuota(db, userId, kind) {
  const key = `${userId}:${today()}:${kind}`;
  const used = db.aiUsage[key] || 0;
  const limit = AI_LIMITS[kind];
  if (used >= limit) throw new HttpError(429, 'AI_LIMIT', 'You reached today’s limit', { limit });
  db.aiUsage[key] = used + 1;
  return used + 1;
}

function refundQuota(db, userId, kind) {
  const key = `${userId}:${today()}:${kind}`;
  if (db.aiUsage[key] > 0) db.aiUsage[key] -= 1;
}

// A refused key gets its own message, so the visitor knows to check it.
const aiFailure = (err) =>
  err?.status === 401
    ? new HttpError(400, 'DEMO_KEY_REFUSED', 'Anthropic refused this API key')
    : new HttpError(502, 'AI_ERROR', 'The AI could not answer; try again in a moment');

// One AI job for a person, like withAi in server/src/services/ai.js: counted
// against the day's limit, and given back if it fails.
async function withAi(db, userId, kind, work, { counted = true } = {}) {
  const ai = demoAi();
  if (!ai) throw new HttpError(503, 'AI_DISABLED', 'The AI is not set up');
  if (counted) takeQuota(db, userId, kind);
  try {
    return await work(ai);
  } catch (err) {
    if (counted) refundQuota(db, userId, kind);
    if (err instanceof HttpError) throw err;
    console.warn(`AI ${kind} failed`, err);
    throw aiFailure(err);
  }
}

const langOf = (body) => (body?.lang === 'en' ? 'en' : 'ar');

// What the assistant is told about the student (like server/src/services/aiContext.js).
function snapshotFor(db, user, lang) {
  const snapshot = { name: user.name, role: user.role };
  const trackId = user.chosenTrack || user.recommendedTrack;
  if (user.role === 'admin' || !trackId) return snapshot;
  const content = getTrackContent(trackId);
  snapshot.track = { id: trackId, name: getTrack(trackId).name[lang] };
  const level = latestLevels(db, user.id)[trackId];
  if (!level) return snapshot;
  snapshot.level = { level: level.level, percent: level.percent };
  const topics = latestTopics(db, user.id, trackId);
  const done = doneSteps(user, trackId, level.level);
  Object.assign(snapshot, planSnapshot({ track: trackId, level: level.level, topics, done, lang }));
  const subs = mine(db.submissions, user.id);
  snapshot.tasks = content.tasks
    .filter((t) => t.level === level.level)
    .map((t) => {
      const sub = subs.find((x) => x.taskId === t.id);
      return { title: t.title[lang], status: sub?.status ?? null, feedback: sub?.feedback || '' };
    });
  return snapshot;
}

route(
  'GET',
  '/ai/status',
  ({ db, user }) => ({
    enabled: !!demoAi(),
    chat: { used: db.aiUsage[`${user.id}:${today()}:chat`] || 0, limit: AI_LIMITS.chat },
    demoKey: demoKey() ? 'set' : 'missing',
  }),
  'user'
);

route(
  'POST',
  '/ai/key',
  ({ body }) => {
    const key = String(body?.key || '').trim();
    if (!/^sk-ant-[\w-]{20,}$/.test(key)) throw badRequest('DEMO_KEY', 'Not an Anthropic API key', { fields: ['key'] });
    setDemoKey(key);
    return { ok: true };
  },
  'user'
);

route(
  'DELETE',
  '/ai/key',
  () => {
    setDemoKey('');
    return { ok: true };
  },
  'user'
);

route(
  'POST',
  '/ai/chat',
  ({ db, user, body, signal }) => {
    const ai = demoAi();
    if (!ai) throw new HttpError(503, 'AI_DISABLED', 'The AI assistant is not set up');
    let messages;
    try {
      messages = readChatMessages(body?.messages);
    } catch {
      throw badRequest('VALIDATION', 'Invalid messages', { fields: ['messages'] });
    }
    const used = takeQuota(db, user.id, 'chat');
    const context = snapshotFor(db, user, langOf(body));
    return {
      stream: async (send) => {
        send({ type: 'start', used, limit: AI_LIMITS.chat });
        let wrote = false;
        try {
          const { stopReason } = await ai.chat({
            system: [
              { type: 'text', text: ASSISTANT_SYSTEM },
              { type: 'text', text: assistantContext(context, String(body?.page || '').slice(0, 80)) },
            ],
            messages,
            signal,
            onText: (text) => {
              wrote = true;
              send({ type: 'text', text });
            },
          });
          send({ type: 'done', cut: stopReason === 'max_tokens' });
        } catch (err) {
          if (signal?.aborted) return;
          if (!wrote) refundQuota(db, user.id, 'chat');
          console.warn('Assistant error', err);
          const code = err.code === 'AI_REFUSED' ? 'AI_REFUSED' : aiFailure(err).code;
          send({ type: 'error', code });
        }
      },
    };
  },
  'user'
);

function ownSubmission(db, user, id) {
  const submission = db.submissions.find((s) => s.id === id && s.user === user.id);
  if (!submission) throw notFound('UNKNOWN_SUBMISSION', 'Submission not found');
  return submission;
}

// The code was sent again while the AI was reading it.
const codeChanged = () => conflict('SUBMISSION_CHANGED', 'The code changed while the AI was reading it');

route(
  'POST',
  '/submissions/:id/ai-review',
  async ({ db, user, params, body }) => {
    const submission = ownSubmission(db, user, params.id);
    if (submission.review) return { review: submission.review, submission };
    let code = db.submissionCode[submission.id] || [];
    if (!code.length && !parseGithubUrl(submission.link))
      throw badRequest('NO_CODE', 'Add your code files or a GitHub link');
    let version = submission.codeVersion;
    const lang = langOf(body);
    const review = await withAi(db, user.id, 'review', async (ai) => {
      if (!code.length) {
        code = await readGithubCode(submission.link);
        if (submission.codeVersion !== version) throw codeChanged();
        setCode(db, submission, code, 'github');
        version = submission.codeVersion;
      }
      const task = findTask(submission.taskId);
      const request = {
        system: CODE_REVIEWER,
        prompt: reviewPrompt({ task, files: code, notes: submission.notes, lang, source: submission.codeSource }),
        schema: REVIEW_SCHEMA,
        effort: 'medium',
        kind: 'review',
      };
      return { ...(await askChecked(ai, request, checkReview)), lang, model: ai.model };
    });
    if (submission.codeVersion !== version) throw codeChanged();
    submission.review = { submissionId: submission.id, ...review, createdAt: now() };
    return { review: submission.review, submission };
  },
  'user'
);

// "Explain your code" (server/src/services/codeExplain.js). What a good answer
// says is kept apart from the submission, so it is not sent to the page.
route(
  'POST',
  '/submissions/:id/explain',
  async ({ db, user, params, body }) => {
    const submission = ownSubmission(db, user, params.id);
    const before = submission.explanation;
    if (before && !before.answeredAt) return { submission };
    const files = db.submissionCode[submission.id] || [];
    if (!files.length) throw badRequest('NO_CODE', 'Send your code files to get questions about them');
    const { codeVersion, codeSource: source } = submission;
    const lang = langOf(body);
    const task = findTask(submission.taskId);
    const questions = await withAi(db, user.id, 'explain', (ai) =>
      writeExplainQuestions(ai, { task, files, lang, source })
    );
    if (submission.codeVersion !== codeVersion) throw codeChanged();
    if (submission.explanation !== before) return { submission }; // pressed twice
    submission.explanation = {
      id: newId(db),
      attempt: (before?.attempt ?? 0) + 1,
      lang,
      askedAt: now(),
      answeredAt: null,
      score: null,
      summary: '',
      questions: questions.map(({ expected: _e, ...q }) => ({ ...q, answer: '', result: null, comment: '' })),
    };
    db.explainKeys[submission.id] = questions.map((q) => q.expected);
    return { submission };
  },
  'user'
);

route(
  'POST',
  '/submissions/:id/explain/answers',
  async ({ db, user, params, body }) => {
    const submission = ownSubmission(db, user, params.id);
    const { explanation } = submission;
    const isOpen = () => submission.explanation === explanation && !!explanation && !explanation.answeredAt;
    const gone = () => conflict('EXPLAIN_CHANGED', 'These questions were already answered or replaced');
    if (!isOpen() || explanation.id !== body?.explanationId) throw gone();
    const given = explanation.questions.map((_, i) =>
      typeof body.answers?.[i] === 'string' ? body.answers[i].trim().slice(0, 1000) : ''
    );
    if (!given.some(Boolean)) throw badRequest('EXPLAIN_EMPTY', 'Answer at least one question');
    const answeredAt = now();
    const expected = db.explainKeys[submission.id];
    const questions = explanation.questions.map((q, i) => ({ ...q, expected: expected[i], answer: given[i] }));
    const task = findTask(submission.taskId);
    const work = (ai) => markAnswers(ai, { task, questions, lang: explanation.lang });
    const { marks, score, summary } = await withAi(db, user.id, 'explain', work, { counted: false });
    if (!isOpen()) throw gone();
    Object.assign(explanation, {
      answeredAt,
      score,
      summary,
      questions: explanation.questions.map((q, i) => ({ ...q, answer: given[i], ...marks[i] })),
    });
    return { submission };
  },
  'user'
);

route(
  'GET',
  '/me/notifications',
  ({ db, user }) => {
    const unseen = mine(db.submissions, user.id)
      .filter((s) => s.seenByStudent === false)
      .sort(byNewest('reviewedAt'))
      .map(({ id, taskId, track, status, reviewedAt }) => ({ id, taskId, track, status, reviewedAt }));
    return {
      unseenReviews: unseen.length,
      items: unseen,
      badges: badgesFor(db, user.id)
        .filter((b) => b.earned)
        .map(({ id, earnedAt }) => ({ id, earnedAt })),
    };
  },
  'user'
);

route(
  'POST',
  '/me/notifications/seen',
  ({ db, user }) => {
    for (const s of mine(db.submissions, user.id)) s.seenByStudent = true;
    return { unseenReviews: 0 };
  },
  'user'
);

route(
  'GET',
  '/me/progress',
  ({ db, user }) => {
    const trackResult = mine(db.trackResults, user.id).sort(byNewest('createdAt'))[0] || null;
    const levels = latestLevels(db, user.id);
    const submissions = mine(db.submissions, user.id).sort(byNewest('updatedAt'));
    const count = (status) => submissions.filter((s) => s.status === status).length;
    return {
      user: publicUser(user),
      trackResult: withReasons(trackResult),
      levelResults: levels,
      levelHistory: mine(db.levelResults, user.id)
        .map((r) => ({ track: r.track, percent: r.percent, level: r.level, createdAt: r.createdAt }))
        .sort((x, y) => new Date(x.createdAt) - new Date(y.createdAt)),
      submissions,
      plan: planSummary(user, levels, submissions),
      certificates: certificatesOf(db, user.id),
      summary: {
        submitted: submissions.length,
        approved: count('approved'),
        pending: count('pending'),
        needsRevision: count('needs_revision'),
      },
      badges: badgesFor(db, user.id),
    };
  },
  'user'
);

route(
  'GET',
  '/me/plan',
  ({ db, user, query }) => {
    const current = currentPlan(db, user, query);
    if (current.needs) return { needs: current.needs, track: current.track ? getTrack(current.track) : null };
    const { track, levelResult, content, plan } = current;
    const { steps, review } = personalPlan(track, levelResult.level, latestTopics(db, user.id, track));
    const byTask = Object.fromEntries(
      mine(db.submissions, user.id)
        .filter((s) => s.track === track)
        .map((s) => [s.taskId, s])
    );
    return {
      track: getTrack(track),
      level: levelResult.level,
      levelResult,
      plan: { ...plan, steps: steps.map(publicStep) },
      review: review.map(publicStep),
      ...ticksOf(user, track, levelResult.level),
      certificate: awardCertificate(db, user, track, levelResult.level),
      tasks: content.tasks.map((t) => ({
        ...t,
        recommended: t.level === levelResult.level,
        submission: byTask[t.id] || null,
      })),
      resources: content.resources,
    };
  },
  'user'
);

// Same rule as the real server: the right answer to the check question finishes a step.
route(
  'PUT',
  '/me/plan/steps/:stepId',
  ({ db, user, params, body, query }) => {
    if (typeof body?.done !== 'boolean') throw badRequest('VALIDATION', 'done must be true or false');
    const current = currentPlan(db, user, query);
    if (current.needs === 'track') throw badRequest('NO_TRACK', 'Take the track quiz or choose a track first');
    if (current.needs === 'level') throw badRequest('NO_LEVEL', 'Take the level test for this track first');
    const { track, levelResult, content } = current;
    const level = String(body.level ?? levelResult.level);
    const step =
      withinLevel(level, levelResult.level) && content.plans[level].steps.find((s) => s.id === params.stepId);
    if (!step) throw notFound('UNKNOWN_STEP', 'Unknown plan step');
    const key = `${track}:${level}:${step.id}`;
    const ticks = () => ticksOf(user, track, levelResult.level);
    if (body.done && step.check && !user.planDone?.includes(key)) {
      if (!body.answer) throw badRequest('CHECK_NEEDED', 'Answer the check question to finish this step');
      if (body.answer !== step.check.answer) return { correct: false, check: publicStep(step).check, ...ticks() };
    }
    user.planDone = (user.planDone || []).filter((k) => k !== key);
    if (body.done) user.planDone.push(key);
    if (body.done && level !== levelResult.level) awardCertificate(db, user, track, level);
    const certificate = awardCertificate(db, user, track, levelResult.level);
    return { correct: true, explain: body.done ? (step.check?.explain ?? null) : null, certificate, ...ticks() };
  },
  'user'
);

// ---------- Community (the routes and shapes of server/src/routes/community.routes.js) ----------

const POST_KINDS = ['project', 'question', 'post'];
const COMMUNITY_PAGE = 10;
const TAG_RE = /^[\p{L}\p{N}][\p{L}\p{N} .#+\-_/]{0,29}$/u;
const UPLOAD_IMAGES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
const UPLOAD_FILES = new Set(
  'pdf zip txt md html htm css js jsx ts tsx json py java c cpp h cs php sql csv ipynb docx pptx xlsx fig'.split(' ')
);
// Everything in the demo lives in the browser's storage (about 5 million
// characters), so uploads are smaller than on the server and share a fixed part of it.
const DEMO_MAX_UPLOAD = 700 * 1024;
const DEMO_UPLOAD_ROOM = 2_800_000; // characters of all uploads together

function authorOf(db, userId) {
  const u = db.users.find((x) => x.id === userId);
  if (!u) return { id: userId, name: '?', role: 'student', track: null, level: null };
  return {
    id: u.id,
    name: u.name,
    role: u.role,
    track: u.chosenTrack,
    level: latestLevels(db, u.id)[u.chosenTrack]?.level ?? null,
  };
}

const fileOut = ({ id, kind, name, mimeType, size, width, height, url, sample }) => ({
  id,
  kind,
  name,
  mimeType,
  size,
  width,
  height,
  url: sample ? samplePicture(sample) : url,
});
const filesOf = (db, ids) =>
  ids
    .map((id) => db.files.find((f) => f.id === id))
    .filter(Boolean)
    .map(fileOut);

function postOut(db, p, viewer) {
  return {
    id: p.id,
    kind: p.kind,
    title: p.title,
    body: p.body,
    track: p.track,
    projectUrl: p.projectUrl,
    repoUrl: p.repoUrl,
    tags: [...p.tags].sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())),
    author: authorOf(db, p.user),
    likeCount: db.likes.filter((l) => l.post === p.id).length,
    commentCount: db.comments.filter((c) => c.post === p.id).length,
    liked: !!viewer && db.likes.some((l) => l.post === p.id && l.user === viewer.id),
    solved: db.comments.some((c) => c.post === p.id && c.accepted),
    attachments: filesOf(db, p.attachments),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

const commentOut = (db, c) => ({
  id: c.id,
  postId: c.post,
  parentId: c.parentId,
  body: c.body,
  accepted: c.accepted,
  author: authorOf(db, c.user),
  attachments: filesOf(db, c.attachments),
  createdAt: c.createdAt,
  editedAt: c.editedAt,
});

function readIds(value, max, fields) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) {
    fields.push('attachments');
    return [];
  }
  return [...new Set(value.map(String))];
}

function readPost(body = {}) {
  const fields = [];
  const title = String(body.title ?? '').trim();
  const text = String(body.body ?? '').trim();
  const url = (value, name) => {
    const v = String(value ?? '').trim();
    if (v && (v.length > 500 || !isHttpUrl(v))) fields.push(name);
    return v || null;
  };
  if (!POST_KINDS.includes(body.kind)) fields.push('kind');
  if (title.length < 3 || title.length > 120) fields.push('title');
  if (text.length > 5000) fields.push('body');
  if (body.track && !isTrack(body.track)) fields.push('track');
  const tags = [];
  for (const raw of Array.isArray(body.tags) ? body.tags : []) {
    const tag = String(raw ?? '')
      .trim()
      .replace(/\s+/g, ' ');
    if (!tag) continue;
    if (!TAG_RE.test(tag)) fields.push('tags');
    else if (!tags.some((t) => t.toLowerCase() === tag.toLowerCase())) tags.push(tag);
  }
  if (tags.length > 8) fields.push('tags');
  const post = {
    kind: body.kind,
    title,
    body: text,
    track: body.track || null,
    tags,
    projectUrl: url(body.projectUrl, 'projectUrl'),
    repoUrl: url(body.repoUrl, 'repoUrl'),
    attachments: readIds(body.attachments, 6, fields),
  };
  if (fields.length) throw badRequest('VALIDATION', 'Invalid data', { fields: [...new Set(fields)] });
  return post;
}

// Only the writer's own uploads that are not attached yet can be attached.
function attach(db, user, ids, owner) {
  const files = ids.map((id) => db.files.find((f) => f.id === id && f.user === user.id && !f.post && !f.comment));
  if (files.some((f) => !f)) throw badRequest('INVALID_ATTACHMENT', 'A file could not be attached; upload it again');
  for (const f of files) Object.assign(f, owner);
}

function findPost(db, id) {
  const post = db.posts.find((p) => p.id === id);
  if (!post) throw notFound('UNKNOWN_POST', 'Post not found');
  return post;
}

function findComment(db, id) {
  const comment = db.comments.find((c) => c.id === id);
  if (!comment) throw notFound('UNKNOWN_COMMENT', 'Comment not found');
  return comment;
}

const notYours = () => new HttpError(403, 'NOT_YOURS', 'Only its writer can do this');

function removeComments(db, ids) {
  db.comments = db.comments.filter((c) => !ids.includes(c.id));
  db.contentReports = db.contentReports.filter((x) => !ids.includes(x.comment));
  db.files = db.files.filter((f) => !ids.includes(f.comment));
}

route(
  'GET',
  '/community/posts',
  ({ db, user, query }) => {
    const kind = POST_KINDS.includes(query.get('kind')) ? query.get('kind') : null;
    const tag = (query.get('tag') || '').trim().toLowerCase();
    const q = (query.get('q') || '').trim().toLowerCase();
    const authorId = query.get('author');
    const counts = (p) => [
      db.likes.filter((l) => l.post === p.id).length,
      db.comments.filter((c) => c.post === p.id).length,
    ];
    const list = db.posts
      .filter((p) => !kind || p.kind === kind)
      .filter((p) => !tag || p.tags.some((t) => t.toLowerCase() === tag))
      .filter((p) => !q || p.title.toLowerCase().includes(q) || p.body.toLowerCase().includes(q))
      .filter((p) => !authorId || p.user === authorId)
      .sort((a, b) => {
        if (query.get('sort') === 'top') {
          const [la, ca] = counts(a);
          const [lb, cb] = counts(b);
          if (lb !== la) return lb - la;
          if (cb !== ca) return cb - ca;
        }
        return a.createdAt < b.createdAt ? 1 : -1;
      });
    const page = Math.max(1, Number.parseInt(query.get('page'), 10) || 1);
    return {
      posts: list.slice((page - 1) * COMMUNITY_PAGE, page * COMMUNITY_PAGE).map((p) => postOut(db, p, user)),
      page,
      pageSize: COMMUNITY_PAGE,
      total: list.length,
      pages: Math.max(1, Math.ceil(list.length / COMMUNITY_PAGE)),
    };
  },
  'optional'
);

route('GET', '/community/tags', ({ db }) => {
  const counts = new Map();
  for (const p of db.posts) {
    for (const tag of p.tags) {
      const key = tag.toLowerCase();
      counts.set(key, { tag: counts.get(key)?.tag ?? tag, count: (counts.get(key)?.count ?? 0) + 1 });
    }
  }
  return { tags: [...counts.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, 12) };
});

route(
  'GET',
  '/community/posts/:id',
  ({ db, user, params }) => {
    const post = findPost(db, params.id);
    const comments = db.comments
      .filter((c) => c.post === post.id)
      .sort((a, b) => (a.createdAt > b.createdAt ? 1 : -1))
      .map((c) => commentOut(db, c));
    return { post: postOut(db, post, user), comments };
  },
  'optional'
);

route(
  'POST',
  '/community/posts',
  ({ db, user, body }) => {
    const data = readPost(body);
    const at = now();
    const post = { id: newId(db), user: user.id, ...data, createdAt: at, updatedAt: at };
    attach(db, user, data.attachments, { post: post.id });
    db.posts.push(post);
    return [201, { post: postOut(db, post, user) }];
  },
  'user'
);

route(
  'PATCH',
  '/community/posts/:id',
  ({ db, user, params, body }) => {
    const post = findPost(db, params.id);
    if (post.user !== user.id) throw notYours();
    const data = readPost(body);
    attach(
      db,
      user,
      data.attachments.filter((id) => !post.attachments.includes(id)),
      { post: post.id }
    );
    db.files = db.files.filter((f) => f.post !== post.id || data.attachments.includes(f.id));
    if (data.kind !== 'question') for (const c of db.comments) if (c.post === post.id) c.accepted = false;
    Object.assign(post, data, { updatedAt: now() });
    return { post: postOut(db, post, user) };
  },
  'user'
);

route(
  'DELETE',
  '/community/posts/:id',
  ({ db, user, params }) => {
    const post = findPost(db, params.id);
    if (post.user !== user.id && user.role !== 'admin') throw notYours();
    removeComments(
      db,
      db.comments.filter((c) => c.post === post.id).map((c) => c.id)
    );
    db.posts = db.posts.filter((p) => p.id !== post.id);
    db.contentReports = db.contentReports.filter((x) => x.post !== post.id);
    db.notifications = db.notifications.filter((n) => n.post !== post.id);
    notify(db, { userId: post.user, actorId: user.id, kind: 'post_removed', text: post.title });
    db.likes = db.likes.filter((l) => l.post !== post.id);
    db.files = db.files.filter((f) => f.post !== post.id);
    return [204, null];
  },
  'user'
);

route(
  'PUT',
  '/community/posts/:id/like',
  ({ db, user, params, body }) => {
    const post = findPost(db, params.id);
    if (typeof body?.liked !== 'boolean') throw badRequest('VALIDATION', 'liked must be true or false');
    db.likes = db.likes.filter((l) => !(l.post === post.id && l.user === user.id));
    if (body.liked) db.likes.push({ post: post.id, user: user.id });
    const told = db.notifications.some((n) => n.kind === 'like' && n.post === post.id && n.actor === user.id);
    if (body.liked && !told) notify(db, { userId: post.user, actorId: user.id, kind: 'like', post: post.id });
    return { liked: body.liked, likeCount: db.likes.filter((l) => l.post === post.id).length };
  },
  'user'
);

route(
  'PUT',
  '/community/posts/:id/answer',
  ({ db, user, params, body }) => {
    const post = findPost(db, params.id);
    if (post.user !== user.id) throw notYours();
    if (post.kind !== 'question') throw badRequest('NOT_A_QUESTION', 'Only a question has an answer');
    const commentId = body?.commentId ?? null;
    if (commentId && !db.comments.some((c) => c.id === commentId && c.post === post.id)) {
      throw notFound('UNKNOWN_COMMENT', 'Comment not found');
    }
    for (const c of db.comments) if (c.post === post.id) c.accepted = c.id === commentId;
    const answer = db.comments.find((c) => c.id === commentId);
    notify(db, { userId: answer?.user, actorId: user.id, kind: 'answer', post: post.id, comment: commentId });
    return { commentId };
  },
  'user'
);

route(
  'POST',
  '/community/posts/:id/comments',
  ({ db, user, params, body }) => {
    const post = findPost(db, params.id);
    const fields = [];
    const text = String(body?.body ?? '').trim();
    if (!text || text.length > 2000) fields.push('body');
    const attachments = readIds(body?.attachments, 2, fields);
    if (fields.length) throw badRequest('VALIDATION', 'Invalid data', { fields });
    let parentId = null;
    let repliedTo = null;
    if (body?.parentId) {
      const parent = db.comments.find((c) => c.id === String(body.parentId) && c.post === post.id);
      if (!parent) throw notFound('UNKNOWN_COMMENT', 'Comment not found');
      parentId = parent.parentId ?? parent.id;
      repliedTo = parent.user;
    }
    const comment = {
      id: newId(db),
      post: post.id,
      user: user.id,
      parentId,
      body: text,
      accepted: false,
      attachments,
      createdAt: now(),
      editedAt: null,
    };
    attach(db, user, attachments, { comment: comment.id });
    db.comments.push(comment);
    const about = { actorId: user.id, post: post.id, comment: comment.id };
    notify(db, { ...about, userId: repliedTo, kind: 'reply' });
    if (post.user !== repliedTo) notify(db, { ...about, userId: post.user, kind: 'comment' });
    return [201, { comment: commentOut(db, comment) }];
  },
  'user'
);

route(
  'PATCH',
  '/community/comments/:id',
  ({ db, user, params, body }) => {
    const comment = findComment(db, params.id);
    if (comment.user !== user.id) throw notYours();
    const text = String(body?.body ?? '').trim();
    if (!text || text.length > 2000) throw badRequest('VALIDATION', 'Invalid data', { fields: ['body'] });
    Object.assign(comment, { body: text, editedAt: now() });
    return { comment: commentOut(db, comment) };
  },
  'user'
);

route(
  'DELETE',
  '/community/comments/:id',
  ({ db, user, params }) => {
    const comment = findComment(db, params.id);
    const post = findPost(db, comment.post);
    if (comment.user !== user.id && post.user !== user.id && user.role !== 'admin') throw notYours();
    notify(db, { userId: comment.user, actorId: user.id, kind: 'comment_removed', post: post.id });
    removeComments(db, [comment.id, ...db.comments.filter((c) => c.parentId === comment.id).map((c) => c.id)]);
    return [204, null];
  },
  'user'
);

// Whether the browser lets the demo store anything at all (a private window may not).
function storageWorks() {
  try {
    localStorage.setItem(`${STORAGE_KEY}.try`, '1');
    localStorage.removeItem(`${STORAGE_KEY}.try`);
    return true;
  } catch {
    return false;
  }
}

const readAsDataUrl = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

// The first bytes of each image type, so only real images are kept as images.
async function isImage(blob, type) {
  const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const text = (from, to) => String.fromCharCode(...b.slice(from, to));
  return (
    (type === 'image/jpeg' && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) ||
    (type === 'image/png' && text(1, 4) === 'PNG') ||
    (type === 'image/gif' && text(0, 4) === 'GIF8') ||
    (type === 'image/webp' && text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP')
  );
}

route(
  'POST',
  '/community/uploads',
  async ({ db, user, body, query, headers }) => {
    if (!(body instanceof Blob) || !body.size) throw badRequest('EMPTY_FILE', 'The file is empty');
    if (body.size > DEMO_MAX_UPLOAD)
      throw badRequest('FILE_TOO_LARGE', 'Too large for the demo', { max: DEMO_MAX_UPLOAD });
    const name = (query.get('name') || 'file').split(/[/\\]/).pop().slice(-120);
    const type = (headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
    const image = UPLOAD_IMAGES.includes(type) && (await isImage(body, type));
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    if (!image && !UPLOAD_FILES.has(ext)) throw badRequest('FILE_TYPE', 'This kind of file cannot be shared');
    const size = (v) => Math.min(30000, Math.max(0, Number.parseInt(v, 10) || 0)) || null;
    const file = {
      id: newId(db),
      user: user.id,
      kind: image ? 'image' : 'file',
      name,
      mimeType: image ? type : 'application/octet-stream',
      size: body.size,
      width: image ? size(query.get('width')) : null,
      height: image ? size(query.get('height')) : null,
      url: await readAsDataUrl(image ? body : new Blob([body], { type: 'application/octet-stream' })),
      createdAt: now(),
    };
    // Refused before the storage is full, so nothing else the visitor did is lost.
    dropWaitingUploads(db, 60 * 60 * 1000);
    const used = db.files.reduce((sum, f) => sum + (f.url?.length ?? 0), 0);
    const full = () => new HttpError(507, 'STORAGE_FULL', 'The demo has no more room for files');
    if (used + file.url.length > DEMO_UPLOAD_ROOM) throw full();
    db.files.push(file);
    if (!save() && storageWorks()) {
      db.files.pop();
      throw full();
    }
    return [201, { attachment: fileOut(file) }];
  },
  'user'
);

route(
  'DELETE',
  '/community/uploads/:id',
  ({ db, user, params }) => {
    const file = db.files.find((f) => f.id === params.id && f.user === user.id && !f.post && !f.comment);
    if (!file) throw notFound('UNKNOWN_FILE', 'File not found');
    db.files = db.files.filter((f) => f !== file);
    return [204, null];
  },
  'user'
);

// Supervisor
route(
  'GET',
  '/admin/stats',
  ({ db }) => {
    const students = db.users.filter((u) => u.role === 'student');
    const ids = new Set(students.map((s) => s.id));
    const reached = (list) => new Set(list.map((x) => x.user).filter((id) => ids.has(id))).size;
    const approved = approvedSet(db);
    const weekAgo = Date.now() - WEEK_MS;

    const zero = () => Object.fromEntries(TRACK_IDS.map((t) => [t, 0]));
    const recommended = zero();
    const chosen = zero();
    for (const s of students) {
      if (s.recommendedTrack) recommended[s.recommendedTrack] += 1;
      if (s.chosenTrack) chosen[s.chosenTrack] += 1;
    }
    const levelsByTrack = Object.fromEntries(TRACK_IDS.map((t) => [t, { beginner: 0, intermediate: 0, advanced: 0 }]));
    for (const s of students)
      for (const r of Object.values(latestLevels(db, s.id))) levelsByTrack[r.track][r.level] += 1;
    const byStatus = Object.fromEntries(
      STATUSES.map((st) => [st, db.submissions.filter((s) => s.status === st).length])
    );

    return {
      students: students.length,
      newThisWeek: students.filter((s) => new Date(s.createdAt).getTime() >= weekAgo).length,
      trackQuizzes: db.trackResults.length,
      levelTests: db.levelResults.length,
      recommended,
      chosen,
      levelsByTrack,
      hardTopics: hardestTopics(
        TRACK_IDS.flatMap((track) =>
          topicScores(
            db.levelResults.filter((r) => r.track === track && ids.has(r.user)).flatMap((r) => reviewOf(r))
          ).map((score) => ({ track, ...score }))
        )
      ),
      submissions: { total: db.submissions.length, ...byStatus },
      funnel: {
        registered: students.length,
        trackQuiz: reached(db.trackResults),
        levelTest: reached(db.levelResults),
        submitted: reached(db.submissions),
        approved: reached(db.submissions.filter((s) => s.status === 'approved')),
        certified: reached(db.certificates.filter((c) => !c.withdrawn)),
      },
      quiet: students.filter((s) => isQuiet(db, s, approved)).length,
      resetRequests: students.filter((s) => s.resetRequestedAt).length,
      community: {
        posts: db.posts.length,
        projects: db.posts.filter((p) => p.kind === 'project').length,
        questions: db.posts.filter((p) => p.kind === 'question').length,
        comments: db.comments.length,
        likes: db.likes.length,
        postsThisWeek: db.posts.filter((p) => new Date(p.createdAt).getTime() >= weekAgo).length,
      },
      ai: aiStats(db),
    };
  },
  'admin'
);

function aiStats(db) {
  const chats = Object.entries(db.aiUsage).filter(([k]) => k.endsWith(':chat'));
  const average = (scores) => (scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null);
  const reviews = db.submissions.filter((s) => s.review).map((s) => s.review.score);
  const explained = db.submissions.filter((s) => s.explanation?.answeredAt).map((s) => s.explanation.score);
  return {
    demo: true, // the key is added in the assistant's window, not on a server
    enabled: !!demoAi(),
    chatsToday: chats.filter(([k]) => k.includes(`:${today()}:`)).reduce((sum, [, n]) => sum + n, 0),
    chats: chats.reduce((sum, [, n]) => sum + n, 0),
    reviews: reviews.length,
    averageScore: average(reviews),
    explanations: explained.length,
    averageUnderstanding: average(explained),
    aiTests: db.levelResults.filter((r) => r.source === 'ai').length,
    calls: db.aiCalls.map((c) => ({
      kind: c.kind,
      model: c.model,
      calls: c.calls,
      failed: c.failed,
      ms: c.calls > c.failed ? Math.round(c.totalMs / (c.calls - c.failed)) : 0,
      cost: costOf(c.model, c.inputTokens, c.outputTokens),
    })),
  };
}

route(
  'GET',
  '/admin/submissions/:id/files',
  ({ db, params }) => ({ files: db.submissionCode[params.id] || [] }),
  'admin'
);

route(
  'GET',
  '/admin/students',
  ({ db, query }) => {
    const search = String(query.get('search') || '')
      .trim()
      .toLowerCase();
    const track = query.get('track');
    const approved = approvedSet(db);
    const list = db.users
      .filter((u) => u.role === 'student')
      .filter((u) => !search || u.name.toLowerCase().includes(search) || u.email.includes(search))
      .filter((u) => !isTrack(track) || u.chosenTrack === track)
      .filter((u) => query.get('quiet') !== '1' || isQuiet(db, u, approved))
      .filter((u) => query.get('reset') !== '1' || u.resetRequestedAt)
      .sort(byNewest('createdAt'));

    const pg = paging(query);
    const students = list.slice(pg.skip, pg.skip + pg.pageSize).map((s) => {
      const level = latestLevels(db, s.id)[s.chosenTrack];
      const subs = mine(db.submissions, s.id);
      return {
        ...publicUser(s),
        level: level?.level || null,
        levelPercent: level?.percent ?? null,
        submissions: subs.length,
        approved: subs.filter((x) => x.status === 'approved').length,
      };
    });
    return { students, ...pageInfo(pg, list.length) };
  },
  'admin'
);

route(
  'GET',
  '/admin/students/:id',
  ({ db, params }) => {
    const student = db.users.find((u) => u.id === params.id);
    if (!student) throw notFound('UNKNOWN_STUDENT', 'Student not found');
    const levels = mine(db.levelResults, student.id).sort(byNewest('createdAt')).map(levelOut);
    const submissions = mine(db.submissions, student.id).sort(byNewest('updatedAt'));
    return {
      student: publicUser(student),
      trackResults: mine(db.trackResults, student.id).sort(byNewest('createdAt')).map(withoutAnswers),
      levelResults: levels,
      submissions: submissions.map((s) => ({ ...s, title: findTask(s.taskId).title })),
      certificates: certificatesOf(db, student.id),
      plan: planSummary(student, latestLevels(db, student.id), submissions),
      weakTopics: weakTopics(student.chosenTrack, latestTopics(db, student.id, student.chosenTrack)),
    };
  },
  'admin'
);

const withAuthor = (db, s) => {
  const u = db.users.find((x) => x.id === s.user);
  return { ...s, user: u ? { id: u.id, name: u.name, email: u.email } : null };
};

route(
  'GET',
  '/admin/submissions',
  ({ db, query }) => {
    const status = query.get('status');
    const track = query.get('track');
    const list = db.submissions
      .filter((s) => !STATUSES.includes(status) || s.status === status)
      .filter((s) => !isTrack(track) || s.track === track)
      .sort(byNewest('updatedAt'));
    const pg = paging(query);
    return {
      submissions: list.slice(pg.skip, pg.skip + pg.pageSize).map((s) => withAuthor(db, s)),
      ...pageInfo(pg, list.length),
    };
  },
  'admin'
);

route(
  'PATCH',
  '/admin/submissions/:id',
  ({ db, user, params, body }) => {
    if (!STATUSES.includes(body?.status)) throw badRequest('INVALID_STATUS', 'Invalid status');
    const submission = db.submissions.find((s) => s.id === params.id);
    if (!submission) throw notFound('UNKNOWN_SUBMISSION', 'Submission not found');
    const at = now();
    Object.assign(submission, {
      status: body.status,
      feedback: String(body?.feedback || '')
        .trim()
        .slice(0, 1000),
      reviewedBy: user.id,
      reviewedAt: at,
      seenByStudent: false,
      updatedAt: at,
    });
    notify(db, { userId: submission.user, actorId: user.id, kind: 'task_review', submission: submission.id });
    forgetSubmitted(db, submission.id);
    certificateAfterReview(db, submission);
    return { submission: withAuthor(db, submission) };
  },
  'admin'
);

route(
  'POST',
  '/admin/students/:id/level-tests/:track/reopen',
  ({ db, user, params }) => {
    if (!isTrack(params.track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
    const student = db.users.find((u) => u.id === params.id && u.role === 'student');
    if (!student) throw notFound('UNKNOWN_STUDENT', 'Student not found');
    const last = mine(db.levelResults, student.id)
      .filter((r) => r.track === params.track)
      .sort(byNewest('createdAt'))[0];
    if (!last) throw notFound('NO_ATTEMPT', 'The student has not taken this test yet');
    const retakeAt = retakeAfter(last);
    if (retakeAt && retakeAt > new Date()) {
      last.reopenedAt = now();
      notify(db, { userId: student.id, actorId: user.id, kind: 'test_open', track: params.track });
    }
    return { open: true };
  },
  'admin'
);

const TEMP_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
route(
  'POST',
  '/admin/students/:id/reset-password',
  ({ db, params }) => {
    const student = db.users.find((u) => u.id === params.id && u.role === 'student');
    if (!student) throw notFound('UNKNOWN_STUDENT', 'Student not found');
    const values = crypto.getRandomValues(new Uint32Array(10));
    const password = Array.from(values, (v) => TEMP_ALPHABET[v % TEMP_ALPHABET.length]).join('');
    Object.assign(student, {
      password,
      tokenVersion: student.tokenVersion + 1,
      mustChangePassword: true,
      resetRequestedAt: null,
      updatedAt: now(),
    });
    return { temporaryPassword: password, student: publicUser(student) };
  },
  'admin'
);

// Same columns and labels as server/src/routes/admin.routes.js.
const EXPORT_LABELS = {
  ar: {
    name: 'الاسم',
    email: 'البريد الإلكتروني',
    university: 'الجامعة',
    academicYear: 'السنة الدراسية',
    joined: 'تاريخ التسجيل',
    lastSeen: 'آخر نشاط',
    recommended: 'المسار المقترح',
    chosen: 'المسار المختار',
    level: 'المستوى في مساره',
    percent: 'نسبة اختبار المستوى',
    levelIn: (t) => `المستوى في ${t}`,
    submitted: 'مهام مسلّمة',
    approved: 'مهام معتمدة',
    pending: 'قيد المراجعة',
    needsRevision: 'تحتاج تعديلًا',
    badges: 'الشارات',
    levels: { beginner: 'مبتدئ', intermediate: 'متوسط', advanced: 'متقدم' },
  },
  en: {
    name: 'Name',
    email: 'Email',
    university: 'University',
    academicYear: 'Academic year',
    joined: 'Joined',
    lastSeen: 'Last active',
    recommended: 'Recommended track',
    chosen: 'Chosen track',
    level: 'Level in chosen track',
    percent: 'Level test %',
    levelIn: (t) => `Level in ${t}`,
    submitted: 'Tasks submitted',
    approved: 'Tasks approved',
    pending: 'Pending review',
    needsRevision: 'Needs revision',
    badges: 'Badges',
    levels: { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' },
  },
};

route(
  'GET',
  '/admin/export.csv',
  ({ db, query }) => {
    const lang = query.get('lang') === 'en' ? 'en' : 'ar';
    const L = EXPORT_LABELS[lang];
    const trackName = (id) => (id ? TRACKS.find((t) => t.id === id)?.short[lang] || id : '');
    const day = (iso) => (iso ? iso.slice(0, 10) : '');
    const header = [
      L.name,
      L.email,
      L.university,
      L.academicYear,
      L.joined,
      L.lastSeen,
      L.recommended,
      L.chosen,
      L.level,
      L.percent,
      ...TRACK_IDS.map((t) => L.levelIn(trackName(t))),
      L.submitted,
      L.approved,
      L.pending,
      L.needsRevision,
      L.badges,
    ];
    const rows = db.users
      .filter((u) => u.role === 'student')
      .sort((a, b) => (a.createdAt > b.createdAt ? 1 : -1))
      .map((s) => {
        const levels = latestLevels(db, s.id);
        const current = levels[s.chosenTrack];
        const subs = mine(db.submissions, s.id);
        const count = (st) => subs.filter((x) => x.status === st).length;
        const earned = badgesFor(db, s.id).filter((b) => b.earned).length;
        return [
          s.name,
          s.email,
          s.university || '',
          s.academicYear || '',
          day(s.createdAt),
          day(s.lastSeenAt),
          trackName(s.recommendedTrack),
          trackName(s.chosenTrack),
          current ? L.levels[current.level] : '',
          current ? current.percent : '',
          ...TRACK_IDS.map((t) => (levels[t] ? `${L.levels[levels[t].level]} (${levels[t].percent}%)` : '')),
          subs.length,
          count('approved'),
          count('pending'),
          count('needs_revision'),
          `${earned}/4`,
        ];
      });
    return { csv: toCsv([header, ...rows]), filename: `skillmap-students-${now().slice(0, 10)}.csv` };
  },
  'admin'
);

// ---------- Certificates ----------

addCertificateRoutes({ route, latestLevels });

// ---------- The bell, reports and the AI check ----------

addOversightRoutes({
  route,
  paging,
  pageInfo,
  levelOut,
  findPost,
  findComment,
  latestResult: (db, userId, track) =>
    mine(db.levelResults, userId)
      .filter((r) => r.track === track)
      .sort(byNewest('createdAt'))[0],
});

// Adds up the requests to the AI, by kind and model, for the supervisor's overview.
onAiCall((call) => {
  const db = load();
  let row = db.aiCalls.find((c) => c.kind === call.kind && c.model === call.model);
  if (!row) {
    row = { kind: call.kind, model: call.model, calls: 0, failed: 0, totalMs: 0, inputTokens: 0, outputTokens: 0 };
    db.aiCalls.push(row);
  }
  row.calls += 1;
  if (call.ok) row.totalMs += call.ms;
  else row.failed += 1;
  row.inputTokens += call.inputTokens;
  row.outputTokens += call.outputTokens;
  save();
});

// ---------- request handling ----------

// For pages anyone can read: the user when a valid token is sent, else a visitor.
function maybeUser(db, headers) {
  try {
    return headers.get('Authorization') ? authenticate(db, headers) : null;
  } catch {
    return null;
  }
}

// The assistant's answer as server-sent events, like the real server sends it.
function streamResponse(run, signal) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    async start(controller) {
      const stop = () => controller.error(new DOMException('The request was stopped', 'AbortError'));
      signal?.addEventListener('abort', stop);
      try {
        await run((event) => {
          if (!signal?.aborted) controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        });
        if (!signal?.aborted) controller.close();
      } catch (err) {
        if (!signal?.aborted) controller.error(err);
      } finally {
        signal?.removeEventListener('abort', stop);
        save();
      }
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}

function authenticate(db, headers) {
  const header = headers.get('Authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw unauthorized();
  const [, id, version] = token.split('.');
  const user = db.users.find((u) => u.id === id);
  if (!user || String(user.tokenVersion) !== version)
    throw unauthorized('INVALID_TOKEN', 'Session expired, please log in again');
  if (!user.lastSeenAt || Date.now() - new Date(user.lastSeenAt).getTime() > SEEN_EVERY_MS) user.lastSeenAt = now();
  return user;
}

const json = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * Answers one API request (path without the /api prefix) as a fetch Response.
 * `body` is the JSON text, or the file itself for an upload.
 */
export async function handle(method, path, headers, body, signal) {
  const url = new URL(path, 'http://demo.local');
  const found = routes.find((r) => r.method === method && r.re.test(url.pathname));
  if (!found) return json(404, { error: { code: 'NOT_FOUND', message: `No route for ${method} ${url.pathname}` } });

  const db = load();
  try {
    const params = Object.fromEntries(
      found.keys.map((k, i) => [k, decodeURIComponent(url.pathname.match(found.re)[i + 1])])
    );
    let parsed = body;
    if (typeof body === 'string' || body === undefined || body === null) {
      try {
        parsed = body ? JSON.parse(body) : undefined;
      } catch {
        throw badRequest('INVALID_JSON', 'Request body is not valid JSON');
      }
    }
    const user =
      found.access === 'public'
        ? null
        : found.access === 'optional'
          ? maybeUser(db, headers)
          : authenticate(db, headers);
    if (found.access === 'admin' && user.role !== 'admin') throw forbidden();

    const out = await found.handler({ db, user, params, body: parsed, query: url.searchParams, headers, signal });
    save();
    if (out?.stream) return streamResponse(out.stream, signal);
    if (out?.csv !== undefined) {
      return new Response(out.csv, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${out.filename}"`,
        },
      });
    }
    const [status, payload] = Array.isArray(out) ? out : [200, out];
    if (status === 204) return new Response(null, { status });
    return json(status, payload);
  } catch (err) {
    save();
    if (err instanceof HttpError)
      return json(err.status, { error: { code: err.code, message: err.message, details: err.details } });
    if (err instanceof ScoringError)
      return json(400, { error: { code: 'INCOMPLETE_ANSWERS', message: err.message, details: err.details } });
    console.error(err);
    return json(500, { error: { code: 'SERVER_ERROR', message: 'Something went wrong' } });
  }
}
