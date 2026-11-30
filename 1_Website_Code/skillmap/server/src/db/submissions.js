// Task submissions. The track and level of a submission come from its task (a join).
import { query } from './pool.js';

const FROM = 'FROM submissions s JOIN tasks t ON t.id = s.task_id';
const WITH_USER = `${FROM} JOIN users u ON u.id = s.user_id`;

export function toSubmission(row) {
  const submission = {
    id: row.id,
    user: row.user_id,
    track: row.track_id,
    taskId: row.task_id,
    level: row.level,
    link: row.link,
    notes: row.notes,
    status: row.status,
    feedback: row.feedback,
    reviewedBy: row.reviewed_by,
    reviewedAt: row.reviewed_at,
    seenByStudent: row.seen_by_student,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  // For the supervisor's lists: who sent it.
  if ('user_name' in row) submission.user = { id: row.user_id, name: row.user_name, email: row.user_email };
  return submission;
}

/** A student's submissions, most recently changed first; `track` keeps one track only. */
export async function forUser(userId, { track } = {}) {
  const { rows } = await query(
    `SELECT s.*, t.track_id, t.level ${FROM}
     WHERE s.user_id = $1 AND ($2::text IS NULL OR t.track_id = $2)
     ORDER BY s.updated_at DESC, s.id DESC`,
    [userId, track ?? null]
  );
  return rows.map(toSubmission);
}

/**
 * Saves a submission. Resubmitting the same task updates it and sends it back
 * to "pending", clearing the previous review.
 */
export async function save(userId, taskId, { link, notes }) {
  const { rows } = await query(
    `WITH s AS (
       INSERT INTO submissions (user_id, task_id, link, notes) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, task_id) DO UPDATE
         SET link = EXCLUDED.link, notes = EXCLUDED.notes, status = 'pending', feedback = '',
             reviewed_by = NULL, reviewed_at = NULL, seen_by_student = TRUE
       RETURNING *
     )
     SELECT s.*, t.track_id, t.level FROM s JOIN tasks t ON t.id = s.task_id`,
    [userId, taskId, link, notes]
  );
  return toSubmission(rows[0]);
}

/** Supervisor replies the student hasn't opened yet. */
export async function unseenFor(userId) {
  const { rows } = await query(
    `SELECT s.id, s.task_id, t.track_id, s.status, s.reviewed_at ${FROM}
     WHERE s.user_id = $1 AND NOT s.seen_by_student
     ORDER BY s.reviewed_at DESC NULLS LAST`,
    [userId]
  );
  return rows.map((r) => ({ id: r.id, taskId: r.task_id, track: r.track_id, status: r.status, reviewedAt: r.reviewed_at }));
}

export async function markSeen(userId) {
  await query('UPDATE submissions SET seen_by_student = TRUE WHERE user_id = $1 AND NOT seen_by_student', [userId]);
}

/** One page of submissions for the supervisor, with the student's name and email. */
export async function list({ status, track, limit, offset }) {
  const where = `WHERE ($1::text IS NULL OR s.status = $1) AND ($2::text IS NULL OR t.track_id = $2)`;
  const params = [status ?? null, track ?? null];
  const [page, count] = await Promise.all([
    query(
      `SELECT s.*, t.track_id, t.level, u.name AS user_name, u.email AS user_email ${WITH_USER}
       ${where} ORDER BY s.updated_at DESC, s.id DESC LIMIT $3 OFFSET $4`,
      [...params, limit, offset]
    ),
    query(`SELECT count(*)::int AS total ${FROM} ${where}`, params),
  ]);
  return { submissions: page.rows.map(toSubmission), total: count.rows[0].total };
}

/** The supervisor's review: the student sees it as a new reply. */
export async function review(id, { status, feedback, reviewerId }) {
  const { rows } = await query(
    `WITH s AS (
       UPDATE submissions
       SET status = $2, feedback = $3, reviewed_by = $4, reviewed_at = now(), seen_by_student = FALSE
       WHERE id = $1
       RETURNING *
     )
     SELECT s.*, t.track_id, t.level, u.name AS user_name, u.email AS user_email
     FROM s JOIN tasks t ON t.id = s.task_id JOIN users u ON u.id = s.user_id`,
    [id, status, feedback, reviewerId]
  );
  return rows[0] ? toSubmission(rows[0]) : null;
}
