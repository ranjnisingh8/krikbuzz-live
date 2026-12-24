import { authResponse, errorResponse, healthResponse } from '@krikbuzz/contract';
import { describe, expect, inject, it } from 'vitest';
import { createClient, newFan, type Reply } from '../client.ts';

const call = createClient(inject('baseUrl'));
const admin = inject('admin');

function expectError(reply: Reply, status: number, code: string) {
  expect({ status: reply.status, code: reply.body?.error?.code }).toEqual({ status, code });
  errorResponse.parse(reply.body);
}

describe('GET /api/health', () => {
  it('returns exactly {status: "ok"}', async () => {
    const reply = await call('GET', '/api/health');
    expect(reply.status).toBe(200);
    healthResponse.parse(reply.body);
  });
});

describe('POST /api/auth/signup', () => {
  it('returns a token and a fan, and nothing secret', async () => {
    const fan = newFan();
    const reply = await call('POST', '/api/auth/signup', { body: fan });
    expect(reply.status).toBe(201);
    expect(authResponse.parse(reply.body).user).toMatchObject({
      email: fan.email,
      name: fan.name,
      role: 'fan',
    });
    expect(Object.keys(reply.body.user).sort()).toEqual(['email', 'id', 'name', 'role']);
  });

  it('ignores a role sent by the client', async () => {
    const reply = await call('POST', '/api/auth/signup', { body: { ...newFan(), role: 'admin' } });
    expect(reply.body.user.role).toBe('fan');
    const token = reply.body.token;
    expectError(await call('POST', '/api/matches/demo/simulate', { token }), 403, 'FORBIDDEN');
  });

  it('refuses a used email, in any letter case', async () => {
    const fan = newFan();
    await call('POST', '/api/auth/signup', { body: fan });
    const again = { ...fan, email: fan.email.toUpperCase() };
    expectError(await call('POST', '/api/auth/signup', { body: again }), 409, 'EMAIL_TAKEN');
  });

  it.each([
    ['no body', undefined],
    ['missing name', { email: 'a@example.com', password: 'secret123' }],
    ['bad email', { ...newFan(), email: 'nope' }],
    ['short password', { ...newFan(), password: '12345' }],
    ['blank name', { ...newFan(), name: '   ' }],
    ['wrong types', { email: 1, password: [], name: {} }],
  ])('refuses %s', async (_name, body) => {
    expectError(await call('POST', '/api/auth/signup', { body }), 400, 'INVALID_INPUT');
  });

  it('refuses malformed and oversized JSON', async () => {
    expectError(await call('POST', '/api/auth/signup', { raw: '{oops' }), 400, 'INVALID_INPUT');
    const huge = { ...newFan(), name: 'x'.repeat(20_000) };
    expectError(await call('POST', '/api/auth/signup', { body: huge }), 413, 'BODY_TOO_LARGE');
  });
});

describe('POST /api/auth/login', () => {
  it('returns a token that works', async () => {
    const fan = newFan();
    await call('POST', '/api/auth/signup', { body: fan });
    const reply = await call('POST', '/api/auth/login', {
      body: { email: fan.email, password: fan.password },
    });
    expect(reply.status).toBe(200);
    const { token, user } = authResponse.parse(reply.body);
    const me = await call('GET', '/api/me', { token });
    expect(me.body).toEqual({ user });
  });

  it('gives the same answer for a wrong password and an unknown email', async () => {
    const fan = newFan();
    await call('POST', '/api/auth/signup', { body: fan });
    const wrong = await call('POST', '/api/auth/login', { body: { ...fan, password: 'wrong-one' } });
    const unknown = await call('POST', '/api/auth/login', { body: newFan() });
    expectError(wrong, 401, 'INVALID_CREDENTIALS');
    expect(unknown.body).toEqual(wrong.body);
  });
});

describe('POST /api/matches/:id/simulate access', () => {
  it('needs a token', async () => {
    expectError(await call('POST', '/api/matches/demo/simulate'), 401, 'UNAUTHENTICATED');
    const bad = { headers: { authorization: 'Bearer not-a-token' } };
    expectError(await call('POST', '/api/matches/demo/simulate', bad), 401, 'UNAUTHENTICATED');
  });

  it('refuses a fan', async () => {
    const { body } = await call('POST', '/api/auth/signup', { body: newFan() });
    const reply = await call('POST', '/api/matches/demo/simulate', { token: body.token });
    expectError(reply, 403, 'FORBIDDEN');
  });

  it.skipIf(!admin)('lets an admin past the role check', async () => {
    const { body } = await call('POST', '/api/auth/login', { body: admin });
    expect(body.user.role).toBe('admin');
    const reply = await call('POST', '/api/matches/demo/simulate', { token: body.token });
    expect([401, 403]).not.toContain(reply.status);
  });
});

it('unknown endpoints return a JSON 404', async () => {
  expectError(await call('GET', '/api/nope'), 404, 'NOT_FOUND');
});

describe('still to come', () => {
  it.todo('step 3: GET /api/matches');
  it.todo('step 3: GET /api/matches/:id/balls returns every ball after since');
  it.todo('step 3: /ws sends every ball after since, then live balls');
  it.todo('step 3: admin simulate returns stored balls');
  it.todo('step 4: predictions, leaderboard and chat');
  it.todo('step 5: ask');
});
