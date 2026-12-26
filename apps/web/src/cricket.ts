// What the screens say about balls and matches. Pure functions.
import type { Ball } from '@krikbuzz/contract';
import { COMETS, TIDES } from '@krikbuzz/engine/teams';
import { inningsOver, type Match } from './live.ts';

const TEAMS = [COMETS, TIDES];
const TEAM_OF = new Map(TEAMS.flatMap((t) => t.players.map((p) => [p.id, t.id])));
export const shortName = (teamId: string) => TEAMS.find((t) => t.id === teamId)?.name.split(' ').at(-1) ?? teamId;
export const battingTeam = (ball: Ball) => TEAM_OF.get(ball.batter.id) ?? '';
export const surname = (name: string) => name.split(' ').at(-1)!;
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export type Tone = 'dot' | 'run' | 'four' | 'six' | 'wicket' | 'extra';
/** The mark for a ball in the over strip, and the same in words. */
export function mark(b: Ball): { text: string; tone: Tone; words: string } {
  const { runs, extras } = b;
  const words = (() => {
    const what = b.wicket ? `wicket, ${surname(b.wicket.playerOut.name)} out`
      : extras.wide ? 'wide' : extras.noBall ? 'no-ball' : extras.bye ? 'byes' : extras.legBye ? 'leg-byes'
      : b.boundary === 6 ? 'six' : b.boundary === 4 ? 'four' : '';
    const total = runs.total ? plural(runs.total, 'run') : 'no run';
    return !what ? total : what === 'six' || what === 'four' ? what : runs.total ? `${what}, ${total}` : what;
  })();
  if (b.wicket) return { text: 'W', tone: 'wicket', words };
  if (extras.wide) return { text: extras.wide > 1 ? `${extras.wide}wd` : 'wd', tone: 'extra', words };
  if (extras.noBall) return { text: runs.total > 1 ? `${runs.total}nb` : 'nb', tone: b.boundary === 6 ? 'six' : b.boundary === 4 && runs.batter === 4 ? 'four' : 'extra', words };
  if (extras.bye) return { text: `${extras.bye}b`, tone: 'extra', words };
  if (extras.legBye) return { text: `${extras.legBye}lb`, tone: 'extra', words };
  if (b.boundary === 6) return { text: '6', tone: 'six', words };
  if (b.boundary === 4) return { text: '4', tone: 'four', words };
  return runs.total ? { text: String(runs.total), tone: 'run', words } : { text: '0', tone: 'dot', words };
}

/** How a finished match ended, or null while it is still going. */
export function result(balls: Ball[]): string | null {
  const last = balls.at(-1);
  if (!last || last.innings !== 2 || !inningsOver(last)) return null;
  const chasing = battingTeam(last);
  const { runsNeeded, wickets } = last.score;
  if (runsNeeded === 0) return `${shortName(chasing)} won by ${plural(10 - wickets, 'wicket')}`;
  if (runsNeeded === 1) return 'Match tied';
  const other = TEAMS.find((t) => t.id !== chasing)!.id;
  return `${shortName(other)} won by ${plural(runsNeeded! - 1, 'run')}`;
}

/** One line on where the match stands. */
export function situation(balls: Ball[], match: Match): string {
  const last = balls.at(-1);
  if (!last) return 'The match starts with the next ball';
  const done = result(balls);
  if (done) return done;
  const { score } = last;
  if (last.innings === 1) {
    if (!inningsOver(last)) return 'First innings';
    const next = match.teams.find((t) => t.id !== battingTeam(last))!;
    return `${shortName(next.id)} need ${score.runs + 1} to win`;
  }
  return `Need ${score.runsNeeded} from ${plural(score.ballsLeft!, 'ball')}`;
}

/** Legal balls until the over after this ball's begins. Zero when that over is next. */
export const ballsToNextOver = (last: Ball) => (last.score.legalBalls % 6 === 0 && last.isLegal ? 0 : 6 - (last.score.legalBalls % 6));

export const HOW_OUT: Record<string, string> = { bowled: 'b', caught: 'c', lbw: 'lbw b', stumped: 'st', hit_wicket: 'hit wicket b', run_out: 'run out' };
/** The usual scorecard notation, such as "c Koya b Nair". */
export function dismissal(b: Ball): string {
  const { kind, fielder } = b.wicket!;
  const bowler = surname(b.bowler.name);
  const by = fielder ? surname(fielder.name) : '';
  if (kind === 'run_out') return by ? `run out (${by})` : 'run out';
  if (kind === 'caught') return fielder?.id === b.bowler.id ? `c & b ${bowler}` : `c ${by} b ${bowler}`;
  if (kind === 'stumped') return `st ${by} b ${bowler}`;
  return `${HOW_OUT[kind]} ${bowler}`;
}
