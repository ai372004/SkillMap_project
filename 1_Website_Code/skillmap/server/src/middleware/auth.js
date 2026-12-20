import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import * as users from '../db/users.js';
import { forbidden, unauthorized } from '../utils/httpError.js';

const SEEN_EVERY_MS = 60 * 60 * 1000;

export function signToken(user) {
  return jwt.sign({ sub: String(user.id), role: user.role, v: user.tokenVersion || 0 }, env.jwtSecret, {
    expiresIn: env.jwtExpiresIn,
  });
}

// Reads "Authorization: Bearer <token>" and loads the user into req.user.
export async function requireAuth(req, _res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) throw unauthorized();

  let payload;
  try {
    payload = jwt.verify(token, env.jwtSecret);
  } catch {
    throw unauthorized('INVALID_TOKEN', 'Session expired, please log in again');
  }

  const id = /^[1-9]\d{0,8}$/.test(String(payload.sub)) ? Number(payload.sub) : null;
  const user = id && (await users.findById(id));
  if (!user) throw unauthorized('INVALID_TOKEN', 'Account no longer exists');
  // A password change or reset raises token_version and signs out older sessions.
  if ((payload.v || 0) !== user.tokenVersion) throw unauthorized('INVALID_TOKEN', 'Session expired, please log in again');

  // Record activity, but write at most once an hour per student.
  if (!user.lastSeenAt || Date.now() - user.lastSeenAt.getTime() > SEEN_EVERY_MS) {
    user.lastSeenAt = (await users.touchLastSeen(user.id)).lastSeenAt;
  }

  req.user = user;
  next();
}

// For pages anyone can read (the community): loads the user when a valid token
// is sent, and carries on as a visitor otherwise, even with an expired token.
export async function optionalAuth(req, res, next) {
  if (!req.headers.authorization) return next();
  try {
    await requireAuth(req, res, () => {});
  } catch {
    req.user = undefined;
  }
  next();
}

export function requireAdmin(req, _res, next) {
  if (req.user?.role !== 'admin') throw forbidden('ADMIN_ONLY', 'Admins only');
  next();
}
