// Track quiz attempts (track_results) and level test attempts (level_results),
// with their answers and scores.
import { query, transaction } from './pool.js';
import { notify } from './notifications.js';
import { setRecommendedTrack } from './users.js';
import { DIFFICULTY_WEIGHTS, levelFromPercent, levelRetakeAt } from '../services/scoring.js';
import { HttpError } from '../utils/httpError.js';

// ---------- Track quiz ----------

const toScore = (row) => ({
  track: row.track_id,
  raw: row.raw_points,
  max: row.max_points,
  percent: row.percent,
  primaryPicks: row.primary_picks,
});

function toTrackResult(row, scores, answers) {
  const result = {
    id: row.id,
    user: row.user_id,
    scores,
    recommendedTrack: row.recommended_track,
    closeMatch: row.close_match,
    createdAt: row.created_at,
  };
  if (answers) result.answers = answers;
  return result;
}

async function scoresFor(ids) {
  const { rows } = await query('SELECT * FROM track_result_scores WHERE result_id = ANY($1) ORDER BY result_id, rank', [ids]);
  const byResult = new Map(ids.map((id) => [id, []]));
  for (const row of rows) byResult.get(row.result_id).push(toScore(row));
  return byResult;
}

/**
 * Saves a scored track quiz attempt (see scoreTrackQuiz) in one transaction:
 * the attempt, its 15 answers, its score for each track, and the suggestion on
 * the student's account. Returns the attempt and the updated user.
 */
export async function saveTrackResult(userId, result) {
  return transaction(async (db) => {
    const {
      rows: [row],
    } = await db.query(
      'INSERT INTO track_results (user_id, recommended_track, close_match) VALUES ($1, $2, $3) RETURNING *',
      [userId, result.recommendedTrack, result.closeMatch]
    );
    const answers = Object.entries(result.answers);
    await db.query(
      `INSERT INTO track_result_answers (result_id, question_id, option_key)
       SELECT $1::int, question_id, option_key FROM unnest($2::text[], $3::text[]) AS a (question_id, option_key)`,
      [row.id, answers.map(([q]) => q), answers.map(([, option]) => option)]
    );
    const s = result.scores;
    await db.query(
      `INSERT INTO track_result_scores (result_id, track_id, rank, raw_points, max_points, percent, primary_picks)
       SELECT $1::int, * FROM unnest($2::text[], $3::int[], $4::int[], $5::int[], $6::int[], $7::int[])`,
      [
        row.id,
        s.map((x) => x.track),
        s.map((_, i) => i + 1),
        s.map((x) => x.raw),
        s.map((x) => x.max),
        s.map((x) => x.percent),
        s.map((x) => x.primaryPicks),
      ]
    );
    const user = await setRecommendedTrack(db, userId, result.recommendedTrack);
    return { trackResult: toTrackResult(row, s, result.answers), user };
  });
}

/** The student's latest track quiz attempt, with the answers (to explain the suggestion). */
export async function latestTrackResult(userId) {
  const {
    rows: [row],
  } = await query('SELECT * FROM track_results WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1', [userId]);
  if (!row) return null;
  const [scores, answers] = await Promise.all([
    scoresFor([row.id]),
    query('SELECT question_id, option_key FROM track_result_answers WHERE result_id = $1', [row.id]),
  ]);
  return toTrackResult(
    row,
    scores.get(row.id),
    Object.fromEntries(answers.rows.map((a) => [a.question_id, a.option_key]))
  );
}

/** Every track quiz attempt of a student, newest first (without the answers). */
export async function trackResultsFor(userId) {
  const { rows } = await query('SELECT * FROM track_results WHERE user_id = $1 ORDER BY created_at DESC, id DESC', [userId]);
  const scores = await scoresFor(rows.map((r) => r.id));
  return rows.map((row) => toTrackResult(row, scores.get(row.id)));
}

// ---------- Level test ----------

const DIFFICULTY_ORDER = "CASE difficulty WHEN 'easy' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END";

// When the student may take the test again after this attempt, or null when a
// supervisor opened it: then there is nothing to wait for.
const retakeAfter = (row) => (row.reopened_at ? null : levelRetakeAt(row.created_at));

function toLevelResult(row, byDifficulty) {
  return {
    id: row.id,
    user: row.user_id,
    track: row.track_id,
    correctCount: row.correct_count,
    total: row.total,
    weightedScore: row.weighted_score,
    maxScore: row.max_score,
    percent: row.percent,
    level: row.level,
    byDifficulty,
    // 'ai' when the AI wrote this attempt's questions, 'bank' for the question bank.
    source: row.source,
    createdAt: row.created_at,
    // When the student may take this track's test again.
    retakeAt: retakeAfter(row),
  };
}

// Right answers out of all, per difficulty, worked out from the stored answers
// (the view level_test_answers: bank questions and AI questions together).
async function byDifficultyFor(ids) {
  const { rows } = await query(
    `SELECT result_id, difficulty,
            count(*) FILTER (WHERE is_correct)::int AS correct,
            count(*)::int AS total
     FROM level_test_answers WHERE result_id = ANY($1)
     GROUP BY result_id, difficulty
     ORDER BY result_id, ${DIFFICULTY_ORDER}`,
    [ids]
  );
  const byResult = new Map(ids.map((id) => [id, {}]));
  for (const row of rows) byResult.get(row.result_id)[row.difficulty] = { correct: row.correct, total: row.total };
  return byResult;
}

async function withDifficulty(rows) {
  const counts = await byDifficultyFor(rows.map((r) => r.id));
  return rows.map((row) => toLevelResult(row, counts.get(row.id)));
}

async function lastLevelAttempt(db, userId, track) {
  const { rows } = await db.query('SELECT * FROM latest_level_results WHERE user_id = $1 AND track_id = $2', [userId, track]);
  return rows[0] ?? null;
}

/**
 * A level test can be retaken only LEVEL_RETAKE_DAYS after the last attempt,
 * because the review after each attempt shows the right answers. A supervisor
 * can open it earlier (reopenLevelTest).
 */
export async function assertCanTakeLevelTest(userId, track, db = { query }) {
  const last = await lastLevelAttempt(db, userId, track);
  const retakeAt = last && retakeAfter(last);
  if (retakeAt && retakeAt > new Date()) {
    throw new HttpError(429, 'RETAKE_TOO_SOON', 'You can retake this level test later', { retakeAt });
  }
}

/**
 * A supervisor lets a student take a track's level test again now. It counts
 * for one attempt: after it, the usual wait starts again. Returns whether the
 * test is open now: false if the student has no attempt in this track.
 */
export async function reopenLevelTest(userId, track, actorId) {
  return transaction(async (db) => {
    await db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    const last = await lastLevelAttempt(db, userId, track);
    if (!last) return false;
    const retakeAt = retakeAfter(last);
    if (retakeAt && retakeAt > new Date()) {
      await db.query('UPDATE level_results SET reopened_at = now() WHERE id = $1', [last.id]);
      await notify(db, { userId, actorId, kind: 'test_open', text: track });
    }
    return true;
  });
}

/**
 * Saves a scored level test attempt (see scoreLevelTest) with each answer.
 * The student's row is locked first, so two quick submits can't both pass the
 * retake check. `source` says where the questions came from: for 'ai' the
 * answers are kept on the AI's questions themselves.
 */
export async function saveLevelResult(userId, track, result, questions, source = 'bank') {
  return transaction(async (db) => {
    await db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
    await assertCanTakeLevelTest(userId, track, db);
    const {
      rows: [row],
    } = await db.query(
      `INSERT INTO level_results (user_id, track_id, correct_count, total, weighted_score, max_score, percent, level, source)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [userId, track, result.correctCount, result.total, result.weightedScore, result.maxScore, result.percent, result.level, source]
    );
    const difficulty = Object.fromEntries(questions.map((q) => [q.id, q.difficulty]));
    const review = result.review;
    if (source === 'ai') {
      await db.query(
        `UPDATE ai_questions AS q SET result_id = $1, chosen_option = a.option_key, is_correct = a.is_correct
         FROM unnest($2::text[], $3::text[], $4::boolean[]) AS a (question_id, option_key, is_correct)
         WHERE q.id = a.question_id AND q.user_id = $5`,
        [row.id, review.map((r) => r.id), review.map((r) => r.chosen), review.map((r) => r.isCorrect), userId]
      );
    } else {
      await db.query(
        `INSERT INTO level_result_answers (result_id, question_id, option_key, difficulty, is_correct)
         SELECT $1::int, * FROM unnest($2::text[], $3::text[], $4::text[], $5::boolean[])`,
        [
          row.id,
          review.map((r) => r.id),
          review.map((r) => r.chosen),
          review.map((r) => difficulty[r.id]),
          review.map((r) => r.isCorrect),
        ]
      );
    }
    // Questions written for this attempt but never used (the bank was used
    // instead) are no longer needed.
    await db.query('DELETE FROM ai_questions WHERE user_id = $1 AND track_id = $2 AND result_id IS NULL', [userId, track]);
    return toLevelResult(row, result.byDifficulty);
  });
}

/** The latest attempt in each track, as { trackId: result }. */
export async function latestLevelResults(userId) {
  const { rows } = await query('SELECT * FROM latest_level_results WHERE user_id = $1', [userId]);
  const results = await withDifficulty(rows);
  return Object.fromEntries(results.map((r) => [r.track, r]));
}

export async function latestLevelResult(userId, track) {
  const { rows } = await query('SELECT * FROM latest_level_results WHERE user_id = $1 AND track_id = $2', [userId, track]);
  return rows.length ? (await withDifficulty(rows))[0] : null;
}

/** One attempt of a student in a track, or null. */
export async function levelAttempt(userId, track, id) {
  const { rows } = await query('SELECT * FROM level_results WHERE id = $1 AND user_id = $2 AND track_id = $3', [id, userId, track]);
  return rows.length ? (await withDifficulty(rows))[0] : null;
}

/** How an attempt went in each topic: [{ level, step, wrong, total }] (see topicScores in services/plan.js). */
export async function topicScores(resultId) {
  const { rows } = await query(
    `SELECT topic_level AS level, topic_step AS step,
            count(*) FILTER (WHERE NOT is_correct)::int AS wrong,
            count(*)::int AS total
     FROM level_test_answers WHERE result_id = $1 AND topic_step IS NOT NULL
     GROUP BY topic_level, topic_step`,
    [resultId]
  );
  return rows;
}

const both = (row, name) => ({ ar: row[`${name}_ar`], en: row[`${name}_en`] });

/**
 * The questions of a finished attempt with the student's answers, the right
 * ones and the explanations, so the review can be opened again later.
 */
export async function attemptReview(resultId) {
  const columns = (q, options) => `q.difficulty, q.topic_level, q.topic_step, ${q}.text_ar, ${q}.text_en, ${q}.correct_option, ${q}.explain_ar, ${q}.explain_en,
    (SELECT json_agg(json_build_object('id', o.option_key, 'text', json_build_object('ar', o.text_ar, 'en', o.text_en)) ORDER BY o.position)
     FROM ${options} o WHERE o.question_id = q.id) AS options`;
  const { rows } = await query(
    `SELECT * FROM (
       SELECT q.id, a.option_key AS chosen, a.is_correct, a.voided, q.position, ${columns('q', 'level_options')}
       FROM level_result_answers a JOIN level_questions q ON q.id = a.question_id WHERE a.result_id = $1
       UNION ALL
       SELECT q.id, q.chosen_option, q.is_correct, q.voided, q.position, ${columns('q', 'ai_question_options')}
       FROM ai_questions q WHERE q.result_id = $1
     ) answers ORDER BY ${DIFFICULTY_ORDER}, position`,
    [resultId]
  );
  return rows.map((r) => ({
    id: r.id,
    difficulty: r.difficulty,
    // The plan step the question belongs to, or null.
    topic: r.topic_step ? { level: r.topic_level, step: r.topic_step } : null,
    q: both(r, 'text'),
    options: r.options || [],
    chosen: r.chosen,
    correct: r.correct_option,
    isCorrect: r.is_correct,
    // The bank's right answer was corrected after this attempt was scored.
    changed: r.is_correct !== (r.chosen === r.correct_option),
    voided: r.voided,
    explain: both(r, 'explain'),
  }));
}

/**
 * Takes a wrong question out of an attempt's score and works the level out
 * again. Only an answer marked wrong is taken out, so the score never drops.
 * Returns { before, after } (percent and level), or null if nothing changed.
 */
export async function voidAnswer(db, resultId, questionId) {
  // Locked first, so two decisions about the same attempt are worked out one after the other.
  const { rows: old } = await db.query('SELECT percent, level FROM level_results WHERE id = $1 FOR UPDATE', [resultId]);
  const wrong = 'result_id = $1 AND NOT is_correct AND NOT voided';
  const inBank = await db.query(`UPDATE level_result_answers SET voided = TRUE WHERE ${wrong} AND question_id = $2`, [resultId, questionId]);
  const byAi = await db.query(`UPDATE ai_questions SET voided = TRUE WHERE ${wrong} AND id = $2`, [resultId, questionId]);
  if (!inBank.rowCount && !byAi.rowCount) return null;

  const { rows } = await db.query('SELECT difficulty, is_correct FROM level_test_answers WHERE result_id = $1', [resultId]);
  const points = (list) => list.reduce((sum, a) => sum + DIFFICULTY_WEIGHTS[a.difficulty], 0);
  const right = rows.filter((a) => a.is_correct);
  const max = points(rows);
  const percent = max ? Math.round((points(right) / max) * 100) : 0;
  const level = levelFromPercent(percent);
  await db.query(
    `UPDATE level_results SET correct_count = $2, total = $3, weighted_score = $4, max_score = $5, percent = $6, level = $7 WHERE id = $1`,
    [resultId, right.length, rows.length, points(right), max, percent, level]
  );
  return { before: old[0], after: { percent, level } };
}

/** How many level test attempts a student made in a track (picks the next attempt's questions). */
export async function levelAttemptCount(userId, track) {
  const { rows } = await query('SELECT count(*)::int AS n FROM level_results WHERE user_id = $1 AND track_id = $2', [userId, track]);
  return rows[0].n;
}

/** Every level test attempt of a student, newest first. */
export async function levelResultsFor(userId) {
  const { rows } = await query('SELECT * FROM level_results WHERE user_id = $1 ORDER BY created_at DESC, id DESC', [userId]);
  return withDifficulty(rows);
}

/** When the student first finished each kind of test (for the badges). */
export async function firstAttempts(userId) {
  const { rows } = await query(
    `SELECT (SELECT min(created_at) FROM track_results WHERE user_id = $1) AS track_quiz,
            (SELECT min(created_at) FROM level_results WHERE user_id = $1) AS level_test`,
    [userId]
  );
  return { trackQuiz: rows[0].track_quiz, levelTest: rows[0].level_test };
}
