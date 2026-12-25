// The match simulator. It decides what physically happens; rules.ts decides what it is worth.
//
// `chances` is the single source of probabilities for an average player. Live balls add small
// player differences to it. The Pulse tables (build step 9) will use it unchanged.
import {
  applyBall, BALLS_PER_OVER, canDismiss, INNINGS_BALLS, MAX_BOWLER_OVERS, matchResult, OVERS,
  setBowler, startInnings,
  type BallInput, type BallResult, type InningsState, type MatchResult, type WicketKind,
} from './rules.ts';
import { pick, random } from './random.ts';
import type { Player, Team } from './teams.ts';

// --- Outcomes ----------------------------------------------------------------------------

export interface Outcome {
  id: string;
  input: BallInput;
  /** Runs added to the total, when the target is not in reach. */
  runs: number;
  legal: 0 | 1;
  out: 0 | 1;
}

const dismissed = (kind: WicketKind) =>
  ({ kind, playerOut: 'striker', fielder: null, endBroken: null }) as const;
const runOut = (playerOut: 'striker' | 'nonStriker', endBroken: 'striker' | 'bowler') =>
  ({ kind: 'run_out', playerOut, fielder: null, endBroken }) as const;

function outcome(id: string, part: Partial<BallInput>): Outcome {
  const input: BallInput = {
    delivery: 'legal', contact: 'none', runsRun: 0, boundary: 0, dismissal: null, ...part,
  };
  const legal = input.delivery === 'legal' ? 1 : 0;
  return {
    id, input, legal,
    runs: 1 - legal + input.runsRun + input.boundary,
    out: input.dismissal ? 1 : 0,
  };
}

const BAT = { contact: 'bat' } as const;
const PAD = { contact: 'body' } as const;
const WIDE = { delivery: 'wide' } as const;
const NB = { delivery: 'noball' } as const;

/** Outcomes whose chance never changes: extras, and rare events. Probability per delivery. */
const FIXED: [number, Outcome][] = [
  [0.03, outcome('wide', WIDE)],
  [0.0025, outcome('wide+1', { ...WIDE, runsRun: 1 })],
  [0.0003, outcome('wide+2', { ...WIDE, runsRun: 2 })],
  [0.0015, outcome('wide+4', { ...WIDE, boundary: 4 })],
  [0.0013, outcome('nb', NB)],
  [0.0013, outcome('nb+1', { ...NB, ...BAT, runsRun: 1 })],
  [0.0002, outcome('nb+2', { ...NB, ...BAT, runsRun: 2 })],
  [0.0007, outcome('nb+4', { ...NB, ...BAT, boundary: 4 })],
  [0.0005, outcome('nb+6', { ...NB, ...BAT, boundary: 6 })],
  [0.0001, outcome('nb+bye', { ...NB, runsRun: 1 })],
  [0.0002, outcome('nb+legbye', { ...NB, ...PAD, runsRun: 1 })],
  [0.003, outcome('bye', { runsRun: 1 })],
  [0.0003, outcome('bye2', { runsRun: 2 })],
  [0.0007, outcome('bye4', { boundary: 4 })],
  [0.01, outcome('legbye', { ...PAD, runsRun: 1 })],
  [0.0008, outcome('legbye2', { ...PAD, runsRun: 2 })],
  [0.0012, outcome('legbye4', { ...PAD, boundary: 4 })],
  [0.0002, outcome('run4', { ...BAT, runsRun: 4 })],
  [0.0001, outcome('nb+runout', { ...NB, ...BAT, dismissal: runOut('striker', 'bowler') })],
  [0.0001, outcome('wide+runout', { ...WIDE, dismissal: runOut('nonStriker', 'striker') })],
];
const FIXED_TOTAL = FIXED.reduce((total, [p]) => total + p, 0);

/** How a wicket falls, given that one does. */
const WICKETS: [number, Outcome][] = [
  [0.615, outcome('caught', { ...BAT, dismissal: dismissed('caught') })],
  [0.185, outcome('bowled', { dismissal: dismissed('bowled') })],
  [0.08, outcome('lbw', { ...PAD, dismissal: dismissed('lbw') })],
  [0.03, outcome('stumped', { dismissal: dismissed('stumped') })],
  [0.005, outcome('wide+stumped', { ...WIDE, dismissal: dismissed('stumped') })],
  [0.005, outcome('hit_wicket', { dismissal: dismissed('hit_wicket') })],
  [0.02, outcome('runout-A-bowler', { ...BAT, dismissal: runOut('striker', 'bowler') })],
  [0.02, outcome('runout-B-striker', { ...BAT, dismissal: runOut('nonStriker', 'striker') })],
  [0.025, outcome('1+runout-A-striker', { ...BAT, runsRun: 1, dismissal: runOut('striker', 'striker') })],
  [0.015, outcome('1+runout-B-bowler', { ...BAT, runsRun: 1, dismissal: runOut('nonStriker', 'bowler') })],
];

export const OUTCOMES: readonly Outcome[] = [
  outcome('dot', BAT),
  outcome('1', { ...BAT, runsRun: 1 }),
  outcome('2', { ...BAT, runsRun: 2 }),
  outcome('3', { ...BAT, runsRun: 3 }),
  outcome('4', { ...BAT, boundary: 4 }),
  outcome('6', { ...BAT, boundary: 6 }),
  ...FIXED.map(([, o]) => o),
  ...WICKETS.map(([, o]) => o),
];
const FOUR = 4;
const SIX = 5;
const FIRST_FIXED = 6;
const FIRST_WICKET = FIRST_FIXED + FIXED.length;
const WICKET_SHARE = WICKETS.map(([share]) => share);
const FREE_HIT_OK = WICKETS.map(([, o]) => canDismiss(o.input.dismissal!.kind, o.input.delivery, true));

// --- Chances -----------------------------------------------------------------------------

/** What the chances depend on. */
export interface Situation {
  /** Legal balls left, 1 to 120. */
  ballsLeft: number;
  /** Wickets in hand, 1 to 10. */
  inHand: number;
  /** Runs still needed, or null in the first innings. */
  needed: number | null;
  freeHit: boolean;
}

// Batting quality by wickets in hand. Without this a wicket would cost no more than a dot.
const QUALITY = [0, 0.42, 0.52, 0.62, 0.73, 0.83, 0.91, 0.96, 1, 1.02, 1.04];
// The required rate at which a chasing side attacks as hard as a side batting first would.
// Tuned, with the limits below, for the win and tie targets in SPEC section 5.
const NEUTRAL_RATE = 10.4;

/** Fills `into` with the chance of each outcome for average players. They add up to 1. */
export function chances(s: Situation, into = new Float64Array(OUTCOMES.length)): Float64Array {
  const over = Math.floor((INNINGS_BALLS - s.ballsLeft) / BALLS_PER_OVER);
  const quality = QUALITY[s.inHand]!;
  let attack = over < 6 ? 1.08 : over < 15 ? 0.95 : 1.5;
  if (s.needed !== null) {
    const rate = (s.needed * BALLS_PER_OVER) / s.ballsLeft;
    attack *= Math.min(1.25, Math.max(0.87, rate / NEUTRAL_RATE));
  }
  if (s.freeHit) attack *= 1.3;

  let one = 0.385 * (0.6 + 0.4 * quality);
  let two = 0.065;
  let three = 0.005;
  let four = 0.112 * quality * attack;
  let six = 0.055 * quality * attack ** 1.2;
  let wicket = (0.042 * attack ** 1.15) / quality ** 1.3;
  const active = one + two + three + four + six + wicket;
  if (active > 0.92) {
    const scale = 0.92 / active;
    one *= scale; two *= scale; three *= scale; four *= scale; six *= scale; wicket *= scale;
  }
  const open = 1 - FIXED_TOTAL;
  into[1] = one * open;
  into[2] = two * open;
  into[3] = three * open;
  into[FOUR] = four * open;
  into[SIX] = six * open;
  let used = 0;
  for (let i = 1; i < FIRST_FIXED; i++) used += into[i]!;
  for (let i = 0; i < FIXED.length; i++) into[FIRST_FIXED + i] = FIXED[i]![0];
  for (let i = 0; i < WICKETS.length; i++) {
    // On a free hit only run-outs remain; the other wickets become dots.
    const p = s.freeHit && !FREE_HIT_OK[i] ? 0 : wicket * WICKET_SHARE[i]! * open;
    into[FIRST_WICKET + i] = p;
    used += p;
  }
  into[0] = open - used;
  return into;
}

// --- Players -----------------------------------------------------------------------------

/** One round of a match: fixed facts the simulator needs beside the innings state. */
export interface Round {
  readonly seed: number;
  /** Teams in batting order: first innings, then second. */
  readonly teams: readonly [Team, Team];
  readonly bowlers: readonly [Player[], Player[]];
  /** Batting rating against the average of the two players in the same position. */
  readonly battingEdge: Readonly<Record<string, number>>;
  /** Bowling rating against the average bowler in the match. */
  readonly bowlingEdge: Readonly<Record<string, number>>;
}

/** How strongly player ratings bend the chances. Kept small so the Pulse stays honest. */
const PLAYER_EFFECT = 0.012;

export function createRound(seed: number, teams: readonly [Team, Team]): Round {
  const bowlersOf = (team: Team) => team.players.filter((p) => p.bowlingType);
  const bowlers = [bowlersOf(teams[0]), bowlersOf(teams[1])] as const;
  const all = bowlers.flat();
  const average = all.reduce((sum, p) => sum + p.bowling, 0) / all.length;
  const battingEdge: Record<string, number> = {};
  teams[0].players.forEach((a, position) => {
    const b = teams[1].players[position]!;
    battingEdge[a.id] = (a.batting - b.batting) / 2;
    battingEdge[b.id] = (b.batting - a.batting) / 2;
  });
  const bowlingEdge = Object.fromEntries(all.map((p) => [p.id, p.bowling - average]));
  return { seed, teams, bowlers, battingEdge, bowlingEdge };
}

// --- Playing -----------------------------------------------------------------------------

/** Purposes, so that different choices never share random numbers. */
const BALL = 1;
const BOWLER = 2;

/** Could the overs after this one still be bowled legally if `next` bowls it? */
function leavesEnoughBowling(team: Player[], state: InningsState, next: string): boolean {
  const after = OVERS - Math.floor(state.legalBalls / BALLS_PER_OVER) - 1;
  let available = 0;
  for (const p of team) {
    const left = MAX_BOWLER_OVERS - (state.bowlerOvers[p.id] ?? 0) - (p.id === next ? 1 : 0);
    // Nobody bowls two in a row, and `next` cannot bowl the first of the remaining overs.
    available += Math.min(left, p.id === next ? Math.floor(after / 2) : Math.ceil(after / 2));
  }
  return available >= after;
}

export function chooseBowler(round: Round, innings: 1 | 2, state: InningsState): string {
  const team = round.bowlers[innings === 1 ? 1 : 0];
  const weights = team.map((p) => {
    const bowled = state.bowlerOvers[p.id] ?? 0;
    if (p.id === state.lastBowler || bowled >= MAX_BOWLER_OVERS) return 0;
    if (!leavesEnoughBowling(team, state, p.id)) return 0;
    return p.bowling ** 2;
  });
  return team[pick(weights, random(round.seed, innings, BOWLER, state.legalBalls))]!.id;
}

/** Chooses what happens next. Uses the round's seed and the ball number, and nothing else. */
export function chooseBall(round: Round, innings: 1 | 2, state: InningsState): BallInput {
  const next = random(round.seed, innings, BALL, state.deliveries);
  const weights = chances({
    ballsLeft: INNINGS_BALLS - state.legalBalls,
    inHand: 10 - state.wickets,
    needed: state.target === null ? null : state.target - state.runs,
    freeHit: state.freeHit,
  });
  const lean =
    PLAYER_EFFECT * (round.battingEdge[state.striker]! - round.bowlingEdge[state.bowler!]!);
  const boundaries = Math.exp(lean / 2);
  weights[FOUR]! *= boundaries;
  weights[SIX]! *= boundaries;
  const wickets = Math.exp(-lean);
  for (let i = FIRST_WICKET; i < weights.length; i++) weights[i]! *= wickets;
  const { input } = OUTCOMES[pick(weights, next)]!;
  if (!input.dismissal) return input;
  const fielder = fielderFor(input.dismissal.kind, round.teams[innings === 1 ? 1 : 0], next);
  return { ...input, dismissal: { ...input.dismissal, fielder } };
}

function fielderFor(kind: WicketKind, bowling: Team, next: () => number): string | null {
  if (kind !== 'caught' && kind !== 'stumped' && kind !== 'run_out') return null;
  const keeper = bowling.players.find((p) => p.keeper)!;
  if (kind === 'stumped') return keeper.id;
  // The keeper takes more catches than anyone else.
  return bowling.players[pick(bowling.players.map((p) => (p.keeper ? 3 : 1)), next)]!.id;
}

/** The state with a bowler chosen, ready for a ball. */
export const withBowler = (round: Round, innings: 1 | 2, state: InningsState): InningsState =>
  state.bowler ? state : setBowler(state, chooseBowler(round, innings, state));

/** Bowls one ball, first choosing a bowler if an over is starting. */
export function nextBall(
  round: Round, innings: 1 | 2, state: InningsState,
): { state: InningsState; result: BallResult } {
  const ready = withBowler(round, innings, state);
  return applyBall(ready, chooseBall(round, innings, ready));
}

export const battingOrder = (team: Team): string[] => team.players.map((p) => p.id);

/** Plays a whole match, calling `onBall` for each ball. */
export function playMatch(
  round: Round,
  onBall?: (innings: 1 | 2, result: BallResult, after: InningsState) => void,
): { innings: [InningsState, InningsState]; result: MatchResult } {
  const play = (innings: 1 | 2, target: number | null) => {
    let state = startInnings(battingOrder(round.teams[innings - 1]!), target);
    while (!state.end) {
      const ball = nextBall(round, innings, state);
      state = ball.state;
      onBall?.(innings, ball.result, state);
    }
    return state;
  };
  const first = play(1, null);
  const second = play(2, first.runs + 1);
  return { innings: [first, second], result: matchResult(second) };
}
