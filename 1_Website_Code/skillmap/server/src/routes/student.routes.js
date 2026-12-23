// Everything a logged-in student does: quizzes, tests, tasks and plans.
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as users from '../db/users.js';
import * as results from '../db/results.js';
import * as submissions from '../db/submissions.js';
import * as planProgress from '../db/planProgress.js';
import * as reports from '../db/reports.js';
import { findTask, getTrack, getTrackContent, isTrack, publicLevelTest, publicStep } from '../content/index.js';
import { explainTrack, scoreLevelTest, scoreTrackQuiz } from '../services/scoring.js';
import { nextLevelTest, prepareNextTest, submittedLevelTest } from '../services/levelTest.js';
import { getAi } from '../services/ai.js';
import { readCodeFiles } from '../services/codeFiles.js';
import { answerAboutCode, askAboutCode } from '../services/codeExplain.js';
import { reviewSubmission } from '../services/codeReview.js';
import { env } from '../config/env.js';
import { badRequest, notFound } from '../utils/httpError.js';
import { parseId } from '../utils/ids.js';
import { computeBadges } from '../services/badges.js';
import { certificateStatus, personalPlan, planSummary, topicScores, weakTopics, withinLevel } from '../services/plan.js';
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

// The questions, answers and explanations of the latest attempt (or of the one
// in ?attempt=), to go through again at any time, with the topics that need
// work and what became of the student's reports.
router.get('/me/level-results/:track/review', async (req, res) => {
  const { track } = req.params;
  assertTrack(track);
  const latest = await results.latestLevelResult(req.user.id, track);
  if (!latest) return res.json({ result: null, latest: true, review: [], topics: [], reports: {} });
  const id = Number(req.query.attempt);
  const chosen = Number.isInteger(id) && id !== latest.id ? await results.levelAttempt(req.user.id, track, id) : null;
  const result = chosen ?? latest;
  const [review, mine] = await Promise.all([results.attemptReview(result.id), reports.questionReportsOf(result.id)]);
  res.json({ result, latest: !chosen, review, topics: weakTopics(track, topicScores(review)), reports: mine });
});

// "This question is wrong": the supervisor looks at it (see moderation.routes.js).
router.post('/me/question-reports', async (req, res) => {
  const resultId = parseId(req.body?.resultId);
  const questionId = String(req.body?.questionId ?? '').slice(0, 20);
  const note = String(req.body?.note ?? '').trim().slice(0, 500);
  res.status(201).json({ report: await reports.addQuestionReport(req.user.id, { resultId, questionId, note }) });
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

// A submission is a link (to GitHub, Figma, a live site...), code files, or both.
router.post('/tasks/:taskId/submissions', async (req, res) => {
  const task = findTask(req.params.taskId);
  if (!task) throw notFound('UNKNOWN_TASK', 'Unknown task');

  const link = String(req.body?.link || '').trim();
  const notes = String(req.body?.notes || '').trim().slice(0, 1000);
  // Without `files` the code sent before stays; [] removes it.
  const files = req.body?.files == null ? undefined : readCodeFiles(req.body.files);
  const sent = files ? files.length : (await submissions.findForTask(req.user.id, task.id))?.codeSource === 'upload';
  if ((link || !sent) && (!isHttpUrl(link) || link.length > 500)) {
    throw badRequest('INVALID_LINK', 'Please add a valid link that starts with http or https');
  }

  const submission = await submissions.save(req.user.id, task.id, { link, notes, files });
  res.status(201).json({ submission });
});

async function ownSubmission(req) {
  const submission = await submissions.findForUser(parseId(req.params.id), req.user.id);
  if (!submission) throw notFound('UNKNOWN_SUBMISSION', 'Submission not found');
  return submission;
}

const langOf = (req) => (req.body?.lang === 'en' ? 'en' : 'ar');

// The AI reads the submitted code (the files, or a linked GitHub repository)
// and gives a score and notes in seconds. See services/codeReview.js.
router.post('/submissions/:id/ai-review', async (req, res) => {
  const reviewed = await reviewSubmission(await ownSubmission(req), langOf(req));
  res.json({ review: reviewed.review, submission: reviewed });
});

// "Explain your code": three questions about the student's own code, then the
// answers. See services/codeExplain.js.
router.post('/submissions/:id/explain', async (req, res) => {
  res.json({ submission: await askAboutCode(await ownSubmission(req), langOf(req)) });
});

router.post('/submissions/:id/explain/answers', async (req, res) => {
  const { explanationId, answers } = req.body ?? {};
  res.json({ submission: await answerAboutCode(await ownSubmission(req), explanationId, answers) });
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

// The student's ticks in a track: `done` holds the step ids of their level, in
// the plan's own order; `reviewDone` the steps of lower levels, as "level:id".
async function ticksOf(userId, track, level) {
  const ticked = await planProgress.doneInTrack(userId, track);
  return {
    done: getTrackContent(track).plans[level].steps.map((s) => s.id).filter((id) => ticked.includes(`${level}:${id}`)),
    reviewDone: ticked.filter((key) => !key.startsWith(`${level}:`)),
  };
}

// The plan in the order that suits the student: the topics they got wrong in
// the level test come first, and `review` holds the ones from lower levels.
router.get('/me/plan', async (req, res) => {
  const current = await currentPlan(req);
  if (current.needs) return res.json({ needs: current.needs, track: current.track ? getTrack(current.track) : null });
  const { track, levelResult, content, plan } = current;
  const { level } = levelResult;
  const [mine, topics, ticks] = await Promise.all([
    submissions.forUser(req.user.id, { track }),
    results.topicScores(levelResult.id),
    ticksOf(req.user.id, track, level),
  ]);
  const byTask = Object.fromEntries(mine.map((s) => [s.taskId, s]));
  const { steps, review } = personalPlan(track, level, topics);

  res.json({
    track: getTrack(track),
    level,
    levelResult,
    plan: { ...plan, steps: steps.map(publicStep) },
    review: review.map(publicStep),
    ...ticks,
    tasks: content.tasks.map((t) => ({ ...t, recommended: t.level === level, submission: byTask[t.id] || null })),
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

// Ticks a plan step on or off. A step is ticked by answering its check
// question: the answer is checked here, and a wrong one is only reported (the
// right one is never sent), so the student goes back to the lessons and tries
// again. `level` names a lower level when the step comes from the review part.
// Saved on the account, so it follows the student to any device; each track
// and level keeps its own ticks.
router.put('/me/plan/steps/:stepId', async (req, res) => {
  const { done, answer } = req.body || {};
  if (typeof done !== 'boolean') throw badRequest('VALIDATION', 'done must be true or false');
  const current = await currentPlan(req);
  if (current.needs === 'track') throw badRequest('NO_TRACK', 'Take the track quiz or choose a track first');
  if (current.needs === 'level') throw badRequest('NO_LEVEL', 'Take the level test for this track first');
  const { track, levelResult, content } = current;
  const level = String(req.body.level ?? levelResult.level);
  const step = withinLevel(level, levelResult.level) && content.plans[level].steps.find((s) => s.id === req.params.stepId);
  if (!step) throw notFound('UNKNOWN_STEP', 'Unknown plan step');

  const ticks = () => ticksOf(req.user.id, track, levelResult.level);
  const ticked = (await planProgress.doneSteps(req.user.id, track, level)).includes(step.id);
  if (done && !ticked && step.check) {
    if (!answer) throw badRequest('CHECK_NEEDED', 'Answer the check question to finish this step');
    if (answer !== step.check.answer) {
      return res.json({ correct: false, check: publicStep(step).check, ...(await ticks()) });
    }
  }
  await planProgress.setStep(req.user.id, track, level, step.id, done);
  res.json({ correct: true, explain: done ? (step.check?.explain ?? null) : null, ...(await ticks()) });
});

export default router;
