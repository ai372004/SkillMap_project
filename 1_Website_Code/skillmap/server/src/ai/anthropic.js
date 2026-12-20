// Talks to the AI model (Claude) through Anthropic's official SDK. The same
// code runs on the server and in the offline demo; each passes its own client.
//
// Two kinds of request:
//   chat() streams an answer piece by piece, for the assistant;
//   json() returns an answer that follows a JSON schema, for the level test
//          questions and the code reviews.
// Each request asks the API for its server-side fallback: if the model declines
// a request for policy reasons, the API retries it on a fallback model.

export const DEFAULT_MODEL = 'claude-opus-5-5';
const FALLBACK = { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };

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

/**
 * @param {import('@anthropic-ai/sdk').default} client an Anthropic client
 * @param {string} model the model id (DEFAULT_MODEL when not given)
 */
export function anthropicAi(client, model = DEFAULT_MODEL) {
  return {
    model,

    /** Streams the assistant's answer; `onText` gets each new piece. Resolves with the full text. */
    async chat({ system, messages, onText, signal }) {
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
      const message = await stream.finalMessage();
      if (message.stop_reason === 'refusal') throw new AiError('AI_REFUSED', 'The assistant cannot help with this request');
      return { text: textOf(message), stopReason: message.stop_reason };
    },

    /** Asks for an answer that follows `schema`; resolves with the parsed object. */
    async json({ system, prompt, schema, effort = 'medium', maxTokens = 16000, signal, timeoutMs = 240_000 }) {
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
      const message = await stream.finalMessage();
      if (message.stop_reason === 'refusal') throw new AiError('AI_REFUSED', 'The model declined this request');
      if (message.stop_reason === 'max_tokens') throw new AiError('AI_BAD_OUTPUT', 'The answer was cut off');
      try {
        return JSON.parse(textOf(message));
      } catch {
        throw new AiError('AI_BAD_OUTPUT', 'The answer was not valid JSON');
      }
    },
  };
}
