import { battingOrder, COMETS, createRound, playMatch, TIDES } from '@krikbuzz/engine';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDb, type Db } from '../../src/db.ts';
import { bowlIfDue, DEMO, ensureDemo, simulate } from '../../src/match/writer.ts';
import { migrate } from '../../src/migrate.ts';
import { freshDatabase } from '../test-server.ts';
import { range } from '../viewer.ts';

// Two separate pools stand for two instances.
let one: Db;
let two: Db;
beforeAll(async () => {
  const url = await freshDatabase('writer');
  one = createDb(url, 10);
  two = createDb(url, 10);
  await migrate(one);
  await Promise.all([ensureDemo(one, 0), ensureDemo(two, 0)]); // both start at once
});
afterAll(() => Promise.all([one.end(), two.end()]));

const seqs = async () =>
  (await one.query<{ seq: number }>('SELECT seq FROM balls ORDER BY id')).rows.map((r) => r.seq);
const value = async (sql: string) => Object.values((await one.query(sql)).rows[0])[0];

it('creates the demo once', async () => {
  expect(await value('SELECT count(*) FROM rounds')).toBe(1);
  expect(await value("SELECT count(*) FROM overs WHERE status = 'open'")).toBe(40);
  expect(battingOrder(COMETS)).toHaveLength(11);
});

it('bowls one ball when 20 attempts race for it', async () => {
  const turns = await Promise.all(range(1, 20).map((i) => bowlIfDue(i % 2 ? one : two, DEMO, 60_000)));
  expect(turns.filter((t) => t.seq !== null)).toHaveLength(1);
  expect(await seqs()).toEqual([1]);
  for (const t of turns) expect(t.waitMs).toBeGreaterThan(40_000);
});

it('a failed ball leaves no trace and no gap', async () => {
  await one.query('UPDATE matches SET next_ball_at = now()');
  await one.query('ALTER TABLE commentary ADD CONSTRAINT broken CHECK (false) NOT VALID');
  await expect(bowlIfDue(one, DEMO, 0)).rejects.toThrow(/broken/);
  await one.query('ALTER TABLE commentary DROP CONSTRAINT broken');
  expect(await value('SELECT last_seq FROM matches')).toBe(1);
  expect((await bowlIfDue(two, DEMO, 0)).seq).toBe(2);
});

it('keeps order when both instances bowl as fast as they can, mixed with an admin', async () => {
  const bowl = async (db: Db) => {
    for (let i = 0; i < 15; i++) await bowlIfDue(db, DEMO, 0);
  };
  await Promise.all([bowl(one), bowl(two), bowl(one), bowl(two), simulate(one, DEMO, 10), simulate(two, DEMO, 10)]);
  const all = await seqs();
  expect(all).toEqual(range(1, all.length)); // insertion order is seq order
  expect(all.length).toBe(82);
});

describe('several whole rounds', () => {
  /** For each new round: how many balls were bowled while its first over was open early. */
  const early: number[] = [];

  beforeAll(async () => {
    const look = async () => (await one.query(
      `SELECT current_round AS now, (SELECT max(round_no) FROM rounds) AS made,
         EXISTS (SELECT 1 FROM innings i WHERE i.round_no = current_round AND innings_no = 1 AND status <> 'completed') AS first
       FROM matches`,
    )).rows[0] as { now: number; made: number; first: boolean };
    let open = 0;
    let at = await look();
    while (at.now < 5) {
      const { now: round } = at;
      // Ball by ball in the second innings, where the next round opens and this one ends.
      await simulate(one, DEMO, at.first ? 5 : 1);
      at = await look();
      if (at.now > round) {
        early.push(open);
        open = 0;
      } else if (at.made > round) open++;
    }
  }, 180_000);

  it('match the engine playing the same seed from start to finish', async () => {
    const { rows } = await one.query(
      `SELECT r.seed, r.bat_first_team_id AS first, r.winner_id AS winner, r.result,
         json_agg(json_build_array(i.runs, i.wickets, i.legal_balls, i.target) ORDER BY i.innings_no) AS innings
       FROM rounds r JOIN innings i USING (match_id, round_no)
       WHERE r.status = 'completed' GROUP BY r.match_id, r.round_no ORDER BY r.round_no`,
    );
    expect(rows).toHaveLength(4);
    for (const r of rows) {
      const teams = r.first === 'COM' ? ([COMETS, TIDES] as const) : ([TIDES, COMETS] as const);
      const { innings, result } = playMatch(createRound(r.seed, teams));
      expect(r.innings).toEqual(innings.map((s) => [s.runs, s.wickets, s.legalBalls, s.target]));
      const winner = result.winner && teams[result.winner === 'chasing' ? 1 : 0];
      expect(r.winner).toBe(winner ? winner.id : null);
      expect(r.result).toMatch(winner ? `${winner.name} won by ` : 'Match tied');
    }
  });

  it('totals equal the stored balls, and no ball is missing', async () => {
    const { rows } = await one.query(
      `SELECT i.id FROM innings i JOIN balls b ON b.innings_id = i.id GROUP BY i.id
       HAVING (i.runs, i.wickets, i.legal_balls) IS DISTINCT FROM
         (sum(b.runs_bat + b.ex_wide + b.ex_noball + b.ex_bye + b.ex_legbye), count(b.wicket_kind),
          count(*) FILTER (WHERE b.is_legal))`,
    );
    expect(rows).toEqual([]);
    const { rows: overs } = await one.query(
      `SELECT o.id FROM overs o JOIN balls b ON b.over_id = o.id GROUP BY o.id
       HAVING o.runs <> sum(b.runs_bat + b.ex_wide + b.ex_noball + b.ex_bye + b.ex_legbye)
         OR o.legal_balls <> count(*) FILTER (WHERE b.is_legal) OR o.wickets <> count(b.wicket_kind)`,
    );
    expect(overs).toEqual([]);
    const all = await seqs();
    expect(all).toEqual(range(1, all.length));
  });

  it('I15 leave every bowled over completed and every other over void', async () => {
    const { rows } = await one.query(
      `SELECT DISTINCT o.status, EXISTS (SELECT 1 FROM balls b WHERE b.over_id = o.id) AS bowled
       FROM overs o JOIN innings i ON i.id = o.innings_id WHERE i.status = 'completed' ORDER BY 1`,
    );
    for (const r of rows) expect(r.status).toBe(r.bowled ? 'completed' : 'void');
  });

  it('open the next round for predictions before the current one can end', async () => {
    expect(early).toHaveLength(4);
    for (const balls of early) expect(balls).toBeGreaterThanOrEqual(2);
  });
});

describe('admin scenarios', () => {
  it.each([
    ['dot', { runs_bat: 0, wicket_kind: null, delivery: 'legal' }],
    ['four', { runs_bat: 4, boundary: 4 }],
    ['six', { runs_bat: 6, boundary: 6 }],
    ['wide', { ex_wide: 1, delivery: 'wide' }],
    ['wicket', { wicket_kind: 'bowled' }],
    ['noball', { ex_noball: 1, delivery: 'noball' }],
  ] as const)('%s', async (scenario, expected) => {
    // A fresh, legal-only situation: the scenario must not decide the match or hit a free hit.
    await one.query("UPDATE innings SET state = state || '{\"freeHit\": false}' WHERE state IS NOT NULL");
    const { first } = await simulate(one, DEMO, 1, scenario);
    expect((await one.query('SELECT * FROM balls WHERE seq = $1', [first])).rows[0]).toMatchObject(expected);
  });

  it('refuses a wicket on a free hit, and stores nothing', async () => {
    const before = await seqs();
    await expect(simulate(one, DEMO, 3, 'wicket')).rejects.toMatchObject({ code: 'ILLEGAL_SCENARIO' });
    expect(await seqs()).toEqual(before);
  });
});
