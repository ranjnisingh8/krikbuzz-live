// Predictions for the runs in an over (SPEC section 6).
import { BUCKETS, type Prediction, type predictionRequest } from '@krikbuzz/contract';
import type { z } from 'zod';
import { type Db, isUniqueViolation, transaction } from '../db.ts';
import { ApiError } from '../http/errors.ts';

export type Bucket = (typeof BUCKETS)[number];

export const bucketFor = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');
/** Right bucket 10, a neighbouring one 3, otherwise nothing. */
export const pointsFor = (called: Bucket, actual: Bucket): 0 | 3 | 10 =>
  ([10, 3, 0] as const)[Math.abs(BUCKETS.indexOf(called) - BUCKETS.indexOf(actual)) as 0 | 1 | 2];

const SELECT = `
  SELECT p.id, i.match_id, i.round_no, i.innings_no, o.over_no, p.bucket, p.status, p.points, p.created_at
  FROM predictions p JOIN overs o ON o.id = p.over_id JOIN innings i ON i.id = o.innings_id`;

const view = (r: any): Prediction => ({
  id: r.id, matchId: r.match_id, round: r.round_no, innings: r.innings_no, over: r.over_no,
  bucket: r.bucket, status: r.status, points: r.points, createdAt: r.created_at.toISOString(),
});

const locked = () => new ApiError('OVER_LOCKED', 'This over is not open for predictions.');

/**
 * Records a prediction if the over is still open. The shared lock settles any race with the
 * over's first ball, which must update the same row: either this commits first and counts, or
 * the ball does and this sees the over locked. No clock is involved.
 */
export async function predict(
  db: Db, matchId: string, userId: string, input: z.output<typeof predictionRequest>,
): Promise<Prediction> {
  try {
    return await transaction(db, async (client) => {
      const openOver = async (round: number): Promise<string | undefined> => {
        const { rows } = await client.query<{ id: string; status: string }>(
          `SELECT o.id, o.status FROM innings i JOIN overs o ON o.innings_id = i.id
           WHERE i.match_id = $1 AND i.round_no = $2 AND i.innings_no = $3 AND o.over_no = $4
           FOR SHARE OF o`,
          [matchId, round, input.innings, input.over],
        );
        return rows[0]?.status === 'open' ? rows[0].id : undefined;
      };
      const { rows } = await client.query<{ current_round: number }>(
        'SELECT current_round FROM matches WHERE id = $1', [matchId],
      );
      const current = rows[0]!.current_round;
      let over = await openOver(input.round ?? current);
      // Near the end of a chase, innings 1 over 0 means the next match, unless a round is given.
      if (!over && input.round === undefined && input.innings === 1 && input.over === 0) {
        over = await openOver(current + 1);
      }
      if (!over) throw locked();
      const added = await client.query<{ id: string }>(
        'INSERT INTO predictions (user_id, over_id, bucket) VALUES ($1, $2, $3) RETURNING id',
        [userId, over, input.bucket],
      );
      const result = await client.query(`${SELECT} WHERE p.id = $1`, [added.rows[0]!.id]);
      return view(result.rows[0]);
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ApiError('ALREADY_PREDICTED', 'You have already called this over.');
    }
    throw error;
  }
}

/** A fan's own calls, newest first. */
export async function myPredictions(db: Db, userId: string): Promise<Prediction[]> {
  const { rows } = await db.query(`${SELECT} WHERE p.user_id = $1 ORDER BY p.created_at DESC LIMIT 50`, [userId]);
  return rows.map(view);
}
