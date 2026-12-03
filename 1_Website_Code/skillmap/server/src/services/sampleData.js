// Ten sample students spread along the journey, so a fresh site (for example a
// first deploy shown to the supervisor) has numbers on every admin screen.
// The same students as the offline demo. They are added through the same
// scoring and saving code as real students, then their dates are moved back
// so the timeline looks like a few weeks of use.
//   npm run sample-data            adds them (skips any that already exist)
//   npm run sample-data -- remove  deletes them and everything they did
// or set SAMPLE_DATA_ON_START=true to add them when the server starts.
import bcrypt from 'bcryptjs';
import { query, transaction } from '../db/pool.js';
import { saveLevelResult, saveTrackResult } from '../db/results.js';
import { setChosenTrack } from '../db/users.js';
import { TRACK_QUIZ, getTrackContent } from '../content/index.js';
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
        `https://github.com/${email.split('@')[0]}/${task.id}`,
        stage === 'approved' ? 'approved' : stage === 'revision' ? 'needs_revision' : 'pending',
        stage === 'approved' ? 'عمل ممتاز، الصفحة واضحة ومنظمة.' : reviewed ? 'أضف ملف README يشرح طريقة التشغيل ثم أعد التسليم.' : '',
        reviewed ? reviewer : null,
        reviewedAt,
        sentAt,
        reviewedAt || sentAt,
      ]
    );
  }
  log.log(added ? `Added ${added} sample students (password: ${SAMPLE_PASSWORD}).` : 'The sample students are already there.');
  return added;
}

/** Deletes the sample students; their attempts, submissions and plan ticks go with them. */
export async function removeSampleStudents({ log = console } = {}) {
  const { rowCount } = await transaction((db) => db.query('DELETE FROM users WHERE email = ANY($1) AND role = $2', [SAMPLE_EMAILS, 'student']));
  log.log(`Removed ${rowCount} sample students.`);
  return rowCount;
}
