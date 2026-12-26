// Everything Ask and the summaries may talk about: the current match, read at one moment.
import { type Ball, type Batting, battingFigures, type Bowling, bowlingFigures } from '@krikbuzz/contract';
import { COMETS, formatOvers, type InningsState, TIDES } from '@krikbuzz/engine';
import { type Db, transaction } from '../db.ts';
import { BALL_SELECT, ballView, type BallRow } from '../match/view.ts';

export interface Innings {
  id: string;
  no: number;
  batting: string;
  bowling: string;
  battingId: string;
  bowlingId: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
  done: boolean;
  state: InningsState | null;
  balls: Ball[];
}
export interface MatchData {
  round: number;
  lastSeq: number;
  /** How the match before this one ended. */
  lastResult: string | null;
  innings: Innings[];
}

const teamName = (id: string) => (id === COMETS.id ? COMETS : TIDES).name;

export function loadMatch(db: Db, matchId: string): Promise<MatchData>;
/** Null if there is no such round. */
export function loadMatch(db: Db, matchId: string, round: number | undefined): Promise<MatchData | null>;
export function loadMatch(db: Db, matchId: string, round?: number): Promise<MatchData | null> {
  return transaction(db, async (client) => {
    // One snapshot for all queries, so that totals and balls always agree.
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [match] } = await client.query(
      `SELECT m.last_seq, r.round_no, p.result FROM matches m
       JOIN rounds r ON r.match_id = m.id AND r.round_no = coalesce($2, m.current_round)
       LEFT JOIN rounds p ON p.match_id = m.id AND p.round_no = r.round_no - 1 WHERE m.id = $1`,
      [matchId, round ?? null],
    );
    if (!match) return null;
    const { rows: innings } = await client.query(
      'SELECT * FROM innings WHERE match_id = $1 AND round_no = $2 ORDER BY innings_no', [matchId, match.round_no],
    );
    const { rows: balls } = await client.query<BallRow>(
      `${BALL_SELECT} WHERE b.innings_id = ANY($1) ORDER BY b.seq`, [innings.map((i) => i.id)],
    );
    const views = balls.map(ballView);
    return {
      round: match.round_no, lastSeq: match.last_seq, lastResult: match.result,
      innings: innings.map((i) => ({
        id: i.id, no: i.innings_no, batting: teamName(i.batting_team_id), bowling: teamName(i.bowling_team_id),
        battingId: i.batting_team_id, bowlingId: i.bowling_team_id, runs: i.runs, wickets: i.wickets, legalBalls: i.legal_balls, target: i.target,
        done: i.status === 'completed', state: i.state, balls: views.filter((b) => b.innings === i.innings_no),
      })),
    };
  });
}

export type { Batting, Bowling };
export const batting = (innings: Innings) => battingFigures(innings.balls);
export const bowling = (innings: Innings) => bowlingFigures(innings.balls);

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const overs = formatOvers;
