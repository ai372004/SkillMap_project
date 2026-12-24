import { checkEnv, env } from './config/env.js';
import { createApp } from './app.js';
import { prepareDatabase } from './db/setup.js';
import { ensureAdmin } from './services/ensureAdmin.js';
import { clearOldUploads } from './db/community.js';

checkEnv();

try {
  // Creates or upgrades the tables, copies the content files in (by default only
  // into an empty database, so the supervisor's edits stay), and loads the content.
  // SEED_ON_START=always copies them on every start; false never does.
  const mode = process.env.SEED_ON_START || 'if-empty';
  const content = await prepareDatabase({ seedContent: mode === 'always' || mode === 'true' ? true : mode === 'false' ? false : 'if-empty' });
  console.log(`Connected to PostgreSQL: ${content.tracks.length} tracks loaded`);
} catch (err) {
  console.error('Could not prepare the database. Check DATABASE_URL in .env');
  console.error(err.message);
  process.exit(1);
}

await ensureAdmin();
await clearOldUploads(); // files uploaded for posts that were never published

// SAMPLE_DATA_ON_START=true adds the ten sample students (once), so a fresh
// deploy has numbers on the supervisor's dashboard. Remove them later with
// "npm run sample-data -- remove".
if (process.env.SAMPLE_DATA_ON_START === 'true') {
  const { addSampleStudents } = await import('./services/sampleData.js');
  await addSampleStudents().catch((err) => console.error(`Could not add the sample students: ${err.message}`));
}

createApp().listen(env.port, (err) => {
  if (err) {
    console.error(
      err.code === 'EADDRINUSE'
        ? `Port ${env.port} is used by another program, maybe another copy of this server. Close it, or set another PORT in .env`
        : `The server could not start: ${err.message}`
    );
    process.exit(1);
  }
  console.log(`skillmap API running on http://localhost:${env.port}`);
});
