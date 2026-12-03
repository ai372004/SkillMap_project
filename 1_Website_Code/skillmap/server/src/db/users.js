// The users table: students and supervisors.
import { query } from './pool.js';

const COLUMNS = `id, name, email, role, university, academic_year, recommended_track, chosen_track,
  token_version, must_change_password, reset_requested_at, last_seen_at, created_at, updated_at`;

/**
 * A users row as the app uses it (camelCase). The token version and the
 * password hash are not enumerable, so they never appear in JSON: a user can
 * be sent to the browser as it is.
 */
export function toUser(row) {
  if (!row) return null;
  const user = {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    university: row.university,
    academicYear: row.academic_year,
    recommendedTrack: row.recommended_track,
    chosenTrack: row.chosen_track,
    mustChangePassword: row.must_change_password,
    resetRequestedAt: row.reset_requested_at ?? null,
    lastSeenAt: row.last_seen_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  Object.defineProperty(user, 'tokenVersion', { value: row.token_version, enumerable: false });
  if ('password_hash' in row) Object.defineProperty(user, 'passwordHash', { value: row.password_hash, enumerable: false });
  return user;
}

const one = (result) => toUser(result.rows[0]);

export async function findById(id) {
  return one(await query(`SELECT ${COLUMNS} FROM users WHERE id = $1`, [id]));
}

/** With `withPassword`, the result also carries passwordHash (for logging in). */
export async function findByEmail(email, { withPassword = false } = {}) {
  const extra = withPassword ? ', password_hash' : '';
  return one(await query(`SELECT ${COLUMNS}${extra} FROM users WHERE email = $1`, [email]));
}

export async function passwordHashOf(id) {
  const { rows } = await query('SELECT password_hash FROM users WHERE id = $1', [id]);
  return rows[0]?.password_hash ?? null;
}

export async function emailTaken(email) {
  const { rowCount } = await query('SELECT 1 FROM users WHERE email = $1', [email]);
  return rowCount > 0;
}

export async function create({ name, email, passwordHash, university = null, academicYear = null, role = 'student' }) {
  return one(
    await query(
      `INSERT INTO users (name, email, password_hash, university, academic_year, role, last_seen_at)
       VALUES ($1, $2, $3, $4, $5, $6, now())
       RETURNING ${COLUMNS}`,
      [name, email, passwordHash, university, academicYear, role]
    )
  );
}

export async function updateProfile(id, { name, university, academicYear }) {
  return one(
    await query(
      `UPDATE users SET name = $2, university = $3, academic_year = $4 WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, name, university, academicYear]
    )
  );
}

/** Saves a new password. Raising token_version signs out every older session. */
export async function setPassword(id, passwordHash, { mustChange = false, onlyStudent = false } = {}) {
  return one(
    await query(
      `UPDATE users
       SET password_hash = $2, token_version = token_version + 1, must_change_password = $3, reset_requested_at = NULL
       WHERE id = $1 ${onlyStudent ? "AND role = 'student'" : ''}
       RETURNING ${COLUMNS}`,
      [id, passwordHash, mustChange]
    )
  );
}

/** A student asked for a new password: the supervisor sees the request. Unknown emails change nothing. */
export async function requestPasswordReset(email) {
  await query("UPDATE users SET reset_requested_at = now() WHERE email = $1 AND role = 'student'", [email]);
}

/** Records that the user is active now and returns the updated user. */
export async function touchLastSeen(id) {
  return one(await query(`UPDATE users SET last_seen_at = now() WHERE id = $1 RETURNING ${COLUMNS}`, [id]));
}

/** After the track quiz: store the suggestion, and choose it if the student has no track yet. */
export async function setRecommendedTrack(db, id, track) {
  return one(
    await db.query(
      `UPDATE users SET recommended_track = $2, chosen_track = COALESCE(chosen_track, $2)
       WHERE id = $1 RETURNING ${COLUMNS}`,
      [id, track]
    )
  );
}

export async function setChosenTrack(id, track) {
  return one(await query(`UPDATE users SET chosen_track = $2 WHERE id = $1 RETURNING ${COLUMNS}`, [id, track]));
}

export async function adminExists() {
  const { rowCount } = await query("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1");
  return rowCount > 0;
}

/** Makes an existing account a supervisor with a new password. */
export async function makeAdmin(email, passwordHash) {
  return one(
    await query(
      `UPDATE users SET role = 'admin', password_hash = $2, token_version = token_version + 1
       WHERE email = $1 RETURNING ${COLUMNS}`,
      [email, passwordHash]
    )
  );
}
