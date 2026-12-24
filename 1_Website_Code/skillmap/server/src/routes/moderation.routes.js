// The supervisor's oversight: reported questions, the questions the AI
// writes, reported posts and comments, and a check that the AI works.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAdmin, requireAuth } from '../middleware/auth.js';
import * as reports from '../db/reports.js';
import { getTrack, getTrackContent, isTrack } from '../content/index.js';
import { getAi } from '../services/ai.js';
import { costOf, failureReason } from '../ai/anthropic.js';
import { writeBatch } from '../ai/levelTest.js';
import { pageInfo, paging } from '../utils/paging.js';
import { parseId } from '../utils/ids.js';
import { readText } from '../utils/text.js';
import { HttpError, badRequest } from '../utils/httpError.js';

const router = Router();
router.use(requireAuth, requireAdmin);

// How many reports are waiting, for the number on the tab.
router.get('/open-reports', async (_req, res) => {
  res.json(await reports.openCounts());
});

// ---------- Questions ----------

const REPORT_STATUSES = ['open', 'accepted', 'rejected'];

router.get('/question-reports', async (req, res) => {
  const pg = paging(req.query);
  const status = REPORT_STATUSES.includes(req.query.status) ? req.query.status : 'open';
  const { reports: list, total } = await reports.listQuestionReports({ status, limit: pg.limit, offset: pg.offset });
  res.json({ reports: list, ...pageInfo(pg, total) });
});

// Accepting takes the question out of the student's score; the student is told either way.
router.patch('/question-reports/:id', async (req, res) => {
  const id = parseId(req.params.id);
  if (typeof req.body?.accepted !== 'boolean') throw badRequest('VALIDATION', 'accepted must be true or false');
  const reply = readText(req.body.reply).slice(0, 500);
  res.json({ report: await reports.decideQuestionReport(id, { accepted: req.body.accepted, reply, reviewerId: req.user.id }) });
});

router.get('/ai-questions', async (req, res) => {
  const pg = paging(req.query);
  const track = isTrack(req.query.track) ? req.query.track : null;
  const { questions, total } = await reports.listAiQuestions({ track, limit: pg.limit, offset: pg.offset });
  res.json({ questions, ...pageInfo(pg, total) });
});

// ---------- Community ----------

router.get('/content-reports', async (req, res) => {
  const pg = paging(req.query);
  const { items, total } = await reports.listContentReports({ limit: pg.limit, offset: pg.offset });
  res.json({ items, ...pageInfo(pg, total) });
});

// "The content is fine": closes its reports. (To remove it, the page deletes the post or comment.)
router.post('/content-reports/keep', async (req, res) => {
  const postId = parseId(req.body?.postId);
  const commentId = req.body?.commentId == null ? null : parseId(req.body.commentId);
  await reports.keepContent({ postId, commentId, reviewerId: req.user.id });
  res.json({ ok: true });
});

// ---------- Does the AI work? ----------

const checkLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  keyGenerator: (req) => `user:${req.user.id}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many checks, try again later' } },
});

// A real request, the same as the level test's: five questions that are shown
// to the supervisor and not saved, with the time and the approximate cost.
// When it fails, `reason` says why (key, credit, model, busy, network, answer).
router.post('/ai-check', checkLimiter, async (req, res) => {
  const track = isTrack(req.body?.track) ? req.body.track : 'frontend';
  const ai = getAi();
  if (!ai) throw new HttpError(503, 'AI_DISABLED', 'The AI is not set up on this server');
  const size = { inputTokens: 0, outputTokens: 0 };
  const start = Date.now();
  try {
    const questions = await writeBatch(ai, {
      track: getTrack(track),
      content: getTrackContent(track),
      difficulty: 'medium',
      count: 5,
      kind: 'check',
      onUsage: (call) => {
        size.inputTokens += call.inputTokens;
        size.outputTokens += call.outputTokens;
      },
    });
    res.json({ ok: true, model: ai.model, ms: Date.now() - start, ...size, cost: costOf(ai.model, size.inputTokens, size.outputTokens), questions });
  } catch (err) {
    console.error(`AI check failed: ${err.message}`);
    res.json({ ok: false, model: ai.model, ms: Date.now() - start, reason: failureReason(err) });
  }
});

export default router;
