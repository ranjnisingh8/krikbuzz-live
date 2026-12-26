import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { type Instance, startTestServer } from '../test-server.ts';

let server: Instance;
let root: string;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'krikbuzz-web-'));
  await mkdir(join(root, 'assets'));
  await writeFile(join(root, 'index.html'), '<!doctype html><title>app</title>');
  await writeFile(join(root, 'assets/app-abc.js'), '1');
  server = await startTestServer('web', { webRoot: root });
});
afterAll(async () => {
  await server.close();
  await rm(root, { recursive: true });
});
const get = (path: string) => fetch(server.baseUrl + path);

it('serves the app, always checking for a newer page', async () => {
  const page = await get('/');
  expect(await page.text()).toContain('<title>app</title>');
  expect(page.headers.get('cache-control')).toContain('max-age=0');
  const policy = page.headers.get('content-security-policy')!;
  expect(policy).toContain("script-src 'self'");
  expect(policy).not.toContain('upgrade-insecure-requests');
});
it('lets browsers keep files whose name holds a hash of their content', async () => {
  const asset = await get('/assets/app-abc.js');
  expect(asset.status).toBe(200);
  expect(asset.headers.get('cache-control')).toContain('immutable');
});
it('answers unknown API paths with JSON, and hides everything outside the folder', async () => {
  const api = await get('/api/nope');
  expect(api.status).toBe(404);
  expect((await api.json()).error.code).toBe('NOT_FOUND');
  expect((await get('/assets/old-123.js')).status).toBe(404);
  expect((await get('/..%2f..%2fpackage.json')).status).not.toBe(200);
});
