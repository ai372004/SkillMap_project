// The connection to PostgreSQL. Every query in the server goes through here.
import pg from 'pg';
import { env } from '../config/env.js';

let pool = null;

// Neon's connection strings end with sslmode=require. pg already checks the
// server's certificate for it (as verify-full); saying so explicitly keeps that
// behaviour in later versions of pg and silences its warning about the change.
export const strictSsl = (url) => url?.replace(/([?&]sslmode=)(prefer|require|verify-ca)(?=&|$)/, '$1verify-full');

// The pool is opened on first use, so importing the app (for example in tests
// that never touch the database) doesn't connect to anything.
export function getPool() {
  if (!pool) {
    pool = new pg.Pool({
      connectionString: strictSsl(env.databaseUrl),
      max: Number(process.env.PG_POOL_MAX) || 10,
      connectionTimeoutMillis: 10_000,
    });
    // The database closes connections when it restarts or goes to sleep (Neon
    // does after a few quiet minutes). The pool drops them and opens new ones;
    // without these two lines, one lost connection would stop the whole server.
    pool.on('connect', (client) => client.on('error', (err) => console.warn(`A database connection was closed: ${err.message}`)));
    pool.on('error', () => {});
  }
  return pool;
}

/** Runs one SQL statement. Values go in `params` ($1, $2 ...), never inside the text. */
export function query(text, params) {
  return getPool().query(text, params);
}

/**
 * Runs `work(client)` inside a transaction: either every statement it runs is
 * saved, or none is (on any error everything is rolled back).
 */
export async function transaction(work) {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release(); // a connection that was lost is not used again
  }
}

export async function closePool() {
  if (!pool) return;
  const open = pool;
  pool = null;
  await open.end();
}
