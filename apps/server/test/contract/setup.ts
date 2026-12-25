import type { TestProject } from 'vitest/node';
import { startTestServer, TEST_ADMIN } from '../test-server.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    baseUrl: string;
    admin: { email: string; password: string } | null;
  }
}

// Set CONTRACT_BASE_URL to run the same tests against a deployed server.
export default async function setup(project: TestProject) {
  const url = process.env.CONTRACT_BASE_URL;
  if (url) {
    const { CONTRACT_ADMIN_EMAIL: email, CONTRACT_ADMIN_PASSWORD: password } = process.env;
    project.provide('baseUrl', url.replace(/\/$/, ''));
    project.provide('admin', email && password ? { email, password } : null);
    return;
  }
  const server = await startTestServer('contract', { ballIntervalMs: 200 });
  project.provide('baseUrl', server.baseUrl);
  project.provide('admin', TEST_ADMIN);
  return () => server.close();
}
