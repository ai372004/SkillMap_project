// The AI assistant: a chat that knows the student's track, level, plan and
// tasks. The answer is sent while it is being written, as server-sent events:
//   data: {"type":"start","used":3,"limit":40}
//   data: {"type":"text","text":"..."}      (many times)
//   data: {"type":"done"}                   or {"type":"error","code":"AI_ERROR"}
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/auth.js';
import { AI_LIMITS, getAi } from '../services/ai.js';
import { studentSnapshot } from '../services/aiContext.js';
import * as aiData from '../db/ai.js';
import { ASSISTANT_SYSTEM, assistantContext, readChatMessages } from '../ai/prompts.js';
import { HttpError, badRequest } from '../utils/httpError.js';
import { readText } from '../utils/text.js';

const router = Router();
router.use(requireAuth);

// On top of the daily limit: no more than a few messages a minute.
const chatLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 8,
  keyGenerator: (req) => `user:${req.user.id}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many messages, wait a moment' } },
});

router.get('/status', async (req, res) => {
  res.json({
    enabled: !!getAi(),
    chat: { used: await aiData.usedToday(req.user.id, 'chat'), limit: AI_LIMITS.chat },
  });
});

router.post('/chat', chatLimiter, async (req, res) => {
  const ai = getAi();
  if (!ai) throw new HttpError(503, 'AI_DISABLED', 'The AI assistant is not set up on this server');
  let messages;
  try {
    messages = readChatMessages(req.body?.messages);
  } catch {
    throw badRequest('VALIDATION', 'Invalid messages', { fields: ['messages'] });
  }
  const lang = req.body?.lang === 'en' ? 'en' : 'ar';
  const page = readText(req.body?.page).slice(0, 80);

  const quota = await aiData.useQuota(req.user.id, 'chat', AI_LIMITS.chat);
  if (!quota.allowed) throw new HttpError(429, 'AI_LIMIT', 'You reached today’s limit of messages', { limit: AI_LIMITS.chat });
  const context = await studentSnapshot(req.user, lang);

  // From here on the answer is a stream; "no-transform" keeps the compression
  // middleware from holding the pieces back.
  res.status(200).set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const send = (event) => res.write(`data: ${JSON.stringify(event)}\n\n`);

  // If the student closes the chat, stop asking the model.
  const abort = new AbortController();
  res.on('close', () => !res.writableFinished && abort.abort());

  send({ type: 'start', used: quota.used, limit: AI_LIMITS.chat });
  let wrote = false;
  try {
    const { stopReason } = await ai.chat({
      system: [
        { type: 'text', text: ASSISTANT_SYSTEM },
        { type: 'text', text: assistantContext(context, page) },
      ],
      messages,
      signal: abort.signal,
      onText: (text) => {
        wrote = true;
        send({ type: 'text', text });
      },
    });
    send({ type: 'done', cut: stopReason === 'max_tokens' });
  } catch (err) {
    if (!abort.signal.aborted) {
      if (!wrote) await aiData.refundQuota(req.user.id, 'chat');
      console.error(`Assistant error: ${err.message}`);
      send({ type: 'error', code: err.code === 'AI_REFUSED' ? 'AI_REFUSED' : 'AI_ERROR' });
    }
  }
  res.end();
});

export default router;
