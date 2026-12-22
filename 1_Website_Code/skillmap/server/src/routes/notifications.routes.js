// The bell in the top bar, for students and supervisors.
import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as notifications from '../db/notifications.js';
import { parseId } from '../utils/ids.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res) => {
  res.json(await notifications.forUser(req.user.id));
});

// `upTo` is the newest notification the person saw.
router.post('/read', async (req, res) => {
  res.json({ unread: await notifications.markRead(req.user.id, parseId(req.body?.upTo)) });
});

export default router;
