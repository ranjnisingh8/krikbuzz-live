// Reads balls. Each comes back as the exact JSON text to send, over HTTP or WebSocket.
import type { Db } from '../db.ts';
import { BALL_SELECT, ballView, type BallRow } from './view.ts';

export interface StoredBall {
  seq: number;
  json: string;
}
export const PAGE = 500;
const CACHED_PAGES = 100;
// Long enough for many viewers replaying together to share pages. Short, because a fresher
// commentary line may replace the first one.
const CACHE_MS = 5000;

export function createBallStore(db: Db) {
  const cache = new Map<string, { at: number; balls: Promise<StoredBall[]> }>();

  async function read(matchId: string, after: number, limit: number): Promise<StoredBall[]> {
    const { rows } = await db.query<BallRow>(
      `${BALL_SELECT} WHERE b.match_id = $1 AND b.seq > $2 AND b.seq <= $3 ORDER BY b.seq`,
      [matchId, after, after + limit],
    );
    rows.forEach((row, i) => {
      if (row.seq !== after + i + 1) throw new Error(`Match ${matchId}: ball ${after + i + 1} is missing`);
    });
    return rows.map((row) => ({ seq: row.seq, json: JSON.stringify(ballView(row)) }));
  }

  function page(matchId: string, start: number): Promise<StoredBall[]> {
    const key = `${start} ${matchId}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.balls;
    const balls = read(matchId, start, PAGE);
    cache.delete(key);
    cache.set(key, { at: Date.now(), balls });
    const forget = () => {
      if (cache.get(key)?.balls === balls) cache.delete(key);
    };
    // Only complete pages are kept: the last one is still growing.
    balls.then((b) => b.length < PAGE && forget(), forget);
    if (cache.size > CACHED_PAGES) cache.delete(cache.keys().next().value!);
    return balls;
  }

  return {
    /** The latest `seq`, or null if the match does not exist. */
    async lastSeq(matchId: string): Promise<number | null> {
      if (matchId.includes('\0')) return null; // PostgreSQL text cannot hold it
      const { rows } = await db.query<{ last_seq: number }>(
        'SELECT last_seq FROM matches WHERE id = $1', [matchId],
      );
      return rows[0]?.last_seq ?? null;
    },
    /** Up to `limit` balls following `after`, always read fresh. */
    read,
    /** Some balls following `after`, or none if there are no more. Shares recent reads. */
    async some(matchId: string, after: number): Promise<StoredBall[]> {
      const start = Math.floor(after / PAGE) * PAGE;
      const shared = (await page(matchId, start)).filter((b) => b.seq > after);
      // A shared read may have begun before the newest ball was stored. Never report "no more"
      // on its word alone.
      return shared.length ? shared : read(matchId, after, PAGE);
    },
  };
}
export type BallStore = ReturnType<typeof createBallStore>;
