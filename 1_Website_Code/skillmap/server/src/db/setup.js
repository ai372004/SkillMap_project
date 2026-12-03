// Gets the database ready on start-up: creates or upgrades the tables
// (schema.sql), copies the content files into them (seed.js), then loads the
// content from the database into memory for the scoring and the pages.
import { readFile } from 'node:fs/promises';
import { query, transaction } from './pool.js';
import { syncContent } from './seed.js';
import { loadContentFromDb } from './content.js';
import { readContentFiles } from '../content/files.js';
import { useContent } from '../content/index.js';

// Several server copies may start at once; this lock lets one prepare at a time.
const LOCK_ID = 727001;

export async function migrate() {
  const sql = await readFile(new URL('./schema.sql', import.meta.url), 'utf8');
  await transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock($1)', [LOCK_ID]);
    await db.query(sql);
  });
}

export async function seed(content = readContentFiles()) {
  return transaction(async (db) => {
    await db.query('SELECT pg_advisory_xact_lock($1)', [LOCK_ID]);
    return syncContent(db, content);
  });
}

/**
 * Runs the three steps. `seedContent` decides when the content files are
 * copied in:
 *   'if-empty' (the server's default) only when the database has no content
 *              yet, so a restart never overwrites what the supervisor edited
 *              from the dashboard;
 *   true       every time (npm run db:seed does the same);
 *   false      never.
 * If copying fails (for example a task that students already submitted was
 * deleted from a file), the database keeps its current content and the server
 * still starts; the reason is logged.
 */
export async function prepareDatabase({ seedContent = true, log = console } = {}) {
  await migrate();
  if (seedContent === 'if-empty') {
    const { rows } = await query('SELECT EXISTS (SELECT 1 FROM tracks) AS has');
    seedContent = !rows[0].has;
  }
  if (seedContent) {
    try {
      await seed();
    } catch (err) {
      log.error(`Could not copy the content files into the database: ${err.message}`);
    }
  }
  const content = await loadContentFromDb();
  if (!content.tracks.length) throw new Error('The database has no content yet. Run: npm run db:seed');
  useContent(content);
  return content;
}
