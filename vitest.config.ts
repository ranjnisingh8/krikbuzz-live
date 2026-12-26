import { defineConfig } from 'vitest/config';

// Three independent groups, run in parallel. Each group that needs a database gets its own.
export default defineConfig({
  test: {
    maxWorkers: 4, // leaves room for the databases and the rest of a laptop
    minWorkers: 1,
    projects: [
      { test: { name: 'unit', testTimeout: 30_000, include: ['{packages,apps}/**/*.unit.test.ts'] } },
      {
        test: {
          name: 'integration',
          testTimeout: 30_000, // real databases on busy machines
          include: ['apps/server/test/integration/*.test.ts'],
          globalSetup: 'apps/server/test/integration/setup.ts',
        },
      },
      {
        test: {
          name: 'contract',
          testTimeout: 30_000,
          include: ['apps/server/test/contract/*.test.ts'],
          globalSetup: 'apps/server/test/contract/setup.ts',
        },
      },
    ],
  },
});
