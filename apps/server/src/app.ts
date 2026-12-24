import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { createGuards } from './auth/middleware.ts';
import { authRoutes } from './auth/routes.ts';
import type { Tokens } from './auth/tokens.ts';
import type { Db } from './db.ts';
import { ApiError, errorHandler, notFound } from './http/errors.ts';

export interface AppDeps {
  db: Db;
  tokens: Tokens;
  log: Logger;
}

export function createApp({ db, tokens, log }: AppDeps): Express {
  const app = express();
  const guards = createGuards(db, tokens);

  app.set('trust proxy', 'loopback, uniquelocal'); // the reverse proxy on our private network
  app.use(helmet());
  app.use((req, res, next) => {
    const start = performance.now();
    const path = req.path; // no query string, headers or body: they may hold private data
    res.on('finish', () => {
      const ms = Math.round(performance.now() - start);
      log.info({ method: req.method, path, status: res.statusCode, ms }, 'request');
    });
    next();
  });
  app.use(express.json({ limit: '16kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  app.use('/api', authRoutes(db, tokens, guards));

  // The role check is real now. The simulator behind it arrives in build step 2-3.
  app.post('/api/matches/:id/simulate', guards.requireAdmin, () => {
    throw new ApiError('NOT_IMPLEMENTED', 'The simulator is not built yet.');
  });

  app.use(notFound);
  app.use(errorHandler(log));
  return app;
}
