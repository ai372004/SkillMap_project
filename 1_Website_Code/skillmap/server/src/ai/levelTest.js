// Writes a new level test with the AI: 5 easy, 5 medium and 5 hard questions,
// asked for in three requests at the same time (faster than one long one),
// each checked before use. Shared by the server and the offline demo.
import { QUESTION_WRITER, QUESTIONS_SCHEMA, checkQuestions, questionPrompt } from './prompts.js';

export const DIFFICULTIES = ['easy', 'medium', 'hard'];
export const AI_QUESTIONS_PER_DIFFICULTY = 5;

// A batch whose answer fails the checks is asked for once more.
async function writeBatch(ai, options) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      const json = await ai.json({
        system: QUESTION_WRITER,
        prompt: questionPrompt(options),
        schema: QUESTIONS_SCHEMA,
        effort: 'medium',
        signal: options.signal,
      });
      return checkQuestions(json, options);
    } catch (err) {
      if (attempt >= 2 || err.code !== 'AI_BAD_OUTPUT') throw err;
    }
  }
}

/**
 * The 15 questions of a new attempt, easy first, in the shape of the question
 * bank (without ids: whoever saves them gives them ids).
 * `seen` lists the questions (in English) the student already had in this track.
 */
export async function writeLevelTest(ai, { track, content, seen = [], signal }) {
  const batches = await Promise.all(
    DIFFICULTIES.map((difficulty) =>
      writeBatch(ai, { track, content, difficulty, count: AI_QUESTIONS_PER_DIFFICULTY, seen, signal })
    )
  );
  return batches.flat();
}
