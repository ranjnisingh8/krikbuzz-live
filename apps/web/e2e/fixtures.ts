import { type Page, test as base } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { pino } from 'pino';
import { createClient } from '../../server/test/client.ts';
import { freshDatabase, type Instance, startInstance, TEST_ADMIN } from '../../server/test/test-server.ts';

/** Set E2E_LOG to a file name to keep the servers' logs. */
const log = process.env.E2E_LOG ? pino(pino.destination({ dest: `${process.env.E2E_LOG}.${process.env.TEST_PARALLEL_INDEX}`, sync: true })) : pino({ level: 'silent' });
const webRoot = fileURLToPath(new URL('../dist', import.meta.url));

/** A match of its own for each worker. It moves only when a test bowls. */
async function createGame(name: string) {
  const databaseUrl = await freshDatabase(name);
  let server: Instance = await startInstance(databaseUrl, { webRoot, log });
  const { port, baseUrl } = server;
  const call = createClient(baseUrl);
  const { body } = await call('POST', '/api/auth/login', { body: TEST_ADMIN });
  return {
    baseUrl,
    async bowl(scenario: string, times = 1) {
      for (let i = 0; i < times; i++) {
        const reply = await call('POST', '/api/matches/demo/simulate', { token: body.token, body: { scenario } });
        if (reply.status !== 200) throw new Error(JSON.stringify(reply.body));
      }
    },
    async score() {
      const { matches } = (await call('GET', '/api/matches')).body;
      return matches[0].score as { runs: number; wickets: number; overs: string };
    },
    /** Bowls dots until the next ball starts an over. */
    async finishOver() {
      while (!(await this.score()).overs.endsWith('.0')) await this.bowl('dot');
    },
    stop: () => server.close(),
    async restart() {
      server = await startInstance(databaseUrl, { webRoot, port, log });
    },
  };
}
type Game = Awaited<ReturnType<typeof createGame>>;

export const test = base.extend<{ errors: string[] }, { game: Game }>({
  game: [async ({}, use, info) => {
    const game = await createGame(`e2e_${info.parallelIndex}`);
    await use(game);
    await game.stop();
  }, { scope: 'worker' }],
  baseURL: async ({ game }, use) => use(game.baseUrl),
  /** Every test fails on an unexpected script error. */
  errors: [async ({ page }, use) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await use(errors);
    base.expect(errors).toEqual([]);
  }, { auto: true }],
});
export { expect } from '@playwright/test';

export const open = (page: Page, tab: string) => page.getByRole('link', { name: tab, exact: true }).click();
export async function signUp(page: Page, name: string) {
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'New here? Create an account' }).click();
  await dialog.getByLabel('Name shown to other fans').fill(name);
  await dialog.getByLabel('Email').fill(`fan-${randomUUID()}@example.com`);
  await dialog.getByLabel('Password').fill('secret123');
  await dialog.getByRole('button', { name: 'Create account' }).click();
}
