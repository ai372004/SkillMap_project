// Scoring logic (owned by the Data team).
//
// 1) Track quiz: every option gives points to one or more tracks
//    (3 points to its main track, sometimes 1 point to a related one).
//    A track's match percentage = points it got / most points it could get.
//    The track with the highest percentage is recommended.
//
// 2) Level test: each track has a bank of questions (10 easy, 10 medium,
//    10 hard). Every attempt draws 5 of each difficulty (pickLevelTest), so a
//    retake gets different questions. Questions are weighted by difficulty
//    (easy = 1, medium = 2, hard = 3, so 15 questions = 30 points).
//    The weighted percentage decides the level.
import { TRACK_IDS, TRACK_QUIZ, getTrackContent } from '../content/index.js';

export const DIFFICULTY_WEIGHTS = { easy: 1, medium: 2, hard: 3 };

// A student needs at least `min` percent to reach a level.
export const LEVELS = [
  { id: 'beginner', min: 0, name: { ar: 'مبتدئ', en: 'Beginner' } },
  { id: 'intermediate', min: 50, name: { ar: 'متوسط', en: 'Intermediate' } },
  { id: 'advanced', min: 80, name: { ar: 'متقدم', en: 'Advanced' } },
];

// If the top two tracks are this close, we tell the student both fit.
export const CLOSE_MATCH_GAP = 10;

// Days a student waits before retaking a track's level test. The review after
// each attempt shows the right answers, so an immediate retake would only test memory.
export const LEVEL_RETAKE_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** When the next attempt opens after an attempt made at `lastAttemptAt` (null if none). */
export function levelRetakeAt(lastAttemptAt, days = LEVEL_RETAKE_DAYS) {
  if (!lastAttemptAt) return null;
  return new Date(new Date(lastAttemptAt).getTime() + days * DAY_MS);
}

export class ScoringError extends Error {
  constructor(message, details) {
    super(message);
    this.details = details;
  }
}

function findMissing(questions, answers) {
  return questions
    .filter((q) => !q.options.some((o) => o.id === answers?.[q.id]))
    .map((q) => q.id);
}

// Keeps only the answers to known questions (safe to store).
function cleanAnswers(questions, answers) {
  return Object.fromEntries(questions.map((q) => [q.id, answers[q.id]]));
}

// ---------- Drawing a level test from the bank ----------

export const QUESTIONS_PER_DIFFICULTY = 5;
const DIFFICULTIES = ['easy', 'medium', 'hard'];

// A small string hash (cyrb53) and a seeded generator (mulberry32). The same
// seed always gives the same questions, so a student who reloads the page in
// the middle of a test keeps the questions (and the answers saved for them).
function hashSeed(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  return h1 >>> 0;
}

function seededRandom(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The questions of one attempt: QUESTIONS_PER_DIFFICULTY of each difficulty,
 * easy first. `seed` decides which ones (the server builds it from the
 * student, the track and how many attempts they already made).
 */
export function pickLevelTest(trackId, seed = String(Math.random())) {
  const content = getTrackContent(trackId);
  if (!content) throw new ScoringError('Unknown track');
  const random = seededRandom(hashSeed(String(seed)));
  return DIFFICULTIES.flatMap((difficulty) => {
    const pool = content.levelTest.filter((q) => q.difficulty === difficulty);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, QUESTIONS_PER_DIFFICULTY);
  });
}

export function levelFromPercent(percent) {
  let result = LEVELS[0];
  for (const level of LEVELS) if (percent >= level.min) result = level;
  return result.id;
}

/**
 * The student's own answers that point most strongly to `track`, so the
 * result page can say why a track was suggested. Strongest first, then in
 * question order. Unknown or missing answers are skipped.
 */
export function explainTrack(answers, track, quiz = TRACK_QUIZ, limit = 3) {
  if (!answers || !track) return [];
  const picks = [];
  quiz.questions.forEach((question, order) => {
    const chosen = question.options.find((o) => o.id === answers[question.id]);
    const got = chosen?.points?.[track] || 0;
    if (got > 0) picks.push({ got, order, question, chosen });
  });
  picks.sort((a, b) => b.got - a.got || a.order - b.order);
  return picks.slice(0, limit).map(({ question, chosen }) => ({
    questionId: question.id,
    question: question.q,
    answer: chosen.text,
  }));
}

export function scoreTrackQuiz(answers, quiz = TRACK_QUIZ) {
  const missing = findMissing(quiz.questions, answers);
  if (missing.length) throw new ScoringError('Please answer every question', { missing });

  const totals = Object.fromEntries(TRACK_IDS.map((t) => [t, { raw: 0, max: 0, primaryPicks: 0 }]));

  for (const question of quiz.questions) {
    const chosen = question.options.find((o) => o.id === answers[question.id]);
    for (const track of TRACK_IDS) {
      const best = Math.max(...question.options.map((o) => o.points[track] || 0));
      const got = chosen.points[track] || 0;
      totals[track].max += best;
      totals[track].raw += got;
      if (got > 0 && got === best) totals[track].primaryPicks += 1;
    }
  }

  const scores = TRACK_IDS.map((track, order) => {
    const { raw, max, primaryPicks } = totals[track];
    return { track, raw, max, primaryPicks, percent: max ? Math.round((raw / max) * 100) : 0, order };
  });

  // Highest percentage first; ties go to more direct picks, then to raw points.
  scores.sort((a, b) => b.percent - a.percent || b.primaryPicks - a.primaryPicks || b.raw - a.raw || a.order - b.order);
  const ranked = scores.map(({ order, ...rest }) => rest);

  return {
    answers: cleanAnswers(quiz.questions, answers),
    scores: ranked,
    recommendedTrack: ranked[0].track,
    closeMatch: ranked.length > 1 && ranked[0].percent - ranked[1].percent < CLOSE_MATCH_GAP,
  };
}

/** Scores the answers to `questions` (the ones drawn for this attempt; the whole bank if omitted). */
export function scoreLevelTest(trackId, answers, questions) {
  const content = getTrackContent(trackId);
  if (!content) throw new ScoringError('Unknown track');
  questions ??= content.levelTest;
  const missing = findMissing(questions, answers);
  if (missing.length) throw new ScoringError('Please answer every question', { missing });

  let correctCount = 0;
  let weightedScore = 0;
  let maxScore = 0;
  const byDifficulty = {};

  const review = questions.map((q) => {
    const weight = DIFFICULTY_WEIGHTS[q.difficulty] || 1;
    const isCorrect = answers[q.id] === q.answer;
    maxScore += weight;
    byDifficulty[q.difficulty] ??= { correct: 0, total: 0 };
    byDifficulty[q.difficulty].total += 1;
    if (isCorrect) {
      correctCount += 1;
      weightedScore += weight;
      byDifficulty[q.difficulty].correct += 1;
    }
    return { id: q.id, chosen: answers[q.id], correct: q.answer, isCorrect, explain: q.explain };
  });

  const percent = Math.round((weightedScore / maxScore) * 100);

  return {
    answers: cleanAnswers(questions, answers),
    correctCount,
    total: questions.length,
    weightedScore,
    maxScore,
    percent,
    level: levelFromPercent(percent),
    byDifficulty,
    review,
  };
}
