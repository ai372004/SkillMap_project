// Data of the AI features: the questions written for a level test attempt,
// the AI reviews of task code, and how many AI requests each person made today.
import { query, transaction } from './pool.js';

const both = (row, name) => ({ ar: row[`${name}_ar`], en: row[`${name}_en`] });

// ---------- Level test questions ----------

/**
 * The questions written for a student's next attempt in a track, in the shape
 * of the question bank (with the right answers: never send them as they are).
 * Empty when none were written yet.
 */
export async function draftQuestions(userId, track, attemptNo) {
  const { rows } = await query(
    `SELECT * FROM ai_questions
     WHERE user_id = $1 AND track_id = $2 AND attempt_no = $3 AND result_id IS NULL
     ORDER BY position`,
    [userId, track, attemptNo]
  );
  if (!rows.length) return [];
  const options = await query('SELECT * FROM ai_question_options WHERE question_id = ANY($1) ORDER BY question_id, position', [
    rows.map((r) => r.id),
  ]);
  return rows.map((row) => ({
    id: row.id,
    difficulty: row.difficulty,
    topic: row.topic_step ? { level: row.topic_level, step: row.topic_step } : null,
    q: both(row, 'text'),
    options: options.rows.filter((o) => o.question_id === row.id).map((o) => ({ id: o.option_key, text: both(o, 'text') })),
    answer: row.correct_option,
    explain: both(row, 'explain'),
  }));
}

/**
 * Saves the questions written for an attempt. If another request saved some
 * first, those are kept and returned instead, so a student never gets two
 * different tests for one attempt.
 */
export async function saveDraft(userId, track, attemptNo, questions) {
  const saved = await transaction(async (db) => {
    await db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const { rowCount } = await db.query(
      'SELECT 1 FROM ai_questions WHERE user_id = $1 AND track_id = $2 AND attempt_no = $3 AND result_id IS NULL LIMIT 1',
      [userId, track, attemptNo]
    );
    if (rowCount) return false;
    for (const [i, q] of questions.entries()) {
      const { rows } = await db.query(
        `INSERT INTO ai_questions (user_id, track_id, attempt_no, position, difficulty, text_ar, text_en, correct_option,
                                   explain_ar, explain_en, topic_level, topic_step)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
        [userId, track, attemptNo, i + 1, q.difficulty, q.q.ar, q.q.en, q.answer, q.explain.ar, q.explain.en, q.topic?.level, q.topic?.step]
      );
      await db.query(
        `INSERT INTO ai_question_options (question_id, option_key, position, text_ar, text_en)
         SELECT $1, * FROM unnest($2::text[], $3::int[], $4::text[], $5::text[])`,
        [rows[0].id, q.options.map((o) => o.id), q.options.map((_, j) => j + 1), q.options.map((o) => o.text.ar), q.options.map((o) => o.text.en)]
      );
    }
    return true;
  });
  if (saved) await countUse(userId, 'questions');
  return draftQuestions(userId, track, attemptNo);
}

/** The questions (in English) the AI already wrote for a student in a track, oldest first. */
export async function seenQuestions(userId, track, limit = 60) {
  const { rows } = await query(
    `SELECT text_en FROM (
       SELECT text_en, created_at, id FROM ai_questions WHERE user_id = $1 AND track_id = $2
       ORDER BY created_at DESC, id DESC LIMIT $3
     ) recent ORDER BY created_at, id`,
    [userId, track, limit]
  );
  return rows.map((r) => r.text_en);
}

// ---------- Daily usage ----------

/**
 * Counts one more request of `kind` for today, unless the person already
 * reached `limit`. Returns { allowed, used }.
 */
export async function useQuota(userId, kind, limit) {
  const { rows } = await query(
    `INSERT INTO ai_usage (user_id, kind, count) VALUES ($1, $2, 1)
     ON CONFLICT (user_id, day, kind) DO UPDATE SET count = ai_usage.count + 1
     WHERE ai_usage.count < $3
     RETURNING count`,
    [userId, kind, limit]
  );
  if (rows.length) return { allowed: true, used: rows[0].count };
  return { allowed: false, used: await usedToday(userId, kind) };
}

/** Gives a request back when the AI failed, so a failure doesn't use up the day. */
export async function refundQuota(userId, kind) {
  await query('UPDATE ai_usage SET count = count - 1 WHERE user_id = $1 AND day = CURRENT_DATE AND kind = $2 AND count > 0', [
    userId,
    kind,
  ]);
}

/** Counts a request that has no daily limit (for the statistics). */
export async function countUse(userId, kind) {
  await query(
    `INSERT INTO ai_usage (user_id, kind, count) VALUES ($1, $2, 1)
     ON CONFLICT (user_id, day, kind) DO UPDATE SET count = ai_usage.count + 1`,
    [userId, kind]
  );
}

export async function usedToday(userId, kind) {
  const { rows } = await query('SELECT count FROM ai_usage WHERE user_id = $1 AND day = CURRENT_DATE AND kind = $2', [userId, kind]);
  return rows[0]?.count ?? 0;
}

// ---------- Code reviews ----------

export function toReview(row) {
  return {
    submissionId: row.submission_id,
    score: row.score,
    verdict: row.verdict,
    lang: row.lang,
    summary: row.summary,
    notes: row.notes,
    model: row.model,
    createdAt: row.created_at,
  };
}

export async function getReview(submissionId) {
  const { rows } = await query('SELECT * FROM code_reviews WHERE submission_id = $1', [submissionId]);
  return rows[0] ? toReview(rows[0]) : null;
}

/**
 * Saves a review, only if the code did not change while the AI was reading it
 * (`codeVersion` is the version that was reviewed). Returns the saved review,
 * or null if the code changed.
 */
export async function saveReview(submissionId, codeVersion, review) {
  const { rows } = await query(
    `INSERT INTO code_reviews (submission_id, score, verdict, lang, summary, notes, model)
     SELECT $1, $3, $4, $5, $6, $7, $8
     WHERE EXISTS (SELECT 1 FROM submissions WHERE id = $1 AND code_version = $2)
     ON CONFLICT (submission_id) DO UPDATE
       SET score = EXCLUDED.score, verdict = EXCLUDED.verdict, lang = EXCLUDED.lang, summary = EXCLUDED.summary,
           notes = EXCLUDED.notes, model = EXCLUDED.model, created_at = now()
     RETURNING *`,
    [submissionId, codeVersion, review.score, review.verdict, review.lang, review.summary, JSON.stringify(review.notes), review.model]
  );
  return rows[0] ? toReview(rows[0]) : null;
}

// ---------- Requests to the AI ----------

/** Records one finished request: how long it took, its size, and whether it worked. */
export async function logCall({ kind, model, ok, ms, inputTokens, outputTokens }) {
  await query('INSERT INTO ai_calls (kind, model, ok, ms, input_tokens, output_tokens) VALUES ($1, $2, $3, $4, $5, $6)', [
    kind,
    model,
    ok,
    ms,
    inputTokens,
    outputTokens,
  ]);
}

/** The last 30 days of requests, by kind and model. */
export async function callStats() {
  const { rows } = await query(
    `SELECT kind, model, count(*)::int AS calls, count(*) FILTER (WHERE NOT ok)::int AS failed,
            COALESCE(round(avg(ms) FILTER (WHERE ok)), 0)::int AS ms,
            sum(input_tokens)::float8 AS input_tokens, sum(output_tokens)::float8 AS output_tokens
     FROM ai_calls WHERE created_at >= now() - interval '30 days'
     GROUP BY kind, model ORDER BY kind, model`
  );
  return rows.map((r) => ({
    kind: r.kind,
    model: r.model,
    calls: r.calls,
    failed: r.failed,
    ms: r.ms,
    inputTokens: r.input_tokens,
    outputTokens: r.output_tokens,
  }));
}

/** Numbers for the supervisor's dashboard. */
export async function stats() {
  const { rows } = await query(
    `SELECT (SELECT COALESCE(sum(count), 0) FROM ai_usage WHERE kind = 'chat' AND day = CURRENT_DATE)::int AS chats_today,
            (SELECT COALESCE(sum(count), 0) FROM ai_usage WHERE kind = 'chat')::int AS chats,
            (SELECT count(*) FROM code_reviews)::int AS reviews,
            (SELECT round(avg(score)) FROM code_reviews)::int AS average_score,
            (SELECT count(score) FROM code_explanations)::int AS explanations,
            (SELECT round(avg(score)) FROM code_explanations)::int AS average_understanding,
            (SELECT count(*) FROM level_results WHERE source = 'ai')::int AS ai_tests`
  );
  const r = rows[0];
  return {
    chatsToday: r.chats_today,
    chats: r.chats,
    reviews: r.reviews,
    averageScore: r.average_score,
    explanations: r.explanations,
    averageUnderstanding: r.average_understanding,
    aiTests: r.ai_tests,
  };
}
