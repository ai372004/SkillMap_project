// Talks to the AI model (Claude) through Anthropic's official SDK. The same
// code runs on the server and in the offline demo; each passes its own client.
//
// Two kinds of request:
//   chat() streams an answer piece by piece, for the assistant;
//   json() returns an answer that follows a JSON schema, for the level test
//          questions, the code reviews and "explain your code".
// Each request asks the API for its server-side fallback: if the model declines
// a request for policy reasons, the API retries it on a fallback model.

export const DEFAULT_MODEL = 'claude-opus-5-5';

// Dollars per million tokens, to show the supervisor an approximate cost.
// A model that is not here simply shows no cost.
const PRICES = {
  'claude-opus-5-6': { input: 4, output: 20 },
  'claude-opus-5-5': { input: 4, output: 20 },
  'claude-sonnet-5-6': { input: 2, output: 10 },
  'claude-sonnet-5-5': { input: 2, output: 10 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
};

/** The approximate cost in dollars, or null for a model without a known price. */
export function costOf(model, inputTokens, outputTokens) {
  const price = PRICES[model];
  return price ? (inputTokens * price.input + outputTokens * price.output) / 1e6 : null;
}

const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

// Ways an answer can end without being usable: the model declined the request,
// or (on the newest models) its JSON never matched the schema.
const FAILED = ['refusal', 'schema_enforcement_failed'];

export class AiError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const textOf = (message) =>
  message.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('');

// The size of a request: everything read (cached or not) and everything written.
const sizeOf = (usage) => ({
  inputTokens: (usage?.input_tokens || 0) + (usage?.cache_creation_input_tokens || 0) + (usage?.cache_read_input_tokens || 0),
  outputTokens: usage?.output_tokens || 0,
});

/**
 * Why a request failed, as a short word the dashboard can explain:
 * key, credit, model, busy, network, answer or other.
 */
export function failureReason(err) {
  if (err?.code === 'AI_BAD_OUTPUT' || err?.code === 'AI_REFUSED') return 'answer';
  const type = err?.error?.error?.type ?? err?.type;
  // An empty balance has come back as 402 and as a plain 400.
  if (err?.status === 402 || type === 'billing_error' || /credit balance/i.test(err?.message)) return 'credit';
  if (err?.status === 401 || err?.status === 403) return 'key';
  if (err?.status === 404) return 'model';
  if (err?.status === 429 || err?.status >= 500) return 'busy';
  if (err?.status === undefined) return 'network';
  return 'other';
}

/**
 * Asks for JSON and checks it with `check`, which returns the checked answer.
 * An answer that doesn't hold (AI_BAD_OUTPUT) is asked for once more.
 */
export async function askChecked(ai, request, check) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return check(await ai.json(request));
    } catch (err) {
      if (attempt >= 2 || err.code !== 'AI_BAD_OUTPUT') throw err;
    }
  }
}

/**
 * @param {import('@anthropic-ai/sdk').default} client an Anthropic client
 * @param {string} model the model id (DEFAULT_MODEL when not given)
 * @param {{ onCall?: (call: { kind: string, model: string, ok: boolean, ms: number, inputTokens: number, outputTokens: number }) => void }} options
 *   `onCall` hears about every finished request, for the usage numbers.
 */
export function anthropicAi(client, model = DEFAULT_MODEL, { onCall } = {}) {
  // Runs one request and reports how long it took and its size.
  async function measured({ kind, signal, onUsage }, run) {
    const start = Date.now();
    let usage;
    let ok = false;
    try {
      const message = await run();
      usage = message.usage;
      ok = !FAILED.includes(message.stop_reason);
      return message;
    } finally {
      // A request the student stopped is not a failure, so it is left out.
      if (ok || !signal?.aborted) {
        const call = { kind, model, ok, ms: Date.now() - start, ...sizeOf(usage) };
        onCall?.(call);
        onUsage?.(call);
      }
    }
  }

  return {
    model,

    /** Streams the assistant's answer; `onText` gets each new piece. Resolves with the full text. */
    async chat({ system, messages, onText, signal, kind = 'chat' }) {
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: 8000,
          system,
          messages,
          output_config: { effort: 'low' },
          cache_control: { type: 'ephemeral' },
          ...FALLBACK,
        },
        { signal, timeout: 120_000, maxRetries: 1 }
      );
      stream.on('text', (text) => onText?.(text));
      const message = await measured({ kind, signal }, () => stream.finalMessage());
      if (message.stop_reason === 'refusal') throw new AiError('AI_REFUSED', 'The assistant cannot help with this request');
      return { text: textOf(message), stopReason: message.stop_reason };
    },

    /** Asks for an answer that follows `schema`; resolves with the parsed object. */
    async json({ system, prompt, schema, effort = 'medium', maxTokens = 16000, signal, timeoutMs = 240_000, kind = 'review', onUsage }) {
      const stream = client.beta.messages.stream(
        {
          model,
          max_tokens: maxTokens,
          system,
          messages: [{ role: 'user', content: prompt }],
          output_config: { effort, format: { type: 'json_schema', schema } },
          ...FALLBACK,
        },
        { signal, timeout: timeoutMs, maxRetries: 1 }
      );
      const message = await measured({ kind, signal, onUsage }, () => stream.finalMessage());
      if (message.stop_reason === 'refusal') throw new AiError('AI_REFUSED', 'The model declined this request');
      if (message.stop_reason === 'max_tokens') throw new AiError('AI_BAD_OUTPUT', 'The answer was cut off');
      if (message.stop_reason === 'schema_enforcement_failed') throw new AiError('AI_BAD_OUTPUT', 'The answer did not match the schema');
      try {
        return JSON.parse(textOf(message));
      } catch {
        throw new AiError('AI_BAD_OUTPUT', 'The answer was not valid JSON');
      }
    },
  };
}
