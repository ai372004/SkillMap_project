// Ten sample students spread along the journey, so a fresh site (for example a
// first deploy shown to the supervisor) has numbers on every admin screen.
// The same students as the offline demo. They are added through the same
// scoring and saving code as real students, then their dates are moved back
// so the timeline looks like a few weeks of use. They also share a few posts.
//   npm run sample-data            adds them (skips any that already exist)
//   npm run sample-data -- remove  deletes them and everything they did
// or set SAMPLE_DATA_ON_START=true to add them when the server starts.
import { readFile } from 'node:fs/promises';
import bcrypt from 'bcryptjs';
import { query, transaction } from '../db/pool.js';
import { addQuestionReport } from '../db/reports.js';
import { saveLevelResult, saveTrackResult } from '../db/results.js';
import { setChosenTrack } from '../db/users.js';
import { TRACK_QUIZ, getTrackContent } from '../content/index.js';
import { SAMPLE_POSTS, SAMPLE_REPORT } from '../content/samplePosts.js';
import { pickLevelTest, scoreLevelTest, scoreTrackQuiz } from './scoring.js';

export const SAMPLE_PASSWORD = 'student123';
const DAY = 24 * 60 * 60 * 1000;
const STAGES = ['registered', 'quiz', 'level', 'plan', 'submitted', 'revision', 'approved'];

// name, email, how far they got, aimed track, how well they do in the level test (0–1), days since last visit
export const SAMPLE_STUDENTS = [
  ['عمر خالد', 'omar@example.com', 'approved', 'frontend', 0.6, 0],
  ['مريم حسن', 'mariam@example.com', 'submitted', 'uiux', 0.4, 0],
  ['يوسف إبراهيم', 'youssef@example.com', 'plan', 'backend', 0.75, 2],
  ['نور الهدى علي', 'nour@example.com', 'level', 'data', 0.5, 3],
  ['كريم مصطفى', 'karim@example.com', 'quiz', 'data', 0, 11],
  ['سلمى عادل', 'salma@example.com', 'quiz', 'uiux', 0, 4],
  ['أحمد طارق', 'ahmed.t@example.com', 'registered', null, 0, 13],
  ['هنا محمود', 'hana@example.com', 'level', 'frontend', 0.3, 9],
  ['ليلى سامي', 'laila@example.com', 'revision', 'backend', 0.45, 2],
  ['زياد وليد', 'ziad@example.com', 'registered', null, 0, 0],
];
export const SAMPLE_EMAILS = SAMPLE_STUDENTS.map((s) => s[1]);

// The option on each question that gives the most points to `track`.
function quizAnswersFor(track) {
  return Object.fromEntries(
    TRACK_QUIZ.questions.map((q) => {
      const best = [...q.options].sort((a, b) => (b.points?.[track] || 0) - (a.points?.[track] || 0))[0];
      return [q.id, best.id];
    })
  );
}

// Right answers on roughly `skill` of the questions, spread across the test.
function levelAnswersFor(questions, skill) {
  return Object.fromEntries(
    questions.map((q, i) => {
      const right = (i * 7) % 10 < skill * 10;
      const wrong = q.options.find((o) => o.id !== q.answer);
      return [q.id, right ? q.answer : wrong.id];
    })
  );
}

const at = (ms) => new Date(ms);

// The sample posts, written by the sample students who were just added.
async function addSamplePosts() {
  const { rows } = await query('SELECT id, email FROM users WHERE email = ANY($1)', [SAMPLE_EMAILS]);
  const idOf = Object.fromEntries(rows.map((r) => [r.email, r.id]));
  const ago = (hours) => at(Date.now() - hours * 60 * 60 * 1000);

  for (const post of SAMPLE_POSTS.filter((p) => idOf[p.by])) {
    const {
      rows: [{ id }],
    } = await query(
      `INSERT INTO posts (user_id, kind, track_id, title, body, project_url, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
      [idOf[post.by], post.kind, post.track, post.title, post.body, post.projectUrl ?? null, ago(post.hours)]
    );
    await query('INSERT INTO post_tags (post_id, tag) SELECT $1::int, unnest($2::text[])', [id, post.tags]);
    const likes = post.likes.map((email) => idOf[email]).filter(Boolean);
    await query('INSERT INTO post_likes (post_id, user_id) SELECT $1::int, unnest($2::int[])', [id, likes]);
    if (post.image) {
      const data = await readFile(new URL(`../content/sample/${post.image.name}.png`, import.meta.url));
      await query(
        `INSERT INTO attachments (user_id, post_id, kind, file_name, mime_type, size_bytes, width, height, data)
         VALUES ($1, $2, 'image', $3, 'image/png', $4, $5, $6, $7)`,
        [idOf[post.by], id, `${post.image.name}.png`, data.length, post.image.width, post.image.height, data]
      );
    }
    const comment = async (c, parentId = null) => {
      if (!idOf[c.by]) return;
      const saved = await query(
        `INSERT INTO comments (post_id, user_id, parent_id, body, is_accepted, created_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [id, idOf[c.by], parentId, c.body, !!c.accepted, ago(c.hours)]
      );
      for (const reply of c.replies ?? []) await comment(reply, saved.rows[0].id);
    };
    for (const c of post.comments) await comment(c);
  }

  // What these comments and replies put in the sample students' bells.
  await query(
    `INSERT INTO notifications (user_id, actor_id, kind, post_id, comment_id, created_at)
     SELECT COALESCE(parent.user_id, p.user_id), c.user_id, CASE WHEN c.parent_id IS NULL THEN 'comment' ELSE 'reply' END, p.id, c.id, c.created_at
     FROM comments c JOIN posts p ON p.id = c.post_id LEFT JOIN comments parent ON parent.id = c.parent_id
     WHERE p.user_id = ANY($1) AND c.user_id <> COALESCE(parent.user_id, p.user_id)`,
    [Object.values(idOf)]
  );
}

export async function addSampleStudents({ log = console } = {}) {
  const { rows: existing } = await query('SELECT email FROM users WHERE email = ANY($1)', [SAMPLE_EMAILS]);
  const have = new Set(existing.map((r) => r.email));
  const { rows: admins } = await query("SELECT id FROM users WHERE role = 'admin' ORDER BY id LIMIT 1");
  const reviewer = admins[0]?.id ?? null;
  const passwordHash = await bcrypt.hash(SAMPLE_PASSWORD, 10);
  const start = Date.now() - 20 * DAY;
  let added = 0;

  for (const [n, [name, email, stage, track, skill, idleDays]] of SAMPLE_STUDENTS.entries()) {
    if (have.has(email)) continue;
    const reached = (s) => STAGES.indexOf(stage) >= STAGES.indexOf(s);
    const lastSeen = Date.now() - idleDays * DAY - n * 60 * 60 * 1000;
    let t = Math.min(lastSeen - 2 * DAY, start + n * DAY); // each step a little after the previous one
    const step = () => at((t += 3 * 60 * 60 * 1000));

    const created = at(t);
    const {
      rows: [user],
    } = await query(
      `INSERT INTO users (name, email, password_hash, university, academic_year, last_seen_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
      [name, email, passwordHash, 'جامعة الإسكندرية', ['الأولى', 'الثانية', 'الثالثة', 'الرابعة'][n % 4], at(lastSeen), created]
    );
    added += 1;
    if (!reached('quiz')) continue;

    const quiz = scoreTrackQuiz(quizAnswersFor(track));
    const { trackResult } = await saveTrackResult(user.id, quiz);
    await query('UPDATE track_results SET created_at = $2 WHERE id = $1', [trackResult.id, step()]);
    const chosen = quiz.recommendedTrack;
    await setChosenTrack(user.id, chosen);
    if (!reached('level')) continue;

    const questions = pickLevelTest(chosen);
    const scored = scoreLevelTest(chosen, levelAnswersFor(questions, skill), questions);
    const level = await saveLevelResult(user.id, chosen, scored, questions);
    await query('UPDATE level_results SET created_at = $2 WHERE id = $1', [level.id, step()]);
    if (email === SAMPLE_REPORT.by) {
      const wrong = scored.review.find((r) => !r.isCorrect);
      await addQuestionReport(user.id, { resultId: level.id, questionId: wrong.id, note: SAMPLE_REPORT.note });
    }
    if (!reached('plan')) continue;

    const content = getTrackContent(chosen);
    const steps = content.plans[level.level].steps.slice(0, stage === 'approved' ? 3 : 2);
    for (const s of steps) {
      await query('INSERT INTO plan_progress (user_id, track_id, level, step_id, done_at) VALUES ($1, $2, $3, $4, $5)', [
        user.id,
        chosen,
        level.level,
        s.id,
        step(),
      ]);
    }
    if (!reached('submitted')) continue;

    const task = content.tasks.find((x) => x.level === level.level);
    const sentAt = step();
    const reviewed = stage === 'revision' || stage === 'approved';
    const reviewedAt = reviewed ? step() : null;
    await query(
      `INSERT INTO submissions (user_id, task_id, link, notes, status, feedback, reviewed_by, reviewed_at, seen_by_student, created_at, updated_at)
       VALUES ($1, $2, $3, '', $4, $5, $6, $7, TRUE, $8, $9)`,
      [
        user.id,
        task.id,
        `https://example.com/${email.split('@')[0]}/${task.id}`,
        stage === 'approved' ? 'approved' : stage === 'revision' ? 'needs_revision' : 'pending',
        stage === 'approved' ? 'عمل ممتاز، الصفحة واضحة ومنظمة.' : reviewed ? 'أضف ملف README يشرح طريقة التشغيل ثم أعد التسليم.' : '',
        reviewed ? reviewer : null,
        reviewedAt,
        sentAt,
        reviewedAt || sentAt,
      ]
    );
  }
  if (added === SAMPLE_STUDENTS.length) await addSamplePosts();
  log.log(added ? `Added ${added} sample students (password: ${SAMPLE_PASSWORD}).` : 'The sample students are already there.');
  return added;
}

/** Deletes the sample students; their attempts, submissions, plan ticks and posts go with them. */
export async function removeSampleStudents({ log = console } = {}) {
  const { rowCount } = await transaction((db) => db.query('DELETE FROM users WHERE email = ANY($1) AND role = $2', [SAMPLE_EMAILS, 'student']));
  log.log(`Removed ${rowCount} sample students.`);
  return rowCount;
}
