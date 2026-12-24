// The scorecard, built ball by ball from engine results.
import { INNINGS_BALLS, type BallResult, type InningsState, type WicketKind } from './rules.ts';

export interface BatterLine {
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  out: { kind: WicketKind; bowler: string | null; fielder: string | null } | null;
}

export interface BowlerLine {
  legalBalls: number;
  runs: number;
  wickets: number;
  maidens: number;
  wides: number;
  noBalls: number;
}

export interface Scorecard {
  /** Every batter who has been in for at least one ball, in order. */
  batters: Record<string, BatterLine>;
  bowlers: Record<string, BowlerLine>;
  extras: { wides: number; noBalls: number; byes: number; legByes: number };
  runs: number;
  wickets: number;
  legalBalls: number;
  deliveries: number;
  /** Runs charged to the bowler so far in the current over, to detect maidens. */
  overCharged: number;
}

export const emptyScorecard = (): Scorecard => ({
  batters: {},
  bowlers: {},
  extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0 },
  runs: 0,
  wickets: 0,
  legalBalls: 0,
  deliveries: 0,
  overCharged: 0,
});

/** Adds one ball to the scorecard, in place. */
export function addBall(card: Scorecard, ball: BallResult): void {
  const batter = (id: string) =>
    (card.batters[id] ??= { runs: 0, balls: 0, fours: 0, sixes: 0, out: null });
  const striker = batter(ball.striker);
  batter(ball.nonStriker);
  const bowler = (card.bowlers[ball.bowler] ??= {
    legalBalls: 0,
    runs: 0,
    wickets: 0,
    maidens: 0,
    wides: 0,
    noBalls: 0,
  });

  striker.runs += ball.runsBat;
  if (ball.faced) striker.balls++;
  if (ball.contact === 'bat' && ball.boundary === 4) striker.fours++;
  if (ball.boundary === 6) striker.sixes++;

  if (ball.isLegal) bowler.legalBalls++;
  bowler.runs += ball.bowlerRuns;
  bowler.wides += ball.wides;
  bowler.noBalls += ball.noBalls;
  card.overCharged += ball.bowlerRuns;
  if (ball.overComplete) {
    if (card.overCharged === 0) bowler.maidens++;
    card.overCharged = 0;
  }

  if (ball.wicket) {
    const { kind, playerOut, fielder, creditedToBowler } = ball.wicket;
    batter(playerOut).out = { kind, fielder, bowler: creditedToBowler ? ball.bowler : null };
    if (creditedToBowler) bowler.wickets++;
    card.wickets++;
  }

  card.extras.wides += ball.wides;
  card.extras.noBalls += ball.noBalls;
  card.extras.byes += ball.byes;
  card.extras.legByes += ball.legByes;
  card.runs += ball.total;
  card.deliveries++;
  if (ball.isLegal) card.legalBalls++;
}

/** Cross-checks the scorecard against itself and the innings state. Empty means consistent. */
export function scorecardProblems(card: Scorecard, state: InningsState): string[] {
  const problems: string[] = [];
  const same = (what: string, a: number, b: number) => {
    if (a !== b) problems.push(`${what}: ${a} is not ${b}`);
  };
  const sum = <T>(lines: Record<string, T>, pick: (line: T) => number) =>
    Object.values(lines).reduce((total, line) => total + pick(line), 0);
  const { wides, noBalls, byes, legByes } = card.extras;
  const runOuts = sum(card.batters, (b) => (b.out?.kind === 'run_out' ? 1 : 0));

  same('batter runs + extras', sum(card.batters, (b) => b.runs) + wides + noBalls + byes + legByes, state.runs);
  same('bowler runs + byes + leg-byes', sum(card.bowlers, (b) => b.runs) + byes + legByes, state.runs);
  same('card runs', card.runs, state.runs);
  same('bowler wickets + run-outs', sum(card.bowlers, (b) => b.wickets) + runOuts, state.wickets);
  same('batters out', sum(card.batters, (b) => (b.out ? 1 : 0)), state.wickets);
  same('bowlers\' legal balls', sum(card.bowlers, (b) => b.legalBalls), state.legalBalls);
  same('card legal balls', card.legalBalls, state.legalBalls);
  same('deliveries', card.deliveries, state.deliveries);
  if (state.legalBalls > INNINGS_BALLS) problems.push('more than 120 legal balls');
  if (!state.end && state.striker === state.nonStriker) problems.push('one batter at both ends');
  for (const id of [state.striker, state.nonStriker]) {
    if (!state.end && card.batters[id]?.out) problems.push(`${id} is batting after being out`);
  }
  return problems;
}
