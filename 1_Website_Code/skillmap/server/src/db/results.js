// Track quiz attempts (track_results) and level test attempts (level_results),
// with their answers and scores.
import { query, transaction } from './pool.js';
import { setRecommendedTrack } from './users.js';
import { levelRetakeAt } from '../services/scoring.js';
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
    retakeAt: levelRetakeAt(row.created_at),
  };
}

// Right answers out of all, per difficulty, worked out from the stored answers
// (bank questions in level_result_answers, AI questions in ai_questions).
async function byDifficultyFor(ids) {
  const { rows } = await query(
    `SELECT result_id, difficulty,
            count(*) FILTER (WHERE is_correct)::int AS correct,
            count(*)::int AS total
     FROM (
       SELECT result_id, difficulty, is_correct FROM level_result_answers WHERE result_id = ANY($1)
       UNION ALL
       SELECT result_id, difficulty, is_correct FROM ai_questions WHERE result_id = ANY($1)
     ) answers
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

async function lastLevelAttemptAt(db, userId, track) {
  const { rows } = await db.query('SELECT max(created_at) AS at FROM level_results WHERE user_id = $1 AND track_id = $2', [
    userId,
    track,
  ]);
  return rows[0].at;
}

/**
 * A level test can be retaken only LEVEL_RETAKE_DAYS after the last attempt,
 * because the review after each attempt shows the right answers.
 */
export async function assertCanTakeLevelTest(userId, track, db = { query }) {
  const retakeAt = levelRetakeAt(await lastLevelAttemptAt(db, userId, track));
  if (retakeAt && retakeAt > new Date()) {
    throw new HttpError(429, 'RETAKE_TOO_SOON', 'You can retake this level test later', { retakeAt });
  }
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
