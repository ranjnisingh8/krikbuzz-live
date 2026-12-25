// Fills a database quickly with complete simulated rounds, without the ball writer.
import { randomUUID } from 'node:crypto';
import { COMETS, createRound, playMatch, TIDES, type BallResult } from '@krikbuzz/engine';
import type { Db } from '../src/db.ts';

type Row = Record<string, unknown>;

/** Inserts many rows in one statement. Column names come from this file only. */
export async function insert(db: Db, table: string, rows: Row[]) {
  const columns = Object.keys(rows[0]!).join(', ');
  for (let i = 0; i < rows.length; i += 5000) {
    await db.query(
      `INSERT INTO ${table} (${columns}) SELECT ${columns} FROM jsonb_populate_recordset(NULL::${table}, $1)`,
      [JSON.stringify(rows.slice(i, i + 5000))],
    );
  }
}

/** Adds `rounds` finished rounds, numbered from 1, to a match that has none. Returns last seq. */
export async function addHistory(
  db: Db, matchId: string, count: number, onBall?: (inningsId: string, ball: BallResult) => void,
): Promise<number> {
  const rounds: Row[] = [];
  const innings: Row[] = [];
  const overs: Row[] = [];
  const balls: Row[] = [];
  for (let n = 1; n <= count; n++) {
    const sides = n % 2 ? ([COMETS, TIDES] as const) : ([TIDES, COMETS] as const);
    rounds.push({ match_id: matchId, round_no: n, seed: n, bat_first_team_id: sides[0].id, status: 'completed' });
    const ids = [randomUUID(), randomUUID()];
    const played = playMatch(createRound(n, sides), (no, b, after) => {
      const innings_id = ids[no - 1]!;
      onBall?.(innings_id, b);
      if (b.deliveryInOver === 1) {
        overs.push({
          id: randomUUID(), innings_id, over_no: b.over, bowler_id: b.bowler, status: 'settled',
          runs: 0, wickets: 0, legal_balls: 0,
        });
      }
      balls.push({
        match_id: matchId, seq: balls.length + 1, innings_id, over_id: overs.at(-1)!.id,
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
      id: ids[i], match_id: matchId, round_no: n, innings_no: i + 1,
      batting_team_id: sides[i]!.id, bowling_team_id: sides[1 - i]!.id,
      runs: s.runs, wickets: s.wickets, legal_balls: s.legalBalls, target: s.target, status: 'completed',
    }));
  }
  await insert(db, 'rounds', rounds);
  await insert(db, 'innings', innings);
  await insert(db, 'overs', overs);
  await insert(db, 'balls', balls);
  await db.query(
    `INSERT INTO commentary (ball_id, text, source)
     SELECT id, 'Ball ' || seq, 'template' FROM balls WHERE match_id = $1`, [matchId],
  );
  return balls.length;
}
