// Tells other instances that something changed in a match. A message is only the match ID:
// receivers read what is new from the database. Losing messages, or Redis itself, costs at most
// the 250 ms until the next check for balls, and 500 ms for the rest.
import type { Logger } from 'pino';
import { createClient } from 'redis';

const CHANNEL = 'krikbuzz:changed';

export interface Doorbell {
  ring(matchId: string): void;
  close(): Promise<void>;
}

export function createDoorbell(url: string | undefined, onRing: (matchId: string) => void, log: Logger): Doorbell {
  if (!url) {
    log.warn('REDIS_URL is not set: other instances will notice changes up to half a second later');
    return { ring: onRing, close: async () => {} };
  }
  const options = {
    url,
    disableOfflineQueue: true, // never deliver old news after an outage
    socket: { connectTimeout: 2000, reconnectStrategy: (tries: number) => Math.min(100 * 2 ** tries, 2000) },
    pingInterval: 10_000,
  };
  const publisher = createClient(options);
  const subscriber = createClient({ ...options, disableOfflineQueue: false });
  for (const [name, client] of Object.entries({ publisher, subscriber })) {
    let down = false;
    client.on('error', (err: Error) => {
      if (!down) log.error({ err, name }, 'Redis is unavailable; updates still arrive, a little later');
      down = true;
    });
    client.on('ready', () => {
      if (down) log.info({ name }, 'Redis is back');
      down = false;
    });
    // Not awaited: the server must start, and keep working, without Redis.
    client.connect().catch(() => {});
  }
  subscriber.subscribe(CHANNEL, onRing).catch(() => {});

  return {
    ring(matchId) {
      onRing(matchId); // our own viewers do not depend on Redis
      if (publisher.isReady) publisher.publish(CHANNEL, matchId).catch(() => {});
    },
    async close() {
      publisher.destroy();
      subscriber.destroy();
    },
  };
}
