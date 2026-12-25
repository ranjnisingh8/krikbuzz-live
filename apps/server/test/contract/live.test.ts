import { ball, ballsResponse, matchesResponse, simulateResponse } from '@krikbuzz/contract';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { createClient } from '../client.ts';
import { range, watch } from '../viewer.ts';

// Works against a match that is being played: every check allows for new balls arriving.
const baseUrl = inject('baseUrl');
const call = createClient(baseUrl);
const admin = inject('admin');
const demo = async () => {
  const reply = await call('GET', '/api/matches');
  expect(reply.status).toBe(200);
  return matchesResponse.parse(reply.body).matches.find((m) => m.id === 'demo')!;
};

beforeAll(async () => {
  while ((await demo()).lastSeq < 5) await new Promise((r) => setTimeout(r, 200));
}, 60_000);

it('GET /api/matches always has a live demo, open for a prediction', async () => {
  const match = await demo();
  expect(match.status).toBe('live');
  expect(match.nextPrediction).not.toBeNull();
});

describe('GET /api/matches/:id/balls', () => {
  it('returns every ball after since, in order, with numeric seq', async () => {
    const { lastSeq } = await demo();
    const since = Math.max(0, lastSeq - 50);
    const reply = await call('GET', `/api/matches/demo/balls?since=${since}`);
    expect(reply.status).toBe(200);
    const { balls } = ballsResponse.parse(reply.body);
    expect(balls.length).toBeGreaterThanOrEqual(lastSeq - since);
    expect(balls.map((b) => b.seq)).toEqual(range(since + 1, since + balls.length));
    expect(Object.keys(reply.body)).toEqual(['balls']);
  });

  it('since=0 is complete', async () => {
    const { lastSeq } = await demo();
    const { body } = await call('GET', '/api/matches/demo/balls?since=0');
    expect(body.balls.length).toBeGreaterThanOrEqual(lastSeq);
    expect(body.balls.map((b: any) => b.seq)).toEqual(range(1, body.balls.length));
  }, 60_000);

  it.each(['-1', '1.5', 'abc', ''])('refuses since=%s', async (since) => {
    const reply = await call('GET', `/api/matches/demo/balls?since=${since}`);
    expect([reply.status, reply.body.error.code]).toEqual([400, 'INVALID_INPUT']);
  });

  it('gives 404 for an unknown match', async () => {
    const reply = await call('GET', '/api/matches/nope/balls?since=0');
    expect([reply.status, reply.body.error.code]).toEqual([404, 'MATCH_NOT_FOUND']);
  });
});

it('/ws replays every ball after since, then continues live without a gap', async () => {
  const { lastSeq } = await demo();
  const since = Math.max(0, lastSeq - 20);
  const viewer = watch(baseUrl, `matchId=demo&since=${since}`);
  await viewer.until(() => (viewer.seqs().at(-1) ?? 0) >= lastSeq + 2, 15_000);
  viewer.close();
  viewer.messages.forEach((m) => ball.parse(m));
  expect(viewer.seqs()).toEqual(range(since + 1, since + viewer.messages.length));
  const { body } = await call('GET', `/api/matches/demo/balls?since=${since}`);
  const facts = ({ commentary: _, ...rest }: any) => rest; // only commentary may change later
  expect(body.balls.slice(0, viewer.messages.length).map(facts)).toEqual(viewer.messages.map(facts));
}, 20_000);

describe.skipIf(!admin)('POST /api/matches/:id/simulate as admin', () => {
  let token: string;
  beforeAll(async () => {
    token = (await call('POST', '/api/auth/login', { body: admin })).body.token;
  });
  const simulate = (body?: unknown, id = 'demo') =>
    call('POST', `/api/matches/${id}/simulate`, { token, ...(body !== undefined && { body }) });

  it('stores real balls, which viewers receive', async () => {
    const viewer = watch(baseUrl, 'matchId=demo');
    await viewer.opened();
    const reply = await simulate({ balls: 3 });
    expect(reply.status).toBe(200);
    const { balls, lastSeq } = simulateResponse.parse(reply.body);
    expect(balls.map((b) => b.seq)).toEqual(range(lastSeq - 2, lastSeq));
    await viewer.until(() => (viewer.seqs().at(-1) ?? 0) >= lastSeq);
    viewer.close();
    expect(viewer.balls()).toEqual(expect.arrayContaining(balls));
  });

  it('accepts an empty body', async () => {
    expect((await simulate()).body.balls).toHaveLength(1);
  });

  it('refuses bad input and unknown matches', async () => {
    expect((await simulate({ balls: 37 })).status).toBe(400);
    expect((await simulate({ scenario: 'overthrow' })).status).toBe(400);
    expect((await simulate({}, 'nope')).status).toBe(404);
  });
});
