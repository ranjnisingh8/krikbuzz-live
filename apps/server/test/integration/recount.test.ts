// Proof 2 of SCORING_RULES section 4: SQL recounts every scorecard from the stored balls and
// must agree with the engine. The SQL shares no code with the engine.
import { randomUUID } from 'node:crypto';
import {
  addBall, COMETS, createRound, emptyScorecard, playMatch, TIDES, type Scorecard,
} from '@krikbuzz/engine';
import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { createDb } from '../../src/db.ts';

const MATCHES = 200;
const db = createDb(inject('databaseUrl'));
const cards = new Map<string, Scorecard>(); // by innings ID

type Row = Record<string, unknown>;
/** Inserts many rows in one statement. Column names come from this file only. */
async function insert(table: string, rows: Row[]) {
  const columns = Object.keys(rows[0]!).join(', ');
  await db.query(
    `INSERT INTO ${table} (${columns}) SELECT ${columns} FROM jsonb_populate_recordset(NULL::${table}, $1)`,
    [JSON.stringify(rows)],
  );
}

beforeAll(async () => {
  const teams = [COMETS, TIDES];
  await insert('teams', teams.map(({ id, name, colour }) => ({ id, name, colour })));
  await insert('players', teams.flatMap((t) => t.players.map((p, i) => ({
    id: p.id, team_id: t.id, name: p.name, position: i + 1,
    batting: p.batting, bowling: p.bowling, bowling_type: p.bowlingType,
  }))));
  await insert('matches', [{
    id: 'recount', title: 'T', team_a_id: 'COM', team_b_id: 'TID', status: 'live', current_round: 1, last_seq: 0,
  }]);

  const rounds: Row[] = [];
  const innings: Row[] = [];
  const overs: Row[] = [];
  const balls: Row[] = [];
  for (let n = 1; n <= MATCHES; n++) {
    const sides = n % 2 ? ([COMETS, TIDES] as const) : ([TIDES, COMETS] as const);
    rounds.push({ match_id: 'recount', round_no: n, seed: n, bat_first_team_id: sides[0].id, status: 'completed' });
    const ids = [randomUUID(), randomUUID()];
    const played = playMatch(createRound(n, sides), (no, b, after) => {
      const innings_id = ids[no - 1]!;
      if (!cards.has(innings_id)) cards.set(innings_id, emptyScorecard());
      addBall(cards.get(innings_id)!, b);
      if (b.deliveryInOver === 1) {
        overs.push({ id: randomUUID(), innings_id, over_no: b.over, bowler_id: b.bowler, status: 'completed', runs: 0, wickets: 0, legal_balls: 0 });
      }
      balls.push({
        match_id: 'recount', seq: balls.length + 1, innings_id, over_id: overs.at(-1)!.id,
        delivery_no: b.deliveryInOver, ball_in_over: b.ballInOver,
        striker_id: b.striker, non_striker_id: b.nonStriker, bowler_id: b.bowler,
        delivery: b.delivery, contact: b.contact, runs_run: b.runsRun, boundary: b.boundary,
        runs_bat: b.runsBat, ex_wide: b.wides, ex_noball: b.noBalls, ex_bye: b.byes, ex_legbye: b.legByes,
        is_legal: b.isLegal, is_free_hit: b.isFreeHit,
        wicket_kind: b.wicket?.kind ?? null, player_out_id: b.wicket?.playerOut ?? null,
        fielder_id: b.wicket?.fielder ?? null, end_broken: b.wicket?.endBroken ?? null,
        score_after: after.runs, wickets_after: after.wickets, legal_after: after.legalBalls,
        state_before: {}, created_at: '2026-01-01T00:00:00Z',
      });
    });
    played.innings.forEach((s, i) => innings.push({
      id: ids[i], match_id: 'recount', round_no: n, innings_no: i + 1,
      batting_team_id: sides[i]!.id, bowling_team_id: sides[1 - i]!.id,
      runs: s.runs, wickets: s.wickets, legal_balls: s.legalBalls, target: s.target, status: 'completed',
    }));
  }
  await insert('rounds', rounds);
  await insert('innings', innings);
  await insert('overs', overs);
  for (let i = 0; i < balls.length; i += 5000) await insert('balls', balls.slice(i, i + 5000));
}, 60_000);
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
