// What a line of commentary may say about one ball.
import type { Ball } from '@krikbuzz/contract';
import { type BallResult, OVERS } from '@krikbuzz/engine';
import { person } from '../match/view.ts';
import type { BallClass, Moment } from './bank.ts';

export interface BallFacts {
  delivery: 'legal' | 'wide' | 'noball';
  boundary: 0 | 4 | 6;
  runsBat: number;
  byes: number;
  legByes: number;
  total: number;
  wicket: { kind: string; out: string; fielder: string | null } | null;
  batter: string;
  partner: string;
  bowler: string;
  battingTeam: string;
  over: number;
  isFreeHit: boolean;
  score: string;
  /** This ball completed a successful chase. */
  wins: boolean;
  /** The batter's runs before this ball. Null if not looked up: no milestone may be claimed. */
  batterBefore: number | null;
}

export function factsFromResult(
  b: BallResult, more: { battingTeam: string; wins: boolean; batterBefore: number },
): BallFacts {
  return {
    ...more, delivery: b.delivery, boundary: b.boundary, runsBat: b.runsBat, byes: b.byes, legByes: b.legByes,
    total: b.total, batter: b.striker, partner: b.nonStriker, bowler: b.bowler, over: b.over,
    wicket: b.wicket && { kind: b.wicket.kind, out: b.wicket.playerOut, fielder: b.wicket.fielder },
    isFreeHit: b.isFreeHit, score: `${b.scoreAfter}/${b.wicketsAfter}`,
  };
}

export function factsFromBall(b: Ball): BallFacts {
  return {
    delivery: b.extras.wide ? 'wide' : b.extras.noBall ? 'noball' : 'legal', boundary: b.boundary ?? 0,
    runsBat: b.runs.batter, byes: b.extras.bye, legByes: b.extras.legBye, total: b.runs.total,
    batter: b.batter.id, partner: b.nonStriker.id, bowler: b.bowler.id, over: b.over, battingTeam: '',
    wicket: b.wicket && { kind: b.wicket.kind, out: b.wicket.playerOut.id, fielder: b.wicket.fielder?.id ?? null },
    isFreeHit: b.isFreeHit, score: `${b.score.runs}/${b.score.wickets}`,
    wins: b.score.runsNeeded === 0, batterBefore: null,
  };
}

/** Every possible ball belongs to exactly one class. */
export function classify(f: BallFacts): BallClass {
  if (f.wicket) {
    if (f.delivery === 'wide') return 'wide_out';
    if (f.delivery === 'noball') return 'noball_out';
    if (f.wicket.kind === 'caught' && f.wicket.fielder === f.bowler) return 'caught_bowled';
    return f.wicket.kind as BallClass;
  }
  if (f.delivery === 'wide') return f.total === 1 ? 'wide' : f.boundary ? 'wide_boundary' : 'wide_runs';
  const four = f.boundary === 4 && f.runsBat === 4;
  const six = f.boundary === 6 && f.runsBat === 6;
  if (f.delivery === 'noball') {
    if (f.total === 1) return 'noball';
    return four ? 'noball_four' : six ? 'noball_six' : f.runsBat ? 'noball_runs' : 'noball_extras';
  }
  if (f.byes) return f.boundary ? 'byes_boundary' : 'byes';
  if (f.legByes) return f.boundary ? 'legbyes_boundary' : 'legbyes';
  if (four) return 'four';
  if (six) return 'six';
  // Overthrows are not in the engine, so nobody runs more than four.
  return (['dot', 'one', 'two', 'three', 'run_four'] as const)[f.runsBat]!;
}

const reaches = (f: BallFacts, mark: number) =>
  f.batterBefore !== null && f.batterBefore < mark && f.batterBefore + f.runsBat >= mark;

/** The special moment this ball is, if any. The most important one first. */
export function momentOf(f: BallFacts): Moment | null {
  if (f.wins) return 'win';
  if (!f.wicket && reaches(f, 100)) return 'hundred';
  if (!f.wicket && reaches(f, 50)) return 'fifty';
  if (f.wicket?.out === f.batter && f.batterBefore === 0 && f.runsBat === 0) return 'duck';
  const type = classify(f);
  if (f.isFreeHit && type === 'dot') return 'free_hit_dot';
  if (f.isFreeHit && type === 'six') return 'free_hit_six';
  if (f.over === OVERS - 1 && type === 'dot') return 'last_over_dot';
  return null;
}

const HOW: Record<string, string> = {
  bowled: 'bowled', caught: 'caught', lbw: 'lbw', stumped: 'stumped', hit_wicket: 'out hit wicket', run_out: 'run out',
};
const surname = (id: string) => person(id).name.split(' ').at(-1)!;

export function slots(f: BallFacts): Record<string, string | null> {
  return {
    batter: surname(f.batter), partner: surname(f.partner), bowler: surname(f.bowler),
    out: f.wicket && surname(f.wicket.out),
    fielder: f.wicket?.fielder ? surname(f.wicket.fielder) : null,
    how: f.wicket && HOW[f.wicket.kind]!,
    runs: f.total === 1 ? '1 run' : `${f.total} runs`,
    score: f.score,
    team: f.battingTeam || null,
  };
}

/** Fills the slots, or returns null if the line needs a fact this ball does not have. */
export function fill(line: string, values: Record<string, string | null>): string | null {
  let complete = true;
  const text = line.replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? ((complete = false), ''));
  return complete ? text[0]!.toUpperCase() + text.slice(1) : null;
}
