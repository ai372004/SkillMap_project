// Reports: a student says a test question is wrong, or a member reports a
// post or comment. The supervisor decides on both.
import { query, transaction } from './pool.js';
import { notify } from './notifications.js';
import { voidAnswer } from './results.js';
import { HttpError } from '../utils/httpError.js';

const both = (row, name) => ({ ar: row[`${name}_ar`], en: row[`${name}_en`] });

// ---------- Wrong questions ----------

/** Reports one question of the student's own attempt. */
export async function addQuestionReport(userId, { resultId, questionId, note }) {
  const { rows } = await query(
    `SELECT r.source,
            EXISTS (SELECT 1 FROM level_result_answers WHERE result_id = r.id AND question_id = $3) AS in_bank,
            EXISTS (SELECT 1 FROM ai_questions WHERE result_id = r.id AND id = $3) AS in_ai
     FROM level_results r WHERE r.id = $1 AND r.user_id = $2`,
    [resultId, userId, questionId]
  );
  const found = rows[0];
  if (!found || (!found.in_bank && !found.in_ai)) throw new HttpError(404, 'UNKNOWN_QUESTION', 'Question not found in this attempt');
  const column = found.in_ai ? 'ai_question_id' : 'bank_question_id';
  const saved = await query(
    `INSERT INTO question_reports (user_id, result_id, ${column}, note) VALUES ($1, $2, $3, $4)
     ON CONFLICT DO NOTHING RETURNING id, status`,
    [userId, resultId, questionId, note]
  );
  if (!saved.rows.length) throw new HttpError(409, 'ALREADY_REPORTED', 'You already reported this question');
  return { id: saved.rows[0].id, questionId, status: 'open', reply: '' };
}

/** The reports of one attempt, by question: { questionId: { status, reply } }. */
export async function questionReportsOf(resultId) {
  const { rows } = await query(
    'SELECT COALESCE(ai_question_id, bank_question_id) AS question_id, status, reply FROM question_reports WHERE result_id = $1',
    [resultId]
  );
  return Object.fromEntries(rows.map((r) => [r.question_id, { status: r.status, reply: r.reply }]));
}

// A question with its options and right answer, from whichever table it lives in.
const QUESTION_COLUMNS = (q, options) => `
  ${q}.id AS question_id, ${q}.track_id, ${q}.difficulty, ${q}.text_ar, ${q}.text_en, ${q}.correct_option, ${q}.explain_ar, ${q}.explain_en,
  (SELECT json_agg(json_build_object('id', o.option_key, 'text', json_build_object('ar', o.text_ar, 'en', o.text_en)) ORDER BY o.position)
   FROM ${options} o WHERE o.question_id = ${q}.id) AS options`;

const toQuestion = (r) => ({
  id: r.question_id,
  track: r.track_id,
  difficulty: r.difficulty,
  q: both(r, 'text'),
  options: r.options || [],
  answer: r.correct_option,
  explain: both(r, 'explain'),
});

/** One page of question reports with the question, the student and their answer. */
export async function listQuestionReports({ status = 'open', limit, offset }) {
  const [page, count] = await Promise.all([
    query(
      `SELECT x.* FROM (
         SELECT r.id, r.note, r.status, r.reply, r.created_at, 'bank' AS source, u.name AS student, a.option_key AS chosen,
                ${QUESTION_COLUMNS('q', 'level_options')}
         FROM question_reports r JOIN users u ON u.id = r.user_id JOIN level_questions q ON q.id = r.bank_question_id
         JOIN level_result_answers a ON a.result_id = r.result_id AND a.question_id = q.id
         WHERE r.status = $1
         UNION ALL
         SELECT r.id, r.note, r.status, r.reply, r.created_at, 'ai', u.name, q.chosen_option,
                ${QUESTION_COLUMNS('q', 'ai_question_options')}
         FROM question_reports r JOIN users u ON u.id = r.user_id JOIN ai_questions q ON q.id = r.ai_question_id
         WHERE r.status = $1
       ) x ORDER BY x.created_at DESC, x.id DESC LIMIT $2 OFFSET $3`,
      [status, limit, offset]
    ),
    query('SELECT count(*)::int AS n FROM question_reports WHERE status = $1', [status]),
  ]);
  return {
    reports: page.rows.map((r) => ({
      id: r.id,
      note: r.note,
      status: r.status,
      reply: r.reply,
      student: r.student,
      source: r.source,
      chosen: r.chosen,
      question: toQuestion(r),
      createdAt: r.created_at,
    })),
    total: count.rows[0].n,
  };
}

/**
 * The supervisor's decision. An accepted report takes the question out of
 * the student's score (which can only go up), and the student is told either way.
 */
export async function decideQuestionReport(id, { accepted, reply, reviewerId }) {
  return transaction(async (db) => {
    const { rows } = await db.query('SELECT * FROM question_reports WHERE id = $1 FOR UPDATE', [id]);
    const report = rows[0];
    if (!report) throw new HttpError(404, 'UNKNOWN_REPORT', 'Report not found');
    if (report.status !== 'open') throw new HttpError(409, 'ALREADY_REVIEWED', 'This report was already reviewed');
    const status = accepted ? 'accepted' : 'rejected';
    await db.query('UPDATE question_reports SET status = $2, reply = $3, reviewed_by = $4, reviewed_at = now() WHERE id = $1', [
      id,
      status,
      reply,
      reviewerId,
    ]);
    const change = accepted ? await voidAnswer(db, report.result_id, report.ai_question_id ?? report.bank_question_id) : null;
    await notify(db, { userId: report.user_id, actorId: reviewerId, kind: `report_${status}`, reportId: id });
    return { id, status, reply, change };
  });
}

/** Questions the AI wrote, newest first, for the supervisor to read through. */
export async function listAiQuestions({ track = null, limit, offset }) {
  const [page, count] = await Promise.all([
    query(
      `SELECT ${QUESTION_COLUMNS('q', 'ai_question_options')}, q.chosen_option, q.is_correct, q.voided, q.created_at
       FROM ai_questions q WHERE q.result_id IS NOT NULL AND ($1::text IS NULL OR q.track_id = $1)
       ORDER BY q.created_at DESC, q.result_id DESC, q.position LIMIT $2 OFFSET $3`,
      [track, limit, offset]
    ),
    query('SELECT count(*)::int AS n FROM ai_questions WHERE result_id IS NOT NULL AND ($1::text IS NULL OR track_id = $1)', [track]),
  ]);
  return {
    questions: page.rows.map((r) => ({ ...toQuestion(r), chosen: r.chosen_option, isCorrect: r.is_correct, voided: r.voided, createdAt: r.created_at })),
    total: count.rows[0].n,
  };
}

// ---------- Community content ----------

/**
 * Reports a post, or one of its comments. A person has one report for each;
 * reporting again replaces it and opens it again, because the content may have
 * changed since the supervisor looked at it.
 */
export async function addContentReport(userId, { postId, commentId = null, reason, note }) {
  const same = commentId ? '(user_id, comment_id) WHERE comment_id IS NOT NULL' : '(user_id, post_id) WHERE comment_id IS NULL';
  await query(
    `INSERT INTO content_reports (user_id, post_id, comment_id, reason, note) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT ${same} DO UPDATE
       SET reason = EXCLUDED.reason, note = EXCLUDED.note, status = 'open', reviewed_by = NULL, reviewed_at = NULL, created_at = now()`,
    [userId, postId, commentId, reason, note]
  );
}

/** Reported posts and comments still waiting, each with all its reports. */
export async function listContentReports({ limit, offset }) {
  const [page, count] = await Promise.all([
    query(
      `SELECT r.post_id, r.comment_id, p.title, COALESCE(c.body, p.body) AS body, u.name AS author,
              count(*)::int AS n, max(r.created_at) AS newest,
              json_agg(json_build_object('reason', r.reason, 'note', r.note) ORDER BY r.created_at) AS reports
       FROM content_reports r JOIN posts p ON p.id = r.post_id LEFT JOIN comments c ON c.id = r.comment_id
       JOIN users u ON u.id = COALESCE(c.user_id, p.user_id)
       WHERE r.status = 'open'
       GROUP BY r.post_id, r.comment_id, p.title, c.body, p.body, u.name
       ORDER BY n DESC, newest DESC LIMIT $1 OFFSET $2`,
      [limit, offset]
    ),
    query("SELECT count(DISTINCT (post_id, comment_id))::int AS n FROM content_reports WHERE status = 'open'"),
  ]);
  return {
    items: page.rows.map((r) => ({
      postId: r.post_id,
      commentId: r.comment_id,
      title: r.title,
      body: r.body.slice(0, 600),
      author: r.author,
      count: r.n,
      reports: r.reports,
      newest: r.newest,
    })),
    total: count.rows[0].n,
  };
}

/** The supervisor looked and the content is fine: its open reports are closed. */
export async function keepContent({ postId, commentId = null, reviewerId }) {
  await query(
    `UPDATE content_reports SET status = 'kept', reviewed_by = $3, reviewed_at = now()
     WHERE post_id = $1 AND comment_id IS NOT DISTINCT FROM $2::int AND status = 'open'`,
    [postId, commentId, reviewerId]
  );
}

/** How many reports of each kind are waiting. */
export async function openCounts() {
  const { rows } = await query(
    `SELECT (SELECT count(*) FROM question_reports WHERE status = 'open')::int AS questions,
            (SELECT count(DISTINCT (post_id, comment_id)) FROM content_reports WHERE status = 'open')::int AS content`
  );
  return rows[0];
}
