import express, { type Express } from 'express';
import helmet from 'helmet';
import compression from 'compression';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { requireAuth } from './auth.js';
import { errorHandler, notFoundHandler } from './http/errors.js';
import { apiLimiter } from './http/util.js';
import { publicRoutes, metaRoutes } from './routes/meta.js';
import { jobRoutes } from './routes/jobs.js';
import { documentRoutes } from './routes/documents.js';
import { assignmentRoutes } from './routes/assignments.js';
import { studentRoutes } from './routes/students.js';
import { assessmentRoutes } from './routes/assessments.js';
import { conversationRoutes } from './routes/conversations.js';
import { detectionRoutes } from './routes/detection.js';
import { dashboardRoutes } from './routes/dashboard.js';

export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1); // Render terminates TLS in front of the app

  const supabaseOrigin = new URL(config.SUPABASE_URL).origin;
  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: true,
        directives: {
          'default-src': ["'self'"],
          'script-src': ["'self'"],
          'style-src': ["'self'", "'unsafe-inline'"],
          'img-src': ["'self'", 'data:', 'blob:'],
          'font-src': ["'self'", 'data:'],
          'connect-src': ["'self'", supabaseOrigin, supabaseOrigin.replace('https://', 'wss://')],
          'worker-src': ["'self'", 'blob:'],
          'frame-ancestors': ["'none'"],
          'object-src': ["'none'"],
          'base-uri': ["'self'"],
          'form-action': ["'self'"],
        },
      },
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    }),
  );
  // Compression must not buffer Server-Sent Events.
  app.use(compression({ filter: (req, res) => !String(res.getHeader('Content-Type') ?? '').includes('text/event-stream') && compression.filter(req, res) }));
  app.use(express.json({ limit: '1mb' }));

  const api = express.Router();
  api.use(publicRoutes);
  api.use(requireAuth, apiLimiter);
  api.use(metaRoutes, jobRoutes, documentRoutes, assignmentRoutes, studentRoutes, assessmentRoutes, conversationRoutes, detectionRoutes, dashboardRoutes);
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  }, api);
  app.use('/api', notFoundHandler);

  // Static client (built by Vite). Hashed assets are immutable; index.html is never cached.
  const here = path.dirname(fileURLToPath(import.meta.url));
  const clientDir = [path.resolve(here, '../client'), path.resolve(here, '../../dist/client')].find((p) => existsSync(path.join(p, 'index.html')));
  if (clientDir) {
    app.use('/assets', express.static(path.join(clientDir, 'assets'), { immutable: true, maxAge: '1y', index: false }));
    app.use(express.static(clientDir, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(clientDir, 'index.html'));
    });
  }
  app.use(errorHandler);
  return app;
}
