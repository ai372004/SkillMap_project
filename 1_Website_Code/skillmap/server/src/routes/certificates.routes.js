// Certificates: the public page that checks one by its number (where the QR
// code leads), and the student's own certificates.
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { requireAuth } from '../middleware/auth.js';
import * as certificates from '../db/certificates.js';
import * as results from '../db/results.js';
import { getTrack } from '../content/index.js';
import { readCertificateCode } from '../services/certificateCode.js';
import { awardCertificate, certificateProgress } from '../services/certificates.js';
import { badRequest, notFound } from '../utils/httpError.js';

const router = Router();

const withTrack = (certificate) => ({ ...certificate, track: getTrack(certificate.track) });
const unknown = () => notFound('UNKNOWN_CERTIFICATE', 'There is no certificate with this number');

// Enough for a full hall scanning from one network, far too few to guess a number.
const checkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 600,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Try again later.' } },
});

router.get('/certificates/:code', checkLimiter, async (req, res) => {
  const code = readCertificateCode(req.params.code);
  const certificate = code && (await certificates.findPublic(code));
  if (!certificate) throw unknown();
  res.json({ certificate: certificate.valid ? withTrack(certificate) : certificate });
});

// The student's certificates, and `next`: how far the one of their current
// level is, what they need before that, or null when they already have it.
router.get('/me/certificates', requireAuth, async (req, res) => {
  const { id: userId, name, chosenTrack: track } = req.user;
  const current = track ? await results.latestLevelResult(userId, track) : null;
  let next = null;
  if (!current) {
    next = { needs: track ? 'level' : 'track' };
  } else if (!(await awardCertificate(userId, track, current.level))) {
    const { stepsDone, stepsTotal, tasksApproved, tasksTotal } = await certificateProgress(userId, track, current.level);
    next = { track: getTrack(track), level: current.level, stepsDone, stepsTotal, tasksApproved, tasksTotal };
  }
  res.json({ name, certificates: (await certificates.forUser(userId)).map(withTrack), next });
});

// Lists the student's approved tasks on the public page of a certificate, or hides them.
router.patch('/me/certificates/:code', requireAuth, async (req, res) => {
  const { showWork } = req.body ?? {};
  if (typeof showWork !== 'boolean') throw badRequest('VALIDATION', 'showWork must be true or false');
  const certificate = await certificates.setShowWork(req.user.id, req.params.code, showWork);
  if (!certificate) throw unknown();
  res.json({ certificate: withTrack(certificate) });
});

export default router;
