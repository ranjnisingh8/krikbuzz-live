import { hash, verify } from '@node-rs/argon2';

// The library's default algorithm is Argon2id. Cost follows OWASP's minimum.
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export const hashPassword = (password: string) => hash(password, OPTIONS);

// Compared against when the email is unknown, so both cases take similar time.
const decoy = hashPassword('no account uses this password');

export async function checkPassword(stored: string | undefined, password: string): Promise<boolean> {
  const matches = await verify(stored ?? (await decoy), password);
  return stored !== undefined && matches;
}
