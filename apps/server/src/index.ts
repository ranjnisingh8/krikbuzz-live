import { fileURLToPath } from 'node:url';
import { pino } from 'pino';
import { loadConfig, modelProviders } from './config.ts';
import { startServer } from './server.ts';

const config = loadConfig();
const log = pino({ level: config.LOG_LEVEL });
const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password } = config;
const server = await startServer({
  port: config.PORT,
  databaseUrl: config.DATABASE_URL,
  redisUrl: config.REDIS_URL,
  jwtSecret: config.JWT_SECRET,
  admin: email && password ? { email, password } : undefined,
  ballIntervalMs: config.BALL_INTERVAL_MS,
  firstBallDelayMs: config.FIRST_BALL_DELAY_MS,
  models: modelProviders(config),
  webRoot: fileURLToPath(new URL('../../web/dist', import.meta.url)),
  log,
});
log.info({ port: server.port }, 'listening');

let stopping = false;
async function stop(signal: string) {
  if (stopping) return;
  stopping = true;
  log.info({ signal }, 'shutting down');
  setTimeout(() => process.exit(1), 10_000).unref();
  await server.close();
  process.exit(0);
}
process.on('SIGTERM', () => void stop('SIGTERM'));
process.on('SIGINT', () => void stop('SIGINT'));
