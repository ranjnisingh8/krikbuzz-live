import type { Scorecard } from '@krikbuzz/contract';
import { batting, bowling, loadMatch, overs } from '../ask/data.ts';
import type { Db } from '../db.ts';
import { scoreView } from './view.ts';

/** One innings in full. Without a round or innings: the one being played. */
export async function scorecard(db: Db, matchId: string, round?: number, no?: number): Promise<Scorecard | null> {
  const match = await loadMatch(db, matchId, round);
  if (!match) return null;
  const innings = no ? match.innings[no - 1]! : (match.innings.findLast((i) => i.balls.length) ?? match.innings[0]!);
  const sum = (kind: 'wide' | 'noBall' | 'bye' | 'legBye') => innings.balls.reduce((n, b) => n + b.extras[kind], 0);
  const { rows } = await db.query('SELECT text, highlights FROM innings_summaries WHERE innings_id = $1', [innings.id]);
  return {
    round: match.round, innings: innings.no as 1 | 2,
    battingTeam: { id: innings.battingId, name: innings.batting },
    bowlingTeam: { id: innings.bowlingId, name: innings.bowling },
    score: scoreView(innings.runs, innings.wickets, innings.legalBalls, innings.target),
    batters: batting(innings).map(({ id, name, runs, balls, fours, sixes, out }) => ({
      id, name, runs, balls, fours, sixes,
      out: out && { kind: out.wicket!.kind, bowler: out.bowler, fielder: out.wicket!.fielder },
    })),
    bowlers: bowling(innings).map(({ id, name, legalBalls, runs, wickets, wides, noBalls }) => ({
      id, name, overs: overs(legalBalls), runs, wickets, wides, noBalls,
    })),
    extras: { wide: sum('wide'), noBall: sum('noBall'), bye: sum('bye'), legBye: sum('legBye') },
    summary: rows[0] ?? null,
    asOfSeq: innings.balls.at(-1)?.seq ?? match.lastSeq,
  };
}
