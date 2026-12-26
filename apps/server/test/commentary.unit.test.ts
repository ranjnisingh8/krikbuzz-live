import { applyBall, COMETS, createRound, playMatch, startInnings, battingOrder, TIDES, type BallResult } from '@krikbuzz/engine';
import { expect, it } from 'vitest';
import { BANK, MOMENTS } from '../src/commentary/bank.ts';
import { problem } from '../src/commentary/check.ts';
import { createChooser } from '../src/commentary/choose.ts';
import { type BallFacts, classify, factsFromResult, fill, momentOf, slots } from '../src/commentary/facts.ts';

const MATCHES = Number(process.env.MATCHES ?? 500);

/** Calls `see` for every ball of `count` simulated matches. */
function play(count: number, see: (f: BallFacts, b: BallResult) => void) {
  for (let seed = 1; seed <= count; seed++) {
    const teams = seed % 2 ? ([COMETS, TIDES] as const) : ([TIDES, COMETS] as const);
    let runs: Record<string, number> = {};
    let innings = 1;
    playMatch(createRound(seed, teams), (no, b, after) => {
      if (no !== innings) [innings, runs] = [no, {}];
      const before = (runs[b.striker] ??= 0);
      runs[b.striker] = before + b.runsBat;
      const wins = after.target !== null && after.runs >= after.target;
      see(factsFromResult(b, { battingTeam: teams[no - 1]!.name, wins, batterBefore: before }), b);
    });
  }
}

it('has at least 12 different lines for every class of ball, and 8 for every moment', () => {
  for (const [name, lines] of Object.entries(BANK)) expect([name, new Set(lines).size >= 12]).toEqual([name, true]);
  for (const [name, lines] of Object.entries(MOMENTS)) expect([name, new Set(lines).size >= 8]).toEqual([name, true]);
});

it('no line can be wrong about any ball of many matches', () => {
  const wrong = new Set<string>();
  const seen: Record<string, number> = {};
  play(MATCHES, (f) => {
    const type = classify(f);
    const moment = momentOf(f);
    seen[type] = (seen[type] ?? 0) + 1;
    if (moment) seen[moment] = (seen[moment] ?? 0) + 1;
    // Checking every line for a handful of balls of each kind is enough: lines depend on the kind.
    if (seen[type]! > 60 && !(moment && seen[moment]! <= 60)) return;
    for (const line of [...BANK[type], ...(moment ? MOMENTS[moment] : [])]) {
      if (!fill(line, slots(f))) continue;
      const why = problem(line, f);
      if (why) wrong.add(`${moment ?? type}: ${line} -- ${why}`);
    }
  });
  expect([...wrong]).toEqual([]);
  if (process.env.MATCHES) console.log(seen);
});

it('always finds a line, and rarely repeats one', () => {
  const choose = createChooser();
  let last: string[] = [];
  let repeats = 0;
  let balls = 0;
  play(100, (f) => {
    const line = choose(f);
    expect(line).not.toBeNull();
    expect(line!.text).not.toMatch(/[{}]|undefined|null/);
    if (last.slice(-10).includes(line!.id)) repeats++;
    last = [...last.slice(-30), line!.id];
    balls++;
  });
  expect(repeats / balls).toBeLessThan(0.02);
});

it('covers outcomes the simulator never bowls', () => {
  const state = startInnings(battingOrder(COMETS), null);
  const ball = (input: object) =>
    applyBall({ ...state, bowler: 'p32' } as never, {
      delivery: 'legal', contact: 'bat', runsRun: 0, boundary: 0, dismissal: null, ...input,
    } as never).result;
  const facts = (b: BallResult) => factsFromResult(b, { battingTeam: 'X', wins: false, batterBefore: 10 });
  const inputs = [
    { runsRun: 4 }, { contact: 'none', runsRun: 3 }, { contact: 'body', runsRun: 4 }, { contact: 'none', boundary: 4 },
    { delivery: 'noball', runsRun: 4 }, { delivery: 'noball', contact: 'none', boundary: 4 }, { delivery: 'noball', boundary: 6 },
    { delivery: 'wide', contact: 'none', boundary: 4 }, { delivery: 'wide', contact: 'none', runsRun: 3 },
    { dismissal: { kind: 'hit_wicket', playerOut: 'striker', fielder: null, endBroken: null } },
    { dismissal: { kind: 'caught', playerOut: 'striker', fielder: 'p32', endBroken: null } },
  ];
  for (const input of inputs) {
    const f = facts(ball(input));
    expect(BANK[classify(f)]).toBeDefined();
    expect(createChooser()(f)).not.toBeNull();
  }
});

it('refuses lines that claim what the ball does not show', () => {
  const one: Record<string, BallFacts> = {};
  play(300, (f) => (one[momentOf(f) ?? classify(f)] ??= f));
  const bad: [string, string][] = [
    ['dot', 'Four! {batter} beats the field.'], ['one', 'Six! {batter} clears the rope.'], ['four', '{batter} is out!'],
    ['four', '{batter} hits 4 off {bowler}.'], ['four', 'Four! {batter} drives through the covers.'], ['four', 'Four to R. Rao off {bowler}.'],
    ['four', 'Four! The crowd goes wild for {batter}.'], ['six', 'Six! That brings up the fifty for {batter}.'],
    ['caught', '{out} is bowled by {bowler}.'], ['one', '{batter} wins the match with a single.'], ['four', 'Four off {captain}.'],
    ['dot', 'No run. A duck for {batter}.'], ['two', 'Two runs in the last over.'], ['dot', '{batter} has made twenty so far.'],
  ];
  for (const [type, line] of bad) expect([line, problem(line, one[type]!) !== null]).toEqual([line, true]);
  expect(problem('Four! Lovely work from {batter}.', one.four!)).toBeNull();
  expect(problem('A tidy single to {batter}.', one.one!)).toBeNull();
});
