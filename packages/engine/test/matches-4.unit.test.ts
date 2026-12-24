import { expect, it } from 'vitest';
import { proveMatches } from './matches.ts';

it('2,500 matches keep every scoring rule (part 4 of 4)', { timeout: 120_000 }, () => {
  expect(proveMatches(7501, 2500)).toEqual([]);
});
