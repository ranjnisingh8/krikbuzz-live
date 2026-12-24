import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import * as contract from '../src/index.ts';

const document = readFileSync(new URL('../../../docs/API_CONTRACT.md', import.meta.url), 'utf8');
const examples = [...document.matchAll(/```json\r?\n([\s\S]*?)```/g)].map((m) => JSON.parse(m[1]!));

const schemaFor: Record<string, { parse(value: unknown): unknown }> = {
  error: contract.errorResponse,
  // The document shortens IDs, such as "0b6f...", so the ID format is not checked here.
  token: contract.authResponse.extend({ user: contract.user.extend({ id: contract.user.shape.name }) }),
  matches: contract.matchesResponse,
  prediction: contract.predictionResponse,
  leaderboard: contract.leaderboardResponse,
  message: contract.chatResponse,
  answer: contract.askResponse,
  type: contract.ball,
};

it('has an example for every response type', () => {
  expect(examples.map((e) => Object.keys(e)[0]).sort()).toEqual(Object.keys(schemaFor).sort());
});

it.each(examples.map((e) => [Object.keys(e)[0]!, e]))('documented "%s" example fits', (key, example) => {
  schemaFor[key as string]!.parse(example);
});

it('accepts exactly the three required buckets', () => {
  const parse = (bucket: string) =>
    contract.predictionRequest.safeParse({ innings: 1, over: 0, bucket }).success;
  expect(['0-5', '6-10', '11+'].every(parse)).toBe(true);
  expect(['0–5', '11', '6 - 10', ''].some(parse)).toBe(false);
});
