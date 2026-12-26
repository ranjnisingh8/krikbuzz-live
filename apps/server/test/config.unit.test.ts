import { expect, it } from 'vitest';
import { loadConfig, modelProviders } from '../src/config.ts';

it('names the bad setting without printing its value', () => {
  const load = () => loadConfig({ DATABASE_URL: 'postgres://x', JWT_SECRET: 'too-short-value' });
  expect(load).toThrow(/JWT_SECRET/);
  expect(load).not.toThrow(/too-short-value/);
});

it('reads complete AI providers, treats empty values as unset, and refuses half a provider', () => {
  const base = { DATABASE_URL: 'postgres://x', JWT_SECRET: 'x'.repeat(32) };
  const primary = { AI_PRIMARY_URL: 'https://example.com/v1', AI_PRIMARY_KEY: 'secret-key', AI_PRIMARY_MODEL: 'm' };
  expect(modelProviders(loadConfig({ ...base, AI_PRIMARY_URL: '', AI_PRIMARY_KEY: '', AI_PRIMARY_MODEL: '' }))).toEqual([]);
  expect(modelProviders(loadConfig({ ...base, ...primary }))).toEqual([
    { url: 'https://example.com/v1', key: 'secret-key', model: 'm', perMinute: 30, perDay: 1000 },
  ]);
  expect(modelProviders(loadConfig({ ...base, ...primary, AI_PRIMARY_REASONING: 'low' }))[0]!.reasoning).toBe('low');
  const half = () => loadConfig({ ...base, ...primary, AI_PRIMARY_MODEL: '' });
  expect(half).toThrow(/AI_PRIMARY/);
  expect(half).not.toThrow(/secret-key/);
});
