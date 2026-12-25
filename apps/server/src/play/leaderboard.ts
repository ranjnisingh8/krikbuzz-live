import type { z } from 'zod';
import type { leaderboardResponse } from '@krikbuzz/contract';
import type { Db } from '../db.ts';

export type Leaderboard = z.output<typeof leaderboardResponse>['leaderboard'];

/** Highest points first; then more exact calls; then whoever got there earlier. */
export async function leaderboard(
  db: Db, matchId: string, scope: 'all' | 'round', limit = 100,
): Promise<Leaderboard> {
  const { rows } = await db.query(
    `SELECT l.user_id, u.name, l.points, l.exact, l.predictions
     FROM leaderboard_entries l JOIN users u ON u.id = l.user_id
     WHERE l.match_id = $1 AND l.scope = CASE WHEN $2 = 'all' THEN 'all'
       ELSE 'round:' || (SELECT current_round FROM matches WHERE id = $1) END
     ORDER BY l.points DESC, l.exact DESC, l.reached_at, l.user_id LIMIT $3`,
    [matchId, scope, limit],
  );
  return rows.map((r, i) => ({
    rank: i + 1, userId: r.user_id, name: r.name, points: r.points, exact: r.exact, predictions: r.predictions,
  }));
}
