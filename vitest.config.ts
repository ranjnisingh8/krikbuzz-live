import { defineConfig } from 'vitest/config';

// Three independent groups, run in parallel. Each group that needs a database gets its own.
export default defineConfig({
  test: {
    projects: [
      { test: { name: 'unit', include: ['{packages,apps}/**/*.unit.test.ts'] } },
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
