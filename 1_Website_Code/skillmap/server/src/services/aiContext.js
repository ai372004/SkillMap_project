// What the assistant is told about the person it helps: their track, level,
// plan steps and tasks, read from their account in the language they use.
import { getTrack, getTrackContent } from '../content/index.js';
import * as results from '../db/results.js';
import * as submissions from '../db/submissions.js';
import * as planProgress from '../db/planProgress.js';

export async function studentSnapshot(user, lang = 'ar') {
  const snapshot = { name: user.name, role: user.role };
  const trackId = user.chosenTrack || user.recommendedTrack;
  if (user.role === 'admin' || !trackId) return snapshot;

  const track = getTrack(trackId);
  const content = getTrackContent(trackId);
  snapshot.track = { id: trackId, name: track.name[lang] };
  const level = await results.latestLevelResult(user.id, trackId);
  if (!level) return snapshot;

  snapshot.level = { level: level.level, percent: level.percent };
  const plan = content.plans[level.level];
  const [done, subs] = await Promise.all([planProgress.doneSteps(user.id, trackId, level.level), submissions.forUser(user.id, { track: trackId })]);
  snapshot.plan = {
    title: plan.title[lang],
    steps: plan.steps.map((s) => ({ title: s.title[lang], done: done.includes(s.id) })),
  };
  snapshot.tasks = content.tasks
    .filter((t) => t.level === level.level)
    .map((t) => {
      const sub = subs.find((s) => s.taskId === t.id);
      return { title: t.title[lang], status: sub?.status ?? null, feedback: sub?.feedback || '' };
    });
  return snapshot;
}
