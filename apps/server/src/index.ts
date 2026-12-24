import { createServer } from 'node:http';
import { pino } from 'pino';
import { createApp } from './app.ts';
import { createTokens } from './auth/tokens.ts';
import { ensureAdmin } from './auth/users.ts';
import { loadConfig } from './config.ts';
import { createDb } from './db.ts';
import { migrate } from './migrate.ts';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL });
const db = createDb(config.DATABASE_URL);
db.on('error', (err) => log.error({ err }, 'idle database connection failed'));

const applied = await migrate(db);
if (applied.length) log.info({ applied }, 'migrations applied');
if (config.ADMIN_EMAIL && config.ADMIN_PASSWORD) {
  await ensureAdmin(db, config.ADMIN_EMAIL, config.ADMIN_PASSWORD);
} else {
  log.warn('ADMIN_EMAIL and ADMIN_PASSWORD are not set: no admin account was created');
}

const server = createServer(createApp({ db, tokens: createTokens(config.JWT_SECRET), log }));
server.listen(config.PORT, () => log.info({ port: config.PORT }, 'listening'));

let stopping = false;
function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'shutting down');
  setTimeout(() => process.exit(1), 10_000).unref();
  server.close(async () => {
    await db.end();
    process.exit(0);
  });
}
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGINT', () => stop('SIGINT'));
