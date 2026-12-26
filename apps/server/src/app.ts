import express, { type Express } from 'express';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { createGuards } from './auth/middleware.ts';
import { authRoutes } from './auth/routes.ts';
import type { Tokens } from './auth/tokens.ts';
import { chatRoutes } from './chat/routes.ts';
import type { Db } from './db.ts';
import { errorHandler, notFound } from './http/errors.ts';
import type { Model } from './ai/model.ts';
import { askRoutes } from './ask/routes.ts';
import { matchRoutes } from './match/routes.ts';
import type { BallStore } from './match/store.ts';
import type { Moderator } from './moderation/moderate.ts';
import { playRoutes } from './play/routes.ts';

export interface AppDeps {
  db: Db;
  tokens: Tokens;
  balls: BallStore;
  moderate: Moderator;
  models: Model[];
  /** Something changed in a match: every instance should look at the database. */
  announce(matchId: string): void;
  log: Logger;
}

export function createApp({ db, tokens, balls, moderate, models, announce, log }: AppDeps): Express {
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
  app.use('/api', matchRoutes({ db, guards, balls, announce }));
  app.use('/api', playRoutes({ db, guards, balls }));
  app.use('/api', askRoutes({ db, guards, balls, models }));
  app.use('/api', chatRoutes({ db, guards, balls, moderate, announce }));

  app.use(notFound);
  app.use(errorHandler(log));
  return app;
}
