import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { createDb } from '../../src/db.ts';
import { migrate } from '../../src/migrate.ts';

const db = createDb(inject('databaseUrl'), 10);
let inningsId: string;
let overId: string;
let userId: string;

beforeAll(async () => {
  await db.query(`
    INSERT INTO teams VALUES ('SCA', 'Schema A', '#000'), ('SCB', 'Schema B', '#fff');
    INSERT INTO players (id, team_id, name, position, batting, bowling) VALUES
      ('sc1', 'SCA', 'One', 1, 50, 50), ('sc2', 'SCA', 'Two', 2, 50, 50), ('sc3', 'SCB', 'Three', 1, 50, 50);
    INSERT INTO matches (id, title, team_a_id, team_b_id, status) VALUES ('schema', 'T', 'SCA', 'SCB', 'live');
    INSERT INTO rounds (match_id, round_no, seed, bat_first_team_id) VALUES ('schema', 1, 1, 'SCA'), ('schema', 2, 2, 'SCA');
  `);
  const innings = await db.query(
    `INSERT INTO innings (match_id, round_no, innings_no, batting_team_id, bowling_team_id)
     VALUES ('schema', 1, 1, 'SCA', 'SCB'), ('schema', 2, 1, 'SCA', 'SCB') RETURNING id`,
  );
  inningsId = innings.rows[0].id;
  const overs = await db.query(
    'INSERT INTO overs (innings_id, over_no) VALUES ($1, 5), ($2, 5) RETURNING id',
    [inningsId, innings.rows[1].id],
  );
  overId = overs.rows[0].id;
  const user = await db.query(
    "INSERT INTO users (email, password_hash, name) VALUES ('schema@example.com', 'x', 'S') RETURNING id",
  );
  userId = user.rows[0].id;
});
afterAll(() => db.end());

const insertBall = (seq: number, delivery: number, legal = true, kind = 'legal') =>
  db.query(
    `INSERT INTO balls (match_id, seq, innings_id, over_id, delivery_no, ball_in_over, striker_id,
       non_striker_id, bowler_id, delivery, contact, runs_run, boundary, runs_bat, ex_wide, ex_noball,
       ex_bye, ex_legbye, is_legal, is_free_hit, score_after, wickets_after, legal_after, state_before)
     VALUES ('schema', $1, $2, $3, $4, 1, 'sc1', 'sc2', 'sc3', $5, 'none', 0, 0, 0, 0, 0, 0, 0, $6,
       false, 0, 0, 1, '{}') RETURNING seq`,
    [seq, inningsId, overId, delivery, kind, legal],
  );

describe('database rules', () => {
  it('running migrations again changes nothing, even twice at once', async () => {
    expect(await Promise.all([migrate(db), migrate(db)])).toEqual([[], []]);
  });

  it('returns seq as a number and refuses a repeated seq', async () => {
    expect((await insertBall(1, 1)).rows[0].seq).toBe(1);
    await expect(insertBall(1, 2)).rejects.toThrow(/balls_match_id_seq_key/);
  });

  it('refuses a ball that disagrees with itself', async () => {
    await expect(insertBall(9, 9, true, 'wide')).rejects.toThrow(/check constraint/);
  });

  it('allows one prediction per fan per over, and the same over again next round', async () => {
    const { rows } = await db.query(
      `SELECT o.id FROM overs o JOIN innings i ON i.id = o.innings_id
       WHERE i.match_id = 'schema' ORDER BY i.round_no`,
    );
    const predict = (over: string) =>
      db.query("INSERT INTO predictions (user_id, over_id, bucket) VALUES ($1, $2, '6-10')", [userId, over]);
    await predict(rows[0].id);
    await expect(predict(rows[0].id)).rejects.toThrow(/predictions_user_id_over_id_key/);
    await predict(rows[1].id);
  });

  it('refuses unknown roles and buckets', async () => {
    await expect(db.query("UPDATE users SET role = 'owner' WHERE id = $1", [userId])).rejects.toThrow();
    await expect(db.query("UPDATE predictions SET bucket = '5-9'")).rejects.toThrow();
  });
});
