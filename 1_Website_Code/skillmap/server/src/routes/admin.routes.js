// Admin dashboard: statistics, students, and reviewing task submissions.
import { Router } from 'express';
import { randomInt } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import * as users from '../db/users.js';
import * as results from '../db/results.js';
import * as submissions from '../db/submissions.js';
import * as planProgress from '../db/planProgress.js';
import * as certificates from '../db/certificates.js';
import * as admin from '../db/admin.js';
import * as community from '../db/community.js';
import * as aiData from '../db/ai.js';
import { getAi } from '../services/ai.js';
import { costOf } from '../ai/anthropic.js';
import { TRACK_IDS, TRACKS, isTrack } from '../content/index.js';
import { computeBadges } from '../services/badges.js';
import { awardCertificate } from '../services/certificates.js';
import { hardestTopics, planSummary, weakTopics } from '../services/plan.js';
import { toCsv } from '../utils/csv.js';
import { parseId } from '../utils/ids.js';
import { pageInfo, paging } from '../utils/paging.js';
import { readText } from '../utils/text.js';
import { badRequest, notFound } from '../utils/httpError.js';

const SUBMISSION_STATUSES = ['pending', 'approved', 'needs_revision'];

const router = Router();
router.use(requireAuth, requireAdmin);

const zeroByTrack = () => Object.fromEntries(TRACK_IDS.map((t) => [t, 0]));

router.get('/stats', async (_req, res) => {
  const [s, communityStats, aiStats, calls] = await Promise.all([
    admin.overview(),
    community.stats(),
    aiData.stats(),
    aiData.callStats(),
  ]);

  const levelsByTrack = Object.fromEntries(TRACK_IDS.map((t) => [t, { beginner: 0, intermediate: 0, advanced: 0 }]));
  for (const row of s.levels) if (levelsByTrack[row.track]) levelsByTrack[row.track][row.level] = row.n;

  const byStatus = Object.fromEntries(SUBMISSION_STATUSES.map((st) => [st, s.statuses[st] || 0]));

  res.json({
    students: s.students.registered,
    newThisWeek: s.students.new_this_week,
    trackQuizzes: s.trackQuizzes,
    levelTests: s.levelTests,
    recommended: { ...zeroByTrack(), ...s.recommended },
    chosen: { ...zeroByTrack(), ...s.chosen },
    levelsByTrack,
    hardTopics: hardestTopics(s.topics),
    submissions: { total: Object.values(byStatus).reduce((a, b) => a + b, 0), ...byStatus },
    funnel: {
      registered: s.students.registered,
      trackQuiz: s.students.track_quiz,
      levelTest: s.students.level_test,
      submitted: s.students.submitted,
      approved: s.students.approved,
      certified: s.students.certified,
    },
    quiet: s.students.quiet,
    resetRequests: s.students.reset_requests,
    community: communityStats,
    // `calls`: the last 30 days of requests, with the approximate cost in dollars.
    ai: { enabled: !!getAi(), ...aiStats, calls: calls.map((c) => ({ ...c, cost: costOf(c.model, c.inputTokens, c.outputTokens) })) },
  });
});

router.get('/students', async (req, res) => {
  const pg = paging(req.query);
  const { students, total } = await admin.students({
    search: readText(req.query.search),
    track: isTrack(req.query.track) ? req.query.track : null,
    quiet: req.query.quiet === '1',
    resetRequested: req.query.reset === '1',
    limit: pg.limit,
    offset: pg.offset,
  });
  res.json({ students, ...pageInfo(pg, total) });
});

router.get('/students/:id', async (req, res) => {
  const id = parseId(req.params.id);
  const student = await users.findById(id);
  if (!student) throw notFound('UNKNOWN_STUDENT', 'Student not found');

  const [trackResults, levelResults, subs, planDone, held] = await Promise.all([
    results.trackResultsFor(id),
    results.levelResultsFor(id),
    submissions.forUser(id),
    planProgress.doneKeys(id),
    certificates.forUser(id),
  ]);
  const latestByTrack = {};
  for (const r of levelResults) latestByTrack[r.track] ??= r;
  const current = latestByTrack[student.chosenTrack];

  res.json({
    student,
    trackResults,
    levelResults,
    submissions: subs,
    certificates: held,
    plan: planSummary({ chosenTrack: student.chosenTrack, planDone }, latestByTrack, subs),
    // What they got wrong in their latest level test, to talk about with them.
    weakTopics: current ? weakTopics(current.track, await results.topicScores(current.id)) : [],
  });
});

router.get('/submissions', async (req, res) => {
  const pg = paging(req.query);
  const { submissions: list, total } = await submissions.list({
    status: SUBMISSION_STATUSES.includes(req.query.status) ? req.query.status : null,
    track: isTrack(req.query.track) ? req.query.track : null,
    limit: pg.limit,
    offset: pg.offset,
  });
  res.json({ submissions: list, ...pageInfo(pg, total) });
});

// The code files a student sent with a task, to read next to the AI review.
router.get('/submissions/:id/files', async (req, res) => {
  res.json({ files: await submissions.filesOf(parseId(req.params.id)) });
});

router.patch('/submissions/:id', async (req, res) => {
  const id = parseId(req.params.id);
  const status = req.body?.status;
  const feedback = readText(req.body?.feedback).slice(0, 1000);
  if (!SUBMISSION_STATUSES.includes(status)) throw badRequest('INVALID_STATUS', 'Invalid status');

  const submission = await submissions.review(id, { status, feedback, reviewerId: req.user.id });
  if (!submission) throw notFound('UNKNOWN_SUBMISSION', 'Submission not found');
  // It may be the last approval a certificate needed.
  if (status === 'approved') await awardCertificate(submission.user.id, submission.track, submission.level);
  res.json({ submission });
});

// Reset a student's password when they forget it (there is no email service).
// Returns a one-time temporary password; the student is asked to change it after logging in.
const TEMP_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
function temporaryPassword(length = 10) {
  return Array.from({ length }, () => TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)]).join('');
}

router.post('/students/:id/reset-password', async (req, res) => {
  const id = parseId(req.params.id);
  const password = temporaryPassword();
  const student = await users.setPassword(id, await bcrypt.hash(password, 10), { mustChange: true, onlyStudent: true });
  if (!student) throw notFound('UNKNOWN_STUDENT', 'Student not found');
  res.json({ temporaryPassword: password, student });
});

// Lets a student take a track's level test again before the 7 days are over.
router.post('/students/:id/level-tests/:track/reopen', async (req, res) => {
  const id = parseId(req.params.id);
  const { track } = req.params;
  if (!isTrack(track)) throw notFound('UNKNOWN_TRACK', 'Unknown track');
  const student = await users.findById(id);
  if (student?.role !== 'student') throw notFound('UNKNOWN_STUDENT', 'Student not found');
  const open = await results.reopenLevelTest(id, track, req.user.id);
  if (!open) throw notFound('NO_ATTEMPT', 'The student has not taken this test yet');
  res.json({ open });
});

// All students and their results as a CSV file that opens in Excel (Arabic or English headers).
const EXPORT_LABELS = {
  ar: {
    name: 'الاسم', email: 'البريد الإلكتروني', university: 'الجامعة', academicYear: 'السنة الدراسية', joined: 'تاريخ التسجيل', lastSeen: 'آخر نشاط',
    recommended: 'المسار المقترح', chosen: 'المسار المختار', level: 'المستوى في مساره', percent: 'نسبة اختبار المستوى',
    levelIn: (t) => `المستوى في ${t}`, submitted: 'مهام مسلّمة', approved: 'مهام معتمدة', pending: 'قيد المراجعة',
    needsRevision: 'تحتاج تعديلًا', badges: 'الشارات', levels: { beginner: 'مبتدئ', intermediate: 'متوسط', advanced: 'متقدم' },
  },
  en: {
    name: 'Name', email: 'Email', university: 'University', academicYear: 'Academic year', joined: 'Joined', lastSeen: 'Last active',
    recommended: 'Recommended track', chosen: 'Chosen track', level: 'Level in chosen track', percent: 'Level test %',
    levelIn: (t) => `Level in ${t}`, submitted: 'Tasks submitted', approved: 'Tasks approved', pending: 'Pending review',
    needsRevision: 'Needs revision', badges: 'Badges', levels: { beginner: 'Beginner', intermediate: 'Intermediate', advanced: 'Advanced' },
  },
};

router.get('/export.csv', async (req, res) => {
  const lang = req.query.lang === 'en' ? 'en' : 'ar';
  const L = EXPORT_LABELS[lang];
  const trackName = (id) => (id ? TRACKS.find((t) => t.id === id)?.short[lang] || id : '');

  const data = await admin.exportData();
  const of = (list, id) => list.filter((x) => x.user === id);

  const header = [L.name, L.email, L.university, L.academicYear, L.joined, L.lastSeen, L.recommended, L.chosen, L.level, L.percent,
    ...TRACK_IDS.map((t) => L.levelIn(trackName(t))), L.submitted, L.approved, L.pending, L.needsRevision, L.badges];

  const rows = data.students.map((s) => {
    const mine = of(data.levels, s.id);
    const current = mine.find((r) => r.track === s.chosenTrack);
    const subs = of(data.submissions, s.id);
    const first = data.firsts.find((f) => f.user === s.id) || {};
    const count = (st) => subs.filter((x) => x.status === st).length;
    const earned = computeBadges({
      trackResults: first.trackQuiz ? [{ createdAt: first.trackQuiz }] : [],
      levelResults: first.levelTest ? [{ createdAt: first.levelTest }] : [],
      submissions: subs,
    }).filter((b) => b.earned).length;
    return [
      s.name, s.email, s.university || '', s.academicYear || '', s.createdAt.toISOString().slice(0, 10),
      s.lastSeenAt ? s.lastSeenAt.toISOString().slice(0, 10) : '',
      trackName(s.recommendedTrack), trackName(s.chosenTrack),
      current ? L.levels[current.level] : '', current ? current.percent : '',
      ...TRACK_IDS.map((t) => { const r = mine.find((x) => x.track === t); return r ? `${L.levels[r.level]} (${r.percent}%)` : ''; }),
      subs.length, count('approved'), count('pending'), count('needs_revision'), `${earned}/4`,
    ];
  });

  const date = new Date().toISOString().slice(0, 10);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="skillmap-students-${date}.csv"`);
  res.send(toCsv([header, ...rows]));
});

export default router;
