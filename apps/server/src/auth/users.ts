import type { User } from '@krikbuzz/contract';
import { type Db, isUniqueViolation } from '../db.ts';
import { ApiError } from '../http/errors.ts';
import { hashPassword } from './passwords.ts';

const COLUMNS = 'id, email, name, role';

export async function findUser(db: Db, id: string): Promise<User | undefined> {
  const { rows } = await db.query<User>(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]);
  return rows[0];
}

export async function findUserForLogin(
  db: Db,
  email: string,
): Promise<{ user: User; passwordHash: string } | undefined> {
  const { rows } = await db.query<User & { password_hash: string }>(
    `SELECT ${COLUMNS}, password_hash FROM users WHERE lower(email) = $1`,
    [email],
  );
  if (!rows[0]) return undefined;
  const { password_hash: passwordHash, ...user } = rows[0];
  return { user, passwordHash };
}

/** Always creates a fan. There is deliberately no way to pass a role. */
export async function createFan(
  db: Db,
  input: { email: string; password: string; name: string },
): Promise<User> {
  const passwordHash = await hashPassword(input.password);
  try {
    const { rows } = await db.query<User>(
      `INSERT INTO users (email, password_hash, name) VALUES ($1, $2, $3) RETURNING ${COLUMNS}`,
      [input.email, passwordHash, input.name],
    );
    return rows[0]!;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ApiError('EMAIL_TAKEN', 'An account with this email already exists.');
    }
    throw error;
  }
}

/** Creates the admin from server settings, or updates it if the settings changed. */
export async function ensureAdmin(db: Db, email: string, password: string): Promise<void> {
  await db.query(
    `INSERT INTO users (email, password_hash, name, role) VALUES ($1, $2, 'Admin', 'admin')
     ON CONFLICT (lower(email)) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'admin'`,
    [email, await hashPassword(password)],
  );
}
