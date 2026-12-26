// Runs two real server processes against PostgreSQL and Redis, with 50 viewers, and checks the
// realtime requirements. Usage: npm run load -- [seconds=60] [stored balls=0] [full replays=2]
//
// All 50 viewers are also fans who call every over and chat, unless FANS=0.
// Phases: steady play, one instance killed without warning, everybody reconnecting at once, and
// Redis paused. Every viewer must see every ball exactly once, in order, within 1 s.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Ball } from '@krikbuzz/contract';
import { WebSocket } from 'ws';
import { createDb } from '../src/db.ts';
import { ensureDemo } from '../src/match/writer.ts';
import { migrate } from '../src/migrate.ts';
import { addHistory } from './history.ts';
import { freshDatabase, TEST_ADMIN, TEST_SECRET } from './test-server.ts';

const VIEWERS = 50;
const seconds = Number(process.argv[2] ?? 60);
const stored = Number(process.argv[3] ?? 0);
const replays = Number(process.argv[4] ?? 2);
const pauseRedis = !process.env.CI; // needs this machine's Docker Compose
const PORTS = [3101, 3102];
const problems: string[] = [];

// --- Database, optionally with a long history ----------------------------------------------
const databaseUrl = await freshDatabase('load');
const db = createDb(databaseUrl);
await migrate(db);
await ensureDemo(db, 5000);
let start = 0;
if (stored) {
  await db.query('DELETE FROM overs; DELETE FROM innings; DELETE FROM rounds');
  const rounds = Math.ceil(stored / 230);
  start = await addHistory(db, 'demo', rounds);
  await db.query("UPDATE matches SET last_seq = $1, current_round = $2 + 1 WHERE id = 'demo'", [start, rounds]);
  await db.query(
    `INSERT INTO rounds (match_id, round_no, seed, status, bat_first_team_id) VALUES ('demo', $1 + 1, 7, 'live', 'COM')`, [rounds]);
  await db.query(
    `WITH i AS (INSERT INTO innings (match_id, round_no, innings_no, batting_team_id, bowling_team_id)
       VALUES ('demo', $1 + 1, 1, 'COM', 'TID'), ('demo', $1 + 1, 2, 'TID', 'COM') RETURNING id)
     INSERT INTO overs (innings_id, over_no) SELECT id, n FROM i, generate_series(0, 19) n`, [rounds]);
  await db.query('ANALYZE');
}

// --- Two instances -------------------------------------------------------------------------
const processes: ChildProcess[] = [];
async function launch(i: number) {
  processes[i] = spawn(process.execPath, ['--import', 'tsx', 'apps/server/src/index.ts'], {
    env: {
      ...process.env, PORT: String(PORTS[i]), DATABASE_URL: databaseUrl, JWT_SECRET: TEST_SECRET,
      ADMIN_EMAIL: TEST_ADMIN.email, ADMIN_PASSWORD: TEST_ADMIN.password, LOG_LEVEL: 'fatal',
    },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let n = 0; ; n++) {
    if (await fetch(`http://127.0.0.1:${PORTS[i]}/api/health`).then((r) => r.ok, () => false)) return;
    if (n > 150) throw new Error(`Instance ${i + 1} did not start`);
    await sleep(200);
  }
}
const kill = (i: number) => processes[i]!.kill('SIGKILL');

// --- Viewers, which reconnect as our own client will ----------------------------------------
type Other = { type: string; message: { id: number; createdAt: string } };
const others: Record<string, number> = {};
let phase = 'steady';
const delays: Record<string, number[]> = {};
let spread = 0; // reconnect wait, in ms
class Viewer {
  last = start;
  count = 0;
  reconnects = 0;
  socket!: WebSocket;
  stopped = false;
  chats: number[] = [];
  other(m: Other) {
    others[m.type] = (others[m.type] ?? 0) + 1;
    if (m.type !== 'chat') return;
    // Never twice on one connection. After a reconnection, the contract allows a repeat.
    if (m.message.id <= (this.chats.at(-1) ?? 0)) problems.push(`viewer ${this.id}: chat ${m.message.id} after ${this.chats.at(-1)} during ${phase}, ${this.reconnects} reconnects`);
    this.chats.push(m.message.id);
    (delays['chat'] ??= []).push(Date.now() - Date.parse(m.message.createdAt));
  }
  constructor(readonly id: number) {
    this.connect();
  }
  connect() {
    const port = PORTS[(this.id + this.reconnects) % 2];
    this.socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${this.last}`);
    this.chats = [];
    let caughtUp = false; // delay is only meaningful for balls bowled while connected
    const opened = Date.now();
    this.socket.on('message', (data) => {
      const now = Date.now();
      const ball = JSON.parse(String(data)) as Ball;
      if (ball.type !== 'ball') return void this.other(ball as unknown as Other);
      if (ball.seq !== this.last + 1) problems.push(`viewer ${this.id}: ${this.last} then ${ball.seq}`);
      this.last = ball.seq;
      this.count++;
      const at = Date.parse(ball.ts);
      if (at > opened + 200) caughtUp = true;
      if (caughtUp) (delays[phase] ??= []).push(now - at);
    });
    this.socket.on('error', () => {});
    this.socket.on('close', () => {
      if (this.stopped) return;
      this.reconnects++;
      setTimeout(() => this.connect(), 50 + Math.random() * spread);
    });
  }
}

/** One fan: signs up, then calls each over once and chats every 4 seconds. */
async function fan(i: number, playing: () => boolean, replies: Record<string, number>) {
  const call = async (method: string, path: string, token?: string, body?: unknown) => {
    for (let n = 0; ; n++) {
      try {
        const res = await fetch(`http://127.0.0.1:${PORTS[(i + n) % 2]}/api${path}`, {
          method, signal: AbortSignal.timeout(5000),
          headers: { 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }) },
          ...(body !== undefined && { body: JSON.stringify(body) }),
        });
        if (method === 'POST') {
          const key = `${path.split('/').pop()} ${res.status}`;
          replies[key] = (replies[key] ?? 0) + 1;
        }
        return (await res.json()) as any;
      } catch (error) {
        if (n > 5) throw error; // one instance may be down, never both
      }
    }
  };
  await sleep(i * 60);
  const { token } = await call('POST', '/auth/signup', undefined, {
    email: `load-${i}@example.com`, password: 'secret123', name: `Fan ${i}`,
  });
  let called = '';
  for (let turn = 0; playing(); turn++) {
    const next = (await call('GET', '/matches')).matches[0].nextPrediction;
    if (next && called !== JSON.stringify(next)) {
      called = JSON.stringify(next);
      await call('POST', '/matches/demo/predictions', token, {
        round: next.round, innings: next.innings, over: next.over, bucket: ['0-5', '6-10', '11+'][(i + turn) % 3],
      });
    }
    if (turn % 4 === i % 4) await call('POST', '/matches/demo/chat', token, { text: 'What a shot!' });
    await sleep(1000);
  }
}

try {
  await Promise.all([launch(0), launch(1)]);
  const viewers = Array.from({ length: VIEWERS }, (_, i) => new Viewer(i));

  if (stored) {
    // Everything again from ball 1, while the 50 others must stay on time.
    phase = 'full replay beside';
    const began = Date.now();
    const seen = await Promise.all(
      Array.from({ length: replays }, (_, i) => i % 2).map(
        (i) =>
          new Promise<number>((resolve, reject) => {
            const ws = new WebSocket(`ws://127.0.0.1:${PORTS[i]}/ws?matchId=demo&since=0`);
            let last = 0;
            ws.on('message', (d) => {
              // Reading only `seq` keeps this script from becoming the bottleneck.
              const found = /^\{"type":"ball","seq":(\d+)/.exec(String(d));
              if (!found) return; // chat and scores
              const seq = Number(found[1]);
              if (seq !== last + 1) reject(new Error(`replay: ${last} then ${seq}`));
              last = seq;
              if (last >= start) {
                ws.close();
                resolve(last);
              }
            });
            ws.on('close', () => reject(new Error(`replay ended at ${last}`)));
          }),
      ),
    );
    console.log(`since=0 over WebSocket: ${replays} viewers, ${seen[0]} balls each in ${((Date.now() - began) / 1000).toFixed(1)} s`);
    const http = Date.now();
    const res = await fetch(`http://127.0.0.1:${PORTS[0]}/api/matches/demo/balls?since=0`);
    const { balls } = (await res.json()) as { balls: Ball[] };
    if (balls.length < start || balls.some((b, i) => b.seq !== i + 1)) problems.push('HTTP since=0 is incomplete');
    console.log(`since=0 over HTTP: ${balls.length} balls in ${((Date.now() - http) / 1000).toFixed(1)} s`);
  }

  phase = 'steady';
  let playing = process.env.FANS !== '0';
  const replies: Record<string, number> = {};
  const fans = playing ? Array.from({ length: VIEWERS }, (_, i) => fan(i, () => playing, replies)) : [];
  await sleep(seconds * 1000);

  phase = 'instance 1 killed';
  kill(0);
  await sleep(10_000);
  await launch(0);

  phase = 'mass reconnect';
  viewers.forEach((v) => v.socket.terminate());
  await sleep(8_000);

  if (pauseRedis) {
    phase = 'Redis paused';
    execFileSync('docker', ['compose', 'pause', 'redis'], { stdio: 'ignore' });
    try {
      await sleep(10_000);
    } finally {
      execFileSync('docker', ['compose', 'unpause', 'redis'], { stdio: 'ignore' });
    }
    phase = 'Redis back';
    await sleep(6_000);
  }

  if (playing) {
    playing = false;
    await Promise.all(fans);
    await sleep(1500); // for the last over to be scored
    const { rows: wrong } = await db.query(
      `SELECT user_id FROM (
         SELECT user_id, sum(points) AS points, count(*) AS n FROM predictions WHERE status = 'settled' GROUP BY 1) c
       FULL JOIN (SELECT user_id, points, predictions FROM leaderboard_entries WHERE scope = 'all') l USING (user_id)
       WHERE c.points IS DISTINCT FROM l.points OR c.n IS DISTINCT FROM l.predictions`);
    if (wrong.length) problems.push(`${wrong.length} fans have a wrong total`);
    const { rows: scored } = await db.query("SELECT count(*) AS n FROM predictions WHERE status = 'settled'");
    if (!scored[0].n) problems.push('no prediction was scored');
    console.log(`fans: ${scored[0].n} calls scored; replies ${JSON.stringify(replies)}; live messages ${JSON.stringify(others)}`);
    if (Object.keys(replies).some((k) => / 500$/.test(k))) problems.push('a request failed with 500');
  }

  // --- Verdict ------------------------------------------------------------------------------
  const { rows } = await db.query<{ last: number; gap: number }>(
    `SELECT max(seq) AS last, max(gap)::float8 AS gap FROM (
       SELECT seq, extract(epoch FROM created_at - lag(created_at) OVER (ORDER BY seq)) AS gap
       FROM balls WHERE seq > $1) t`, [start + 1],
  );
  const target = rows[0]!.last;
  for (let n = 0; n < 30 && viewers.some((v) => v.last < target); n++) await sleep(100);
  viewers.forEach((v) => {
    v.stopped = true;
    if (v.last < target || v.count !== v.last - start) {
      problems.push(`viewer ${v.id} got ${v.count} balls up to ${v.last} of ${target}`);
    }
    v.socket.close();
  });
  console.log(`${VIEWERS} viewers, ${target - start} balls, longest gap between balls ${rows[0]!.gap.toFixed(2)} s`);
  if (rows[0]!.gap > 3) problems.push('more than 3 s between balls');
  for (const [name, list] of Object.entries(delays)) {
    list.sort((x, y) => x - y);
    const at = (q: number) => list[Math.min(list.length - 1, Math.floor(list.length * q))]!;
    console.log(`${name.padEnd(20)} ${String(list.length).padStart(6)} received   median ${at(0.5)} ms   99% ${at(0.99)} ms   max ${at(1)} ms`);
    if (at(1) > 1000) problems.push(`${name}: a ball took ${at(1)} ms`);
  }
} catch (error) {
  problems.push(String(error));
} finally {
  processes.forEach((p) => p.kill('SIGKILL'));
  await db.end();
}
console.log(problems.length ? `FAILED\n${problems.slice(0, 20).join('\n')}` : 'PASSED');
process.exit(problems.length ? 1 : 0);
