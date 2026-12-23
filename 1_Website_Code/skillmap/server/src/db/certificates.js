// Certificates for finished levels (see services/certificates.js for the rule).
import { query, transaction } from './pool.js';
import { notify } from './notifications.js';

const toCertificate = (row) => ({
  code: row.code,
  track: row.track_id,
  level: row.level,
  completedAt: row.completed_at,
  showWork: row.show_work,
  withdrawn: !!row.revoked_at,
});

/** A student's certificates, newest first. */
export async function forUser(userId) {
  const { rows } = await query('SELECT * FROM certificates WHERE user_id = $1 ORDER BY completed_at DESC, code', [userId]);
  return rows.map(toCertificate);
}

/** The certificate of one level, or null. */
export async function find(userId, track, level) {
  const { rows } = await query('SELECT * FROM certificates WHERE user_id = $1 AND track_id = $2 AND level = $3', [userId, track, level]);
  return rows[0] ? toCertificate(rows[0]) : null;
}

/**
 * Gives a certificate and tells the student about it. One that was withdrawn
 * becomes valid again with the code it had, so printed copies still work.
 */
export async function give({ code, userId, track, level, completedAt }) {
  await transaction(async (db) => {
    const { rows } = await db.query(
      `INSERT INTO certificates (code, user_id, track_id, level, completed_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, track_id, level) DO UPDATE SET revoked_at = NULL WHERE certificates.revoked_at IS NOT NULL
       RETURNING code`,
      [code, userId, track, level, completedAt]
    );
    if (rows[0]) await notify(db, { userId, kind: 'certificate', certificateCode: rows[0].code });
  });
  return find(userId, track, level);
}

/** Withdraws the certificate of a level, if there is one. `db` is the open transaction. */
export async function withdraw(db, { userId, track, level }) {
  await db.query(
    `UPDATE certificates SET revoked_at = now()
     WHERE user_id = $1 AND track_id = $2 AND level = $3 AND revoked_at IS NULL`,
    [userId, track, level]
  );
}

/** Lets the public page list the approved tasks, or not. Returns null if it isn't their certificate. */
export async function setShowWork(userId, code, showWork) {
  const { rows } = await query('UPDATE certificates SET show_work = $3 WHERE user_id = $1 AND code = $2 RETURNING *', [userId, code, showWork]);
  return rows[0] ? toCertificate(rows[0]) : null;
}

/**
 * What the public page shows about a code, or null if there is no such
 * certificate. `projects` holds the approved tasks if the student shows them.
 */
export async function findPublic(code) {
  const { rows } = await query('SELECT c.*, u.name FROM certificates c JOIN users u ON u.id = c.user_id WHERE c.code = $1', [code]);
  if (!rows[0]) return null;
  const { user_id: userId, name } = rows[0];
  const certificate = toCertificate(rows[0]);
  if (certificate.withdrawn) return { code, valid: false };
  const { track, level, completedAt, showWork } = certificate;
  let projects = null;
  if (showWork) {
    const { rows: tasks } = await query(
      `SELECT t.title_ar, t.title_en, s.link FROM submissions s JOIN tasks t ON t.id = s.task_id
       WHERE s.user_id = $1 AND t.track_id = $2 AND t.level = $3 AND s.status = 'approved' ORDER BY t.id`,
      [userId, track, level]
    );
    projects = tasks.map((t) => ({ title: { ar: t.title_ar, en: t.title_en }, link: t.link || null }));
  }
  return { code, valid: true, name, track, level, completedAt, projects };
}
