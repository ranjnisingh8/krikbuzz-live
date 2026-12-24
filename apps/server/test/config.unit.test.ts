import { expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';

it('names the bad setting without printing its value', () => {
  const load = () => loadConfig({ DATABASE_URL: 'postgres://x', JWT_SECRET: 'too-short-value' });
  expect(load).toThrow(/JWT_SECRET/);
  expect(load).not.toThrow(/too-short-value/);
});
