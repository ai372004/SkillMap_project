// Where a student stands in the plan for their chosen track, shared by the
// student dashboard and the supervisor's student details.
import { getTrackContent } from '../content/index.js';

/**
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
