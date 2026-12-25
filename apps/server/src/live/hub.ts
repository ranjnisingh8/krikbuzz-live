// Delivers balls over WebSocket (SPEC section 4.2).
//
// Each room has a `tail`: the last ball this instance has read. `pump` is the only code that
// moves it. It reads from the database, so a notification never carries facts, only news.
//
// Each viewer has a `cursor`: the last ball sent to them. A viewer starts in REPLAY and becomes
// LIVE in the same synchronous step that finds `cursor >= tail`. From then on `pump` hands over
// every ball after `tail`, so nothing can fall between replay and live, and nothing repeats.
import type { Logger } from 'pino';
import { WebSocket } from 'ws';
import type { BallStore, StoredBall } from '../match/store.ts';

export const LIMITS = {
  /** Balls kept in memory for quick reconnects. */
  ring: 500,
  /** A live viewer with more than this unsent is too slow, and must reconnect. */
  unsentBytes: 1024 * 1024,
  /** Balls sent to a replaying viewer before waiting for the socket and other work. */
  replayBatch: 100,
  checkMs: 500,
  pingMs: 20_000,
};
export const CLOSE = { restarting: 1001, tooSlow: 4008 } as const;

interface Viewer {
  socket: WebSocket;
  cursor: number;
  live: boolean;
  /** False from a ping until the viewer answers or takes more replay data. */
  responsive: boolean;
}

interface Room {
  matchId: string;
  tail: number;
  ring: StoredBall[];
  viewers: Set<Viewer>;
  pumping: boolean;
  again: boolean;
}

export function createHub(store: BallStore, log: Logger) {
  const rooms = new Map<string, Room>();
  let closed = false;

  /** Reads new balls and hands them to live viewers. One run at a time per room. */
  async function pump(room: Room): Promise<void> {
    room.again = true;
    if (room.pumping) return;
    room.pumping = true;
    try {
      while (room.again && !closed) {
        room.again = false;
        const balls = await store.read(room.matchId, room.tail, 100);
        for (const ball of balls) {
          room.tail = ball.seq;
          room.ring.push(ball);
          for (const viewer of room.viewers) if (viewer.live) deliver(room, viewer, ball);
        }
        if (room.ring.length > LIMITS.ring) room.ring.splice(0, room.ring.length - LIMITS.ring);
        if (balls.length === 100) room.again = true;
      }
    } catch (error) {
      log.error({ err: error, matchId: room.matchId }, 'could not read new balls'); // retried by the timer
    } finally {
      room.pumping = false;
    }
  }

  function deliver(room: Room, viewer: Viewer, ball: StoredBall) {
    if (ball.seq <= viewer.cursor) return;
    if (ball.seq !== viewer.cursor + 1) {
      viewer.live = false;
      void replay(room, viewer);
      return;
    }
    if (viewer.socket.bufferedAmount > LIMITS.unsentBytes) {
      room.viewers.delete(viewer);
      viewer.socket.close(CLOSE.tooSlow, 'Too slow. Reconnect with your last seq.');
      return;
    }
    viewer.cursor = ball.seq;
    viewer.socket.send(ball.json, ignoreError);
  }

  async function replay(room: Room, viewer: Viewer, onDone?: () => void): Promise<void> {
    try {
      while (viewer.socket.readyState === WebSocket.OPEN) {
        if (viewer.cursor >= room.tail) {
          viewer.live = true;
          onDone?.();
          return;
        }
        const oldest = room.ring[0]?.seq ?? Infinity;
        const balls =
          viewer.cursor + 1 >= oldest
            ? room.ring.slice(viewer.cursor + 1 - oldest)
            : await store.some(room.matchId, viewer.cursor);
        if (!balls.length) throw new Error(`no balls after ${viewer.cursor}, expected ${room.tail}`);
        for (let i = 0; i < balls.length; i += LIMITS.replayBatch) {
          const batch = balls.slice(i, i + LIMITS.replayBatch);
          await sendAll(viewer.socket, batch);
          viewer.cursor = batch.at(-1)!.seq;
          viewer.responsive = true;
        }
      }
    } catch (error) {
      if (viewer.socket.readyState !== WebSocket.OPEN) return;
      log.error({ err: error, matchId: room.matchId }, 'replay failed');
      viewer.socket.close(1011, 'Replay failed. Reconnect with your last seq.');
    }
  }

  function roomFor(matchId: string, lastSeq: number): Room {
    let room = rooms.get(matchId);
    if (!room) {
      room = { matchId, tail: lastSeq, ring: [], viewers: new Set(), pumping: false, again: false };
      rooms.set(matchId, room);
    }
    return room;
  }

  const timers = [
    // Catches anything a lost notification missed, and covers Redis being down.
    setInterval(() => rooms.forEach((room) => void pump(room)), LIMITS.checkMs),
    setInterval(() => {
      for (const room of rooms.values()) {
        for (const viewer of room.viewers) {
          if (!viewer.responsive) viewer.socket.terminate();
          else {
            viewer.responsive = false;
            viewer.socket.ping(ignoreError);
          }
        }
      }
    }, LIMITS.pingMs),
  ];

  return {
    /**
     * Adds a viewer. `since` null means live balls only. `lastSeq` is the match's latest ball,
     * read before the connection was accepted.
     */
    async join(
      socket: WebSocket, matchId: string, options: { since: number | null; sync: boolean; lastSeq: number },
    ) {
      const room = roomFor(matchId, options.lastSeq);
      const viewer: Viewer = { socket, cursor: 0, live: false, responsive: true };
      socket.on('error', () => socket.terminate());
      socket.on('close', () => room.viewers.delete(viewer));
      socket.on('pong', () => (viewer.responsive = true));
      room.viewers.add(viewer);

      // The room may be ahead of what we read earlier. Take the newest ball known here.
      const newest = Math.max(room.tail, options.lastSeq);
      const ahead = options.since !== null && options.since > newest;
      viewer.cursor = options.since === null || ahead ? newest : options.since;
      if (ahead) socket.send(JSON.stringify({ type: 'resync', lastSeq: newest }), ignoreError);
      await replay(room, viewer, () => {
        if (options.sync) {
          socket.send(JSON.stringify({ type: 'sync', lastSeq: viewer.cursor }), ignoreError);
        }
      });
    },
    /** There may be new balls: look now instead of at the next check. */
    ring(matchId: string) {
      const room = rooms.get(matchId);
      if (room) void pump(room);
    },
    /** Sends another kind of message to live viewers. Replaying ones load it over HTTP. */
    broadcast(matchId: string, json: string) {
      for (const { live, socket } of rooms.get(matchId)?.viewers ?? []) {
        if (live && socket.bufferedAmount <= LIMITS.unsentBytes) socket.send(json, ignoreError);
      }
    },
    viewers: () => [...rooms.values()].reduce((n, room) => n + room.viewers.size, 0),
    close() {
      closed = true;
      timers.forEach(clearInterval);
      for (const room of rooms.values()) {
        for (const viewer of room.viewers) viewer.socket.close(CLOSE.restarting, 'Server restarting');
      }
    },
    /** Drops viewers that did not answer `close`. */
    terminate() {
      for (const room of rooms.values()) for (const v of room.viewers) v.socket.terminate();
    },
  };
}
export type Hub = ReturnType<typeof createHub>;

// A failed send means the connection is closing; its `close` event does the cleaning up.
const ignoreError = () => {};

/** Sends a batch and waits until the socket has taken it, so a slow viewer slows only itself. */
function sendAll(socket: WebSocket, balls: StoredBall[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const last = balls.length - 1;
    balls.forEach((ball, i) =>
      socket.send(ball.json, i === last ? (error) => (error ? reject(error) : resolve()) : ignoreError),
    );
  });
}
