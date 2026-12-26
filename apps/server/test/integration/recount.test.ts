// Proof 2 of SCORING_RULES section 4: SQL recounts every scorecard from the stored balls and
// must agree with the engine. The SQL shares no code with the engine.
import { addBall, emptyScorecard, type Scorecard } from '@krikbuzz/engine';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { createDb } from '../../src/db.ts';
import { addHistory } from '../history.ts';

const MATCHES = 200;
const db = createDb(inject('databaseUrl'), 10);
const cards = new Map<string, Scorecard>(); // by innings ID

type Row = Record<string, unknown>;

beforeAll(async () => {
  await db.query(
    "INSERT INTO matches (id, title, team_a_id, team_b_id, status) VALUES ('recount', 'T', 'COM', 'TID', 'completed')",
  );
  await addHistory(db, 'recount', MATCHES, (inningsId, ball) => {
    if (!cards.has(inningsId)) cards.set(inningsId, emptyScorecard());
    addBall(cards.get(inningsId)!, ball);
  });
}, 180_000);
afterAll(() => db.end());

const recount = async (sql: string): Promise<Map<string, Row>> => {
  const { rows } = await db.query(sql);
  return new Map(rows.map(({ key, ...row }) => [key as string, row]));
};
const fromCards = <T>(entries: (card: Scorecard, inningsId: string) => [string, T][]) =>
  new Map([...cards].flatMap(([id, card]) => entries(card, id)));

it('innings totals and extras', async () => {
  const sql = await recount(`
    SELECT innings_id AS key,
      sum(runs_bat + ex_wide + ex_noball + ex_bye + ex_legbye)::int AS runs,
      count(wicket_kind)::int AS wickets,
      (count(*) FILTER (WHERE delivery = 'legal'))::int AS legal,
      sum(ex_wide)::int AS wides, sum(ex_noball)::int AS "noBalls",
      sum(ex_bye)::int AS byes, sum(ex_legbye)::int AS "legByes"
    FROM balls WHERE match_id = 'recount' GROUP BY innings_id`);
  expect(sql.size).toBe(MATCHES * 2);
  expect(sql).toEqual(fromCards((c, id) => [
    [id, { runs: c.runs, wickets: c.wickets, legal: c.legalBalls, ...c.extras }],
  ]));
});

it('every batter', async () => {
  const sql = await recount(`
    WITH seen AS (
      SELECT innings_id, striker_id AS batter FROM balls WHERE match_id = 'recount'
      UNION SELECT innings_id, non_striker_id FROM balls WHERE match_id = 'recount'
    )
    SELECT s.innings_id || s.batter AS key,
      coalesce(sum(b.runs_bat), 0)::int AS runs,
      (count(b.id) FILTER (WHERE b.delivery <> 'wide'))::int AS balls,
      (count(b.id) FILTER (WHERE b.runs_bat = 4 AND b.boundary = 4))::int AS fours,
      (count(b.id) FILTER (WHERE b.runs_bat = 6 AND b.boundary = 6))::int AS sixes,
      (SELECT w.wicket_kind FROM balls w
        WHERE w.innings_id = s.innings_id AND w.player_out_id = s.batter) AS out
    FROM seen s LEFT JOIN balls b ON b.innings_id = s.innings_id AND b.striker_id = s.batter
    GROUP BY s.innings_id, s.batter`);
  expect(sql).toEqual(fromCards((c, id) =>
    Object.entries(c.batters).map(([who, b]) => [id + who, { ...b, out: b.out?.kind ?? null }])));
});

it('every bowler, including maidens', async () => {
  const sql = await recount(`
    WITH per_over AS (
      SELECT innings_id, bowler_id, over_id,
        count(*) FILTER (WHERE delivery = 'legal') AS legal,
        sum(runs_bat + ex_wide + ex_noball) AS runs,
        count(*) FILTER (WHERE wicket_kind <> 'run_out') AS wickets,
        sum(ex_wide) AS wides, sum(ex_noball) AS noballs
      FROM balls WHERE match_id = 'recount' GROUP BY innings_id, bowler_id, over_id
    )
    SELECT innings_id || bowler_id AS key, sum(legal)::int AS "legalBalls", sum(runs)::int AS runs,
      sum(wickets)::int AS wickets, (count(*) FILTER (WHERE legal = 6 AND runs = 0))::int AS maidens,
      sum(wides)::int AS wides, sum(noballs)::int AS "noBalls"
    FROM per_over GROUP BY innings_id, bowler_id`);
  expect(sql).toEqual(fromCards((c, id) =>
    Object.entries(c.bowlers).map(([who, b]) => [id + who, b])));
});

it('the running score on every ball', async () => {
  const { rows } = await db.query(`
    SELECT count(*) AS wrong FROM (
      SELECT score_after, wickets_after, legal_after,
        sum(runs_bat + ex_wide + ex_noball + ex_bye + ex_legbye) OVER w AS runs,
        count(wicket_kind) OVER w AS wickets,
        count(*) FILTER (WHERE delivery = 'legal') OVER w AS legal
      FROM balls WHERE match_id = 'recount' WINDOW w AS (PARTITION BY innings_id ORDER BY seq)
    ) t WHERE (score_after, wickets_after, legal_after) IS DISTINCT FROM (runs, wickets, legal)`);
  expect(rows[0].wrong).toBe(0);
});
