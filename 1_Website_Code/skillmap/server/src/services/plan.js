// The student's plan: the order that suits their level test, where they stand
// in it (for their dashboard and the supervisor) and when it is finished.
import { getTrackContent, planSteps } from '../content/index.js';
import { LEVELS } from './scoring.js';

const levelIndex = (level) => LEVELS.findIndex((l) => l.id === level);

/** Whether a student at `level` also works on `other`: their own level or one below it. */
export const withinLevel = (other, level) => levelIndex(other) >= 0 && levelIndex(other) <= levelIndex(level);

/**
 * How a level test attempt went in each topic, where a topic is a plan step:
 * [{ level, step, wrong, total }]. `review` is the attempt's questions with
 * { topic, isCorrect, voided }; the ones without a topic are left out, and so
 * are the ones a supervisor took out of the score.
 */
export function topicScores(review) {
  const scores = new Map();
  for (const { topic, isCorrect, voided } of review) {
    if (!topic || voided) continue;
    const key = `${topic.level}:${topic.step}`;
    const score = scores.get(key) || { ...topic, wrong: 0, total: 0 };
    score.total += 1;
    if (!isCorrect) score.wrong += 1;
    scores.set(key, score);
  }
  return [...scores.values()];
}

/**
 * The topics a student got wrong, in the order of the levels and their plans:
 * [{ level, step, title, wrong, total }].
 * @param {string} track
 * @param {Array<{level, step, wrong, total}>} topics   see topicScores
 */
export function weakTopics(track, topics) {
  return planSteps(track)
    .map(({ level, step }) => {
      const score = topics.find((t) => t.level === level && t.step === step.id);
      return score?.wrong ? { level, step: step.id, title: step.title, wrong: score.wrong, total: score.total } : null;
    })
    .filter(Boolean);
}

const HARD_TOPIC_MIN_ANSWERS = 3; // fewer answers say nothing about the group

/**
 * The topics most students get wrong in the level tests, hardest first, for the
 * supervisor: [{ track, level, step, title, wrong, total }].
 * @param {Array<{track, level, step, wrong, total}>} scores   all attempts together
 */
export function hardestTopics(scores, limit = 6) {
  return scores
    .filter((s) => s.wrong > 0 && s.total >= HARD_TOPIC_MIN_ANSWERS)
    .sort((a, b) => b.wrong / b.total - a.wrong / a.total || b.total - a.total)
    .flatMap((s) => {
      const known = planSteps(s.track).find(({ level, step }) => level === s.level && step.id === s.step);
      return known ? [{ ...s, title: known.step.title }] : [];
    })
    .slice(0, limit);
}

/**
 * The plan as this student should follow it. The steps they got questions
 * wrong about come first and the rest after them, both in the plan's own order
 * because a step often builds on the one before it. `review` holds the steps of
 * lower levels they still made mistakes in. Every step has `test`: how its
 * questions went in the level test, or null when it had none.
 */
export function personalPlan(track, level, topics) {
  const steps = planSteps(track).map(({ level: of, step }) => {
    const score = topics.find((t) => t.level === of && t.step === step.id);
    return { ...step, level: of, test: score ? { wrong: score.wrong, total: score.total } : null };
  });
  const weak = (step) => step.test?.wrong > 0;
  const own = steps.filter((s) => s.level === level);
  return {
    steps: [...own.filter(weak), ...own.filter((s) => !weak(s))],
    review: steps.filter((s) => s.level !== level && withinLevel(s.level, level) && weak(s)),
  };
}

// How many of the next steps the assistant gets the lesson links of.
const NEXT_STEPS = 2;

/** The plan and the weak topics as the assistant reads them, in one language. */
export function planSnapshot({ track, level, topics, done, lang }) {
  const { steps } = personalPlan(track, level, topics);
  const next = steps.filter((s) => !done.includes(s.id)).slice(0, NEXT_STEPS);
  return {
    plan: {
      title: getTrackContent(track).plans[level].title[lang],
      steps: steps.map((s) => ({
        title: s.title[lang],
        done: done.includes(s.id),
        lessons: next.includes(s) ? (s.lessons || []).map(({ title, url }) => ({ title, url })) : [],
      })),
    },
    weakTopics: weakTopics(track, topics).map((t) => ({ title: t.title[lang], wrong: t.wrong, total: t.total })),
  };
}

/**
 * Where a student stands in the plan for their chosen track, in a few numbers.
 * @param {object} user                      needs chosenTrack and planDone
 * @param {Record<string, {level}>} levels   latest level result per track
 * @param {Array<{taskId, track, status}>} submissions
 * @returns {null | {stepsDone, stepsTotal, tasksTotal, tasksApproved, nextTask}}
 *   null until the student has a track and a level in it. `nextTask` is the
 *   task that needs them next: one sent back for changes comes first.
 */
export function planSummary(user, levels, submissions) {
  const track = user.chosenTrack;
  const level = track && levels[track]?.level;
  if (!level) return null;
  const content = getTrackContent(track);
  const steps = content.plans[level].steps;
  const prefix = `${track}:${level}:`;
  const ticked = new Set((user.planDone || []).filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length)));
  const byTask = Object.fromEntries(submissions.filter((s) => s.track === track).map((s) => [s.taskId, s]));
  const levelTasks = content.tasks.filter((t) => t.level === level);
  const next =
    levelTasks.find((t) => byTask[t.id]?.status === 'needs_revision') || levelTasks.find((t) => !byTask[t.id]);
  return {
    stepsDone: steps.filter((st) => ticked.has(st.id)).length,
    stepsTotal: steps.length,
    tasksTotal: levelTasks.length,
    tasksApproved: levelTasks.filter((t) => byTask[t.id]?.status === 'approved').length,
    nextTask: next ? { id: next.id, title: next.title, status: byTask[next.id]?.status || null } : null,
  };
}

/**
 * Whether the student earned the certificate for their current level: every
 * step of the plan ticked and every task of the level approved.
 * @param {{steps: Array<{id}>}} plan          the plan of the current level
 * @param {string[]} done                       ticked step ids
 * @param {Array<{id, level}>} tasks            the track's tasks
 * @param {string} level                        the current level
 * @param {Array<{taskId, status, reviewedAt}>} submissions   the student's, in this track
 */
export function certificateStatus({ plan, done, tasks, level, submissions }) {
  const ticked = new Set(done);
  const levelTasks = tasks.filter((t) => t.level === level);
  const approved = submissions.filter((s) => s.status === 'approved' && levelTasks.some((t) => t.id === s.taskId));
  const progress = {
    stepsDone: plan.steps.filter((st) => ticked.has(st.id)).length,
    stepsTotal: plan.steps.length,
    tasksApproved: approved.length,
    tasksTotal: levelTasks.length,
  };
  const earned = progress.stepsDone === progress.stepsTotal && progress.tasksApproved === progress.tasksTotal;
  const lastApproval = approved.map((s) => new Date(s.reviewedAt || 0).getTime()).reduce((a, b) => Math.max(a, b), 0);
  return { earned, ...progress, lastApproval: lastApproval ? new Date(lastApproval) : null };
}
