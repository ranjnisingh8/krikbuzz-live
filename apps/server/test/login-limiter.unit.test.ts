import { expect, it } from 'vitest';
import { LoginLimiter } from '../src/auth/login-limiter.ts';

it('blocks at the limit, for that key only, until the window ends', () => {
  let now = 0;
  const limiter = new LoginLimiter(3, 10_000, () => now);
  for (let i = 0; i < 2; i++) limiter.recordFailure('a');
  expect(limiter.retryAfter('a')).toBe(0);
  limiter.recordFailure('a');
  expect(limiter.retryAfter('a')).toBe(10);
  expect(limiter.retryAfter('b')).toBe(0);
  now = 10_000;
  expect(limiter.retryAfter('a')).toBe(0);
  limiter.recordFailure('a');
  expect(limiter.retryAfter('a')).toBe(0);
});
