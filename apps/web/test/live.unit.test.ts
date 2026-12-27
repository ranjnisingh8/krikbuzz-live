import type { Ball } from '@krikbuzz/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLive } from '../src/live.ts';

const sockets: FakeSocket[] = [];
class FakeSocket {
  onopen?: () => void;
  onclose?: () => void;
  onmessage?: (event: { data: string }) => void;
  closed = false;
  constructor(readonly url: string) {
    sockets.push(this);
  }
  close() {
    this.closed = true;
    this.onclose?.();
  }
  send(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
}
const ball = (seq: number, round = 1): Ball => ({
  type: 'ball', seq, round, innings: 1, over: 0, runs: { total: 1 }, commentary: { text: 'bank', source: 'bank' },
  score: { runs: seq, wickets: 0, legalBalls: 1, runsNeeded: null },
}) as unknown as Ball;

let match: { id: string; round: number; innings: number; lastSeq: number; roundStartSeq: number; nextPrediction?: { round: number; innings: number; over: number } | null };
let failing = false;
const get = vi.fn(async (path: string): Promise<any> => {
  if (failing) throw new Error('offline');
  if (path === '/matches') return { matches: [{ nextPrediction: null, ...match }] };
  if (path.includes('/chat')) return { messages: [] };
  if (path.includes('/leaderboard')) return { leaderboard: [] };
  return { summary: null };
});
const settle = () => vi.advanceTimersByTimeAsync(20);
const newest = () => sockets.at(-1)!;
function start() {
  const live = createLive({ matchId: 'demo', get, socketUrl: 'ws://x/ws', WebSocket: FakeSocket as never, random: () => 0 });
  live.start();
  return live;
}
async function connected(lastSeq = 2) {
  match = { ...match, lastSeq };
  const live = start();
  await settle();
  newest().onopen!();
  for (let seq = 1; seq <= lastSeq; seq++) newest().send(ball(seq));
  await settle();
  return live;
}

beforeEach(() => {
  vi.useFakeTimers();
  sockets.length = 0;
  failing = false;
  match = { id: 'demo', round: 1, innings: 1, lastSeq: 2, roundStartSeq: 1 };
});
afterEach(() => vi.useRealTimers());

describe('live connection', () => {
  it('starts at the first ball of the current match', async () => {
    match = { ...match, round: 3, lastSeq: 250, roundStartSeq: 241 };
    start();
    await settle();
    expect(newest().url).toBe('ws://x/ws?matchId=demo&since=240');
  });

  it('is caught up only once the balls it missed have arrived', async () => {
    match = { ...match, lastSeq: 2 };
    const live = start();
    await settle();
    newest().onopen!();
    newest().send(ball(1));
    await settle();
    expect(live.store.get()).toMatchObject({ status: 'live', caughtUp: false });
    newest().send(ball(2));
    await settle();
    expect(live.store.get().caughtUp).toBe(true);
  });

  it('ignores a repeated ball, and asks again when one is missing instead of showing a gap', async () => {
    const live = await connected();
    newest().send(ball(2));
    newest().send(ball(4));
    await settle();
    expect(live.store.get().balls.map((b) => b.seq)).toEqual([1, 2]);
    await vi.advanceTimersByTimeAsync(300);
    expect(sockets).toHaveLength(2);
    expect(newest().url).toContain('since=2');
  });

  it('learns the next open over even if the over began before the connection was ready', async () => {
    match = { ...match, nextPrediction: { round: 1, innings: 1, over: 0 } };
    const live = start(); // reads the match just before over 0 begins
    await settle();
    match.nextPrediction = { round: 1, innings: 1, over: 1 };
    newest().onopen!(); // after the message that said so
    failing = true; // and the first attempt to ask again fails
    newest().send(ball(1));
    newest().send(ball(2));
    await settle();
    expect(live.store.get().match!.nextPrediction!.over).toBe(0);
    failing = false;
    newest().send(ball(3));
    await settle();
    expect(live.store.get().match!.nextPrediction!.over).toBe(1);
    const asked = get.mock.calls.length;
    newest().send(ball(4));
    await settle();
    expect(get.mock.calls.length).toBe(asked); // no more questions than needed
  });

  it('keeps everything on screen while reconnecting, then continues', async () => {
    const live = await connected();
    match.lastSeq = 4;
    newest().close();
    await settle();
    expect(live.store.get()).toMatchObject({ status: 'reconnecting' });
    expect(live.store.get().balls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(300);
    newest().onopen!();
    newest().send(ball(3));
    newest().send(ball(4));
    await settle();
    expect(live.store.get().status).toBe('live');
    expect(live.store.get().balls.map((b) => b.seq)).toEqual([1, 2, 3, 4]);
  });

  it('keeps trying while the server is away, less and less often', async () => {
    await connected();
    failing = true;
    get.mockClear();
    newest().close();
    await vi.advanceTimersByTimeAsync(60_000);
    const calls = get.mock.calls.length;
    expect(calls).toBeGreaterThan(5);
    failing = false;
    await vi.advanceTimersByTimeAsync(9000);
    expect(sockets).toHaveLength(2);
  });

  it('waits a random time that grows to at most about eight seconds', async () => {
    const delays: number[] = [];
    const real = globalThis.setTimeout;
    failing = true;
    const spy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: () => void, ms: number) => {
      if (ms >= 250) delays.push(ms);
      return real(fn, ms);
    }) as never);
    const live = createLive({ matchId: 'demo', get, socketUrl: 'ws://x/ws', WebSocket: FakeSocket as never, random: () => 1 });
    live.start();
    await vi.advanceTimersByTimeAsync(60_000);
    live.stop();
    spy.mockRestore();
    expect(delays.slice(0, 6)).toEqual([750, 1250, 2250, 4250, 8250, 8250]);
  });

  it('reconnects when the connection is open but silent', async () => {
    const live = await connected();
    await vi.advanceTimersByTimeAsync(9100);
    expect(live.store.get().status).toBe('reconnecting');
    expect(sockets[0]!.closed).toBe(true);
  });

  it('gives up on a connection that never opens, or stops before catching up', async () => {
    match.lastSeq = 5;
    start();
    await settle();
    await vi.advanceTimersByTimeAsync(9300);
    expect(sockets).toHaveLength(2);
    newest().onopen!();
    newest().send(ball(1));
    await vi.advanceTimersByTimeAsync(9300);
    expect(sockets).toHaveLength(3);
    expect(newest().url).toContain('since=1');
  });

  it('asks again for chat and the leaderboard when loading them fails', async () => {
    const live = await connected(0);
    const broken = get.getMockImplementation()!;
    let failures = 2;
    get.mockImplementation(async (path: string) => {
      if (path.includes('/chat') && failures-- > 0) throw new Error('busy');
      return path.includes('/chat') ? { messages: [{ id: 1 }] } : broken(path);
    });
    newest().close();
    await vi.advanceTimersByTimeAsync(8000);
    get.mockImplementation(broken);
    expect(live.store.get().chat).toHaveLength(1);
    live.stop();
  });

  it('moves to the next match and remembers how the last one ended', async () => {
    const live = await connected();
    newest().send(ball(3, 2));
    await settle();
    expect(live.store.get().balls.map((b) => b.seq)).toEqual([3]);
    expect(live.store.get().previous.map((b) => b.seq)).toEqual([1, 2]);
  });

  it('starts afresh when a new match began while it was away', async () => {
    const live = await connected();
    match = { ...match, round: 2, roundStartSeq: 10, lastSeq: 11 };
    newest().close();
    await vi.advanceTimersByTimeAsync(300);
    expect(newest().url).toContain('since=9');
    expect(live.store.get().balls).toEqual([]);
  });

  it('starts afresh when the server has fewer balls than we saw', async () => {
    await connected(5);
    match = { ...match, lastSeq: 1 };
    newest().close();
    await vi.advanceTimersByTimeAsync(300);
    expect(newest().url).toContain('since=0');
  });

  it('loads everything again after a resync', async () => {
    const live = await connected();
    newest().send({ type: 'resync' });
    await vi.advanceTimersByTimeAsync(300);
    expect(newest().url).toContain('since=0');
    expect(live.store.get().balls).toEqual([]);
  });

  it('replaces a line with its live version, and ignores messages it does not know', async () => {
    const live = await connected();
    newest().send({ type: 'commentary', ballSeq: 2, commentary: { text: 'live', source: 'ai_live' } });
    newest().send({ type: 'something_new' });
    await settle();
    expect(live.store.get().balls.map((b) => b.commentary.text)).toEqual(['bank', 'live']);
    expect(live.store.get().status).toBe('live');
  });

  it('shows a chat message once, in order, however it arrives', async () => {
    const live = await connected();
    live.addChat([{ id: 5 } as never]);
    newest().send({ type: 'chat', message: { id: 4 } });
    newest().send({ type: 'chat', message: { id: 5 } });
    await settle();
    expect(live.store.get().chat.map((m) => m.id)).toEqual([4, 5]);
  });

  it('ignores a connection it has already given up', async () => {
    const live = await connected();
    const old = newest();
    old.close();
    old.send(ball(3));
    await settle();
    expect(live.store.get().balls).toHaveLength(2);
  });
});
