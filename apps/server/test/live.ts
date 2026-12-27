// Watches a running site as 50 viewers, through its real address. Only reads; creates no accounts.
// Usage: npm run check:live -- <address> [seconds=45]
//
// Every viewer must see every ball once and in order, and balls must keep coming within 3 s.
// Connections may drop, because a server may be restarted during the run: viewers reconnect.
import { setTimeout as sleep } from 'node:timers/promises';
import type { Ball } from '@krikbuzz/contract';
import { WebSocket } from 'ws';

const site = new URL(process.argv[2] ?? 'http://127.0.0.1:3000');
const seconds = Number(process.argv[3] ?? 45);
const VIEWERS = 50;
const problems: string[] = [];

const page = await fetch(site);
if (!page.ok || !(await page.text()).includes('<div id="root"')) problems.push(`the page replied ${page.status}`);
const { matches } = (await (await fetch(new URL('/api/matches', site))).json()) as { matches: { id: string; lastSeq: number }[] };
const { id, lastSeq } = matches[0]!;

const arrived = new Map<number, number[]>(); // ball number -> arrival times
let reconnects = 0;
let stopped = false;
const sockets = new Set<WebSocket>();
const lasts: number[] = [];
function watch(viewer: number) {
  const url = new URL(`/ws?matchId=${id}&since=${(lasts[viewer] ??= lastSeq)}`, site);
  url.protocol = site.protocol.replace('http', 'ws');
  const socket = new WebSocket(url);
  sockets.add(socket);
  socket.on('message', (data) => {
    const ball = JSON.parse(String(data)) as Ball;
    if (ball.type !== 'ball') return;
    if (ball.seq !== lasts[viewer]! + 1) problems.push(`viewer ${viewer}: ${lasts[viewer]} then ${ball.seq}`);
    lasts[viewer] = ball.seq;
    arrived.set(ball.seq, [...(arrived.get(ball.seq) ?? []), Date.now()]);
  });
  socket.on('error', () => {});
  socket.on('close', () => {
    sockets.delete(socket);
    if (stopped) return;
    reconnects++;
    setTimeout(() => watch(viewer), 100 + Math.random() * 400);
  });
}
for (let i = 0; i < VIEWERS; i++) watch(i);
await sleep(seconds * 1000);
stopped = true;
for (const socket of sockets) socket.terminate();

const times = [...arrived].sort(([a], [b]) => a - b).map(([, t]) => ({ first: Math.min(...t), last: Math.max(...t) }));
const gaps = times.slice(1).map((t, i) => t.first - times[i]!.first);
const spreads = times.map((t) => t.last - t.first);
if (times.length < (seconds / 3) * 0.8) problems.push(`only ${times.length} balls in ${seconds} s`);
if (Math.max(...lasts) - Math.min(...lasts) > 1) problems.push('some viewers were left behind');
if (Math.max(...gaps) > 3000) problems.push(`${Math.max(...gaps)} ms without a ball`);
console.log(`${times.length} balls to ${VIEWERS} viewers in ${seconds} s, ${reconnects} reconnections`);
console.log(`between balls: at most ${Math.max(...gaps)} ms; first to last viewer: at most ${Math.max(...spreads)} ms`);
problems.slice(0, 10).forEach((p) => console.log(`  ${p}`));
console.log(problems.length ? 'FAILED' : 'PASSED');
process.exit(problems.length ? 1 : 0);
