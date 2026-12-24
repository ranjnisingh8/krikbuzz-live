/**
 * Slows password guessing: after too many failures for one email from one address, further
 * attempts are refused for a while. Both parts are in the key, so nobody can lock a stranger
 * out, and many evaluators can share an address. Counts are kept per app instance.
 */
export class LoginLimiter {
  private readonly failures = new Map<string, { count: number; resetAt: number }>();

  constructor(
    private readonly limit = 10,
    private readonly windowMs = 15 * 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  /** Seconds to wait, or 0 if an attempt is allowed. */
  retryAfter(key: string): number {
    const entry = this.failures.get(key);
    if (!entry || entry.count < this.limit) return 0;
    return Math.max(0, Math.ceil((entry.resetAt - this.now()) / 1000));
  }

  recordFailure(key: string): void {
    const now = this.now();
    if (this.failures.size >= 10_000) {
      for (const [k, v] of this.failures) if (v.resetAt <= now) this.failures.delete(k);
    }
    const entry = this.failures.get(key);
    if (!entry || entry.resetAt <= now) {
      this.failures.set(key, { count: 1, resetAt: now + this.windowMs });
    } else {
      entry.count += 1;
    }
  }

  clear(key: string): void {
    this.failures.delete(key);
  }
}
