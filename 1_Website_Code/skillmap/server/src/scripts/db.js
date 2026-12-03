// Database commands.
//   npm run db:migrate   creates or upgrades the tables (src/db/schema.sql)
//   npm run db:seed      copies the content JSON files into the content tables
//                        (replaces what the supervisor changed from the dashboard)
//   npm run db:setup     both, in that order
import { checkEnv } from '../config/env.js';
import { migrate, seed } from '../db/setup.js';
import { closePool } from '../db/pool.js';

checkEnv();
const command = process.argv[2];

try {
  if (command === 'migrate' || command === 'setup') {
    await migrate();
    console.log('Tables are ready.');
  }
  if (command === 'seed' || command === 'setup') {
    const counts = await seed();
    console.log('Content copied into the database:');
    console.table(counts);
  }
  if (!['migrate', 'seed', 'setup'].includes(command)) {
    console.error('Usage: node src/scripts/db.js migrate | seed | setup');
    process.exitCode = 1;
  }
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await closePool();
}
