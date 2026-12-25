import type { ChatMessage } from '@krikbuzz/contract';
import { type Db, transaction } from '../db.ts';
import { ApiError } from '../http/errors.ts';

export const ALLOWED = 5;
export const WINDOW_SECONDS = 10;

/**
 * Uses one of the fan's 5 messages in any 10 seconds, or refuses with 429. Counted in
 * PostgreSQL under a lock on the fan, so all instances share one exact count. A refused
 * attempt is not counted.
 */
export async function useAllowance(db: Db, userId: string): Promise<void> {
  const retryAfter = await transaction(db, async (client) => {
    await client.query('SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE', [userId]);
    await client.query(
      "DELETE FROM chat_attempts WHERE user_id = $1 AND at <= clock_timestamp() - $2 * interval '1 s'",
      [userId, WINDOW_SECONDS],
    );
    const { rows } = await client.query<{ used: number; wait: number }>(
      `SELECT count(*) AS used,
         extract(epoch FROM min(at) + $2 * interval '1 s' - clock_timestamp())::float8 AS wait
       FROM chat_attempts WHERE user_id = $1`, [userId, WINDOW_SECONDS],
    );
    if (rows[0]!.used >= ALLOWED) return Math.max(1, Math.ceil(rows[0]!.wait));
    await client.query('INSERT INTO chat_attempts (user_id) VALUES ($1)', [userId]);
    return 0;
  });
  if (retryAfter) {
    throw new ApiError('RATE_LIMITED', `You can send ${ALLOWED} messages every ${WINDOW_SECONDS} seconds.`, { retryAfter });
  }
}

const SELECT = `
  SELECT c.id, c.match_id, c.user_id, u.name, c.text, c.ball_seq, c.created_at
  FROM chat_messages c JOIN users u ON u.id = c.user_id`;
const view = (r: any): ChatMessage => ({
  id: r.id, matchId: r.match_id, user: { id: r.user_id, name: r.name }, text: r.text,
  ballSeq: r.ball_seq, createdAt: r.created_at.toISOString(),
});

export function addMessage(
  db: Db, matchId: string, userId: string, text: string, decidedBy: string,
): Promise<ChatMessage> {
  return transaction(db, async (client) => {
    // One at a time per match, so that IDs become visible in order. The live feed reads
    // "everything after the last ID" and would otherwise skip a message that commits late.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('chat ' || $1, 0))", [matchId]);
    const { rows } = await client.query<{ id: number }>(
      `INSERT INTO chat_messages (match_id, user_id, text, ball_seq, decided_by, created_at)
       SELECT $1, $2, $3, nullif(last_seq, 0), $4, clock_timestamp() FROM matches WHERE id = $1 RETURNING id`,
      [matchId, userId, text, decidedBy],
    );
    return view((await client.query(`${SELECT} WHERE c.id = $1`, [rows[0]!.id])).rows[0]);
  });
}

/** The latest 50 messages, or those before a given one. Oldest first. */
export async function history(db: Db, matchId: string, before?: number): Promise<ChatMessage[]> {
  const { rows } = await db.query(
    `${SELECT} WHERE c.match_id = $1 AND c.removed_at IS NULL AND ($2::bigint IS NULL OR c.id < $2)
     ORDER BY c.id DESC LIMIT 50`, [matchId, before ?? null],
  );
  return rows.reverse().map(view);
}

/** Messages after `id`, oldest first. */
export async function messagesAfter(db: Db, matchId: string, id: number): Promise<ChatMessage[]> {
  const { rows } = await db.query(
    `${SELECT} WHERE c.match_id = $1 AND c.removed_at IS NULL AND c.id > $2 ORDER BY c.id LIMIT 100`,
    [matchId, id],
  );
  return rows.map(view);
}

export async function lastMessageId(db: Db, matchId: string): Promise<number> {
  const { rows } = await db.query('SELECT coalesce(max(id), 0) AS id FROM chat_messages WHERE match_id = $1', [matchId]);
  return rows[0].id;
}
