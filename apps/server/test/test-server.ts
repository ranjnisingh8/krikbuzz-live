import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync } from 'node:fs';
import pg from 'pg';
import { pino } from 'pino';
import { createApp } from '../src/app.ts';
import { createTokens } from '../src/auth/tokens.ts';
import { ensureAdmin } from '../src/auth/users.ts';
import { createDb } from '../src/db.ts';
import { migrate } from '../src/migrate.ts';

export const TEST_SECRET = 'test-only-secret-that-is-long-enough-000';
export const TEST_ADMIN = { email: 'admin@krikbuzz.test', password: 'test-admin-password' };

/** Creates an empty database for one test group. Refuses any name not marked as a test. */
async function freshDatabase(suffix: string): Promise<string> {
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

export async function startTestServer(suffix: string) {
  const databaseUrl = await freshDatabase(suffix);
  const db = createDb(databaseUrl);
  await migrate(db);
  await ensureAdmin(db, TEST_ADMIN.email, TEST_ADMIN.password);
  const app = createApp({ db, tokens: createTokens(TEST_SECRET), log: pino({ level: 'silent' }) });
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    databaseUrl,
    async close() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      await db.end();
    },
  };
}
