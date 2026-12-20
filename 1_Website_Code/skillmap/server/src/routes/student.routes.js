// Everything a logged-in student does: quizzes, tests, tasks and plans.
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as users from '../db/users.js';
import * as results from '../db/results.js';
import * as submissions from '../db/submissions.js';
import * as planProgress from '../db/planProgress.js';
import * as aiData from '../db/ai.js';
import { findTask, getTrack, getTrackContent, isTrack, publicLevelTest } from '../content/index.js';
import { explainTrack, scoreLevelTest, scoreTrackQuiz } from '../services/scoring.js';
import { nextLevelTest, prepareNextTest, submittedLevelTest } from '../services/levelTest.js';
import { AI_LIMITS, getAi } from '../services/ai.js';
import { CODE_REVIEWER, REVIEW_SCHEMA, checkReview, reviewPrompt } from '../ai/prompts.js';
import { env } from '../config/env.js';
import { HttpError, badRequest, conflict, notFound } from '../utils/httpError.js';
import { parseId } from '../utils/ids.js';
import { computeBadges } from '../services/badges.js';
import { certificateStatus, planSummary } from '../services/plan.js';
import { createHmac } from 'node:crypto';

const router = Router();
router.use(requireAuth);

function assertTrack(track) {
  if (!isTrack(track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
}

function isHttpUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

// The four badges for one student, worked out from the dates already stored.
async function badgesFor(userId, subs) {
  const [first, list] = await Promise.all([results.firstAttempts(userId), subs ?? submissions.forUser(userId)]);
  return computeBadges({
    trackResults: first.trackQuiz ? [{ createdAt: first.trackQuiz }] : [],
    levelResults: first.levelTest ? [{ createdAt: first.levelTest }] : [],
    submissions: list,
  });
}

// A track result as the client sees it: the stored answers are replaced by
// the few that explain the recommendation.
function withReasons(result) {
  if (!result) return null;
  const { answers, ...rest } = result;
  return { ...rest, reasons: explainTrack(answers, rest.recommendedTrack) };
}

// ---- Track quiz ----

router.post('/track-quiz/submit', async (req, res) => {
  const result = scoreTrackQuiz(req.body?.answers);
  const { trackResult, user } = await results.saveTrackResult(req.user.id, result);
  res.status(201).json({ result: withReasons(trackResult), user });
});

router.put('/me/track', async (req, res) => {
  const track = req.body?.track;
  assertTrack(track);
  const user = await users.setChosenTrack(req.user.id, track);
  res.json({ user });
});

// ---- Level test ----

// The questions of the student's next attempt in a track (see
// services/levelTest.js): written by the AI for this attempt, or drawn from
// the question bank. `source` tells the page which, and the page sends it back.
router.get('/tracks/:track/level-test', async (req, res) => {
  const { track } = req.params;
  assertTrack(track);
  await results.assertCanTakeLevelTest(req.user.id, track);
  const { source, questions } = await nextLevelTest(req.user.id, track);
  res.json({ track: getTrack(track), source, questions: publicLevelTest(track, questions) });
});

// Asked by the result pages before the student opens the test, so the AI's
// questions are usually ready by the time they do.
router.post('/tracks/:track/level-test/prepare', async (req, res) => {
  const { track } = req.params;
  assertTrack(track);
  if (!getAi()) return res.json({ preparing: false });
  try {
    await results.assertCanTakeLevelTest(req.user.id, track);
  } catch {
    return res.json({ preparing: false });
  }
  await prepareNextTest(req.user.id, track);
  res.status(202).json({ preparing: true });
});

router.post('/tracks/:track/level-test/submit', async (req, res) => {
  const { track } = req.params;
  assertTrack(track);
  await results.assertCanTakeLevelTest(req.user.id, track);
  const { source, questions } = await submittedLevelTest(req.user.id, track, req.body?.source);
  const scored = scoreLevelTest(track, req.body?.answers, questions);
  // Checked again inside the transaction, in case two submits arrive together.
  const result = await results.saveLevelResult(req.user.id, track, scored, questions, source);
  res.status(201).json({ result, review: scored.review });
});

// ---- Tasks ----

router.get('/tracks/:track/tasks', async (req, res) => {
  const { track } = req.params;
  assertTrack(track);
  const mine = await submissions.forUser(req.user.id, { track });
  const byTask = Object.fromEntries(mine.map((s) => [s.taskId, s]));
  const tasks = getTrackContent(track).tasks.map((t) => ({ ...t, submission: byTask[t.id] || null }));
  res.json({ track: getTrack(track), tasks });
});

// Code files a student can send with a task: text files only, kept small.
const CODE_EXTENSIONS = new Set(
  'html htm css scss js jsx mjs ts tsx vue json py ipynb java kt c cpp h cs php rb go swift dart sql md txt xml svg yml yaml sh'.split(' ')
);
const MAX_CODE_FILES = 8;
const MAX_FILE_CHARS = 100_000;
const MAX_CODE_CHARS = 150_000;

function readCodeFiles(value) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > MAX_CODE_FILES) throw badRequest('VALIDATION', 'Invalid files', { fields: ['files'] });
  let total = 0;
  const files = value.map((file) => {
    const name = String(file?.name ?? '')
      .split(/[/\\]/)
      .pop()
      .replace(/[\u0000-\u001f"<>|*?:]/g, '')
      .trim()
      .slice(0, 120);
    const content = typeof file?.content === 'string' ? file.content : '';
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    total += content.length;
    if (!CODE_EXTENSIONS.has(ext) || !content.trim() || content.length > MAX_FILE_CHARS || content.includes('\u0000')) {
      throw badRequest('CODE_FILE', 'Only text code files can be sent', { fields: ['files'], name });
    }
    return { name, content };
  });
  if (total > MAX_CODE_CHARS) throw badRequest('CODE_TOO_LARGE', 'The files are too large', { fields: ['files'] });
  return files;
}

// A submission is a link (to GitHub, Figma, a live site...), code files, or both.
router.post('/tasks/:taskId/submissions', async (req, res) => {
  const task = findTask(req.params.taskId);
  if (!task) throw notFound('UNKNOWN_TASK', 'Unknown task');

  const link = String(req.body?.link || '').trim();
  const notes = String(req.body?.notes || '').trim().slice(0, 1000);
  const files = readCodeFiles(req.body?.files);
  if ((link || !files.length) && (!isHttpUrl(link) || link.length > 500)) {
    throw badRequest('INVALID_LINK', 'Please add a valid link that starts with http or https');
  }

  const submission = await submissions.save(req.user.id, task.id, { link, notes, files });
  res.status(201).json({ submission });
});

// The AI reads the submitted code and gives a score and notes in seconds.
// One review per version of a submission: sending the task again starts over.
router.post('/submissions/:id/ai-review', async (req, res) => {
  const submission = await submissions.findForUser(parseId(req.params.id), req.user.id);
  if (!submission) throw notFound('UNKNOWN_SUBMISSION', 'Submission not found');
  if (submission.review) return res.json({ review: submission.review });
  if (!submission.files.length) throw badRequest('NO_CODE', 'Add your code files to get an AI review');
  const ai = getAi();
  if (!ai) throw new HttpError(503, 'AI_DISABLED', 'The AI review is not set up on this server');
  const quota = await aiData.useQuota(req.user.id, 'review', AI_LIMITS.review);
  if (!quota.allowed) throw new HttpError(429, 'AI_LIMIT', 'You reached today’s limit of AI reviews', { limit: AI_LIMITS.review });

  const lang = req.body?.lang === 'en' ? 'en' : 'ar';
  const task = findTask(submission.taskId);
  let review;
  try {
    const files = await submissions.filesOf(submission.id);
    const json = await ai.json({
      system: CODE_REVIEWER,
      prompt: reviewPrompt({ task, files, notes: submission.notes, lang }),
      schema: REVIEW_SCHEMA,
      effort: 'medium',
    });
    review = checkReview(json);
  } catch (err) {
    await aiData.refundQuota(req.user.id, 'review');
    console.error(`AI review failed: ${err.message}`);
    throw new HttpError(502, 'AI_ERROR', 'The AI review failed; try again in a moment');
  }
  const saved = await aiData.saveReview(submission.id, submission.updatedAt, { ...review, lang, model: ai.model });
  if (!saved) throw conflict('SUBMISSION_CHANGED', 'The task was sent again while it was being reviewed');
  res.json({ review: saved });
});

// ---- Supervisor replies the student hasn't opened yet ----

// Unseen supervisor replies, plus the earned badges so the app can celebrate
// a badge the moment it is earned (the app remembers which ones it has shown).
router.get('/me/notifications', async (req, res) => {
  const [unseen, badges] = await Promise.all([submissions.unseenFor(req.user.id), badgesFor(req.user.id)]);
  res.json({
    unseenReviews: unseen.length,
    items: unseen,
    badges: badges.filter((b) => b.earned).map(({ id, earnedAt }) => ({ id, earnedAt })),
  });
});

router.post('/me/notifications/seen', async (req, res) => {
  await submissions.markSeen(req.user.id);
  res.json({ unseenReviews: 0 });
});

// ---- Progress and plan ----

router.get('/me/progress', async (req, res) => {
  const [trackResult, levels, mine, planDone, attempts] = await Promise.all([
    results.latestTrackResult(req.user.id),
    results.latestLevelResults(req.user.id),
    submissions.forUser(req.user.id),
    planProgress.doneKeys(req.user.id),
    results.levelResultsFor(req.user.id),
  ]);

  const count = (status) => mine.filter((s) => s.status === status).length;

  res.json({
    user: req.user,
    trackResult: withReasons(trackResult),
    levelResults: levels,
    // Every level test attempt, oldest first, for the progress chart.
    levelHistory: attempts
      .map((r) => ({ track: r.track, percent: r.percent, level: r.level, createdAt: r.createdAt }))
      .reverse(),
    submissions: mine,
    plan: planSummary({ chosenTrack: req.user.chosenTrack, planDone }, levels, mine),
    summary: {
      submitted: mine.length,
      approved: count('approved'),
      pending: count('pending'),
      needsRevision: count('needs_revision'),
    },
    badges: await badgesFor(req.user.id, mine),
  });
});

// The plan the student follows: their chosen track (or ?track=) at the level
// of their latest test in it. When a step is missing, `needs` says which one
// ('track' or 'level'); that is a normal state for a new student, not an error.
async function currentPlan(req) {
  const track = req.query.track || req.user.chosenTrack;
  if (!track) return { needs: 'track' };
  assertTrack(track);

  const levelResult = await results.latestLevelResult(req.user.id, track);
  if (!levelResult) return { needs: 'level', track };

  const content = getTrackContent(track);
  const plan = content.plans[levelResult.level];
  const done = await planProgress.doneSteps(req.user.id, track, levelResult.level);
  return { track, levelResult, content, plan, done };
}

// Steps in the plan's own order.
const inPlanOrder = (plan, done) => plan.steps.map((s) => s.id).filter((id) => done.includes(id));

router.get('/me/plan', async (req, res) => {
  const current = await currentPlan(req);
  if (current.needs) return res.json({ needs: current.needs, track: current.track ? getTrack(current.track) : null });
  const { track, levelResult, content, plan, done } = current;
  const mine = await submissions.forUser(req.user.id, { track });
  const byTask = Object.fromEntries(mine.map((s) => [s.taskId, s]));

  res.json({
    track: getTrack(track),
    level: levelResult.level,
    levelResult,
    plan,
    done: inPlanOrder(plan, done),
    tasks: content.tasks.map((t) => ({ ...t, recommended: t.level === levelResult.level, submission: byTask[t.id] || null })),
    resources: content.resources,
  });
});

// The certificate for the current level: earned once every step of the plan
// is ticked and every task of the level is approved. Until then it says what
// is left. The code is signed with the server secret, so it can't be made up.
router.get('/me/certificate', async (req, res) => {
  const current = await currentPlan(req);
  if (current.needs) return res.json({ earned: false, needs: current.needs });
  const { track, levelResult, content, plan, done } = current;
  const mine = await submissions.forUser(req.user.id, { track });
  const { lastApproval, ...status } = certificateStatus({ plan, done, tasks: content.tasks, level: levelResult.level, submissions: mine });
  const base = { ...status, track: getTrack(track), level: levelResult.level };
  if (!status.earned) return res.json(base);

  const lastStep = await planProgress.lastDoneAt(req.user.id, track, levelResult.level);
  const completedAt = new Date(Math.max(new Date(lastStep || 0).getTime(), lastApproval?.getTime() || 0));
  const sign = createHmac('sha256', env.jwtSecret).update(`${req.user.id}:${track}:${levelResult.level}`).digest('hex');
  const code = `SKM-${track.slice(0, 2).toUpperCase()}-${String(req.user.id).padStart(4, '0')}-${sign.slice(0, 6).toUpperCase()}`;
  res.json({ ...base, name: req.user.name, completedAt, code });
});

// Ticks a plan step on or off. Saved on the account, so it follows the student
// to any device; each track and level keeps its own ticks.
router.put('/me/plan/steps/:stepId', async (req, res) => {
  const { done } = req.body || {};
  if (typeof done !== 'boolean') throw badRequest('VALIDATION', 'done must be true or false');
  const current = await currentPlan(req);
  if (current.needs === 'track') throw badRequest('NO_TRACK', 'Take the track quiz or choose a track first');
  if (current.needs === 'level') throw badRequest('NO_LEVEL', 'Take the level test for this track first');
  const { track, levelResult, plan } = current;
  if (!plan.steps.some((s) => s.id === req.params.stepId)) throw notFound('UNKNOWN_STEP', 'Unknown plan step');

  await planProgress.setStep(req.user.id, track, levelResult.level, req.params.stepId, done);
  const ticked = await planProgress.doneSteps(req.user.id, track, levelResult.level);
  res.json({ done: inPlanOrder(plan, ticked) });
});

export default router;
