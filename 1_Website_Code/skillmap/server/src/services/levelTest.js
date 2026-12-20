// Which questions a student's next level test attempt uses.
// With the AI on, the AI writes a new test for every attempt. It is saved
// before the student sees it, so a reload shows the same questions and the
// answers are checked on the server. With the AI off, or if writing fails,
// the attempt draws 15 questions from the question bank as before.
import { env } from '../config/env.js';
import { getTrack, getTrackContent } from '../content/index.js';
import * as results from '../db/results.js';
import * as aiData from '../db/ai.js';
import { writeLevelTest } from '../ai/levelTest.js';
import { pickLevelTest } from './scoring.js';
import { getAi } from './ai.js';
import { conflict } from '../utils/httpError.js';

// How long the test page waits for the AI before using the bank.
const WAIT_MS = 100_000;

// One writing job per attempt, shared by everyone waiting for it.
const writing = new Map();

// The student, the track and the attempt decide which bank questions are drawn,
// so a reload keeps them; the secret keeps the choice from being guessed.
function bankTest(userId, track, attemptNo) {
  return pickLevelTest(track, `${env.jwtSecret}:${userId}:${track}:${attemptNo - 1}`);
}

const nextAttemptNo = async (userId, track) => (await results.levelAttemptCount(userId, track)) + 1;

/**
 * Starts the AI writing the questions of an attempt (or joins the job already
 * running). Resolves with the saved questions, or null when the AI is off.
 */
export function prepareAiTest(userId, track, attemptNo) {
  const ai = getAi();
  if (!ai) return Promise.resolve(null);
  const key = `${userId}:${track}:${attemptNo}`;
  if (!writing.has(key)) {
    const job = (async () => {
      const ready = await aiData.draftQuestions(userId, track, attemptNo);
      if (ready.length) return ready;
      const seen = await aiData.seenQuestions(userId, track);
      const questions = await writeLevelTest(ai, { track: getTrack(track), content: getTrackContent(track), seen });
      return aiData.saveDraft(userId, track, attemptNo, questions);
    })().finally(() => writing.delete(key));
    writing.set(key, job);
  }
  return writing.get(key);
}

/** Starts writing the next attempt in the background (the result page calls it early). */
export async function prepareNextTest(userId, track) {
  const attemptNo = await nextAttemptNo(userId, track);
  prepareAiTest(userId, track, attemptNo).catch((err) => console.error(`Could not prepare an AI level test: ${err.message}`));
}

/** The next attempt's questions: { source: 'ai' | 'bank', questions }. */
export async function nextLevelTest(userId, track) {
  const attemptNo = await nextAttemptNo(userId, track);
  const ready = await aiData.draftQuestions(userId, track, attemptNo);
  if (ready.length) return { source: 'ai', questions: ready };
  if (getAi()) {
    let timer;
    const tooLong = new Promise((resolve) => {
      timer = setTimeout(resolve, WAIT_MS, null);
    });
    try {
      const written = await Promise.race([prepareAiTest(userId, track, attemptNo), tooLong]);
      if (written?.length) return { source: 'ai', questions: written };
    } catch (err) {
      console.error(`The AI could not write a level test, using the question bank: ${err.message}`);
    } finally {
      clearTimeout(timer);
    }
  }
  return { source: 'bank', questions: bankTest(userId, track, attemptNo) };
}

/** The questions a submitted attempt answered, from the source the test page reports. */
export async function submittedLevelTest(userId, track, source) {
  const attemptNo = await nextAttemptNo(userId, track);
  if (source !== 'ai') return { source: 'bank', questions: bankTest(userId, track, attemptNo) };
  const questions = await aiData.draftQuestions(userId, track, attemptNo);
  if (!questions.length) throw conflict('TEST_CHANGED', 'This test is no longer available; open it again');
  return { source: 'ai', questions };
}
