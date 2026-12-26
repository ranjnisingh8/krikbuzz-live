import pg from 'pg';

// PostgreSQL returns bigint as a string by default. The contract requires `seq` to be a
// JSON number, and our values stay far below 2^53.
const types: pg.CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
    oid === pg.types.builtins.INT8 && format !== 'binary'
      ? Number
      : pg.types.getTypeParser(oid, format as 'text')) as typeof pg.types.getTypeParser,
};

export type Db = pg.Pool;

export function createDb(connectionString: string, max = 20): Db {
  const pool = new pg.Pool({
    connectionString, max, connectionTimeoutMillis: 5000, types,
    min: Math.min(4, max), // stay open when idle: opening one can be slow on a busy machine
  });
  // A connection that drops while in use reports it twice: to the running query, which handles
  // it, and as an event that would stop the whole process if nobody listened.
  pool.on('connect', (client) => client.on('error', () => {}));
  return pool;
}

export function isUniqueViolation(error: unknown): boolean {
  return error instanceof pg.DatabaseError && error.code === '23505';
}

/** Runs `work` in a transaction. A frozen process cannot hold its locks for long. */
export async function transaction<T>(db: Db, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  let broken: Error | undefined;
  try {
    await client.query(
      "BEGIN; SET LOCAL idle_in_transaction_session_timeout = '3s'; SET LOCAL statement_timeout = '5s'",
    );
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK').catch((e: Error) => (broken = e));
    throw error;
  } finally {
    client.release(broken); // a connection that could not roll back is discarded
  }
}
