import { defineConfig } from '@playwright/test';

// Runs against the built app and a real server with its own test database. Run `npm run build` first.
export default defineConfig({
  testDir: 'apps/web/e2e',
  timeout: 45_000,
  expect: { timeout: 15_000 }, // these tests check behaviour; `npm run load` checks speed
  workers: 2,
  reporter: 'list',
  use: { channel: process.env.E2E_CHANNEL ?? (process.platform === 'win32' ? 'msedge' : 'chrome'), screenshot: 'only-on-failure' },
  projects: [
    { name: 'phone', use: { viewport: { width: 375, height: 760 }, hasTouch: true, isMobile: true } },
    { name: 'desktop', use: { viewport: { width: 1366, height: 768 } } },
  ],
});
