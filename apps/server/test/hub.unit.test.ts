// The hub against a fake database and fake sockets, to reach timings a real network rarely shows.
import { EventEmitter } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { pino } from 'pino';
import { afterEach, expect, it } from 'vitest';
import type { WebSocket } from 'ws';
import { createHub, LIMITS } from '../src/live/hub.ts';
import type { StoredBall } from '../src/match/store.ts';
import { range } from './viewer.ts';

const hubs: { close(): void }[] = [];
afterEach(() => hubs.splice(0).forEach((h) => h.close()));

function setup(delay: () => number) {
  let last = 0;
  const slowly = async <T>(result: () => T) => {
    const value = result(); // like a database snapshot: taken now, delivered later
    await sleep(delay());
    return value;
  };
  const from = (after: number, limit: number): StoredBall[] =>
    range(after + 1, Math.min(last, after + limit)).map((seq) => ({ seq, json: String(seq) }));
  const store = {
    lastSeq: () => slowly(() => last),
    read: (_m: string, after: number, limit: number) => slowly(() => from(after, limit)),
    some: (_m: string, after: number) => slowly(() => from(after, 1 + (after % 7))),
  };
  const hub = createHub(store, pino({ level: 'silent' }));
  hubs.push(hub);
  return {
    hub, store,
    commit: () => ++last,
    last: () => last,
  };
}

class FakeSocket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  got: number[] = [];
  code = 0;
  constructor(private delay: () => number) {
    super();
  }
  send(text: string, done?: (error?: Error) => void) {
    this.got.push(Number(text));
    if (done) setTimeout(done, this.delay());
  }
  ping() {}
  close(code: number) {
    this.code = code;
    this.readyState = 3;
    this.emit('close');
  }
  terminate() {
    this.close(1006);
  }
}

it('never loses or repeats a ball, whatever the timing', async () => {
  const delay = () => (Math.random() < 0.5 ? 0 : Math.random() * 6);
  const { hub, store, commit, last } = setup(delay);
  for (let i = 0; i < 50; i++) commit();
  const viewers: { from: number; socket: FakeSocket }[] = [];
  let joining = true;
  const joiners = range(1, 300).map(async () => {
    await sleep(Math.random() * 800);
    const lastSeq = await store.lastSeq();
    const socket = new FakeSocket(delay);
    const from = Math.floor(Math.random() * (lastSeq + 1));
    viewers.push({ from, socket });
    await hub.join(socket as unknown as WebSocket, 'm', { since: from, sync: false, lastSeq });
  });
  void Promise.all(joiners).then(() => (joining = false));
  while (joining) {
    commit();
    if (Math.random() < 0.7) hub.ring('m'); // some notifications are lost
    await sleep(Math.random() * 4);
  }
  await sleep(LIMITS.checkMs + 200); // the timer recovers the lost ones
  expect(viewers).toHaveLength(300);
  for (const { from, socket } of viewers) expect(socket.got).toEqual(range(from + 1, last()));
}, 20_000);

it('closes a viewer that stops reading, and leaves the others alone', async () => {
  const { hub, commit, last } = setup(() => 0);
  const stuck = new FakeSocket(() => 0);
  const fine = new FakeSocket(() => 0);
  for (const s of [stuck, fine]) {
    await hub.join(s as unknown as WebSocket, 'm', { since: 0, sync: false, lastSeq: 0 });
  }
  stuck.bufferedAmount = LIMITS.unsentBytes + 1;
  commit();
  hub.ring('m');
  await sleep(30);
  expect([stuck.code, stuck.got]).toEqual([4008, []]);
  expect([fine.code, fine.got]).toEqual([0, [last()]]);
  expect(hub.viewers()).toBe(1);
});
