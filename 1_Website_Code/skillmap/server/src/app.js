import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { query } from './db/pool.js';
import { env } from './config/env.js';
import authRoutes from './routes/auth.routes.js';
import certificateRoutes from './routes/certificates.routes.js';
import contentRoutes from './routes/content.routes.js';
import studentRoutes from './routes/student.routes.js';
import adminRoutes from './routes/admin.routes.js';
import contentAdminRoutes from './routes/content-admin.routes.js';
import communityRoutes from './routes/community.routes.js';
import aiRoutes from './routes/ai.routes.js';
import moderationRoutes from './routes/moderation.routes.js';
import notificationRoutes from './routes/notifications.routes.js';
import { errorHandler, notFoundHandler } from './middleware/errors.js';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);
  // Strict security headers. The React app has no inline scripts and loads nothing
  // from other sites; inline style attributes are allowed for track colours, and
  // blob: images for the preview of a photo before it is uploaded.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          fontSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'self'"],
          formAction: ["'self'"],
          // Otherwise browsers ask for the files of a plain http address by https, and the page stays
          // white: http://localhost in Safari, or http://192.168… from a phone on the same Wi-Fi.
          upgradeInsecureRequests: null,
        },
      },
    })
  );
  // gzip every text response: the app's JavaScript shrinks to about a third.
  app.use(compression());
  app.use(cors({ origin: env.clientUrls }));
  // JSON bodies are small, except task submissions, which can carry code files.
  // Community uploads are raw bytes that their own route reads.
  const json = express.json({ limit: '100kb' });
  const largeJson = express.json({ limit: '600kb' });
  app.use((req, res, next) => {
    if (req.path === '/api/community/uploads') return next();
    if (/^\/api\/tasks\/[^/]+\/submissions$/.test(req.path)) return largeJson(req, res, next);
    return json(req, res, next);
  });

  app.get('/api/health', async (_req, res) => {
    let db = 'connected';
    try {
      await query('SELECT 1');
    } catch {
      db = 'disconnected';
    }
    res.json({ ok: true, db });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api', contentRoutes);
  app.use('/api', certificateRoutes);
  app.use('/api/community', communityRoutes);
  app.use('/api/ai', aiRoutes);
  app.use('/api/notifications', notificationRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/admin', contentAdminRoutes);
  app.use('/api/admin', moderationRoutes);
  app.use('/api', studentRoutes);
  app.use('/api', notFoundHandler);

  // In production the API can also serve the built React app (client/dist),
  // so the whole platform runs as one service.
  const clientDist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../client/dist');
  // Files in /assets have a content hash in their names, so browsers may keep
  // them for a year; index.html is always re-checked so a new deploy shows at once.
  if (existsSync(clientDist)) {
    const assetsDir = `${path.sep}assets${path.sep}`;
    app.use(
      express.static(clientDist, {
        setHeaders(res, filePath) {
          res.setHeader('Cache-Control', filePath.includes(assetsDir) ? 'public, max-age=31536000, immutable' : 'no-cache');
        },
      })
    );
    // A file of an older version: it is gone, and the page must not come in its place.
    app.use('/assets', (_req, res) => res.status(404).set('Cache-Control', 'no-cache').type('text').send('Not found'));
    app.use((req, res, next) => {
      if (req.method !== 'GET') return next();
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}
