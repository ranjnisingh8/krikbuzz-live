import { existsSync } from 'node:fs';
import pg from 'pg';
import { pino } from 'pino';
import { startServer, type ServerOptions } from '../src/server.ts';

export const TEST_SECRET = 'test-only-secret-that-is-long-enough-000';
export const TEST_ADMIN = { email: 'admin@krikbuzz.test', password: 'test-admin-password' };

/** Creates an empty database for one test group. Refuses any name not marked as a test. */
export async function freshDatabase(suffix: string): Promise<string> {
  if (!process.env.TEST_DATABASE_URL && existsSync('.env')) process.loadEnvFile('.env');
  const base = process.env.TEST_DATABASE_URL;
  if (!base) throw new Error('TEST_DATABASE_URL is not set. Run `npm run setup`.');
  const url = new URL(base);
  const name = `${url.pathname.slice(1)}_${suffix}`;
  if (!/^\w*_test_\w+$/.test(name)) throw new Error(`Refusing to recreate database "${name}"`);
  url.pathname = '/postgres';
  const admin = new pg.Client({ connectionString: url.href, connectionTimeoutMillis: 5000 });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await admin.query(`CREATE DATABASE "${name}"`);
  await admin.end();
  url.pathname = `/${name}`;
  return url.href;
}

/** Starts an instance on a free port. No automatic play and no Redis, unless asked for. */
export async function startInstance(databaseUrl: string, options: Partial<ServerOptions> = {}) {
  const server = await startServer({
    port: 0, databaseUrl, databaseConnections: 10, // several test files share one PostgreSQL
    jwtSecret: TEST_SECRET, admin: TEST_ADMIN,
    ballIntervalMs: 0, firstBallDelayMs: 0, log: pino({ level: 'silent' }), ...options,
  });
  return { ...server, databaseUrl, baseUrl: `http://127.0.0.1:${server.port}` };
}
export type Instance = Awaited<ReturnType<typeof startInstance>>;

export const startTestServer = async (suffix: string, options: Partial<ServerOptions> = {}) =>
  startInstance(await freshDatabase(suffix), options);
