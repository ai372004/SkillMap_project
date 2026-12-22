// The AI connection the routes use, made once from the environment.
// Without ANTHROPIC_API_KEY the AI features are off and the site works as
// before: the level test uses the question bank and tasks wait for the
// supervisor. AI_MODEL chooses another Claude model (the default is DEFAULT_MODEL
// in ai/anthropic.js).
import Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_MODEL, anthropicAi } from '../ai/anthropic.js';
import { logCall } from '../db/ai.js';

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
};
