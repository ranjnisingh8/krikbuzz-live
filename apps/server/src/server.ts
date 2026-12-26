// Assembles one instance: HTTP, WebSocket, the match loop and the links between them.
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Logger } from 'pino';
import { createModel, type ProviderSettings } from './ai/model.ts';
import { createApp } from './app.ts';
import { createTokens } from './auth/tokens.ts';
import { ensureAdmin } from './auth/users.ts';
import { startWriters } from './commentary/live.ts';
import { createDb } from './db.ts';
import { createDoorbell } from './live/doorbell.ts';
import { createFeed } from './live/feed.ts';
import { createHub } from './live/hub.ts';
import { attachWebSocket } from './live/upgrade.ts';
import { startMatchLoop } from './match/loop.ts';
import { createBallStore } from './match/store.ts';
import { DEMO, ensureDemo } from './match/writer.ts';
import { migrate } from './migrate.ts';
import { modelJudge } from './moderation/judge.ts';
import { createModerator } from './moderation/moderate.ts';
import { createSettler } from './play/settle.ts';

export interface ServerOptions {
  port: number;
  databaseUrl: string;
  /** Most database connections at once. PostgreSQL allows 100 in total by default. */
  databaseConnections?: number;
  redisUrl?: string | undefined;
  jwtSecret: string;
  admin?: { email: string; password: string } | undefined;
  /** Time between balls. Zero turns automatic play off, for tests that bowl their own. */
  ballIntervalMs: number;
  /** Time before the very first ball of a new database, so that over 0 can be predicted. */
  firstBallDelayMs: number;
  /** AI models, best first. Everything works without them, with less variety. */
  models?: ProviderSettings[];
  webRoot?: string;
  /** Time between batches of live commentary. */
  commentaryMs?: number;
  log: Logger;
}

export async function startServer(options: ServerOptions) {
  const { log } = options;
  const db = createDb(options.databaseUrl, options.databaseConnections);
  db.on('error', (err) => log.error({ err }, 'idle database connection failed'));

  const applied = await migrate(db);
  if (applied.length) log.info({ applied }, 'migrations applied');
  if (options.admin) await ensureAdmin(db, options.admin.email, options.admin.password);
  else log.warn('ADMIN_EMAIL and ADMIN_PASSWORD are not set: no admin account was created');
  await ensureDemo(db, options.firstBallDelayMs);

  const models = (options.models ?? []).map((settings) => createModel(settings, log));
  if (!models.length) log.warn('no AI provider is set: chat accepts only known harmless words');
  const balls = createBallStore(db);
  const hub = createHub(balls, log);
  const feed = createFeed(db, [DEMO], hub.broadcast, log);
  await feed.ready();
  const settler = createSettler(db, [DEMO], (matchId) => doorbell.ring(matchId), log);
  const onChange = (matchId: string) => {
    hub.ring(matchId);
    settler.check(matchId);
    feed.check(matchId);
  };
  const doorbell = createDoorbell(options.redisUrl, onChange, log);
  const app = createApp({
    db, balls, log, tokens: createTokens(options.jwtSecret), announce: doorbell.ring,
    moderate: createModerator(models.map(modelJudge), log), models, webRoot: options.webRoot,
  });
  const writers = startWriters({
    db, matchId: DEMO, models, log, everyMs: options.commentaryMs ?? 10_000,
    watched: () => hub.viewers() > 0, announce: () => doorbell.ring(DEMO),
  });
  const server = createServer(app);
  attachWebSocket(server, balls, hub, log);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port, resolve);
  });
  const loop = options.ballIntervalMs
    ? startMatchLoop({ db, matchId: DEMO, intervalMs: options.ballIntervalMs, log, announce: doorbell.ring })
    : undefined;

  return {
    port: (server.address() as AddressInfo).port,
    db,
    hub,
    /** For tests that change the database directly. */
    announce: doorbell.ring,
    async close() {
      await loop?.stop();
      settler.close();
      writers.close();
      feed.close();
      hub.close();
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeIdleConnections();
      // Give viewers and running requests a moment, then insist.
      const force = setTimeout(() => {
        hub.terminate();
        server.closeAllConnections();
      }, 2000);
      await closed;
      clearTimeout(force);
      await doorbell.close();
      await db.end();
    },
  };
}
