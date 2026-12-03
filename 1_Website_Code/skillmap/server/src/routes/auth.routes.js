import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import * as users from '../db/users.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import { badRequest, conflict, unauthorized } from '../utils/httpError.js';

const router = Router();

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: Number(process.env.AUTH_RATE_LIMIT) || 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many attempts, try again later' } },
});

router.post('/register', authLimiter, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const university = String(req.body?.university || '').trim();
  const academicYear = String(req.body?.academicYear || '').trim();

  const fields = [];
  if (name.length < 2 || name.length > 80) fields.push('name');
  if (!EMAIL_RE.test(email) || email.length > 120) fields.push('email');
  if (password.length < 8 || password.length > 72) fields.push('password');
  if (university.length > 120) fields.push('university');
  if (academicYear.length > 40) fields.push('academicYear');
  if (fields.length) throw badRequest('VALIDATION', 'Invalid data', { fields });

  if (await users.emailTaken(email)) throw conflict('EMAIL_TAKEN', 'This email is already registered');

  const passwordHash = await bcrypt.hash(password, 10);
  let user;
  try {
    user = await users.create({ name, email, passwordHash, university, academicYear });
  } catch (err) {
    // Two sign-ups with the same email at the same moment: the UNIQUE key refuses the second.
    if (err.code === '23505') throw conflict('EMAIL_TAKEN', 'This email is already registered');
    throw err;
  }

  res.status(201).json({ token: signToken(user), user });
});

// "Forgot password": the student leaves their email and the supervisor sees
// the request next to the reset button. The answer is the same whether the
// email exists or not, so the page can't be used to find out who is registered.
router.post('/forgot-password', authLimiter, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(email) || email.length > 120) throw badRequest('VALIDATION', 'Please enter a valid email', { fields: ['email'] });
  await users.requestPasswordReset(email);
  res.status(202).json({ ok: true });
});

router.post('/login', authLimiter, async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email || !password) throw badRequest('VALIDATION', 'Email and password are required', { fields: ['email', 'password'] });

  const found = await users.findByEmail(email, { withPassword: true });
  const ok = found && (await bcrypt.compare(password, found.passwordHash));
  if (!ok) throw unauthorized('INVALID_CREDENTIALS', 'Wrong email or password');

  const user = await users.touchLastSeen(found.id);
  res.json({ token: signToken(user), user });
});

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

// Update your own profile (not email or role).
router.patch('/me', requireAuth, async (req, res) => {
  const name = String(req.body?.name ?? req.user.name).trim();
  const university = String(req.body?.university ?? req.user.university ?? '').trim();
  const academicYear = String(req.body?.academicYear ?? req.user.academicYear ?? '').trim();

  const fields = [];
  if (name.length < 2 || name.length > 80) fields.push('name');
  if (university.length > 120) fields.push('university');
  if (academicYear.length > 40) fields.push('academicYear');
  if (fields.length) throw badRequest('VALIDATION', 'Invalid data', { fields });

  const user = await users.updateProfile(req.user.id, { name, university, academicYear });
  res.json({ user });
});

// Change your password. Other sessions are signed out; this one gets a fresh token.
router.post('/change-password', authLimiter, requireAuth, async (req, res) => {
  const currentPassword = String(req.body?.currentPassword || '');
  const newPassword = String(req.body?.newPassword || '');
  if (newPassword.length < 8 || newPassword.length > 72) throw badRequest('VALIDATION', 'Invalid data', { fields: ['newPassword'] });

  const hash = await users.passwordHashOf(req.user.id);
  if (!(await bcrypt.compare(currentPassword, hash))) {
    throw badRequest('WRONG_PASSWORD', 'Current password is wrong', { fields: ['currentPassword'] });
  }
  if (await bcrypt.compare(newPassword, hash)) {
    throw badRequest('SAME_PASSWORD', 'Choose a password different from the current one', { fields: ['newPassword'] });
  }

  const user = await users.setPassword(req.user.id, await bcrypt.hash(newPassword, 10), { mustChange: false });
  res.json({ token: signToken(user), user });
});

export default router;
