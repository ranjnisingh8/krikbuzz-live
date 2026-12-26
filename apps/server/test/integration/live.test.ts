// Two instances on one database. Without Redis here, so these tests also prove that delivery
// between instances survives its absence. Redis itself is covered by test/load.ts.
import { setTimeout as sleep } from 'node:timers/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO, simulate } from '../../src/match/writer.ts';
import { createClient } from '../client.ts';
import { startInstance, startTestServer, type Instance } from '../test-server.ts';
import { range, watch, type Viewer } from '../viewer.ts';

let a: Instance;
let b: Instance;
let last = 0;
const bowl = async (count: number, on: Instance = a) => {
  for (let left = count; left > 0; left -= 36) last = (await simulate(on.db, DEMO, Math.min(36, left))).last;
  on.hub.ring(DEMO);
};
const open: Viewer[] = [];
const join = (on: Instance, since?: number, extra = '') => {
  const viewer = watch(on.baseUrl, `matchId=demo${since === undefined ? '' : `&since=${since}`}${extra}`);
  open.push(viewer);
  return viewer;
};

beforeAll(async () => {
  a = await startTestServer('live');
  b = await startInstance(a.databaseUrl);
  await bowl(1300); // more than two pages, and more than the ring
}, 180_000);
afterAll(async () => {
  open.forEach((v) => v.close());
  await Promise.all([a.close(), b.close()]);
});

it('since=0 sends every ball, then live ones, from either instance', async () => {
  const viewers = [join(a, 0), join(b, 0)];
  for (const v of viewers) await v.until(() => v.balls().length >= last);
  await bowl(3);
  for (const v of viewers) {
    await v.until(() => v.seqs().at(-1) === last);
    expect(v.seqs()).toEqual(range(1, last));
    expect(v.messages[0].type).toBe('ball'); // no opening message
    expect(v.messages.every((m) => (m.type === 'ball') === ('seq' in m))).toBe(true);
  }
  expect(viewers[0]!.balls()).toEqual(viewers[1]!.balls());
});

it('resumes after the last ball received', async () => {
  const v = join(a, last - 7);
  await v.until(() => v.balls().length === 7);
  expect(v.seqs()).toEqual(range(last - 6, last));
});

it('without since, sends only balls bowled after joining', async () => {
  const from = last;
  const v = join(b);
  await v.opened();
  await sleep(50);
  expect(v.balls()).toEqual([]);
  await bowl(2);
  await v.until(() => v.balls().length === 2);
  expect(v.seqs()).toEqual([from + 1, from + 2]);
});

it('tells a client that is ahead of the server, then continues', async () => {
  const from = last;
  const v = join(a, last + 500);
  await v.until(() => v.messages.length >= 1);
  expect(v.messages[0]).toEqual({ type: 'resync', lastSeq: from });
  await bowl(1);
  await v.until(() => v.seqs().at(-1) === from + 1);
});

it('marks the end of replay only when asked', async () => {
  const v = join(a, last - 2, '&sync=1');
  await v.until(() => v.messages.length >= 3);
  expect(v.messages[2]).toEqual({ type: 'sync', lastSeq: last });
});

it.each([
  ['bad since', 'matchId=demo&since=-1', 400],
  ['fractional since', 'matchId=demo&since=1.5', 400],
  ['empty since', 'matchId=demo&since=', 400],
  ['no match', 'since=0', 400],
  ['unknown match', 'matchId=nope&since=0', 404],
])('refuses %s', async (_name, query, status) => {
  const v = watch(a.baseUrl, query);
  await v.until(() => v.refused() !== null);
  expect(v.refused()).toBe(status);
});

it('survives anything a client sends', async () => {
  const v = join(a, last);
  await v.opened();
  v.socket.send('hello');
  v.socket.send(Buffer.from([1, 2, 3]));
  await bowl(1);
  await v.until(() => v.balls().length === 1);
});

describe('while balls are being bowled quickly on both instances', () => {
  it('100 viewers joining, leaving and resuming each see an unbroken sequence', async () => {
    const startSeq = last;
    let bowling = true;
    const bowlers = Promise.all(
      [a, b].map(async (on) => {
        while (bowling) {
          await simulate(on.db, DEMO, 1);
          on.hub.ring(DEMO);
        }
      }),
    );
    const stop = () => (bowling = false);
    const results = await Promise.all(
      range(1, 100).map(async (i) => {
        const from = i % 10 === 0 ? 0 : startSeq - ((i * 37) % 700);
        const seen: number[] = [];
        for (let visit = 0; visit < 3; visit++) {
          await sleep((i * 13 + visit * 7) % 60);
          const v = join((i + visit) % 2 ? a : b, from + seen.length);
          const enough = 10 + ((i * visit) % 20);
          await v.until(() => v.balls().length >= enough, 20_000);
          v.socket.terminate(); // cut off without a goodbye
          seen.push(...v.seqs());
        }
        return { from, seen };
      }),
    ).finally(stop);
    await bowlers;
    last = (await a.db.query('SELECT last_seq FROM matches')).rows[0].last_seq;
    for (const { from, seen } of results) expect(seen).toEqual(range(from + 1, from + seen.length));
    expect(last - startSeq).toBeGreaterThan(20);
  }, 60_000);
});

describe('GET /balls', () => {
  const get = (on: Instance, query = '') => createClient(on.baseUrl)('GET', `/api/matches/demo/balls${query}`);

  it('returns exactly what the WebSocket sends', async () => {
    const v = join(b, 0);
    await v.until(() => v.balls().length >= last);
    const { body } = await get(a, '?since=0');
    expect(body.balls).toEqual(v.balls());
    expect((await get(b)).body).toEqual(body);
  });

  it('returns the rest after since, pages only when asked, and nothing beyond the end', async () => {
    const seq = (r: any) => r.body.balls.map((x: any) => x.seq);
    expect(seq(await get(a, `?since=${last - 3}`))).toEqual(range(last - 2, last));
    const page = await get(a, '?since=490&limit=30');
    expect(seq(page)).toEqual(range(491, 520));
    expect(page.body.nextSince).toBe(520);
    expect((await get(a, `?since=${last}`)).body).toEqual({ balls: [] });
    expect((await get(a, '?since=999999&limit=5')).body).toEqual({ balls: [], nextSince: 999999 });
  });

  it('cuts the connection instead of returning a partial list', async () => {
    const { rows } = await a.db.query('SELECT to_jsonb(c) AS c, b.id FROM commentary c JOIN balls b ON b.id = c.ball_id WHERE b.seq = 900');
    await a.db.query('DELETE FROM commentary WHERE ball_id = $1', [rows[0].id]);
    await sleep(5100); // let shared pages expire
    await expect(get(a, '?since=0')).rejects.toThrow();
    await a.db.query("INSERT INTO commentary (ball_id, text, source) VALUES ($1, 'back', 'template')", [rows[0].id]);
  }, 20_000);
});

it('a restarting instance says goodbye with 1001, and viewers resume on the other', async () => {
  const c = await startInstance(a.databaseUrl);
  const v = join(c, last - 1);
  await v.until(() => v.balls().length === 1);
  await c.close();
  await v.until(() => v.closeCode() !== null);
  expect(v.closeCode()).toBe(1001);
  const missed = last;
  await bowl(3);
  const again = join(b, missed);
  await again.until(() => again.balls().length === 3);
  expect(again.seqs()).toEqual(range(missed + 1, last));
});
