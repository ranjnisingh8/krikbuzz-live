// Everything Ask and the summaries may talk about: the current match, read at one moment.
import type { Ball } from '@krikbuzz/contract';
import { COMETS, formatOvers, type InningsState, TIDES } from '@krikbuzz/engine';
import { type Db, transaction } from '../db.ts';
import { BALL_SELECT, ballView, type BallRow } from '../match/view.ts';

export interface Innings {
  id: string;
  no: number;
  batting: string;
  bowling: string;
  battingId: string;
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

export function loadMatch(db: Db, matchId: string, round?: number): Promise<MatchData> {
  return transaction(db, async (client) => {
    // One snapshot for all queries, so that totals and balls always agree.
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const { rows: [match] } = await client.query(
      `SELECT m.last_seq, r.round_no, p.result FROM matches m
       JOIN rounds r ON r.match_id = m.id AND r.round_no = coalesce($2, m.current_round)
       LEFT JOIN rounds p ON p.match_id = m.id AND p.round_no = r.round_no - 1 WHERE m.id = $1`,
      [matchId, round ?? null],
    );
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
        battingId: i.batting_team_id, runs: i.runs, wickets: i.wickets, legalBalls: i.legal_balls, target: i.target,
        done: i.status === 'completed', state: i.state, balls: views.filter((b) => b.innings === i.innings_no),
      })),
    };
  });
}

export interface Batting {
  id: string;
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: Ball | null;
  seqs: number[];
}
export interface Bowling {
  id: string;
  name: string;
  legalBalls: number;
  runs: number;
  wickets: number;
  seqs: number[];
  wicketSeqs: number[];
}

/** Batting figures in order of appearance. */
export function batting(innings: Innings): Batting[] {
  const all = new Map<string, Batting>();
  const get = (p: { id: string; name: string }) => {
    let line = all.get(p.id);
    if (!line) all.set(p.id, (line = { ...p, runs: 0, balls: 0, fours: 0, sixes: 0, out: null, seqs: [] }));
    return line;
  };
  for (const b of innings.balls) {
    const line = get(b.batter);
    get(b.nonStriker);
    line.runs += b.runs.batter;
    if (!b.extras.wide) line.balls++;
    if (b.boundary === 4 && b.runs.batter === 4) line.fours++;
    if (b.boundary === 6 && b.runs.batter === 6) line.sixes++;
    if (b.runs.batter) line.seqs.push(b.seq);
    if (b.wicket) {
      const out = get(b.wicket.playerOut);
      out.out = b;
      out.seqs.push(b.seq);
    }
  }
  return [...all.values()];
}

/** Bowling figures in order of appearance. Byes and leg-byes are not the bowler's. */
export function bowling(innings: Innings): Bowling[] {
  const all = new Map<string, Bowling>();
  for (const b of innings.balls) {
    let line = all.get(b.bowler.id);
    if (!line) all.set(b.bowler.id, (line = { ...b.bowler, legalBalls: 0, runs: 0, wickets: 0, seqs: [], wicketSeqs: [] }));
    if (b.isLegal) line.legalBalls++;
    line.runs += b.runs.batter + b.extras.wide + b.extras.noBall;
    line.seqs.push(b.seq);
    if (b.wicket?.creditedToBowler) {
      line.wickets++;
      line.wicketSeqs.push(b.seq);
    }
  }
  return [...all.values()];
}

export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const overs = formatOvers;
