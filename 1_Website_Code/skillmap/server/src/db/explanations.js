// "Explain your code": the questions the AI asked about the code of a
// submission, the student's answers, and how they were marked.
import { query, transaction } from './pool.js';

// What a good answer says (`expected`) is left out: it never leaves the server.
const toExplanation = (row) => ({
  id: row.id,
  attempt: row.attempt,
  lang: row.lang,
  askedAt: row.asked_at,
  answeredAt: row.answered_at,
  score: row.score,
  summary: row.summary,
  questions: row.questions,
});

/** The explanations of several submissions, as a Map from the submission's id. */
export async function explanationsOf(submissionIds) {
  const { rows } = await query(
    `SELECT e.*,
            (SELECT json_agg(json_build_object('file', q.file_name, 'line', q.first_line, 'code', q.code, 'question', q.question,
                                               'answer', q.answer, 'result', q.result, 'comment', q.comment) ORDER BY q.position)
             FROM explanation_questions q WHERE q.explanation_id = e.id) AS questions
     FROM code_explanations e WHERE e.submission_id = ANY($1)`,
    [submissionIds]
  );
  return new Map(rows.map((row) => [row.submission_id, toExplanation(row)]));
}

/**
 * Saves a set of questions, in place of the set that was marked before. A set
 * that still waits for answers stays. Returns false, without saving, if the
 * code changed meanwhile (`codeVersion` is the version the questions are about).
 */
export async function saveQuestions(submissionId, codeVersion, { lang, model, questions }) {
  return transaction(async (db) => {
    const { rows: submission } = await db.query('SELECT code_version FROM submissions WHERE id = $1 FOR UPDATE', [submissionId]);
    if (submission[0]?.code_version !== codeVersion) return false;
    const { rows: before } = await db.query('SELECT attempt, answered_at FROM code_explanations WHERE submission_id = $1', [submissionId]);
    if (before[0] && !before[0].answered_at) return true;
    await db.query('DELETE FROM code_explanations WHERE submission_id = $1', [submissionId]);
    const { rows } = await db.query('INSERT INTO code_explanations (submission_id, attempt, lang, model) VALUES ($1, $2, $3, $4) RETURNING id', [
      submissionId,
      (before[0]?.attempt ?? 0) + 1,
      lang,
      model,
    ]);
    await db.query(
      `INSERT INTO explanation_questions (explanation_id, position, file_name, first_line, code, question, expected)
       SELECT $1::int, * FROM unnest($2::int[], $3::text[], $4::int[], $5::text[], $6::text[], $7::text[])`,
      [
        rows[0].id,
        questions.map((_, i) => i + 1),
        questions.map((q) => q.file),
        questions.map((q) => q.line),
        questions.map((q) => q.code),
        questions.map((q) => q.question),
        questions.map((q) => q.expected),
      ]
    );
    return true;
  });
}

/** A set of questions as whoever marks it needs them, with what a good answer says. */
export async function questionsToMark(explanationId) {
  const { rows } = await query(
    `SELECT file_name AS file, first_line AS line, code, question, expected
     FROM explanation_questions WHERE explanation_id = $1 ORDER BY position`,
    [explanationId]
  );
  return rows;
}

/** Saves the answers with their marks, once. Returns false if the set was answered or replaced meanwhile. */
export async function saveMarks(explanationId, { answers, answeredAt, marks, score, summary }) {
  return transaction(async (db) => {
    const { rowCount } = await db.query(
      'UPDATE code_explanations SET answered_at = $2, score = $3, summary = $4 WHERE id = $1 AND answered_at IS NULL',
      [explanationId, answeredAt, score, summary]
    );
    if (!rowCount) return false;
    await db.query(
      `UPDATE explanation_questions AS q SET answer = a.answer, result = a.result, comment = a.comment
       FROM unnest($2::int[], $3::text[], $4::text[], $5::text[]) AS a (position, answer, result, comment)
       WHERE q.explanation_id = $1 AND q.position = a.position`,
      [explanationId, answers.map((_, i) => i + 1), answers, marks.map((m) => m.result), marks.map((m) => m.comment)]
    );
    return true;
  });
}
