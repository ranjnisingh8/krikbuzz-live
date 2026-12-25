// Scores completed overs, each exactly once.
import type { Logger } from 'pino';
import { type Db, transaction } from '../db.ts';
import { bucketFor, pointsFor } from './predictions.ts';

/**
 * Settles every completed over of a match, oldest first, so that streaks are right. The lock
 * lets one instance work at a time. Moving the over out of `completed` in the same transaction
 * as the points means a crash leaves either nothing or everything.
 */
export async function settle(db: Db, matchId: string): Promise<number> {
  const waiting = await db.query(
    `SELECT 1 FROM overs o JOIN innings i ON i.id = o.innings_id
     WHERE o.status = 'completed' AND i.match_id = $1 LIMIT 1`, [matchId],
  );
  if (!waiting.rowCount) return 0;

  return transaction(db, async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('settle ' || $1, 0))", [matchId]);
    const { rows: overs } = await client.query<{ id: string; runs: number; round_no: number }>(
      `SELECT o.id, o.runs, i.round_no FROM overs o JOIN innings i ON i.id = o.innings_id
       WHERE o.status = 'completed' AND i.match_id = $1
       ORDER BY i.round_no, i.innings_no, o.over_no LIMIT 50`, [matchId],
    );
    for (const over of overs) {
      const actual = bucketFor(over.runs);
      await client.query(
        `WITH scored AS (
           UPDATE predictions p SET status = 'settled', settled_at = now(),
             points = CASE p.bucket WHEN '0-5' THEN $2::int WHEN '6-10' THEN $3::int ELSE $4::int END,
             crowd_share = c.same / c.total::real
           FROM (SELECT bucket, count(*) AS same, sum(count(*)) OVER () AS total
                 FROM predictions WHERE over_id = $1 GROUP BY bucket) c
           WHERE p.over_id = $1 AND p.status = 'pending' AND c.bucket = p.bucket
           RETURNING p.user_id, p.points
         )
         INSERT INTO leaderboard_entries AS l
           (match_id, scope, user_id, points, exact, predictions, streak, best_streak)
         SELECT $5, scope, user_id, points, (points = 10)::int, 1, (points = 10)::int, (points = 10)::int
         FROM scored, unnest(ARRAY['all', 'round:' || $6::text]) scope
         ON CONFLICT (match_id, scope, user_id) DO UPDATE SET
           points = l.points + EXCLUDED.points,
           exact = l.exact + EXCLUDED.exact,
           predictions = l.predictions + 1,
           streak = CASE WHEN EXCLUDED.exact = 1 THEN l.streak + 1 ELSE 0 END,
           best_streak = greatest(l.best_streak, CASE WHEN EXCLUDED.exact = 1 THEN l.streak + 1 ELSE 0 END),
           reached_at = CASE WHEN EXCLUDED.points > 0 THEN now() ELSE l.reached_at END`,
        [
          over.id, pointsFor('0-5', actual), pointsFor('6-10', actual), pointsFor('11+', actual),
          matchId, over.round_no,
        ],
      );
      await client.query("UPDATE overs SET status = 'settled' WHERE id = $1", [over.id]);
    }
    return overs.length;
  });
}

/**
 * Settles soon after `check`, and sweeps every second in case an instance stopped between the
 * last ball of an over and its settlement.
 */
export function createSettler(db: Db, matchIds: string[], settled: (matchId: string) => void, log: Logger) {
  const busy = new Set<string>();
  async function check(matchId: string) {
    if (busy.has(matchId)) return; // the sweep picks up anything that arrives meanwhile
    busy.add(matchId);
    try {
      if (await settle(db, matchId)) settled(matchId);
    } catch (error) {
      log.error({ err: error, matchId }, 'could not settle predictions');
    } finally {
      busy.delete(matchId);
    }
  }
  const sweep = setInterval(() => matchIds.forEach((id) => void check(id)), 1000);
  return { check: (matchId: string) => void check(matchId), close: () => clearInterval(sweep) };
}
