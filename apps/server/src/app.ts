import { existsSync } from 'node:fs';
import { join } from 'node:path';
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
  /** Folder of the built web app. Without it only the API is served. */
  webRoot?: string | undefined;
  /** Something changed in a match: every instance should look at the database. */
  announce(matchId: string): void;
  log: Logger;
}

export function createApp({ db, tokens, balls, moderate, models, announce, webRoot, log }: AppDeps): Express {
  const app = express();
  const guards = createGuards(db, tokens);

  app.set('trust proxy', 'loopback, uniquelocal'); // the reverse proxy on our private network
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        'connect-src': ["'self'", 'ws:', 'wss:'], // older Safari does not count WebSockets as 'self'
        'font-src': ["'self'"], 'style-src': ["'self'", "'unsafe-inline'"],
        'upgrade-insecure-requests': null, // the proxy handles HTTPS; this would break plain HTTP on a local network
      },
    },
  }));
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

  app.use('/api', notFound);
  if (webRoot && existsSync(join(webRoot, 'index.html'))) {
    // File names under /assets contain a hash of the content, so they never change.
    app.use('/assets', express.static(join(webRoot, 'assets'), { immutable: true, maxAge: '1y', index: false }));
    app.use(express.static(webRoot, { maxAge: 0 }));
  }
  app.use(notFound);
  app.use(errorHandler(log));
  return app;
}
