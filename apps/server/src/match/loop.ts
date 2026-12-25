import { setTimeout as sleep } from 'node:timers/promises';
import type { Logger } from 'pino';
import type { Db } from '../db.ts';
import { bowlIfDue } from './writer.ts';

/** Bowls balls on time, for ever. Runs on every instance; the database picks one per ball. */
export function startMatchLoop(options: {
  db: Db; matchId: string; intervalMs: number; log: Logger; announce(matchId: string): void;
}) {
  const { db, matchId, intervalMs, log, announce } = options;
  const stop = new AbortController();
  const done = (async () => {
    while (!stop.signal.aborted) {
      let waitMs = 250; // after a failure, try again soon
      try {
        const turn = await bowlIfDue(db, matchId, intervalMs);
        if (turn.seq !== null) announce(matchId);
        // Never sleep long: an admin or another instance may have changed the timing.
        waitMs = Math.min(Math.max(turn.waitMs, 5), 1000);
      } catch (error) {
        log.error({ err: error, matchId }, 'could not bowl a ball');
      }
      await sleep(waitMs, undefined, { signal: stop.signal }).catch(() => {});
    }
  })();
  return {
    async stop() {
      stop.abort();
      await done;
    },
  };
}
