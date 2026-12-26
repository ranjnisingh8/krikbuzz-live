import type { Ball } from '@krikbuzz/contract';
import { COMETS, TIDES } from '@krikbuzz/engine/teams';
import { describe, expect, it } from 'vitest';
import { ballsToNextOver, dismissal, mark, result, situation } from '../src/cricket.ts';
import type { Match } from '../src/live.ts';

const person = ({ id, name }: { id: string; name: string }) => ({ id, name });
const last = (name: string) => name.split(' ').at(-1);
const [batter, partner] = COMETS.players as [any, any];
const [fielder, bowler] = [TIDES.players[3]!, TIDES.players.at(-1)!];
interface Change { runs?: object; extras?: object; score?: object; [key: string]: unknown }
const ball = ({ runs, extras, score, ...rest }: Change = {}): Ball => ({
  type: 'ball', seq: 1, round: 1, innings: 1, over: 0, label: '0.1', isLegal: true, boundary: null, wicket: null,
  batter: person(batter), nonStriker: person(partner), bowler: person(bowler),
  runs: { batter: 0, extras: 0, total: 0, ...runs },
  extras: { wide: 0, noBall: 0, bye: 0, legBye: 0, ...extras },
  score: { runs: 0, wickets: 0, legalBalls: 1, overs: '0.1', runsNeeded: null, ballsLeft: null, ...score },
  ...rest,
}) as unknown as Ball;
const wicket = (kind: string, by: object | null = fielder) =>
  ball({ wicket: { kind, playerOut: person(batter), fielder: by && person(by as never), creditedToBowler: kind !== 'run_out' } });
const match = { teams: [person(COMETS), person(TIDES)] } as unknown as Match;

describe('the mark for a ball', () => {
  it.each([
    [ball(), '0', 'dot', 'no run'],
    [ball({ runs: { batter: 1, total: 1 } }), '1', 'run', '1 run'],
    [ball({ runs: { batter: 4, total: 4 }, boundary: 4 }), '4', 'four', 'four'],
    [ball({ runs: { batter: 4, total: 4 } }), '4', 'run', '4 runs'], // all run
    [ball({ runs: { batter: 6, total: 6 }, boundary: 6 }), '6', 'six', 'six'],
    [ball({ runs: { total: 1 }, extras: { wide: 1 }, isLegal: false }), 'wd', 'extra', 'wide, 1 run'],
    [ball({ runs: { total: 5 }, extras: { wide: 5 }, boundary: 4, isLegal: false }), '5wd', 'extra', 'wide, 5 runs'],
    [ball({ runs: { batter: 6, total: 7 }, extras: { noBall: 1 }, boundary: 6, isLegal: false }), '7nb', 'six', 'no-ball, 7 runs'],
    [ball({ runs: { total: 4 }, extras: { legBye: 4 }, boundary: 4 }), '4lb', 'extra', 'leg-byes, 4 runs'],
    [ball({ runs: { total: 2 }, extras: { bye: 2 } }), '2b', 'extra', 'byes, 2 runs'],
  ])('%#', (b, text, tone, words) => expect(mark(b)).toEqual({ text, tone, words }));

  it('always shows a wicket as W', () => {
    expect(mark(wicket('bowled', null))).toMatchObject({ text: 'W', tone: 'wicket', words: `wicket, ${last(batter.name)} out` });
  });
});

it('writes each dismissal in scorecard notation', () => {
  const [b, f] = [last(bowler.name), last(fielder.name)];
  expect(dismissal(wicket('bowled', null))).toBe(`b ${b}`);
  expect(dismissal(wicket('lbw', null))).toBe(`lbw b ${b}`);
  expect(dismissal(wicket('hit_wicket', null))).toBe(`hit wicket b ${b}`);
  expect(dismissal(wicket('caught'))).toBe(`c ${f} b ${b}`);
  expect(dismissal(wicket('caught', bowler))).toBe(`c & b ${b}`);
  expect(dismissal(wicket('stumped'))).toBe(`st ${f} b ${b}`);
  expect(dismissal(wicket('run_out'))).toBe(`run out (${f})`);
  expect(dismissal(wicket('run_out', null))).toBe('run out');
});

describe('where the match stands', () => {
  const chase = (score: object) => [ball({ innings: 2, score })];
  it('knows every result', () => {
    expect(result(chase({ runsNeeded: 0, wickets: 4, legalBalls: 100 }))).toBe('Comets won by 6 wickets');
    expect(result(chase({ runsNeeded: 0, wickets: 9, legalBalls: 120 }))).toBe('Comets won by 1 wicket');
    expect(result(chase({ runsNeeded: 1, wickets: 5, legalBalls: 120 }))).toBe('Match tied');
    expect(result(chase({ runsNeeded: 2, wickets: 10, legalBalls: 80 }))).toBe('Tides won by 1 run');
    expect(result(chase({ runsNeeded: 31, wickets: 5, legalBalls: 120 }))).toBe('Tides won by 30 runs');
    expect(result(chase({ runsNeeded: 2, wickets: 5, legalBalls: 119 }))).toBeNull();
    expect(result([])).toBeNull();
  });
  it('says what is needed', () => {
    expect(situation(chase({ runsNeeded: 5, ballsLeft: 1, legalBalls: 119 }), match)).toBe('Need 5 from 1 ball');
    expect(situation([ball()], match)).toBe('First innings');
    expect(situation([ball({ score: { runs: 150, legalBalls: 120 } })], match)).toBe('Tides need 151 to win');
    expect(situation([], match)).toMatch(/next ball/);
  });
  it('counts the balls before the next over begins', () => {
    const at = (legalBalls: number, isLegal = true) => ballsToNextOver(ball({ isLegal, score: { legalBalls } }));
    expect([at(1), at(5), at(6)]).toEqual([5, 1, 0]);
    expect(at(6, false)).toBe(6); // a wide starts the over after the sixth ball
    expect(at(0, false)).toBe(6);
  });
});
