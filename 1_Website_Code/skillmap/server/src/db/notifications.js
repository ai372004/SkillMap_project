// The bell: what happened that concerns a person (a comment on their post, a
// reply, a like, a reviewed task, a certificate, the outcome of a report), and
// for supervisors a task that waits for them.
import { query } from './pool.js';

const KEEP_DAYS = 90;

/**
 * Adds a notification. Nothing is added for a person's own actions. `db` is
 * the open transaction, so the notification is saved together with what it is about.
 */
export async function notify(db, about) {
  const { userId, actorId = null, kind, postId = null, commentId = null, submissionId = null, reportId = null, certificateCode = null, text = '' } = about;
  if (!userId || userId === actorId) return;
  await db.query(
    `INSERT INTO notifications (user_id, actor_id, kind, post_id, comment_id, submission_id, report_id, certificate_code, text)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [userId, actorId, kind, postId, commentId, submissionId, reportId, certificateCode, text.slice(0, 200)]
  );
}

/**
 * Tells every supervisor that a student sent a task. Sending the same task
 * again replaces what they haven't read yet, so the bell counts it once.
 */
export async function notifySupervisors(db, { actorId, submissionId }) {
  await forgetSubmitted(db, submissionId);
  await db.query(
    `INSERT INTO notifications (user_id, actor_id, kind, submission_id)
     SELECT id, $1::int, 'task_submitted', $2::int FROM users WHERE role = 'admin' AND id <> $1::int`,
    [actorId, submissionId]
  );
}

/** A task that was reviewed waits for nobody, so it leaves the bells it is still new in. */
export async function forgetSubmitted(db, submissionId) {
  await db.query(`DELETE FROM notifications WHERE submission_id = $1 AND kind = 'task_submitted' AND read_at IS NULL`, [submissionId]);
}

const both = (row, name) => (row[`${name}_ar`] ? { ar: row[`${name}_ar`], en: row[`${name}_en`] } : null);

/** The newest notifications of a person, and how many are unread. */
export async function forUser(userId, limit = 30) {
  const [list, unread] = await Promise.all([
    query(
      `SELECT n.*, a.name AS actor_name, a.role AS actor_role, p.title AS post_title,
              s.task_id, s.status AS task_status, t.title_ar AS task_ar, t.title_en AS task_en,
              lr.track_id AS report_track, lr.id AS report_result, tr.short_ar AS certificate_ar, tr.short_en AS certificate_en,
              ot.id AS open_track, ot.short_ar AS open_ar, ot.short_en AS open_en,
              COALESCE(lq.text_ar, aq.text_ar) AS question_ar, COALESCE(lq.text_en, aq.text_en) AS question_en
       FROM notifications n
       LEFT JOIN users a ON a.id = n.actor_id
       LEFT JOIN posts p ON p.id = n.post_id
       LEFT JOIN submissions s ON s.id = n.submission_id
       LEFT JOIN tasks t ON t.id = s.task_id
       LEFT JOIN question_reports r ON r.id = n.report_id
       LEFT JOIN level_results lr ON lr.id = r.result_id
       LEFT JOIN level_questions lq ON lq.id = r.bank_question_id
       LEFT JOIN ai_questions aq ON aq.id = r.ai_question_id
       LEFT JOIN certificates c ON c.code = n.certificate_code
       LEFT JOIN tracks tr ON tr.id = c.track_id
       LEFT JOIN tracks ot ON n.kind = 'test_open' AND ot.id = n.text
       WHERE n.user_id = $1 ORDER BY n.created_at DESC, n.id DESC LIMIT $2`,
      [userId, limit]
    ),
    query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [userId]),
  ]);
  return {
    unread: unread.rows[0].n,
    items: list.rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      actor: r.actor_id ? { id: r.actor_id, name: r.actor_name, role: r.actor_role } : null,
      postId: r.post_id,
      commentId: r.comment_id,
      // The title of the post, task or question it is about, or the track of the certificate or the test.
      about: both(r, 'task') ?? both(r, 'question') ?? both(r, 'certificate') ?? both(r, 'open') ?? r.post_title ?? r.text,
      taskId: r.task_id,
      status: r.task_status,
      track: r.report_track ?? r.open_track,
      attempt: r.report_result, // the test attempt a report was about
      certificate: r.certificate_code,
      read: !!r.read_at,
      createdAt: r.created_at,
    })),
  };
}

/**
 * Marks everything up to `upTo` (the newest notification the bell showed) as
 * read, so one that arrived meanwhile stays new. Also forgets what is long
 * gone. Returns how many are still unread.
 */
export async function markRead(userId, upTo) {
  await query(
    `UPDATE notifications SET read_at = now()
     WHERE user_id = $1 AND read_at IS NULL
       AND created_at <= (SELECT created_at FROM notifications WHERE id = $2 AND user_id = $1)`,
    [userId, upTo]
  );
  await query(`DELETE FROM notifications WHERE user_id = $1 AND created_at < now() - $2 * interval '1 day'`, [userId, KEEP_DAYS]);
  const { rows } = await query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [userId]);
  return rows[0].n;
}
