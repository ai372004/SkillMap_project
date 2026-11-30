// Creates the first admin account, or promotes an existing account to admin.
// Usage: npm run create-admin   (reads ADMIN_NAME, ADMIN_EMAIL, ADMIN_PASSWORD from .env)
import bcrypt from 'bcryptjs';
import { checkEnv } from '../config/env.js';
import { migrate } from '../db/setup.js';
import { closePool } from '../db/pool.js';
import * as users from '../db/users.js';

checkEnv();

const name = process.env.ADMIN_NAME || 'skillmap Admin';
const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD || '';

if (!email || password.length < 8) {
  console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD (8+ characters) in .env first.');
  process.exit(1);
}

await migrate();
const passwordHash = await bcrypt.hash(password, 10);

if (await users.emailTaken(email)) {
  await users.makeAdmin(email, passwordHash);
  console.log(`Updated ${email} and made it an admin.`);
} else {
  await users.create({ name, email, passwordHash, role: 'admin' });
  console.log(`Created admin account ${email}.`);
}

await closePool();
