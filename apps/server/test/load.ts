// Runs two real server processes against PostgreSQL and Redis, with 50 viewers, and checks the
// realtime requirements. Usage: npm run load -- [seconds=60] [stored balls=0] [full replays=2]
//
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
let phase = 'steady';
const delays: Record<string, number[]> = {};
let spread = 0; // reconnect wait, in ms
class Viewer {
  last = start;
  count = 0;
  reconnects = 0;
  socket!: WebSocket;
  stopped = false;
  constructor(readonly id: number) {
    this.connect();
  }
  connect() {
    const port = PORTS[(this.id + this.reconnects) % 2];
    this.socket = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=demo&since=${this.last}`);
    let caughtUp = false; // delay is only meaningful for balls bowled while connected
    const opened = Date.now();
    this.socket.on('message', (data) => {
      const now = Date.now();
      const ball = JSON.parse(String(data)) as Ball;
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
              const seq = Number(/"seq":(\d+)/.exec(String(d))![1]);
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
