import { describe, expect, it } from 'vitest';
import {
  applyBall, chances, COMETS, createRound, OUTCOMES, setBowler, startInnings, TIDES,
  type InningsState, type Situation,
} from '../src/index.ts';
import { proveRestart } from './matches.ts';
import { measure } from './statistics.ts';

const situations: Situation[] = [];
for (const ballsLeft of [1, 6, 30, 31, 84, 85, 120]) {
  for (let inHand = 1; inHand <= 10; inHand++) {
    for (const needed of [null, 1, 20, 90, 180, 300]) {
      for (const freeHit of [false, true]) situations.push({ ballsLeft, inHand, needed, freeHit });
    }
  }
}

describe('chances', () => {
  it('always add up to 1 and are never negative', () => {
    for (const s of situations) {
      const p = [...chances(s)];
      expect(Math.min(...p), JSON.stringify(s)).toBeGreaterThanOrEqual(0);
      expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 10);
    }
  });

  it('only offer outcomes the engine accepts, with the runs and wickets they declare', () => {
    const order = Array.from({ length: 11 }, (_, i) => `b${i}`);
    for (const freeHit of [false, true]) {
      const state: InningsState = { ...setBowler(startInnings(order), 'x'), freeHit };
      const p = chances({ ballsLeft: 120, inHand: 10, needed: null, freeHit });
      OUTCOMES.forEach(({ id, input, runs, legal, out }, i) => {
        const dismissal = input.dismissal && {
          ...input.dismissal,
          fielder: ['caught', 'stumped'].includes(input.dismissal.kind) ? 'f' : null,
        };
        const bowl = () => applyBall(state, { ...input, dismissal }).result;
        if (p[i] === 0) return expect(bowl, id).toThrow();
        const r = bowl();
        expect([r.total, r.isLegal ? 1 : 0, r.wicketsAfter], id).toEqual([runs, legal, out]);
      });
    }
  });

  it('weaken the batting side as wickets fall', () => {
    const expected = (inHand: number, value: 'runs' | 'out') =>
      chances({ ballsLeft: 60, inHand, needed: null, freeHit: false })
        .reduce((sum, p, i) => sum + p * OUTCOMES[i]![value], 0);
    for (let w = 2; w <= 10; w++) {
      expect(expected(w, 'runs')).toBeGreaterThan(expected(w - 1, 'runs'));
      expect(expected(w, 'out')).toBeLessThan(expected(w - 1, 'out'));
    }
  });
});

it('a restart from any stored state continues the same match', () => {
  for (let seed = 1; seed <= 20; seed++) expect(proveRestart(seed)).toEqual([]);
});

it('player differences cancel out within the match', () => {
  const { battingEdge, bowlingEdge } = createRound(1, [COMETS, TIDES]);
  const sum = (edges: Readonly<Record<string, number>>) =>
    Object.values(edges).reduce((a, b) => a + b, 0);
  expect(sum(battingEdge)).toBeCloseTo(0, 8);
  expect(sum(bowlingEdge)).toBeCloseTo(0, 8);
});

// The targets in SPEC section 5, widened by about three standard errors for this sample size.
// The full measurement is `npm run measure`.
it('stays near the tuning targets', { timeout: 120_000 }, () => {
  const s = measure(3000);
  expect(s.firstInningsAverage).toBeGreaterThan(150);
  expect(s.firstInningsAverage).toBeLessThan(175);
  for (const w of s.wicketsPerInnings) {
    expect(w).toBeGreaterThan(5);
    expect(w).toBeLessThan(8);
  }
  expect(Math.abs(s.battingFirstWins - 50)).toBeLessThan(8);
  expect(s.ties).toBeLessThan(4);
});
