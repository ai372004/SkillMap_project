// Ten sample students spread along the journey, so a fresh site (for example a
// first deploy shown to the supervisor) has something on every screen: levels,
// plans, reviewed code, a certificate and a community with posts and answers.
// The offline demo shows the same students: who they are is in
// content/sampleStudents.js and what they did is worked out in sampleHistory.js.
//   npm run sample-data            adds them (skips any that already exist)
//   npm run sample-data -- remove  deletes them and everything they did
// or set SAMPLE_DATA_ON_START=true to add them when the server starts.
import { readFileSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { query, transaction } from '../db/pool.js';
import { addQuestionReport } from '../db/reports.js';
import { saveLevelResult, saveTrackResult } from '../db/results.js';
import { setChosenTrack } from '../db/users.js';
import { SAMPLE_POSTS, SAMPLE_REPORT } from '../content/samplePosts.js';
import { SAMPLE_EMAILS, SAMPLE_PASSWORD, SAMPLE_UNIVERSITY } from '../content/sampleStudents.js';
import { sampleHistory } from './sampleHistory.js';

export { SAMPLE_EMAILS, SAMPLE_PASSWORD };

const SAMPLES = new URL('../content/sample/', import.meta.url);
const hoursAgo = (hours) => new Date(Date.now() - hours * 60 * 60 * 1000);

/** The files of a sample project, in the shape an upload has. */
function codeOf(name) {
  const folder = new URL(`code/${name}/`, SAMPLES);
  return readdirSync(folder).map((file) => ({ name: file, content: readFileSync(new URL(file, folder), 'utf8') }));
}

// ---------- Tasks, with the code, its review and its explanation ----------

async function addSubmission(userId, reviewerId, submission) {
  const { taskId, link, files, status, feedback, sentAt, reviewedAt, review, explanation } = submission;
  const {
    rows: [{ id }],
  } = await query(
    `INSERT INTO submissions (user_id, task_id, link, status, feedback, reviewed_by, reviewed_at, seen_by_student, code_source, code_version, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($7 < now() - interval '1 day', TRUE), $8, $9, $10, $11) RETURNING id`,
    [userId, taskId, link, status, feedback, reviewedAt && reviewerId, reviewedAt, files.length ? 'upload' : null, files.length ? 1 : 0, sentAt, reviewedAt ?? sentAt]
  );
  if (reviewedAt) {
    await query(`INSERT INTO notifications (user_id, actor_id, kind, submission_id, created_at) VALUES ($1, $2, 'task_review', $3, $4)`, [
      userId,
      reviewerId,
      id,
      reviewedAt,
    ]);
  }
  for (const [i, file] of files.entries()) {
    await query('INSERT INTO submission_files (submission_id, position, file_name, content) VALUES ($1, $2, $3, $4)', [id, i + 1, file.name, file.content]);
  }
  if (review) {
    await query(
      `INSERT INTO code_reviews (submission_id, score, verdict, lang, summary, notes, model, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [id, review.score, review.verdict, review.lang, review.summary, JSON.stringify(review.notes), review.model, review.createdAt]
    );
  }
  if (explanation) {
    const { lang, model, askedAt, answeredAt, score, summary, questions, answers, marks } = explanation;
    const { rows } = await query(
      `INSERT INTO code_explanations (submission_id, lang, model, asked_at, answered_at, score, summary) VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [id, lang, model, askedAt, answeredAt, score, summary]
    );
    for (const [i, q] of questions.entries()) {
      await query(
        `INSERT INTO explanation_questions (explanation_id, position, file_name, first_line, code, question, expected, answer, result, comment)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [rows[0].id, i + 1, q.file, q.line, q.code, q.question, q.expected, answers[i], marks[i].result, marks[i].comment]
      );
    }
  }
}

// ---------- One level: the test and what followed it ----------

async function addLevel(userId, email, track, reviewerId, { questions, result, at, steps, submissions, certificate }) {
  const saved = await saveLevelResult(userId, track, result, questions);
  await query('UPDATE level_results SET created_at = $2 WHERE id = $1', [saved.id, at]);
  const wrong = result.review.find((r) => !r.isCorrect);
  if (email === SAMPLE_REPORT.by && wrong) {
    const report = await addQuestionReport(userId, { resultId: saved.id, questionId: wrong.id, note: SAMPLE_REPORT.note });
    await query('UPDATE question_reports SET created_at = $2 WHERE id = $1', [report.id, hoursAgo(SAMPLE_REPORT.hours)]);
  }
  for (const step of steps) {
    await query('INSERT INTO plan_progress (user_id, track_id, level, step_id, done_at) VALUES ($1, $2, $3, $4, $5)', [
      userId,
      track,
      result.level,
      step.id,
      step.at,
    ]);
  }
  for (const submission of submissions) await addSubmission(userId, reviewerId, submission);
  if (certificate) {
    const { code, showWork, completedAt } = certificate;
    const { rowCount } = await query(
      `INSERT INTO certificates (code, user_id, track_id, level, completed_at, show_work) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
      [code, userId, track, result.level, completedAt, showWork]
    );
    if (rowCount) {
      await query(`INSERT INTO notifications (user_id, kind, certificate_code, created_at) VALUES ($1, 'certificate', $2, $3)`, [userId, code, completedAt]);
    }
  }
}

// ---------- Community ----------

// The sample posts, written by the sample students who were just added.
async function addSamplePosts() {
  const { rows } = await query('SELECT id, email FROM users WHERE email = ANY($1)', [SAMPLE_EMAILS]);
  const idOf = Object.fromEntries(rows.map((r) => [r.email, r.id]));

  for (const post of SAMPLE_POSTS.filter((p) => idOf[p.by])) {
    const {
      rows: [{ id }],
    } = await query(
      `INSERT INTO posts (user_id, kind, track_id, title, body, project_url, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
      [idOf[post.by], post.kind, post.track ?? null, post.title, post.body, post.projectUrl ?? null, hoursAgo(post.hours)]
    );
    await query('INSERT INTO post_tags (post_id, tag) SELECT $1::int, unnest($2::text[])', [id, post.tags]);
    const likes = post.likes.map((email) => idOf[email]).filter(Boolean);
    await query('INSERT INTO post_likes (post_id, user_id) SELECT $1::int, unnest($2::int[])', [id, likes]);
    if (post.image) {
      const { name, width, height } = post.image;
      const data = await readFile(new URL(`${name}.webp`, SAMPLES));
      await query(
        `INSERT INTO attachments (user_id, post_id, kind, file_name, mime_type, size_bytes, width, height, data)
         VALUES ($1, $2, 'image', $3, 'image/webp', $4, $5, $6, $7)`,
        [idOf[post.by], id, `${name}.webp`, data.length, width, height, data]
      );
    }
    const comment = async (c, parentId = null) => {
      if (!idOf[c.by]) return;
      const saved = await query(
        `INSERT INTO comments (post_id, user_id, parent_id, body, is_accepted, created_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [id, idOf[c.by], parentId, c.body, !!c.accepted, hoursAgo(c.hours)]
      );
      for (const reply of c.replies ?? []) await comment(reply, saved.rows[0].id);
    };
    for (const c of post.comments) await comment(c);
  }

  // What these comments, replies and accepted answers put in the sample students' bells.
  const ids = Object.values(idOf);
  await query(
    `INSERT INTO notifications (user_id, actor_id, kind, post_id, comment_id, created_at)
     SELECT COALESCE(parent.user_id, p.user_id), c.user_id, CASE WHEN c.parent_id IS NULL THEN 'comment' ELSE 'reply' END, p.id, c.id, c.created_at
     FROM comments c JOIN posts p ON p.id = c.post_id LEFT JOIN comments parent ON parent.id = c.parent_id
     WHERE p.user_id = ANY($1) AND c.user_id <> COALESCE(parent.user_id, p.user_id)
     UNION ALL
     SELECT c.user_id, p.user_id, 'answer', p.id, c.id, c.created_at + interval '30 minutes'
     FROM comments c JOIN posts p ON p.id = c.post_id
     WHERE p.user_id = ANY($1) AND c.is_accepted AND c.user_id <> p.user_id`,
    [ids]
  );
  await query("UPDATE notifications SET read_at = created_at WHERE user_id = ANY($1) AND created_at < now() - interval '1 day'", [ids]);
}

// ---------- All of it ----------

export async function addSampleStudents({ log = console } = {}) {
  const { rows: existing } = await query('SELECT email FROM users WHERE email = ANY($1)', [SAMPLE_EMAILS]);
  const have = new Set(existing.map((r) => r.email));
  const { rows: admins } = await query("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1");
  const reviewerId = admins[0]?.id ?? null;
  const passwordHash = await bcrypt.hash(SAMPLE_PASSWORD, 10);
  let added = 0;

  for (const student of sampleHistory({ codeOf })) {
    const { name, email, academicYear, track, quiz, levels, createdAt, lastSeenAt } = student;
    if (have.has(email)) continue;
    const {
      rows: [user],
    } = await query(
      `INSERT INTO users (name, email, password_hash, university, academic_year, last_seen_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
      [name, email, passwordHash, SAMPLE_UNIVERSITY, academicYear, lastSeenAt, createdAt]
    );
    added += 1;
    if (!quiz) continue;
    const { trackResult } = await saveTrackResult(user.id, quiz);
    await query('UPDATE track_results SET created_at = $2 WHERE id = $1', [trackResult.id, quiz.at]);
    await setChosenTrack(user.id, track);
    for (const level of levels) await addLevel(user.id, email, track, reviewerId, level);
  }
  if (added === SAMPLE_EMAILS.length) await addSamplePosts();
  log.log(added ? `Added ${added} sample students (password: ${SAMPLE_PASSWORD}).` : 'The sample students are already there.');
  return added;
}

/** Deletes the sample students; their attempts, submissions, plan ticks and posts go with them. */
export async function removeSampleStudents({ log = console } = {}) {
  const { rowCount } = await transaction((db) => db.query('DELETE FROM users WHERE email = ANY($1) AND role = $2', [SAMPLE_EMAILS, 'student']));
  log.log(`Removed ${rowCount} sample students.`);
  return rowCount;
}
