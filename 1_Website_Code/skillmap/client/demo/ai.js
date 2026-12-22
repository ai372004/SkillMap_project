// The AI for the offline demo. The demo has no server to keep an API key, so
// the visitor can paste their own Anthropic key: it is kept in this browser's
// localStorage only and sent straight to Anthropic with each request. Without
// a key the demo works as the real site does with the AI switched off.
import Anthropic from '@anthropic-ai/sdk';
import { DEFAULT_MODEL, anthropicAi } from '../../server/src/ai/anthropic.js';

const KEY = 'skillmap.demo.anthropicKey';
let cached = { key: null, ai: null };
let heard = () => {};

/** Hears about every finished request (its kind, time and size). */
export function onAiCall(fn) {
  heard = fn;
}

export function demoKey() {
  try {
    return localStorage.getItem(KEY) || '';
  } catch {
    return '';
  }
}

export function setDemoKey(key) {
  try {
    if (key) localStorage.setItem(KEY, key);
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked: the key can't be kept */
  }
}

/** The AI, or null when no key was added. */
export function demoAi() {
  const key = demoKey();
  if (!key) return null;
  if (cached.key !== key) {
    cached = {
      key,
      ai: anthropicAi(new Anthropic({ apiKey: key, dangerouslyAllowBrowser: true }), DEFAULT_MODEL, {
        onCall: (call) => heard(call),
      }),
    };
  }
  return cached.ai;
}
