import { readdir, readFile } from 'node:fs/promises';
import type { Db } from './db.ts';

const DIRECTORY = new URL('../migrations/', import.meta.url);
const LOCK_ID = 7_201_001; // any constant; keeps two instances from migrating together

/** Applies new migration files in name order, each in its own transaction. */
export async function migrate(db: Db): Promise<string[]> {
  const applied: string[] = [];
  const client = await db.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
    await client.query(
      'CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
    );
    const { rows } = await client.query<{ name: string }>('SELECT name FROM migrations');
    const done = new Set(rows.map((r) => r.name));
    const files = (await readdir(DIRECTORY)).filter((f) => f.endsWith('.sql')).sort();
    for (const name of files) {
      if (done.has(name)) continue;
      const sql = await readFile(new URL(name, DIRECTORY), 'utf8');
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO migrations (name) VALUES ($1)', [name]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${name} failed`, { cause: error });
      }
      applied.push(name);
    }
    return applied;
  } finally {
    await client.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
    client.release();
  }
}
