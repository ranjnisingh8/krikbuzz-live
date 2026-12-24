// Creates .env from .env.example with fresh random secrets. Never overwrites.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

if (existsSync('.env')) {
  console.log('.env already exists, left unchanged.');
} else {
  const secret = (bytes) => randomBytes(bytes).toString('base64url');
  const text = readFileSync('.env.example', 'utf8')
    .replace(/^JWT_SECRET=$/m, `JWT_SECRET=${secret(48)}`)
    .replace(/^ADMIN_PASSWORD=$/m, `ADMIN_PASSWORD=${secret(18)}`);
  writeFileSync('.env', text, { mode: 0o600 });
  console.log('Created .env with new secrets.');
}
