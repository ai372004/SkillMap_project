// The plan steps each student ticked off (plan_progress).
import { query } from './pool.js';

/** Every ticked step of a student as "track:level:stepId" (the shape planSummary reads). */
export async function doneKeys(userId) {
  const { rows } = await query('SELECT track_id, level, step_id FROM plan_progress WHERE user_id = $1', [userId]);
  return rows.map((r) => `${r.track_id}:${r.level}:${r.step_id}`);
}

/** The ticked steps of a track in every level, as "level:stepId". */
export async function doneInTrack(userId, track) {
  const { rows } = await query('SELECT level, step_id FROM plan_progress WHERE user_id = $1 AND track_id = $2', [userId, track]);
  return rows.map((r) => `${r.level}:${r.step_id}`);
}

/** The ticked steps of one plan, as step ids. */
export async function doneSteps(userId, track, level) {
  const { rows } = await query('SELECT step_id FROM plan_progress WHERE user_id = $1 AND track_id = $2 AND level = $3', [
    userId,
    track,
    level,
  ]);
  return rows.map((r) => r.step_id);
}

/** When the student ticked the last step of a plan (null if none). */
export async function lastDoneAt(userId, track, level) {
  const { rows } = await query('SELECT max(done_at) AS at FROM plan_progress WHERE user_id = $1 AND track_id = $2 AND level = $3', [
    userId,
    track,
    level,
  ]);
  return rows[0].at;
}

/** Ticks a step (done = true) or removes the tick. Ticking twice changes nothing. */
export async function setStep(userId, track, level, stepId, done) {
  const params = [userId, track, level, stepId];
  if (done) {
    await query(
      'INSERT INTO plan_progress (user_id, track_id, level, step_id) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING',
      params
    );
  } else {
    await query('DELETE FROM plan_progress WHERE user_id = $1 AND track_id = $2 AND level = $3 AND step_id = $4', params);
  }
}
