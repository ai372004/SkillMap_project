import { checkEnv, env } from './config/env.js';
import { createApp } from './app.js';
import { prepareDatabase } from './db/setup.js';
import { ensureAdmin } from './services/ensureAdmin.js';

checkEnv();

try {
  // Creates or upgrades the tables, copies the content files in, and loads the content.
  const content = await prepareDatabase({ seedContent: process.env.SEED_ON_START !== 'false' });
  console.log(`Connected to PostgreSQL: ${content.tracks.length} tracks loaded`);
} catch (err) {
  console.error('Could not prepare the database. Check DATABASE_URL in .env');
  console.error(err.message);
  process.exit(1);
}

await ensureAdmin();

createApp().listen(env.port, () => {
  console.log(`skillmap API running on http://localhost:${env.port}`);
});
