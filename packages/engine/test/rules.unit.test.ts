// The cases in docs/SCORING_RULES.md section 3, by ID. Expected values come from that file.
import { describe, expect, it } from 'vitest';
import {
  applyBall, formatOvers, IllegalBall, matchResult, runRate, setBowler, startInnings,
  type BallInput, type BallResult, type End, type InningsState, type WicketKind,
} from '../src/rules.ts';
import { addBall, emptyScorecard } from '../src/scorecard.ts';

const ORDER = ['A', 'B', 'N', '4', '5', '6', '7', '8', '9', '10', '11'];

const ball = (part: Partial<BallInput> = {}): BallInput => ({
  delivery: 'legal', contact: 'none', runsRun: 0, boundary: 0, dismissal: null, ...part,
});
const dot = ball();
const run = (runsRun: number) => ball({ contact: 'bat', runsRun });
const four = ball({ contact: 'bat', boundary: 4 });
const six = ball({ contact: 'bat', boundary: 6 });
const wide = (part: Partial<BallInput> = {}) => ball({ delivery: 'wide', ...part });
const noball = (part: Partial<BallInput> = {}) => ball({ delivery: 'noball', ...part });
const legbye = (runsRun: number) => ball({ contact: 'body', runsRun });
const bye = (runsRun: number) => ball({ runsRun });

const CONTACT = { bowled: 'none', caught: 'bat', lbw: 'body', stumped: 'none', hit_wicket: 'none' } as const;
const out = (kind: Exclude<WicketKind, 'run_out'>, part: Partial<BallInput> = {}) =>
  ball({
    contact: CONTACT[kind],
    dismissal: {
      kind, playerOut: 'striker', endBroken: null,
      fielder: kind === 'caught' || kind === 'stumped' ? 'f' : null,
    },
    ...part,
  });
const runOut = (runsRun: number, endBroken: End, playerOut: 'striker' | 'nonStriker', part: Partial<BallInput> = {}) =>
  ball({ contact: 'bat', runsRun, dismissal: { kind: 'run_out', playerOut, endBroken, fielder: 'f' }, ...part });

const mid = (part: Partial<InningsState> = {}): InningsState => ({
  ...setBowler(startInnings(ORDER), 'x'), legalBalls: 2, deliveriesInOver: 2, ...part,
});
const lastBall = (part: Partial<InningsState> = {}) => mid({ legalBalls: 5, deliveriesInOver: 5, ...part });
const need = (runs: number, part: Partial<InningsState> = {}) => mid({ target: 100, runs: 100 - runs, ...part });

/** Plays balls one after another, choosing a new bowler when an over ends. */
function play(state: InningsState, ...balls: BallInput[]) {
  const results: BallResult[] = [];
  const card = emptyScorecard();
  for (const input of balls) {
    if (state.bowler === null) state = setBowler(state, state.lastBowler === 'x' ? 'y' : 'x');
    const next = applyBall(state, input);
    state = next.state;
    results.push(next.result);
    addBall(card, next.result);
  }
  return { state, results, last: results.at(-1)!, card };
}

describe('runs', () => {
  it.each<[string, InningsState, BallInput, number, string]>([
    ['R1 dot', mid(), dot, 0, 'A'],
    ['R2 run 1', mid(), run(1), 1, 'B'],
    ['R3 run 2', mid(), run(2), 2, 'A'],
    ['R4 run 3', mid(), run(3), 3, 'B'],
    ['R5 boundary 4', mid(), four, 4, 'A'],
    ['R6 run 4', mid(), run(4), 4, 'A'],
    ['R7 six', mid(), six, 6, 'A'],
    ['R8 run 1, last ball', lastBall(), run(1), 1, 'A'],
    ['R9 dot, last ball', lastBall(), dot, 0, 'B'],
    ['R10 boundary 4, last ball', lastBall(), four, 4, 'B'],
  ])('%s', (_name, start, input, runs, next) => {
    const { state, last } = play(start, input);
    expect([last.total, last.runsBat, last.bowlerRuns, state.striker]).toEqual([runs, runs, runs, next]);
    expect([last.isLegal, last.faced, last.wicket]).toEqual([true, true, null]);
  });

  it.each<[string, BallInput, number, number]>([
    ['R5', four, 1, 0], ['R6', run(4), 0, 0], ['R7', six, 0, 1], ['E10', ball({ boundary: 4 }), 0, 0],
  ])('%s counts fours and sixes', (_name, input, fours, sixes) => {
    expect(play(mid(), input).card.batters.A).toMatchObject({ fours, sixes });
  });
});

describe('extras', () => {
  type Row = [string, InningsState, BallInput, number, number, boolean, number, string, boolean];
  it.each<Row>([
    // name, start, ball, team, batter, faced, bowler, next, legal
    ['E1 wide', mid(), wide(), 1, 0, false, 1, 'A', false],
    ['E2 wide, run 1', mid(), wide({ runsRun: 1 }), 2, 0, false, 2, 'B', false],
    ['E3 wide, run 2', mid(), wide({ runsRun: 2 }), 3, 0, false, 3, 'A', false],
    ['E4 wide to boundary', mid(), wide({ boundary: 4 }), 5, 0, false, 5, 'A', false],
    ['E5 no-ball', mid(), noball(), 1, 0, true, 1, 'A', false],
    ['E6 no-ball, run 1 off bat', mid(), noball({ contact: 'bat', runsRun: 1 }), 2, 1, true, 2, 'B', false],
    ['E7 no-ball, run 3 off bat', mid(), noball({ contact: 'bat', runsRun: 3 }), 4, 3, true, 4, 'B', false],
    ['E8 bye', mid(), bye(1), 1, 0, true, 0, 'B', true],
    ['E9 leg-bye, last ball', lastBall(), legbye(1), 1, 0, true, 0, 'A', true],
    ['E10 byes to boundary', mid(), ball({ boundary: 4 }), 4, 0, true, 0, 'A', true],
    ['E11 leg-bye, run 2', mid(), legbye(2), 2, 0, true, 0, 'A', true],
    ['E12 no-ball, four off bat', mid(), noball({ contact: 'bat', boundary: 4 }), 5, 4, true, 5, 'A', false],
    ['E13 no-ball, six', mid(), noball({ contact: 'bat', boundary: 6 }), 7, 6, true, 7, 'A', false],
    ['E14 no-ball, run 1 bye', mid(), noball({ runsRun: 1 }), 2, 0, true, 1, 'B', false],
    ['E15 no-ball, leg-byes to boundary', mid(), noball({ contact: 'body', boundary: 4 }), 5, 0, true, 1, 'A', false],
    ['E16 wide after 5 legal balls', lastBall(), wide(), 1, 0, false, 1, 'A', false],
  ])('%s', (_name, start, input, team, batter, faced, bowler, next, legal) => {
    const { state, last } = play(start, input);
    expect([last.total, last.runsBat, last.faced, last.bowlerRuns, state.striker, last.isLegal])
      .toEqual([team, batter, faced, bowler, next, legal]);
    expect(last.runsBat + last.wides + last.noBalls + last.byes + last.legByes).toBe(team);
  });

  it('splits extras into the right kinds', () => {
    expect(play(mid(), wide({ boundary: 4 })).last).toMatchObject({ wides: 5, byes: 0 });
    expect(play(mid(), noball({ runsRun: 1 })).last).toMatchObject({ noBalls: 1, byes: 1, legByes: 0 });
    expect(play(mid(), noball({ contact: 'body', boundary: 4 })).last).toMatchObject({ noBalls: 1, legByes: 4 });
  });

  it('E16 keeps the over going', () => {
    const { state, last } = play(lastBall(), wide());
    expect([last.overComplete, state.bowler, state.legalBalls]).toEqual([false, 'x', 5]);
  });

  const start = startInnings(ORDER);
  it('E17 leg-byes do not spoil a maiden', () => {
    const { card } = play(start, dot, legbye(2), dot, dot, dot, dot);
    expect([card.runs, card.bowlers.x]).toEqual([2, expect.objectContaining({ runs: 0, maidens: 1 })]);
  });

  it('E18 a wide spoils a maiden', () => {
    const { card } = play(start, dot, wide(), dot, dot, dot, dot, dot);
    expect([card.runs, card.bowlers.x]).toEqual([1, expect.objectContaining({ runs: 1, maidens: 0 })]);
  });
});

describe('free hits', () => {
  it.each<[string, BallInput[], boolean[]]>([
    ['F1', [noball(), dot, dot], [false, true, false]],
    ['F2', [noball(), wide(), dot], [false, true, true]],
    ['F3', [noball(), noball(), dot], [false, true, true]],
  ])('%s', (_name, balls, expected) => {
    expect(play(mid(), ...balls).results.map((r) => r.isFreeHit)).toEqual(expected);
  });

  it.each(['bowled', 'caught', 'lbw', 'stumped', 'hit_wicket'] as const)('F4 rejects %s', (kind) => {
    expect(() => play(mid(), noball(), out(kind))).toThrow(IllegalBall);
  });

  it('F5 allows a run-out, not credited to the bowler', () => {
    const { last } = play(mid(), noball(), runOut(0, 'bowler', 'striker'));
    expect(last).toMatchObject({ isFreeHit: true, wicketsAfter: 1, wicket: { creditedToBowler: false } });
  });

  it('F6 rejects a stumping off a wide free hit', () => {
    expect(() => play(mid(), noball(), out('stumped', { delivery: 'wide' }))).toThrow(IllegalBall);
  });
  // F7 is checked in simulator.unit.test.ts.
});

describe('wickets', () => {
  type Row = [string, InningsState, BallInput, number, number, boolean, string];
  const W6 = runOut(0, 'bowler', 'striker');
  const W8 = runOut(1, 'striker', 'striker');
  it.each<Row>([
    // name, start, ball, team, batter, credited, next
    ['W1 bowled', mid(), out('bowled'), 0, 0, true, 'N'],
    ['W2 caught, had crossed', mid(), out('caught'), 0, 0, true, 'N'],
    ['W3 caught, last ball', lastBall(), out('caught'), 0, 0, true, 'B'],
    ['W4 lbw', mid(), out('lbw'), 0, 0, true, 'N'],
    ['W4 hit wicket', mid(), out('hit_wicket'), 0, 0, true, 'N'],
    ['W4 stumped', mid(), out('stumped'), 0, 0, true, 'N'],
    ['W5 stumped off a wide', mid(), out('stumped', { delivery: 'wide' }), 1, 0, true, 'N'],
    ['W6', mid(), W6, 0, 0, false, 'B'],
    ['W7', mid(), runOut(0, 'striker', 'nonStriker'), 0, 0, false, 'N'],
    ['W8', mid(), W8, 1, 1, false, 'N'],
    ['W9', mid(), runOut(1, 'bowler', 'nonStriker'), 1, 1, false, 'A'],
    ['W10', lastBall(), W6, 0, 0, false, 'N'],
    ['W11', lastBall(), W8, 1, 1, false, 'B'],
    ['W12', mid(), { ...W6, delivery: 'noball' }, 1, 0, false, 'B'],
    ['W13', mid(), { ...W8, delivery: 'wide', contact: 'none' }, 2, 0, false, 'N'],
  ])('%s', (_name, start, input, team, batter, credited, next) => {
    const { state, last, card } = play(start, input);
    expect([last.total, last.runsBat, last.wicket?.creditedToBowler, state.striker, state.wickets])
      .toEqual([team, batter, credited, next, 1]);
    const gone = input.dismissal!.playerOut === 'striker' ? 'A' : 'B';
    expect(last.wicket?.playerOut).toBe(gone);
    expect([state.striker, state.nonStriker].sort()).toEqual([gone === 'A' ? 'B' : 'A', 'N'].sort());
    expect(card.bowlers.x?.wickets).toBe(credited ? 1 : 0);
  });

  it('W5 is not a legal ball and is not faced; W12 gives a free hit; W13 is 2 wides', () => {
    const w5 = play(mid(), out('stumped', { delivery: 'wide' }));
    expect([w5.last.isLegal, w5.last.faced, w5.last.wides]).toEqual([false, false, 1]);
    expect(play(mid(), { ...W6, delivery: 'noball' }).state.freeHit).toBe(true);
    expect(play(mid(), { ...W8, delivery: 'wide', contact: 'none' }).last.wides).toBe(2);
  });

  it('W14 rejects bowled off a no-ball and caught off a wide', () => {
    expect(() => play(mid(), out('bowled', { delivery: 'noball' }))).toThrow(IllegalBall);
    expect(() => play(mid(), out('caught', { delivery: 'wide', contact: 'none' }))).toThrow(IllegalBall);
  });

  it('W15 the tenth wicket ends the innings with no new batter', () => {
    const { state } = play(mid({ wickets: 9, nextBatter: 11 }), out('bowled'));
    expect([state.end, state.wickets, state.nextBatter]).toEqual(['all_out', 10, 11]);
    expect(() => play({ ...state, bowler: 'x' }, dot)).toThrow(IllegalBall);
  });
});

describe('ends of innings and matches', () => {
  const nb6 = noball({ contact: 'bat', boundary: 6 });
  it.each<[string, number, BallInput, number, number, boolean]>([
    // name, needed, ball, team, batter, legal
    ['I1 run 1', 1, run(1), 1, 1, true],
    ['I2 ran 2', 1, run(2), 1, 1, true],
    ['I3 boundary 4', 1, four, 4, 4, true],
    ['I4 six', 3, six, 6, 6, true],
    ['I5 wide to boundary', 1, wide({ boundary: 4 }), 1, 0, false],
    ['I6 no-ball hit for six', 1, nb6, 1, 0, false],
    ['I7 no-ball hit for six, need 2', 2, nb6, 7, 6, false],
    ['I8 no-ball, ran 3', 2, noball({ contact: 'bat', runsRun: 3 }), 2, 1, false],
    ['I9 stumped off a wide', 1, out('stumped', { delivery: 'wide' }), 1, 0, false],
    ['I10 run out going for a 2nd', 1, runOut(1, 'striker', 'striker'), 1, 1, true],
  ])('%s', (_name, needed, input, team, batter, legal) => {
    const { state, last } = play(need(needed), input);
    expect([last.total, last.runsBat, last.isLegal, last.wicket, state.wickets])
      .toEqual([team, batter, legal, null, 0]);
    expect(state.end).toBe('target');
    expect(matchResult(state)).toEqual({ winner: 'chasing', by: 'wickets', margin: 10 });
  });

  it('I6 does not credit a six that did not count', () => {
    expect(play(need(1), nb6).card.batters.A?.sixes).toBe(0);
  });

  it('I11 the last wicket with scores level is a tie', () => {
    const { state } = play(need(1, { wickets: 9, nextBatter: 11 }), out('bowled'));
    expect([state.end, matchResult(state)]).toEqual(['all_out', { winner: null }]);
  });

  const final = { legalBalls: 119, deliveriesInOver: 5 };
  it('I12 one short off the 120th ball is a tie', () => {
    const { state } = play(need(2, final), run(1));
    expect([state.end, matchResult(state)]).toEqual(['overs', { winner: null }]);
  });

  it('I13 a wide after 119 legal balls does not end the innings', () => {
    expect(play(mid(final), wide()).state.end).toBeNull();
  });

  it('I14 winning runs off the 120th ball win', () => {
    const { state } = play(need(2, final), run(2));
    expect([state.end, matchResult(state).winner]).toEqual(['target', 'chasing']);
  });

  it('a losing chase is lost by the runs it fell short', () => {
    const { state } = play(need(9, final), run(1));
    expect(matchResult(state)).toEqual({ winner: 'batting_first', by: 'runs', margin: 7 });
  });

  it('I15 all out at 14.3 sets a target of total + 1 with the openers in', () => {
    const { state } = play(mid({ runs: 124, legalBalls: 86, wickets: 9, nextBatter: 11 }), out('bowled'));
    expect([state.end, formatOvers(state.legalBalls), state.runs]).toEqual(['all_out', '14.3', 124]);
    const chase = startInnings(ORDER, state.runs + 1);
    expect([chase.target, chase.striker, chase.nonStriker]).toEqual([125, 'A', 'B']);
    // Marking the later overs void belongs to the ball writer (build step 3).
  });

  it('I16 rejects a fifth over and consecutive overs', () => {
    const between = mid({ bowler: null, lastBowler: 'x', bowlerOvers: { x: 1, y: 4 } });
    expect(() => setBowler(between, 'x')).toThrow(/two overs in a row/);
    expect(() => setBowler(between, 'y')).toThrow(/at most 4/);
    expect(setBowler(between, 'z').bowlerOvers).toEqual({ x: 1, y: 4, z: 1 });
  });

  it('I17 formats 87 balls as 14.3 and 124 runs as 8.55 an over', () => {
    expect([formatOvers(87), runRate(124, 87), runRate(0, 0)]).toEqual(['14.3', 8.55, 0]);
  });
});

describe('unsupported or impossible input is rejected, not guessed', () => {
  it.each<[string, BallInput]>([
    ['overthrows', run(5)],
    ['a fraction of a run', run(0.5)],
    ['negative runs', run(-1)],
    ['runs and a boundary', ball({ contact: 'bat', boundary: 4, runsRun: 1 })],
    ['six byes', ball({ boundary: 6 })],
    ['a wide off the bat', wide({ contact: 'bat' })],
    ['a wicket on a boundary', { ...runOut(0, 'striker', 'striker'), boundary: 4 }],
    ['a run-out without an end', ball({ dismissal: { kind: 'run_out', playerOut: 'striker', endBroken: null, fielder: 'f' } })],
    ['a catch with runs', out('caught', { runsRun: 1 })],
    ['a catch off the pad', out('caught', { contact: 'body' })],
    ['the non-striker bowled', ball({ dismissal: { kind: 'bowled', playerOut: 'nonStriker', endBroken: null, fielder: null } })],
  ])('%s', (_name, input) => {
    const start = mid();
    expect(() => applyBall(start, input)).toThrow(IllegalBall);
    expect(start).toEqual(mid());
  });

  it('a ball with no bowler', () => {
    expect(() => applyBall(startInnings(ORDER), dot)).toThrow(IllegalBall);
  });
});
