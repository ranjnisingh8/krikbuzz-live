import {
  askResponse, chatHistoryResponse, chatResponse, leaderboardResponse, matchesResponse, myPredictionsResponse, predictionResponse,
} from '@krikbuzz/contract';
import { beforeAll, describe, expect, inject, it } from 'vitest';
import { createClient, newFan, type Reply } from '../client.ts';

const call = createClient(inject('baseUrl'));
let token = '';
beforeAll(async () => {
  token = (await call('POST', '/api/auth/signup', { body: newFan() })).body.token;
});
const expectError = (reply: Reply, status: number, code: string) => {
  expect(reply.status).toBe(status);
  expect(reply.body.error.code).toBe(code);
};
const PREDICT = '/api/matches/demo/predictions';
const CHAT = '/api/matches/demo/chat';

describe('POST /api/matches/:id/predictions', () => {
  it('accepts a call for the next over, refuses a second, and lists it', async () => {
    for (let attempt = 0; ; attempt++) {
      const { matches } = matchesResponse.parse((await call('GET', '/api/matches')).body);
      const next = matches.find((m) => m.id === 'demo')!.nextPrediction!;
      const body = { round: next.round, innings: next.innings, over: next.over, bucket: '6-10' };
      const reply = await call('POST', PREDICT, { token, body });
      if (reply.status === 409 && attempt < 5) continue; // its first ball was just bowled
      expect(reply.status).toBe(201);
      const { prediction } = predictionResponse.parse(reply.body);
      expect(prediction).toMatchObject({ ...body, matchId: 'demo', status: 'pending', points: null });
      const again = await call('POST', PREDICT, { token, body });
      expect(again.status).toBe(409);
      expect(['ALREADY_PREDICTED', 'OVER_LOCKED']).toContain(again.body.error.code);
      const mine = await call('GET', '/api/me/predictions', { token });
      expect(myPredictionsResponse.parse(mine.body).predictions[0]!.id).toBe(prediction.id);
      return;
    }
  });

  const good = { innings: 1, over: 3, bucket: '6-10' };
  it.each([
    [{}], [{ ...good, bucket: '6–10' }], [{ ...good, bucket: '6' }], [{ ...good, over: 20 }], [{ ...good, over: -1 }],
    [{ ...good, over: 1.5 }], [{ ...good, innings: 3 }], [{ ...good, innings: '1' }], [{ ...good, round: 0 }],
    [{ ...good, round: 1e12 }],
  ])('refuses %j', async (body) => {
    const reply = await call('POST', PREDICT, { token, body });
    expect([400, 409]).toContain(reply.status);
    if (!('round' in body) || body.round === 0) expect(reply.status).toBe(400);
  });
  it('refuses an over already bowled, no token and an unknown match', async () => {
    expectError(await call('POST', PREDICT, { token, body: { ...good, round: 1, over: 0 } }), 409, 'OVER_LOCKED');
    expectError(await call('POST', PREDICT, { body: good }), 401, 'UNAUTHENTICATED');
    expectError(await call('POST', '/api/matches/nope/predictions', { token, body: good }), 404, 'MATCH_NOT_FOUND');
    expect((await call('GET', '/api/me/predictions')).status).toBe(401);
  });
});

describe('GET /api/matches/:id/leaderboard', () => {
  it.each(['', '?scope=all', '?scope=round'])('is public and ranked %s', async (query) => {
    const reply = await call('GET', `/api/matches/demo/leaderboard${query}`);
    expect(reply.status).toBe(200);
    const board = leaderboardResponse.parse(reply.body).leaderboard;
    expect(board.map((e) => e.rank)).toEqual(board.map((_, i) => i + 1));
    expect(JSON.stringify(reply.body)).not.toContain('@');
  });
  it('refuses an unknown scope and match', async () => {
    expect((await call('GET', '/api/matches/demo/leaderboard?scope=x')).status).toBe(400);
    expectError(await call('GET', '/api/matches/nope/leaderboard'), 404, 'MATCH_NOT_FOUND');
  });
});

describe('chat', () => {
  it('posts a message and shows it in the public history', async () => {
    const reply = await call('POST', CHAT, { token, body: { text: '  What a shot!  ' } });
    expect(reply.status).toBe(201);
    const { message } = chatResponse.parse(reply.body);
    expect(message).toMatchObject({ matchId: 'demo', text: 'What a shot!', user: { name: 'Asha' } });
    const history = await call('GET', CHAT);
    expect(history.status).toBe(200);
    expect(chatHistoryResponse.parse(history.body).messages).toContainEqual(message);
  });
  it('answers 422 to abuse, then 429 to the sixth message within 10 seconds', async () => {
    const other = (await call('POST', '/api/auth/signup', { body: newFan() })).body.token;
    for (let i = 0; i < 5; i++) {
      expectError(await call('POST', CHAT, { token: other, body: { text: 'fuck you' } }), 422, 'MESSAGE_BLOCKED');
    }
    const sixth = await call('POST', CHAT, { token: other, body: { text: 'Great shot' } });
    expectError(sixth, 429, 'RATE_LIMITED');
    expect(Number(sixth.headers.get('retry-after'))).toBeGreaterThan(0);
  });
  it.each([[{}], [{ text: '' }], [{ text: '   ' }], [{ text: 'a'.repeat(281) }], [{ text: 5 }], [{ text: 'a\u0000b' }]])(
    'refuses %j', async (body) => expectError(await call('POST', CHAT, { token, body }), 400, 'INVALID_INPUT'));
  it('refuses no token, an unknown match and a bad page', async () => {
    expectError(await call('POST', CHAT, { body: { text: 'hi' } }), 401, 'UNAUTHENTICATED');
    expectError(await call('POST', '/api/matches/nope/chat', { token, body: { text: 'hi' } }), 404, 'MATCH_NOT_FOUND');
    expect((await call('GET', `${CHAT}?before=x`)).status).toBe(400);
    expect((await call('GET', `${CHAT}?before=99999999999999999999`)).status).toBeLessThan(500);
  });
});

describe('POST /api/matches/:id/ask', () => {
  const ASK = '/api/matches/demo/ask';
  it.each(['Who is the top scorer?', 'What is the score?', 'Who won the 1983 World Cup?', 'zxqv', '😀', '{{score}} ${1} %s'])('answers %s', async (question) => {
    const reply = await call('POST', ASK, { token, body: { question } });
    expect(reply.status).toBe(200);
    const { answer, asOfSeq } = askResponse.parse(reply.body);
    expect(answer.trim()).not.toBe('');
    expect(asOfSeq).toBeGreaterThan(0);
  });
  it('refuses to invent an answer', async () => {
    const reply = await call('POST', ASK, { token, body: { question: "What is Rao's career average?" } });
    expect(reply.body.kind).toBe('refused');
  });
  it.each([[{}], [{ question: '' }], [{ question: 'a'.repeat(301) }], [{ question: 7 }]])('refuses %j', async (body) =>
    expectError(await call('POST', ASK, { token, body }), 400, 'INVALID_INPUT'));
  it('refuses no token and an unknown match', async () => {
    expectError(await call('POST', ASK, { body: { question: 'score?' } }), 401, 'UNAUTHENTICATED');
    expectError(await call('POST', '/api/matches/nope/ask', { token, body: { question: 'score?' } }), 404, 'MATCH_NOT_FOUND');
  });
});
