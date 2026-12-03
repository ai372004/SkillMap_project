// Adds the ten sample students to the database in DATABASE_URL, or removes them.
//   npm run sample-data            adds them (skips any that already exist)
//   npm run sample-data -- remove  deletes them and everything they did
import { checkEnv } from '../config/env.js';
import { prepareDatabase } from '../db/setup.js';
import { closePool } from '../db/pool.js';
import { addSampleStudents, removeSampleStudents } from '../services/sampleData.js';

checkEnv();
try {
  await prepareDatabase({ seedContent: false });
  if (process.argv[2] === 'remove') await removeSampleStudents();
  else await addSampleStudents();
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await closePool();
}
