import { SignJWT } from 'jose';
import { afterAll, describe, expect, inject, it } from 'vitest';
import { createTokens } from '../../src/auth/tokens.ts';
import { ensureAdmin } from '../../src/auth/users.ts';
import { createDb } from '../../src/db.ts';
import { createClient, newFan } from '../client.ts';
import { TEST_ADMIN, TEST_SECRET } from '../test-server.ts';

const call = createClient(inject('baseUrl'));
const db = createDb(inject('databaseUrl'), 10);
afterAll(() => db.end());

const signup = async () => (await call('POST', '/api/auth/signup', { body: newFan() })).body;
const meStatus = async (token: string) => (await call('GET', '/api/me', { token })).status;

describe('accounts', () => {
  it('stores an Argon2id hash, never the password', async () => {
    const { user } = await signup();
    const { rows } = await db.query('SELECT password_hash FROM users WHERE id = $1', [user.id]);
    expect(rows[0].password_hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });

  it('creates one account from 20 simultaneous signups with one email', async () => {
    const fan = newFan();
    const replies = await Promise.all(
      Array.from({ length: 20 }, () => call('POST', '/api/auth/signup', { body: fan })),
    );
    const statuses = replies.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(19);
  });

  it('lets 50 fans sign up at once from one address', async () => {
    const all = await Promise.all(Array.from({ length: 50 }, signup));
    expect(new Set(all.map((a) => a.user.id)).size).toBe(50);
  });

  it('slows password guessing after 10 failures', async () => {
    const fan = newFan();
    await call('POST', '/api/auth/signup', { body: fan });
    const attempt = (password: string) =>
      call('POST', '/api/auth/login', { body: { email: fan.email, password } });
    for (let i = 0; i < 10; i++) expect((await attempt(`wrong-${i}`)).status).toBe(401);
    const blocked = await attempt(fan.password);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers.get('retry-after'))).toBeGreaterThan(0);
  });
});

describe('tokens', () => {
  it('refuses expired, wrongly signed, unsigned and altered tokens', async () => {
    const { token, user } = await signup();
    expect(await meStatus(token)).toBe(200);

    const now = Math.floor(Date.now() / 1000);
    const expired = await new SignJWT()
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(user.id)
      .setExpirationTime(now - 60)
      .sign(new TextEncoder().encode(TEST_SECRET));
    const forged = await createTokens('a-different-secret-that-is-long-enough').issue(user.id);
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const unsigned = `${part({ alg: 'none' })}.${part({ sub: user.id, exp: now + 999 })}.`;
    const [head, , signature] = token.split('.');
    const altered = `${head}.${part({ sub: user.id, exp: now + 999_999 })}.${signature}`;

    for (const bad of [expired, forged, unsigned, altered]) expect(await meStatus(bad)).toBe(401);
  });

  it('refuses a token whose user no longer exists', async () => {
    const { token, user } = await signup();
    await db.query('DELETE FROM users WHERE id = $1', [user.id]);
    expect(await meStatus(token)).toBe(401);
  });
});

describe('roles', () => {
  const simulate = async (token: string) =>
    (await call('POST', '/api/matches/demo/simulate', { token })).status;

  it('applies a role change to a token already issued', async () => {
    const { token, user } = await signup();
    expect(await simulate(token)).toBe(403);
    await db.query("UPDATE users SET role = 'admin' WHERE id = $1", [user.id]);
    expect(await simulate(token)).toBe(200);
    await db.query("UPDATE users SET role = 'fan' WHERE id = $1", [user.id]);
    expect(await simulate(token)).toBe(403);
  });

  it('keeps one admin when the server restarts', async () => {
    await ensureAdmin(db, TEST_ADMIN.email, TEST_ADMIN.password);
    const { rows } = await db.query('SELECT role FROM users WHERE email = $1', [TEST_ADMIN.email]);
    expect(rows).toEqual([{ role: 'admin' }]);
  });
});
