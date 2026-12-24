// The scoring engine. It follows docs/SCORING_RULES.md and is pure: state in, new state out.
// It is told what physically happened and works out the score; it never guesses.

export type Delivery = 'legal' | 'wide' | 'noball';
export type Contact = 'bat' | 'body' | 'none';
export type End = 'striker' | 'bowler';
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'stumped' | 'hit_wicket' | 'run_out';

export interface Dismissal {
  kind: WicketKind;
  playerOut: 'striker' | 'nonStriker';
  fielder: string | null;
  /** Run-outs only: the end where the wicket was broken. */
  endBroken: End | null;
}

export interface BallInput {
  delivery: Delivery;
  /** Decides whether runs go to the batter ('bat'), leg-byes ('body') or byes ('none'). */
  contact: Contact;
  /** Runs the batters physically completed. Zero for a boundary. */
  runsRun: number;
  boundary: 0 | 4 | 6;
  dismissal: Dismissal | null;
}

export type InningsEnd = 'target' | 'all_out' | 'overs';

/** Everything needed to bowl the next ball. Plain JSON, so it can be stored and reloaded. */
export interface InningsState {
  /** The 11 batters in batting order. */
  order: string[];
  striker: string;
  nonStriker: string;
  /** Index in `order` of the next batter to come in. */
  nextBatter: number;
  /** Null between overs, until setBowler is called. */
  bowler: string | null;
  lastBowler: string | null;
  /** Overs started, by bowler. */
  bowlerOvers: Record<string, number>;
  runs: number;
  wickets: number;
  legalBalls: number;
  /** All deliveries, including wides and no-balls. */
  deliveries: number;
  deliveriesInOver: number;
  freeHit: boolean;
  target: number | null;
  end: InningsEnd | null;
}

/** What the ball was worth, after every rule is applied. Only runs that count are included. */
export interface BallResult {
  over: number;
  ballInOver: number;
  deliveryInOver: number;
  striker: string;
  nonStriker: string;
  bowler: string;
  delivery: Delivery;
  contact: Contact;
  runsRun: number;
  boundary: 0 | 4 | 6;
  runsBat: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
  total: number;
  /** Runs charged to the bowler: everything except byes and leg-byes. */
  bowlerRuns: number;
  isLegal: boolean;
  isFreeHit: boolean;
  /** Counts as a ball faced by the striker: everything except a wide. */
  faced: boolean;
  wicket: {
    kind: WicketKind;
    playerOut: string;
    fielder: string | null;
    endBroken: End | null;
    creditedToBowler: boolean;
  } | null;
  scoreAfter: number;
  wicketsAfter: number;
  legalAfter: number;
  overComplete: boolean;
  inningsEnd: InningsEnd | null;
}

export const BALLS_PER_OVER = 6;
export const OVERS = 20;
export const INNINGS_BALLS = OVERS * BALLS_PER_OVER;
export const MAX_BOWLER_OVERS = 4;

/** The input breaks a rule, or describes something the engine does not support. */
export class IllegalBall extends Error {}

export function startInnings(order: string[], target: number | null = null): InningsState {
  if (order.length !== 11 || new Set(order).size !== 11) {
    throw new Error('An innings needs 11 different batters');
  }
  if (target !== null && !(Number.isInteger(target) && target > 0)) {
    throw new Error('A target must be a positive whole number');
  }
  return {
    order: [...order],
    striker: order[0]!,
    nonStriker: order[1]!,
    nextBatter: 2,
    bowler: null,
    lastBowler: null,
    bowlerOvers: {},
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    deliveries: 0,
    deliveriesInOver: 0,
    freeHit: false,
    target,
    end: null,
  };
}

/** Chooses who bowls the over that is about to start. */
export function setBowler(state: InningsState, bowler: string): InningsState {
  if (state.end) throw new IllegalBall('The innings is over');
  if (state.bowler !== null) throw new IllegalBall('An over is in progress');
  if (state.order.includes(bowler)) throw new IllegalBall('A batter cannot bowl to their own side');
  if (bowler === state.lastBowler) throw new IllegalBall('A bowler cannot bowl two overs in a row');
  const overs = state.bowlerOvers[bowler] ?? 0;
  if (overs >= MAX_BOWLER_OVERS) throw new IllegalBall('A bowler can bowl at most 4 overs');
  return { ...state, bowler, bowlerOvers: { ...state.bowlerOvers, [bowler]: overs + 1 } };
}

/** Is this kind of dismissal possible off this ball? */
export function canDismiss(kind: WicketKind, delivery: Delivery, freeHit: boolean): boolean {
  if (kind === 'run_out') return true;
  if (freeHit || delivery === 'noball') return false;
  return delivery === 'legal' || kind === 'stumped';
}

function reject(why: string): never {
  throw new IllegalBall(why);
}

function check(state: InningsState, ball: BallInput): void {
  const { delivery, contact, runsRun, boundary, dismissal } = ball;
  if (state.end) reject('The innings is over');
  if (state.bowler === null) reject('No bowler has been chosen');
  if (!Number.isInteger(runsRun) || runsRun < 0 || runsRun > 4) {
    reject('Batters can run 0 to 4; overthrows are not supported');
  }
  if (boundary && runsRun) reject('A boundary replaces the runs that were run');
  if (boundary === 6 && contact !== 'bat') reject('A six must come off the bat');
  if (delivery === 'wide' && contact !== 'none') reject('A wide cannot touch the batter');
  if (!dismissal) return;

  const { kind, playerOut, fielder, endBroken } = dismissal;
  if (!canDismiss(kind, delivery, state.freeHit)) {
    reject(`${kind} is not possible off a ${state.freeHit ? 'free hit' : delivery}`);
  }
  if (boundary) reject('A wicket cannot fall on a boundary');
  if (kind === 'run_out') {
    if (!endBroken) reject('A run-out needs the end where the wicket was broken');
    return;
  }
  if (endBroken) reject('Only a run-out has a broken end');
  if (runsRun) reject(`No runs count when a batter is out ${kind}`);
  if (playerOut !== 'striker') reject(`Only the striker can be out ${kind}`);
  if (kind === 'caught' && contact !== 'bat') reject('A catch must come off the bat');
  if (kind === 'lbw' && contact !== 'body') reject('lbw needs the ball to hit the body');
  if (kind === 'stumped' && contact === 'bat') reject('A stumping cannot follow contact with the bat');
  if ((kind === 'caught' || kind === 'stumped') && !fielder) reject(`${kind} needs a fielder`);
  if (kind !== 'caught' && kind !== 'stumped' && fielder) reject(`${kind} has no fielder`);
}

export function applyBall(
  state: InningsState,
  ball: BallInput,
): { state: InningsState; result: BallResult } {
  check(state, ball);
  const { delivery, contact, dismissal } = ball;
  const isLegal = delivery === 'legal';
  const needed = state.target === null ? Infinity : state.target - state.runs;

  // The match ends the instant the winning run is scored, so count in order: first the
  // penalty, then the runs. Nothing after the winning run counts, including a wicket.
  // A winning boundary is the one exception that counts in full.
  const penalty = isLegal ? 0 : 1;
  const wonByPenalty = penalty >= needed;
  const boundary = wonByPenalty ? 0 : ball.boundary;
  const runsRun = wonByPenalty ? 0 : Math.min(ball.runsRun, needed - penalty);
  const scored = boundary || runsRun;
  const total = penalty + scored;
  const won = total >= needed;
  const out = won ? null : dismissal;

  const runsBat = contact === 'bat' ? scored : 0;
  const wides = delivery === 'wide' ? total : 0;
  const noBalls = delivery === 'noball' ? 1 : 0;
  const byes = delivery !== 'wide' && contact === 'none' ? scored : 0;
  const legByes = contact === 'body' ? scored : 0;

  const legalBalls = state.legalBalls + (isLegal ? 1 : 0);
  const wickets = state.wickets + (out ? 1 : 0);
  const overComplete = isLegal && legalBalls % BALLS_PER_OVER === 0;
  const end: InningsEnd | null = won
    ? 'target'
    : wickets === 10
      ? 'all_out'
      : legalBalls === INNINGS_BALLS
        ? 'overs'
        : null;

  // Order matters: place the batters, bring in the new one, then change ends for a new over.
  let { striker, nonStriker, nextBatter } = state;
  if (runsRun % 2 === 1) [striker, nonStriker] = [nonStriker, striker];
  const playerOut = out ? state[out.playerOut] : null;
  if (out && wickets < 10) {
    const newBatter = state.order[nextBatter++]!;
    const survivor = playerOut === state.striker ? state.nonStriker : state.striker;
    [striker, nonStriker] =
      out.endBroken === 'bowler' ? [survivor, newBatter] : [newBatter, survivor];
  }
  if (overComplete) [striker, nonStriker] = [nonStriker, striker];

  const result: BallResult = {
    over: Math.floor(state.legalBalls / BALLS_PER_OVER),
    ballInOver: (state.legalBalls % BALLS_PER_OVER) + 1,
    deliveryInOver: state.deliveriesInOver + 1,
    striker: state.striker,
    nonStriker: state.nonStriker,
    bowler: state.bowler!,
    delivery,
    contact,
    runsRun,
    boundary,
    runsBat,
    wides,
    noBalls,
    byes,
    legByes,
    total,
    bowlerRuns: runsBat + wides + noBalls,
    isLegal,
    isFreeHit: state.freeHit,
    faced: delivery !== 'wide',
    wicket: out && {
      kind: out.kind,
      playerOut: playerOut!,
      fielder: out.fielder,
      endBroken: out.endBroken,
      creditedToBowler: out.kind !== 'run_out',
    },
    scoreAfter: state.runs + total,
    wicketsAfter: wickets,
    legalAfter: legalBalls,
    overComplete,
    inningsEnd: end,
  };
  return {
    result,
    // Written out in full: object spread is several times slower on this hot path.
    state: {
      order: state.order,
      striker,
      nonStriker,
      nextBatter,
      bowler: overComplete ? null : state.bowler,
      lastBowler: overComplete ? state.bowler : state.lastBowler,
      bowlerOvers: state.bowlerOvers,
      runs: state.runs + total,
      wickets,
      legalBalls,
      deliveries: state.deliveries + 1,
      deliveriesInOver: overComplete ? 0 : state.deliveriesInOver + 1,
      // A no-ball gives a free hit, which lasts until a legal ball is bowled.
      freeHit: delivery === 'noball' || (state.freeHit && !isLegal),
      target: state.target,
      end,
    },
  };
}

export type MatchResult =
  | { winner: 'batting_first'; margin: number; by: 'runs' }
  | { winner: 'chasing'; margin: number; by: 'wickets' }
  | { winner: null };

/** The result once the second innings has ended. No Super Over: level scores are a tie. */
export function matchResult(second: InningsState): MatchResult {
  if (!second.end || second.target === null) throw new Error('The chase has not finished');
  if (second.end === 'target') {
    return { winner: 'chasing', by: 'wickets', margin: 10 - second.wickets };
  }
  const margin = second.target - 1 - second.runs;
  return margin ? { winner: 'batting_first', by: 'runs', margin } : { winner: null };
}

/** 87 legal balls is "14.3". */
export const formatOvers = (legalBalls: number): string =>
  `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;

/** Runs per six legal balls, to two decimals. Zero before any legal ball. */
export const runRate = (runs: number, legalBalls: number): number =>
  legalBalls ? Math.round((runs * BALLS_PER_OVER * 100) / legalBalls) / 100 : 0;
