// Proof 1 of SCORING_RULES section 4: rules that must hold in every simulated match.
// Split across several test files so that they run in parallel.
import {
  addBall, COMETS, createRound, emptyScorecard, nextBall, playMatch, scorecardProblems,
  startInnings, battingOrder, TIDES,
  type BallResult,
} from '../src/index.ts';

const roundFor = (seed: number) =>
  createRound(seed, seed % 2 ? [COMETS, TIDES] : [TIDES, COMETS]);

/** Plays matches with seeds from `first` and returns every broken rule found. */
export function proveMatches(first: number, count: number): string[] {
  const problems: string[] = [];
  for (let seed = first; seed < first + count; seed++) {
    let card = emptyScorecard();
    let current: 1 | 2 = 1;
    let over: BallResult[] = [];
    let lastBowler = '';
    let wideDeliveries = 0;
    const overs = new Map<string, number>();
    const fail = (what: string) => problems.push(`seed ${seed}, innings ${current}: ${what}`);

    playMatch(roundFor(seed), (innings, ball, after) => {
      if (innings !== current) {
        current = innings;
        card = emptyScorecard();
        over = [];
        overs.clear();
        lastBowler = '';
        wideDeliveries = 0;
      }
      addBall(card, ball);
      if (ball.delivery === 'wide') wideDeliveries++;
      if (over.length === 0) {
        if (ball.isFreeHit) fail('an over starts with a free hit'); // F7
        if (ball.bowler === lastBowler) fail('two overs in a row');
        overs.set(ball.bowler, (overs.get(ball.bowler) ?? 0) + 1);
        if (overs.get(ball.bowler)! > 4) fail('a fifth over');
        lastBowler = ball.bowler;
      }
      over.push(ball);
      const legal = over.filter((b) => b.isLegal).length;
      if (over.some((b) => b.bowler !== ball.bowler)) fail('bowler changed during an over');
      if (ball.overComplete !== (legal === 6)) fail('over length');
      if (ball.overComplete) over = [];
      if (ball.scoreAfter !== after.runs || ball.wicketsAfter !== after.wickets) fail('totals');

      if (ball.overComplete || after.end) for (const p of scorecardProblems(card, after)) fail(p);
      if (after.end) {
        const faced = Object.values(card.batters).reduce((sum, b) => sum + b.balls, 0);
        if (faced !== after.deliveries - wideDeliveries) fail('balls faced');
        const won = after.target !== null && after.runs >= after.target;
        const why = won ? 'target' : after.wickets === 10 ? 'all_out' : 'overs';
        if (after.end !== why) fail(`ended by ${after.end}, expected ${why}`);
        if (why === 'overs' && after.legalBalls !== 120) fail('ended early');
      }
    });
  }
  return problems;
}

/** Replaying from any stored state must give exactly the same next ball. */
export function proveRestart(seed: number): string[] {
  const round = roundFor(seed);
  const problems: string[] = [];
  let state = startInnings(battingOrder(round.teams[0]));
  while (!state.end) {
    const reloaded = JSON.parse(JSON.stringify(state));
    const live = nextBall(round, 1, state);
    const again = nextBall(roundFor(seed), 1, reloaded);
    if (JSON.stringify(live) !== JSON.stringify(again)) problems.push(`ball ${state.deliveries}`);
    state = live.state;
  }
  return problems;
}

