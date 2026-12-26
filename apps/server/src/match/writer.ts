// The only code that stores balls (SPEC section 4.1). Every ball is one step inside a database
// transaction that holds the match row's lock, so two instances can never bowl the same ball,
// commit order equals `seq` order, and a rollback leaves no gap.
import { randomInt } from 'node:crypto';
import {
  applyBall, battingOrder, chooseBall, COMETS, createRound, IllegalBall, matchResult, OVERS,
  startInnings, TIDES, withBowler,
  type BallInput, type InningsState, type Round, type Team,
} from '@krikbuzz/engine';
import type pg from 'pg';
import { createChooser } from '../commentary/choose.ts';
import { factsFromResult } from '../commentary/facts.ts';
import { type Db, transaction } from '../db.ts';
import { ApiError } from '../http/errors.ts';
import { templateLine } from './template.ts';

export const DEMO = 'demo';
const chooseLine = createChooser();
const TEAMS = new Map<string, Team>([COMETS, TIDES].map((t) => [t.id, t]));

export const SCENARIOS = {
  dot: { contact: 'bat' },
  four: { contact: 'bat', boundary: 4 },
  six: { contact: 'bat', boundary: 6 },
  wicket: { dismissal: { kind: 'bowled', playerOut: 'striker', fielder: null, endBroken: null } },
  wide: { delivery: 'wide' },
  noball: { delivery: 'noball' },
} satisfies Record<string, Partial<BallInput>>;
export type Scenario = keyof typeof SCENARIOS;

// --- Rounds ------------------------------------------------------------------------------

/** Creates a round with both innings and all 40 overs open for predictions. */
async function addRound(client: pg.PoolClient, matchId: string, roundNo: number, live = false) {
  const seed = randomInt(2 ** 47);
  const [first, second] = seed % 2 ? [COMETS, TIDES] : [TIDES, COMETS];
  await client.query(
    'INSERT INTO rounds (match_id, round_no, seed, status, bat_first_team_id) VALUES ($1, $2, $3, $4, $5)',
    [matchId, roundNo, seed, live ? 'live' : 'scheduled', first.id],
  );
  await client.query(
    `WITH i AS (
       INSERT INTO innings (match_id, round_no, innings_no, batting_team_id, bowling_team_id)
       VALUES ($1, $2, 1, $3, $4), ($1, $2, 2, $4, $3) RETURNING id
     )
     INSERT INTO overs (innings_id, over_no) SELECT i.id, n FROM i, generate_series(0, $5::int - 1) n`,
    [matchId, roundNo, first.id, second.id, OVERS],
  );
}

/** Creates the teams and the demo match if they do not exist yet. Safe to run on every start. */
export async function ensureDemo(db: Db, firstBallDelayMs: number): Promise<void> {
  await transaction(db, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock(7201002)');
    for (const team of TEAMS.values()) {
      await client.query(
        `INSERT INTO teams (id, name, colour) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, colour = EXCLUDED.colour`,
        [team.id, team.name, team.colour],
      );
      for (const [i, p] of team.players.entries()) {
        await client.query(
          `INSERT INTO players (id, team_id, name, position, batting, bowling, bowling_type)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, batting = EXCLUDED.batting,
             bowling = EXCLUDED.bowling, bowling_type = EXCLUDED.bowling_type`,
          [p.id, team.id, p.name, i + 1, p.batting, p.bowling, p.bowlingType],
        );
      }
    }
    const { rowCount } = await client.query(
      `INSERT INTO matches (id, title, team_a_id, team_b_id, status, next_ball_at)
       VALUES ($1, $2, $3, $4, 'live', now() + $5 * interval '1 ms') ON CONFLICT (id) DO NOTHING`,
      [DEMO, `${COMETS.name} v ${TIDES.name}`, COMETS.id, TIDES.id, firstBallDelayMs],
    );
    if (rowCount) await addRound(client, DEMO, 1, true);
  });
}

// --- Balls -------------------------------------------------------------------------------

interface Current {
  round_no: number;
  seed: number;
  bat_first_team_id: string;
  id: string;
  innings_no: 1 | 2;
  runs: number;
  wickets: number;
  legal_balls: number;
  target: number | null;
  state: InningsState | null;
  status: string;
}

/** The next round opens for predictions while this many runs, wickets or balls remain. */
const nearTheEnd = (s: InningsState) =>
  s.target! - s.runs <= 24 || 10 - s.wickets <= 4 || 120 - s.legalBalls <= 12;

/** Bowls and stores one ball. The caller holds the lock on the match row. */
async function storeBall(client: pg.PoolClient, matchId: string, scenario?: Scenario): Promise<number> {
  const { rows } = await client.query<Current>(
    `SELECT r.round_no, r.seed, r.bat_first_team_id, i.id, i.innings_no, i.runs, i.wickets,
            i.legal_balls, i.target, i.state, i.status
     FROM matches m
     JOIN rounds r ON r.match_id = m.id AND r.round_no = m.current_round
     JOIN innings i ON i.match_id = m.id AND i.round_no = r.round_no AND i.status <> 'completed'
     WHERE m.id = $1 ORDER BY i.innings_no LIMIT 1`,
    [matchId],
  );
  const now = rows[0];
  if (!now) throw new Error(`Match ${matchId} has no innings to play`);

  const first = TEAMS.get(now.bat_first_team_id)!;
  const teams = [first, first === COMETS ? TIDES : COMETS] as const;
  const round: Round = createRound(now.seed, teams);
  const saved = now.state ?? startInnings(battingOrder(teams[now.innings_no - 1]!), now.target);
  if (saved.runs !== now.runs || saved.wickets !== now.wickets || saved.legalBalls !== now.legal_balls) {
    throw new Error(`Match ${matchId}: the stored innings and its state disagree`);
  }

  const before = withBowler(round, now.innings_no, saved);
  const input: BallInput = scenario
    ? { delivery: 'legal', contact: 'none', runsRun: 0, boundary: 0, dismissal: null, ...SCENARIOS[scenario] }
    : chooseBall(round, now.innings_no, before);
  const { state, result: b } = applyBall(before, input);

  const { rows: seqRows } = await client.query<{ last_seq: number }>(
    'UPDATE matches SET last_seq = last_seq + 1 WHERE id = $1 RETURNING last_seq',
    [matchId],
  );
  const seq = seqRows[0]!.last_seq;

  // The first ball of an over closes it to predictions, in this same transaction.
  const over = await client.query<{ id: string; batter_before: number }>(
    `UPDATE overs SET bowler_id = $3, runs = runs + $4, wickets = wickets + $5,
       legal_balls = legal_balls + $6, status = $7
     WHERE innings_id = $1 AND over_no = $2 AND status = $8
     RETURNING id, (SELECT coalesce(sum(runs_bat), 0) FROM balls WHERE innings_id = $1 AND striker_id = $9) AS batter_before`,
    [
      now.id, b.over, b.bowler, b.total, b.wicket ? 1 : 0, b.isLegal ? 1 : 0,
      b.overComplete || state.end ? 'completed' : 'live',
      b.deliveryInOver === 1 ? 'open' : 'live', b.striker,
    ],
  );
  if (!over.rows[0]) throw new Error(`Match ${matchId}: over ${b.over} is not ready for this ball`);

  // In memory, so no provider can delay a ball. The template only covers a broken bank.
  const line = chooseLine(factsFromResult(b, {
    battingTeam: teams[now.innings_no - 1]!.name, batterBefore: over.rows[0].batter_before,
    wins: state.target !== null && state.runs >= state.target,
  }));
  await client.query(
    `WITH ball AS (
       INSERT INTO balls (match_id, seq, innings_id, over_id, delivery_no, ball_in_over, striker_id,
         non_striker_id, bowler_id, delivery, contact, runs_run, boundary, runs_bat, ex_wide, ex_noball,
         ex_bye, ex_legbye, is_legal, is_free_hit, wicket_kind, player_out_id, fielder_id, end_broken,
         score_after, wickets_after, legal_after, state_before, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19,
         $20, $21, $22, $23, $24, $25, $26, $27, $28, clock_timestamp())
       RETURNING id
     )
     INSERT INTO commentary (ball_id, text, source, bank_line_id) SELECT id, $29, $30, $31 FROM ball`,
    [
      matchId, seq, now.id, over.rows[0].id, b.deliveryInOver, b.ballInOver, b.striker, b.nonStriker,
      b.bowler, b.delivery, b.contact, b.runsRun, b.boundary, b.runsBat, b.wides, b.noBalls, b.byes,
      b.legByes, b.isLegal, b.isFreeHit, b.wicket?.kind ?? null, b.wicket?.playerOut ?? null,
      b.wicket?.fielder ?? null, b.wicket?.endBroken ?? null, b.scoreAfter, b.wicketsAfter,
      b.legalAfter, before, line?.text ?? templateLine(b), line ? 'ai_bank' : 'template', line?.id ?? null,
    ],
  );
  await client.query(
    `UPDATE innings SET runs = $2, wickets = $3, legal_balls = $4, state = $5, status = $6 WHERE id = $1`,
    [now.id, state.runs, state.wickets, state.legalBalls, state, state.end ? 'completed' : 'live'],
  );

  if (now.innings_no === 2 && (state.end || nearTheEnd(state))) {
    const next = await client.query('SELECT 1 FROM rounds WHERE match_id = $1 AND round_no = $2', [
      matchId, now.round_no + 1,
    ]);
    if (!next.rowCount) await addRound(client, matchId, now.round_no + 1);
  }
  if (state.end) await endInnings(client, matchId, now, state, teams);
  return seq;
}

async function endInnings(
  client: pg.PoolClient, matchId: string, now: Current, state: InningsState, teams: readonly [Team, Team],
) {
  // Waits for predictions being made right now, then cancels them with the rest.
  const { rows: unused } = await client.query<{ id: string }>(
    "UPDATE overs SET status = 'void' WHERE innings_id = $1 AND status = 'open' RETURNING id", [now.id],
  );
  await client.query("UPDATE predictions SET status = 'void' WHERE over_id = ANY($1)", [unused.map((o) => o.id)]);
  if (now.innings_no === 1) {
    await client.query(
      'UPDATE innings SET target = $3 WHERE match_id = $1 AND round_no = $2 AND innings_no = 2',
      [matchId, now.round_no, state.runs + 1],
    );
    return;
  }
  const result = matchResult(state);
  const winner = result.winner && teams[result.winner === 'chasing' ? 1 : 0];
  const text = result.winner
    ? `${(winner as Team).name} won by ${result.margin} ${result.margin === 1 ? result.by.slice(0, -1) : result.by}`
    : 'Match tied';
  await client.query(
    `UPDATE rounds SET status = 'completed', result = $3, winner_id = $4
     WHERE match_id = $1 AND round_no = $2`,
    [matchId, now.round_no, text, winner?.id ?? null],
  );
  await client.query("UPDATE rounds SET status = 'live' WHERE match_id = $1 AND round_no = $2", [
    matchId, now.round_no + 1,
  ]);
  await client.query('UPDATE matches SET current_round = current_round + 1 WHERE id = $1', [matchId]);
}

/**
 * Bowls the next ball if it is due. Both instances call this; the lock and `next_ball_at` let
 * only one of them succeed. Returns the new `seq`, or null, and how long until the next ball.
 */
export function bowlIfDue(
  db: Db, matchId: string, intervalMs: number,
): Promise<{ seq: number | null; waitMs: number }> {
  return transaction(db, async (client) => {
    const { rows } = await client.query<{ wait: number }>(
      `SELECT (extract(epoch FROM next_ball_at - clock_timestamp()) * 1000)::float8 AS wait
       FROM matches WHERE id = $1 FOR NO KEY UPDATE`,
      [matchId],
    );
    if (!rows[0]) throw new Error(`Match ${matchId} does not exist`);
    if (rows[0].wait > 0) return { seq: null, waitMs: rows[0].wait };
    const seq = await storeBall(client, matchId);
    // Keeps an even rhythm, but never two balls in quick succession after a delay.
    const next = await client.query<{ wait: number }>(
      `UPDATE matches SET next_ball_at = greatest(next_ball_at + $2 * interval '1 ms',
         clock_timestamp() + $2 * 0.8 * interval '1 ms')
       WHERE id = $1
       RETURNING (extract(epoch FROM next_ball_at - clock_timestamp()) * 1000)::float8 AS wait`,
      [matchId, intervalMs],
    );
    return { seq, waitMs: next.rows[0]!.wait };
  });
}

/** Bowls balls at once for an admin. All are stored, or none. Returns the first and last `seq`. */
export async function simulate(
  db: Db, matchId: string, balls: number, scenario?: Scenario,
): Promise<{ first: number; last: number }> {
  try {
    return await transaction(db, async (client) => {
      await client.query('SELECT 1 FROM matches WHERE id = $1 FOR NO KEY UPDATE', [matchId]);
      const first = await storeBall(client, matchId, scenario);
      let last = first;
      for (let i = 1; i < balls; i++) last = await storeBall(client, matchId);
      return { first, last };
    });
  } catch (error) {
    if (error instanceof IllegalBall) {
      throw new ApiError('ILLEGAL_SCENARIO', `The rules do not allow this now: ${error.message}.`);
    }
    throw error;
  }
}
