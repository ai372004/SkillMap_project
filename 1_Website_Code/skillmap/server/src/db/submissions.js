// Task submissions. The track and level of a submission come from its task (a join).
// Each one can carry code files, the AI's review of them (see db/ai.js) and the
// student's explanation of them (see db/explanations.js).
import { query, transaction } from './pool.js';
import { toReview } from './ai.js';
import { withdraw } from './certificates.js';
import { explanationsOf } from './explanations.js';
import { forgetSubmitted, notify, notifySupervisors } from './notifications.js';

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
    codeSource: row.code_source,
    codeVersion: row.code_version,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if ('title_ar' in row) submission.title = { ar: row.title_ar, en: row.title_en };
  // For the supervisor's lists: who sent it.
  if ('user_name' in row) submission.user = { id: row.user_id, name: row.user_name, email: row.user_email };
  return submission;
}

// Adds the names and sizes of the code files, the AI review and the student's
// explanation to a list of submissions (three queries for the whole list).
async function withCode(list) {
  if (!list.length) return list;
  const ids = list.map((s) => s.id);
  const [files, reviews, explanationOf] = await Promise.all([
    query(
      `SELECT submission_id, file_name, length(content)::int AS size FROM submission_files
       WHERE submission_id = ANY($1) ORDER BY submission_id, position`,
      [ids]
    ),
    query('SELECT * FROM code_reviews WHERE submission_id = ANY($1)', [ids]),
    explanationsOf(ids),
  ]);
  const reviewOf = new Map(reviews.rows.map((r) => [r.submission_id, toReview(r)]));
  return list.map((s) => ({
    ...s,
    files: files.rows.filter((f) => f.submission_id === s.id).map((f) => ({ name: f.file_name, size: f.size })),
    review: reviewOf.get(s.id) ?? null,
    explanation: explanationOf.get(s.id) ?? null,
  }));
}

/** A student's submissions with their tasks' titles, most recently changed first; `track` keeps one track only. */
export async function forUser(userId, { track } = {}) {
  const { rows } = await query(
    `SELECT s.*, t.track_id, t.level, t.title_ar, t.title_en ${FROM}
     WHERE s.user_id = $1 AND ($2::text IS NULL OR t.track_id = $2)
     ORDER BY s.updated_at DESC, s.id DESC`,
    [userId, track ?? null]
  );
  return withCode(rows.map(toSubmission));
}

/** The approved tasks of one level, for its certificate. */
export async function approvedTasks(userId, track, level) {
  const { rows } = await query(
    `SELECT s.task_id, s.reviewed_at ${FROM} WHERE s.user_id = $1 AND t.track_id = $2 AND t.level = $3 AND s.status = 'approved'`,
    [userId, track, level]
  );
  return rows.map((r) => ({ taskId: r.task_id, status: 'approved', reviewedAt: r.reviewed_at }));
}

/** One submission of a student, or null if it is not theirs. */
export async function findForUser(id, userId) {
  const { rows } = await query(`SELECT s.*, t.track_id, t.level ${FROM} WHERE s.id = $1 AND s.user_id = $2`, [id, userId]);
  return rows[0] ? (await withCode([toSubmission(rows[0])]))[0] : null;
}

/** The code files of a submission, with their contents. */
export async function filesOf(id) {
  const { rows } = await query('SELECT file_name, content FROM submission_files WHERE submission_id = $1 ORDER BY position', [id]);
  return rows.map((r) => ({ name: r.file_name, content: r.content }));
}

// Replaces the code of a submission. The AI review and the explanation were
// about the old code, so they go too, and the version goes up.
async function replaceCode(db, id, files, source) {
  await db.query('DELETE FROM submission_files WHERE submission_id = $1', [id]);
  await db.query('DELETE FROM code_reviews WHERE submission_id = $1', [id]);
  await db.query('DELETE FROM code_explanations WHERE submission_id = $1', [id]);
  await db.query('UPDATE submissions SET code_source = $2, code_version = code_version + 1 WHERE id = $1', [id, files.length ? source : null]);
  if (files.length) {
    await db.query(
      `INSERT INTO submission_files (submission_id, position, file_name, content)
       SELECT $1::int, * FROM unnest($2::int[], $3::text[], $4::text[])`,
      [id, files.map((_, i) => i + 1), files.map((f) => f.name), files.map((f) => f.content)]
    );
  }
}

/** The student's submission for a task, or null. */
export async function findForTask(userId, taskId) {
  const { rows } = await query('SELECT id FROM submissions WHERE user_id = $1 AND task_id = $2', [userId, taskId]);
  return rows[0] ? findForUser(rows[0].id, userId) : null;
}

/**
 * Saves a submission. Resubmitting the same task updates it and sends it back
 * to "pending" without the previous reply. `files` replaces the code ([] removes
 * it); without `files` the uploaded code and its AI review stay as they are.
 * Code read from GitHub is always read again, because the repository moves on.
 */
export async function save(userId, taskId, { link, notes, files }) {
  const id = await transaction(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO submissions (user_id, task_id, link, notes) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, task_id) DO UPDATE
         SET link = EXCLUDED.link, notes = EXCLUDED.notes, status = 'pending', feedback = '',
             reviewed_by = NULL, reviewed_at = NULL, seen_by_student = TRUE
       RETURNING id, code_source`,
      [userId, taskId, link, notes]
    );
    if (files) await replaceCode(db, rows[0].id, files, 'upload');
    else if (rows[0].code_source === 'github') await replaceCode(db, rows[0].id, [], null);
    await notifySupervisors(db, { actorId: userId, submissionId: rows[0].id });
    return rows[0].id;
  });
  return findForUser(id, userId);
}

/**
 * Keeps the code read from the submission's GitHub link, unless the student
 * sent something else meanwhile. Returns whether it was kept.
 */
export async function saveGithubCode(id, codeVersion, files) {
  return transaction(async (db) => {
    const { rows } = await db.query('SELECT code_version FROM submissions WHERE id = $1 FOR UPDATE', [id]);
    if (rows[0]?.code_version !== codeVersion) return false;
    await replaceCode(db, id, files, 'github');
    return true;
  });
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
  return { submissions: await withCode(page.rows.map(toSubmission)), total: count.rows[0].total };
}

/** The supervisor's review: the student sees it as a new reply. */
export async function review(id, { status, feedback, reviewerId }) {
  const row = await transaction(async (db) => {
    const { rows } = await db.query(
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
    if (!rows[0]) return null;
    const { user_id: userId, track_id: track, level } = rows[0];
    await notify(db, { userId, actorId: reviewerId, kind: 'task_review', submissionId: id });
    await forgetSubmitted(db, id);
    if (status !== 'approved') await withdraw(db, { userId, track, level });
    return rows[0];
  });
  return row ? (await withCode([toSubmission(row)]))[0] : null;
}
