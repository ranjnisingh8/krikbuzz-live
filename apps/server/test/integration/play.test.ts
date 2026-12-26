import { randomUUID } from 'node:crypto';
import type { Ball } from '@krikbuzz/contract';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { transaction } from '../../src/db.ts';
import { bowlIfDue, DEMO, simulate } from '../../src/match/writer.ts';
import { bucketFor, pointsFor, predict } from '../../src/play/predictions.ts';
import { leaderboard } from '../../src/play/leaderboard.ts';
import { settle } from '../../src/play/settle.ts';
import { createClient, newFan } from '../client.ts';
import { insert } from '../history.ts';
import { startInstance, startTestServer, type Instance } from '../test-server.ts';
import { range, watch } from '../viewer.ts';

// Two instances without Redis: whatever one does, the other must find in the database.
let one: Instance;
let two: Instance;
beforeAll(async () => {
  one = await startTestServer('play');
  two = await startInstance(one.databaseUrl);
});
afterAll(() => Promise.all([one.close(), two.close()]));

const q = async (sql: string, values: unknown[] = []) => (await one.db.query(sql, values)).rows;
const BUCKETS = ['0-5', '6-10', '11+'] as const;

/** Fans made directly in the database: password hashing would dominate the test time. */
async function fans(count: number): Promise<string[]> {
  const users = range(1, count).map((i) => {
    const id = randomUUID();
    return { id, email: `${id}@example.com`, name: `Fan ${i}`, password_hash: 'x', role: 'fan', created_at: new Date() };
  });
  await insert(one.db, 'users', users);
  return users.map((u) => u.id);
}
const signup = async () =>
  (await createClient(one.baseUrl)('POST', '/api/auth/signup', { body: newFan() })).body as { token: string; user: { id: string } };

/** The next over that has not begun, in this round. */
const nextOpen = async () =>
  (await q(`SELECT o.id, i.round_no AS round, i.innings_no AS innings, o.over_no AS over
    FROM matches m JOIN innings i ON i.match_id = m.id AND i.round_no = m.current_round
    JOIN overs o ON o.innings_id = i.id AND o.status = 'open' ORDER BY i.innings_no, o.over_no LIMIT 1`))[0];
const overStatus = async (id: string) => (await q('SELECT status FROM overs WHERE id = $1', [id]))[0].status as string;
/** Bowls until an over is past the given state. */
async function bowlUntil(id: string, done: (status: string) => boolean) {
  while (!done(await overStatus(id))) await simulate(one.db, DEMO, 1);
}

it('scores buckets as specified', () => {
  expect([0, 5, 6, 10, 11, 36].map(bucketFor)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+']);
  expect(BUCKETS.map((called) => BUCKETS.map((actual) => pointsFor(called, actual)))).toEqual([
    [10, 3, 0], [3, 10, 3], [0, 3, 10],
  ]);
});

it('keeps one of 20 simultaneous predictions from one fan', async () => {
  const { token } = await signup();
  const over = await nextOpen();
  const replies = await Promise.all(range(1, 20).map((i) =>
    createClient((i % 2 ? one : two).baseUrl)('POST', '/api/matches/demo/predictions', {
      token, body: { round: over.round, innings: over.innings, over: over.over, bucket: BUCKETS[i % 3] },
    })));
  expect(replies.filter((r) => r.status === 201)).toHaveLength(1);
  expect(replies.filter((r) => r.body.error?.code === 'ALREADY_PREDICTED')).toHaveLength(19);
});

it('accepts no prediction after the first ball, however close the race', async () => {
  let accepted = 0;
  for (let n = 0; n < 5; n++) {
    const over = await nextOpen();
    const call = { round: over.round, innings: over.innings, over: over.over, bucket: '6-10' as const };
    const ids = await fans(200);
    let refused = 0;
    let kept = 0;
    // Four queues of fans keep calling until they are refused, while the over before is played.
    const fan = async (db: Instance['db']) => {
      while (ids.length) {
        try {
          await predict(db, DEMO, ids.pop()!, call);
          kept++;
        } catch (error) {
          expect(error).toMatchObject({ code: 'OVER_LOCKED' });
          refused++;
          return;
        }
      }
    };
    const before = (await q('SELECT count(*) FROM predictions WHERE over_id = $1', [over.id]))[0].count;
    const callers = Promise.all([fan(one.db), fan(two.db), fan(one.db), fan(two.db)]);
    await bowlUntil(over.id, (s) => s !== 'open');
    // Once the ball is committed, the count can never change again.
    const crowd = async () => (await q('SELECT count(*) FROM predictions WHERE over_id = $1', [over.id]))[0].count;
    const atLock = await crowd();
    await callers;
    expect(await crowd()).toBe(atLock);
    expect(atLock - before).toBe(kept);
    if (ids.length) expect(refused).toBe(4);
    accepted += kept;
  }
  expect(accepted).toBeGreaterThan(0);
});

it('a ball waits for a prediction in progress, and later ones are refused', async () => {
  const over = await nextOpen();
  // Play up to the end of the over before it.
  while (true) {
    const [now] = await q(`SELECT status, legal_balls FROM overs WHERE innings_id = (SELECT innings_id FROM overs WHERE id = $1)
      AND over_no = $2`, [over.id, over.over - 1]);
    if (over.over === 0 || !now || now.status !== 'live') break;
    await simulate(one.db, DEMO, 1);
  }
  if ((await overStatus(over.id)) !== 'open') return; // the innings ended first
  const [early, late] = await fans(2);
  const client = await one.db.connect();
  await client.query('BEGIN');
  await client.query('SELECT 1 FROM overs WHERE id = $1 FOR SHARE', [over.id]);
  await client.query("INSERT INTO predictions (user_id, over_id, bucket) VALUES ($1, $2, '0-5')", [early, over.id]);
  let bowled = false;
  const ball = simulate(two.db, DEMO, 1).then(() => (bowled = true));
  await new Promise((r) => setTimeout(r, 400));
  expect(bowled).toBe(false);
  await client.query('COMMIT');
  client.release();
  await ball;
  await expect(predict(one.db, DEMO, late!, { round: over.round, innings: over.innings, over: over.over, bucket: '0-5' }))
    .rejects.toMatchObject({ code: 'OVER_LOCKED' });
});

it('settles each call once when many attempts race, and matches a full recount', async () => {
  const ids = await fans(30);

  for (let n = 0; n < 8; n++) {
    const over = await nextOpen();
    await Promise.all(ids.map((id, i) =>
      predict(one.db, DEMO, id, { round: over.round, innings: over.innings, over: over.over, bucket: BUCKETS[(i + n) % 3]! })));
    await bowlUntil(over.id, (s) => s !== 'open' && s !== 'live');
    await Promise.all(range(1, 10).map((i) => settle((i % 2 ? one : two).db, DEMO)));
  }
  const wrong = await q(
    `SELECT p.id FROM predictions p JOIN overs o ON o.id = p.over_id
     WHERE p.status = 'settled' AND p.points <> CASE
       abs(array_position(ARRAY['0-5','6-10','11+'], p.bucket)
         - CASE WHEN o.runs <= 5 THEN 1 WHEN o.runs <= 10 THEN 2 ELSE 3 END) WHEN 0 THEN 10 WHEN 1 THEN 3 ELSE 0 END`);
  expect(wrong).toEqual([]);
  // Totals recounted from the calls themselves, for the whole match and for each round.
  const mismatches = await q(
    `WITH calls AS (
       SELECT p.user_id, p.points, i.round_no FROM predictions p JOIN overs o ON o.id = p.over_id
       JOIN innings i ON i.id = o.innings_id WHERE p.status = 'settled'
     ), expected AS (
       SELECT scope, user_id, sum(points) AS points, count(*) FILTER (WHERE points = 10) AS exact, count(*) AS n
       FROM calls, unnest(ARRAY['all', 'round:' || round_no]) scope GROUP BY scope, user_id
     )
     SELECT * FROM expected e FULL JOIN leaderboard_entries l USING (scope, user_id)
     WHERE e.points IS DISTINCT FROM l.points OR e.exact IS DISTINCT FROM l.exact OR e.n IS DISTINCT FROM l.predictions`);
  expect(mismatches).toEqual([]);
  const board = await leaderboard(one.db, DEMO, 'all');
  expect(board.length).toBeGreaterThanOrEqual(30);
  expect(board.map((e) => e.rank)).toEqual(range(1, board.length));
  for (const [i, e] of board.slice(1).entries()) {
    const above = board[i]!;
    expect(above.points > e.points || (above.points === e.points && above.exact >= e.exact)).toBe(true);
  }
});

it('a crash while settling leaves nothing half done, and the sweep finishes it', async () => {
  const over = await nextOpen();
  const [id] = await fans(1);
  await predict(one.db, DEMO, id!, { round: over.round, innings: over.innings, over: over.over, bucket: '6-10' });
  await q('ALTER TABLE leaderboard_entries ADD CONSTRAINT broken CHECK (false) NOT VALID');
  try {
    await bowlUntil(over.id, (s) => s !== 'open' && s !== 'live');
    if ((await overStatus(over.id)) === 'void') return;
    await expect(settle(one.db, DEMO)).rejects.toThrow(/broken/);
    expect(await overStatus(over.id)).toBe('completed');
    expect(await q('SELECT points FROM predictions WHERE user_id = $1', [id])).toEqual([{ points: null }]);
  } finally {
    await q('ALTER TABLE leaderboard_entries DROP CONSTRAINT broken');
  }
  for (let n = 0; n < 50 && (await overStatus(over.id)) !== 'settled'; n++) await new Promise((r) => setTimeout(r, 100));
  expect(await overStatus(over.id)).toBe('settled');
  expect(await q('SELECT predictions FROM leaderboard_entries WHERE user_id = $1 AND scope = $2', [id, 'all']))
    .toEqual([{ predictions: 1 }]);
});

it('cancels calls on overs that are never bowled', async () => {
  // Call every open over of a round, then play it out.
  const [id] = await fans(1);
  const { round } = await nextOpen();
  const open = await q(
    `SELECT i.innings_no AS innings, o.over_no AS over FROM overs o JOIN innings i ON i.id = o.innings_id
     WHERE i.match_id = 'demo' AND i.round_no = $1 AND o.status = 'open'`, [round]);
  for (const o of open) await predict(one.db, DEMO, id!, { round, innings: o.innings, over: o.over, bucket: '6-10' });
  while ((await q("SELECT current_round AS n FROM matches"))[0].n === round) await simulate(one.db, DEMO, 6);
  await settle(one.db, DEMO);
  const rows = await q(
    `SELECT o.status AS over, p.status, p.points FROM predictions p JOIN overs o ON o.id = p.over_id WHERE p.user_id = $1`, [id]);
  expect(rows).toHaveLength(open.length);
  for (const r of rows) {
    expect(['settled', 'void']).toContain(r.over);
    expect(r.status).toBe(r.over);
    expect(r.points === null).toBe(r.over === 'void');
  }
});

describe('live updates', () => {
  it('reach viewers of both instances once each, without Redis', async () => {
    const viewers = [one, two].map((s) => watch(s.baseUrl, 'matchId=demo&since=0'));
    const [{ last_seq }] = await q('SELECT last_seq FROM matches');
    await Promise.all(viewers.map((v) => v.until(() => v.seqs().at(-1) === last_seq)));
    const { token } = await signup();
    const from = viewers.map((v) => v.messages.length);
    const over = await nextOpen();
    await createClient(one.baseUrl)('POST', '/api/matches/demo/predictions', {
      token, body: { round: over.round, innings: over.innings, over: over.over, bucket: '11+' },
    });
    const sent = await createClient(two.baseUrl)('POST', '/api/matches/demo/chat', { token, body: { text: 'What a shot!' } });
    expect(sent.status).toBe(201);
    await bowlUntil(over.id, (s) => s !== 'open' && s !== 'live');
    const after = (i: number, type: string) => viewers[i]!.messages.slice(from[i]).filter((m) => m.type === type);
    const same = (m: any) => m.round === over.round && m.innings === over.innings && m.over === over.over;
    await Promise.all(viewers.map((v, i) => v.until(() => after(i, 'leaderboard').length > 0 && after(i, 'over_settled').some(same))));
    for (const i of [0, 1]) {
      expect(after(i, 'chat').map((m) => m.message)).toEqual([sent.body.message]);
      expect(after(i, 'prediction_lock').filter(same)).toEqual([
        { type: 'prediction_lock', round: over.round, innings: over.innings, over: over.over, crowd: { '0-5': 0, '6-10': 0, '11+': 1 } },
      ]);
      const [settled] = after(i, 'over_settled').filter(same);
      const balls = viewers[i]!.balls().filter((b: Ball) => same(b));
      expect(settled.runs).toBe(balls.reduce((sum, b) => sum + b.runs.total, 0));
      expect(settled.bucket).toBe(bucketFor(settled.runs));
    }
    viewers.forEach((v) => v.close());
  });
});

describe('chat', () => {
  it('lets through exactly 5 of 20 simultaneous messages across two instances', async () => {
    const { token } = await signup();
    const say = (i: number, text = 'Great shot') =>
      createClient((i % 2 ? one : two).baseUrl)('POST', '/api/matches/demo/chat', { token, body: { text } });
    const replies = await Promise.all(range(1, 20).map((i) => say(i)));
    expect(replies.filter((r) => r.status === 201)).toHaveLength(5);
    const refused = replies.filter((r) => r.status === 429);
    expect(refused).toHaveLength(15);
    const wait = Math.max(...refused.map((r) => Number(r.headers.get('retry-after'))));
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(10);
    await q("UPDATE chat_attempts SET at = at - interval '10 s'"); // instead of waiting
    expect((await say(1)).status).toBe(201);
  });

  it('counts blocked messages, and stores neither them nor unchecked ones', async () => {
    const { token, user } = await signup();
    const say = async (text: string) =>
      (await createClient(one.baseUrl)('POST', '/api/matches/demo/chat', { token, body: { text } })).status;
    expect(await say('f u c k you')).toBe(422);
    expect(await say('some zxqv nobody knows')).toBe(503);
    expect([await say('bitch'), await say('bitch'), await say('bitch'), await say('Great shot')]).toEqual([422, 422, 422, 429]);
    expect(await q('SELECT 1 FROM chat_messages WHERE user_id = $1', [user.id])).toEqual([]);
  });

  it('gives increasing IDs and pages back through history without gaps', async () => {
    const [a, b, c] = await fans(3);
    await q(`INSERT INTO chat_messages (match_id, user_id, text, decided_by)
      SELECT 'demo', (ARRAY[$1, $2, $3]::uuid[])[1 + n % 3], 'message ' || n, 'test' FROM generate_series(1, 120) n`, [a, b, c]);
    await q("UPDATE chat_messages SET removed_at = now() WHERE text = 'message 60'");
    const call = createClient(two.baseUrl);
    const ids: number[] = [];
    let before = '';
    for (;;) {
      const { messages } = (await call('GET', `/api/matches/demo/chat${before}`)).body;
      if (!messages.length) break;
      expect(messages.length).toBeLessThanOrEqual(50);
      ids.unshift(...messages.map((m: { id: number }) => m.id));
      before = `?before=${messages[0].id}`;
    }
    expect(ids).toEqual((await q('SELECT id FROM chat_messages WHERE removed_at IS NULL ORDER BY id')).map((r) => r.id));
  });
});

it('play continues while many fans predict and chat', async () => {
  const over = await nextOpen();
  const ids = await fans(40);
  await q('UPDATE matches SET next_ball_at = now()');
  const [turn] = await Promise.all([
    bowlIfDue(two.db, DEMO, 1000),
    ...ids.map((id) => predict(one.db, DEMO, id, { round: over.round, innings: over.innings, over: over.over, bucket: '6-10' })
      .catch((e) => expect(e.code).toBe('OVER_LOCKED'))),
  ]);
  expect(turn.seq).not.toBeNull();
});

it('survives losing database connections in the middle of transactions', async () => {
  const slow = transaction(one.db, async (client) => {
    await client.query('SELECT 1');
    await new Promise((r) => setTimeout(r, 500));
    await client.query('SELECT 1');
  });
  const lost = expect(slow).rejects.toThrow();
  await new Promise((r) => setTimeout(r, 200));
  await two.db.query(
    "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND state = 'idle in transaction'");
  await lost;
  expect(await q('SELECT 1 AS ok')).toEqual([{ ok: 1 }]);
});
