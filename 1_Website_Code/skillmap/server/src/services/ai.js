// The AI connection the routes use, made once from the environment.
// Without ANTHROPIC_API_KEY the AI features are off and the site works as
// before: the level test uses the question bank and tasks wait for the
// supervisor. AI_MODEL chooses another Claude model (the default is DEFAULT_MODEL
// in ai/anthropic.js).
import Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_MODEL, anthropicAi } from '../ai/anthropic.js';
import { logCall, refundQuota, useQuota } from '../db/ai.js';
import { HttpError } from '../utils/httpError.js';

let current;

export function getAi() {
  if (current === undefined) {
    const configured = process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN;
    const onCall = (call) => logCall(call).catch((err) => console.error(`Could not save AI usage: ${err.message}`));
    current = configured ? anthropicAi(new Anthropic(), process.env.AI_MODEL || DEFAULT_MODEL, { onCall }) : null;
  }
  return current;
}

/** Replaces the AI, for the tests (null switches it off). */
export function setAi(ai) {
  current = ai;
}

// Requests each person can make per day, to keep the costs predictable.
export const AI_LIMITS = {
  chat: Number(process.env.AI_DAILY_CHAT_LIMIT) || 40,
  review: Number(process.env.AI_DAILY_REVIEW_LIMIT) || 10,
  explain: Number(process.env.AI_DAILY_EXPLAIN_LIMIT) || 10,
};

/**
 * Runs one AI job for a person, `work(ai)`, and turns what goes wrong into an
 * error the site can explain. It counts against today's limit of its kind
 * (unless `counted` is false), and a job that fails is given back.
 */
export async function withAi(userId, kind, work, { counted = true } = {}) {
  const ai = getAi();
  if (!ai) throw new HttpError(503, 'AI_DISABLED', 'The AI is not set up on this server');
  if (counted) {
    const limit = AI_LIMITS[kind];
    const quota = await useQuota(userId, kind, limit);
    if (!quota.allowed) throw new HttpError(429, 'AI_LIMIT', 'You reached today’s limit of these AI requests', { limit });
  }
  try {
    return await work(ai);
  } catch (err) {
    if (counted) await refundQuota(userId, kind);
    if (err instanceof HttpError) throw err;
    console.error(`AI ${kind} failed: ${err.message}`);
    throw new HttpError(502, 'AI_ERROR', 'The AI could not finish; try again in a moment');
  }
}
