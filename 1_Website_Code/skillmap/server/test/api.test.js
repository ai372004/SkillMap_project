// API tests.
// Part 1 runs without a database.
// Part 2 (the full student and admin journey) runs only when DATABASE_URL_TEST
// points to a PostgreSQL test database. Its name must contain "test", because
// the tests empty it first (community.test.js and aiFlow.test.js do the same,
// so npm test runs the files one after the other). For example:
//   DATABASE_URL_TEST=postgres://postgres:postgres@localhost:5432/skillmap_test npm test
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';

const TEST_DB = process.env.DATABASE_URL_TEST;
process.env.JWT_SECRET ||= 'test-secret';
process.env.AUTH_RATE_LIMIT ||= '1000';
if (TEST_DB) process.env.DATABASE_URL = TEST_DB;

const { createApp } = await import('../src/app.js');
const content = await import('../src/content/index.js');
const { readContentFiles } = await import('../src/content/files.js');
const { query, closePool } = await import('../src/db/pool.js');
const { migrate, seed, prepareDatabase } = await import('../src/db/setup.js');
const { loadContentFromDb } = await import('../src/db/content.js');
const { setAi } = await import('../src/services/ai.js');

const app = createApp();
// These tests cover the platform without the AI (see aiFlow.test.js for it).
setAi(null);

describe('without a database', () => {
  test('health and public content', async () => {
    const health = await request(app).get('/api/health').expect(200);
    assert.equal(health.body.ok, true);

    const tracks = await request(app).get('/api/tracks').expect(200);
    assert.equal(tracks.body.tracks.length, 4);

    const config = await request(app).get('/api/config').expect(200);
    assert.equal(config.body.levels.length, 3);
  });

  test('responses are compressed', async () => {
    const res = await request(app).get('/api/tracks').set('Accept-Encoding', 'gzip').expect(200);
    assert.equal(res.headers['content-encoding'], 'gzip');
  });

  test('track quiz does not reveal the points', async () => {
    const res = await request(app).get('/api/track-quiz').expect(200);
    assert.equal(res.body.questions.length, 15);
    for (const q of res.body.questions) for (const o of q.options) assert.equal(o.points, undefined);
  });

  test('student routes require login', async () => {
    await request(app).get('/api/tracks/data/level-test').expect(401);
    await request(app).get('/api/me/progress').expect(401);
    await request(app).get('/api/admin/stats').expect(401);
    await request(app).get('/api/me/progress').set('Authorization', 'Bearer not-a-token').expect(401);
  });

  test('register and login validate input before touching the database', async () => {
    const bad = await request(app).post('/api/auth/register').send({ name: 'A', email: 'nope', password: '123' }).expect(400);
    assert.deepEqual(bad.body.error.details.fields.sort(), ['email', 'name', 'password']);
    await request(app).post('/api/auth/login').send({}).expect(400);
  });

  test('unknown resources', async () => {
    await request(app).get('/api/tracks/cooking/resources').expect(404);
  });
});

describe('full journey with a database', { skip: !TEST_DB && 'set DATABASE_URL_TEST to run' }, () => {
  const strict = { error: (message) => assert.fail(message) };

  before(async () => {
    const name = new URL(TEST_DB).pathname.slice(1);
    assert.match(name, /test/, 'DATABASE_URL_TEST must point to a database whose name contains "test"');
    await query('DROP SCHEMA IF EXISTS public CASCADE');
    await query('CREATE SCHEMA public');
    await prepareDatabase({ log: strict });
  });

  after(async () => {
    await closePool();
  });

  const idOf = async (email) => (await query('SELECT id FROM users WHERE email = $1', [email])).rows[0].id;

  let studentToken;
  let adminToken;
  let submissionId;

  test('the tables hold the content, and setting up again changes nothing', async () => {
    const count = async (table) => (await query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n;
    const before = { tracks: await count('tracks'), options: await count('level_options'), steps: await count('plan_steps') };
    assert.deepEqual(before, { tracks: 4, options: 480, steps: 48 });

    await migrate();
    await seed();
    assert.deepEqual({ tracks: await count('tracks'), options: await count('level_options'), steps: await count('plan_steps') }, before);

    const fromDb = await loadContentFromDb();
    const files = readContentFiles();
    assert.deepEqual(fromDb.tracks, files.tracks);
    assert.deepEqual(fromDb.quiz, files.quiz);
    assert.deepEqual(fromDb.byTrack, files.byTrack);
  });

  test('the pages read the content from the database', async () => {
    await query("UPDATE tracks SET name_en = 'Data (from SQL)' WHERE id = 'data'");
    await prepareDatabase({ seedContent: false, log: strict });
    const changed = await request(app).get('/api/tracks').expect(200);
    assert.equal(changed.body.tracks.find((t) => t.id === 'data').name.en, 'Data (from SQL)');

    // Seeding again puts the files' content back.
    await prepareDatabase({ log: strict });
    const restored = await request(app).get('/api/tracks').expect(200);
    assert.equal(restored.body.tracks.find((t) => t.id === 'data').name.en, 'Data Science & Analytics');
  });

  test('register, duplicate email, login', async () => {
    const reg = await request(app)
      .post('/api/auth/register')
      .send({ name: 'Sara Test', email: 'Sara@Example.com', password: 'secret123' })
      .expect(201);
    assert.equal(reg.body.user.email, 'sara@example.com');
    assert.equal(reg.body.user.passwordHash, undefined);
    assert.equal(reg.body.user.tokenVersion, undefined);
    assert.equal(typeof reg.body.user.id, 'number');

    const stored = await query('SELECT password_hash FROM users WHERE email = $1', ['sara@example.com']);
    assert.match(stored.rows[0].password_hash, /^\$2[aby]\$10\$/, 'only a bcrypt hash is stored');

    await request(app).post('/api/auth/register').send({ name: 'Sara', email: 'sara@example.com', password: 'secret123' }).expect(409);
    await request(app).post('/api/auth/login').send({ email: 'sara@example.com', password: 'wrong-pass' }).expect(401);

    const login = await request(app).post('/api/auth/login').send({ email: 'sara@example.com', password: 'secret123' }).expect(200);
    studentToken = login.body.token;
  });

  test('track quiz recommends a track and sets it as chosen', async () => {
    const answers = Object.fromEntries(
      content.TRACK_QUIZ.questions.map((q) => [q.id, q.options.find((o) => o.points.data === 3).id])
    );
    await request(app).post('/api/track-quiz/submit').set('Authorization', `Bearer ${studentToken}`).send({ answers: { tq1: 'a' } }).expect(400);

    const res = await request(app).post('/api/track-quiz/submit').set('Authorization', `Bearer ${studentToken}`).send({ answers }).expect(201);
    assert.equal(res.body.result.answers, undefined, 'raw answers stay on the server');
    assert.equal(res.body.result.reasons.length, 3);
    assert.equal(res.body.result.recommendedTrack, 'data');
    assert.equal(res.body.user.chosenTrack, 'data');

    // The attempt is stored as rows: 15 answers and a ranked score for each track.
    const id = res.body.result.id;
    const answerRows = await query('SELECT count(*)::int AS n FROM track_result_answers WHERE result_id = $1', [id]);
    assert.equal(answerRows.rows[0].n, 15);
    const scoreRows = await query('SELECT track_id, rank, percent FROM track_result_scores WHERE result_id = $1 ORDER BY rank', [id]);
    assert.deepEqual(scoreRows.rows.map((r) => r.rank), [1, 2, 3, 4]);
    assert.deepEqual(scoreRows.rows[0], { track_id: 'data', rank: 1, percent: 100 });
  });

  test('level test hides answers, then scores and returns a plan', async () => {
    const test1 = await request(app).get('/api/tracks/data/level-test').set('Authorization', `Bearer ${studentToken}`).expect(200);
    assert.equal(test1.body.questions.length, 15);
    // Reloading the page keeps the same questions (and the answers saved for them).
    const reload = await request(app).get('/api/tracks/data/level-test').set('Authorization', `Bearer ${studentToken}`).expect(200);
    assert.deepEqual(reload.body.questions.map((q) => q.id), test1.body.questions.map((q) => q.id));
    for (const q of test1.body.questions) {
      assert.equal(q.answer, undefined);
      assert.equal(q.explain, undefined);
    }

    // Before the level test the plan says what is missing instead of failing.
    const early = await request(app).get('/api/me/plan').set('Authorization', `Bearer ${studentToken}`).expect(200);
    assert.equal(early.body.needs, 'level');
    assert.equal(early.body.track.id, 'data');
    await request(app).put('/api/me/plan/steps/s1').set('Authorization', `Bearer ${studentToken}`).send({ done: true }).expect(400);

    // Answers only the 15 questions served (from the bank of 30): every easy and medium right, every hard wrong.
    const served = new Set(test1.body.questions.map((q) => q.id));
    const questions = content.getTrackContent('data').levelTest.filter((q) => served.has(q.id));
    assert.equal(questions.length, 15);
    const answers = Object.fromEntries(questions.map((q) => [q.id, q.difficulty === 'hard' ? q.options.find((o) => o.id !== q.answer).id : q.answer]));
    const short = { ...answers };
    delete short[questions[0].id];
    await request(app).post('/api/tracks/data/level-test/submit').set('Authorization', `Bearer ${studentToken}`).send({ answers: short }).expect(400);
    const res = await request(app).post('/api/tracks/data/level-test/submit').set('Authorization', `Bearer ${studentToken}`).send({ answers }).expect(201);
    assert.equal(res.body.result.percent, 50);
    assert.equal(res.body.result.level, 'intermediate');
    assert.equal(res.body.review.length, 15);
    assert.ok(new Date(res.body.result.retakeAt) > new Date(), 'the result says when the test reopens');

    // Right after an attempt the test is locked: the review showed the answers.
    const locked = await request(app).get('/api/tracks/data/level-test').set('Authorization', `Bearer ${studentToken}`).expect(429);
    assert.equal(locked.body.error.code, 'RETAKE_TOO_SOON');
    assert.ok(locked.body.error.details.retakeAt);
    const resubmit = await request(app).post('/api/tracks/data/level-test/submit').set('Authorization', `Bearer ${studentToken}`).send({ answers }).expect(429);
    assert.equal(resubmit.body.error.code, 'RETAKE_TOO_SOON');

    const plan = await request(app).get('/api/me/plan').set('Authorization', `Bearer ${studentToken}`).expect(200);
    assert.equal(plan.body.level, 'intermediate');
    assert.equal(plan.body.tasks.filter((t) => t.recommended).length, 2);
    assert.deepEqual(plan.body.done, []);

    // Ticking plan steps is saved on the account, in plan order, and can be undone.
    const auth = { Authorization: `Bearer ${studentToken}` };
    const [first, second] = plan.body.plan.steps.map((s) => s.id);
    await request(app).put(`/api/me/plan/steps/${second}`).set(auth).send({ done: true }).expect(200);
    const ticked = await request(app).put(`/api/me/plan/steps/${first}`).set(auth).send({ done: true }).expect(200);
    assert.deepEqual(ticked.body.done, [first, second]);
    await request(app).put(`/api/me/plan/steps/${first}`).set(auth).send({ done: true }).expect(200);
    const untick = await request(app).put(`/api/me/plan/steps/${second}`).set(auth).send({ done: false }).expect(200);
    assert.deepEqual(untick.body.done, [first]);
    await request(app).put('/api/me/plan/steps/nope').set(auth).send({ done: true }).expect(404);
    await request(app).put(`/api/me/plan/steps/${first}`).set(auth).send({ done: 'yes' }).expect(400);
    const again = await request(app).get('/api/me/plan').set(auth).expect(200);
    assert.deepEqual(again.body.done, [first]);

    // The dashboard gets a short summary of the same plan and the next task to do,
    // and the level result's score by difficulty comes from the stored answers.
    const progress = (await request(app).get('/api/me/progress').set(auth).expect(200)).body;
    const summary = progress.plan;
    const levelTasks = content.getTrackContent('data').tasks.filter((t) => t.level === 'intermediate');
    assert.equal(summary.stepsDone, 1);
    assert.equal(summary.stepsTotal, plan.body.plan.steps.length);
    assert.equal(summary.tasksTotal, levelTasks.length);
    assert.equal(summary.nextTask.id, levelTasks[0].id);
    assert.equal(summary.nextTask.status, null);
    assert.deepEqual(progress.levelResults.data.byDifficulty, {
      easy: { correct: 5, total: 5 },
      medium: { correct: 5, total: 5 },
      hard: { correct: 0, total: 5 },
    });
    const me = await request(app).get('/api/auth/me').set(auth).expect(200);
    assert.equal(me.body.user.planDone, undefined);
  });

  test('two level test submits at the same moment: only one is saved', async () => {
    const reg = await request(app).post('/api/auth/register').send({ name: 'Lina Fast', email: 'lina@example.com', password: 'secret123' }).expect(201);
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    await request(app).put('/api/me/track').set(auth).send({ track: 'frontend' }).expect(200);
    const answers = Object.fromEntries(content.getTrackContent('frontend').levelTest.map((q) => [q.id, q.answer]));
    const both = await Promise.all(
      [1, 2].map(() => request(app).post('/api/tracks/frontend/level-test/submit').set(auth).send({ answers }))
    );
    assert.deepEqual(both.map((r) => r.status).sort(), [201, 429]);
    const saved = await query('SELECT count(*)::int AS n FROM level_results WHERE user_id = $1', [reg.body.user.id]);
    assert.equal(saved.rows[0].n, 1);
    await query('DELETE FROM users WHERE id = $1', [reg.body.user.id]);
  });

  test('task submission and resubmission', async () => {
    await request(app).post('/api/tasks/da-t3/submissions').set('Authorization', `Bearer ${studentToken}`).send({ link: 'not a link' }).expect(400);
    await request(app).post('/api/tasks/nope/submissions').set('Authorization', `Bearer ${studentToken}`).send({ link: 'https://x.com' }).expect(404);

    const first = await request(app)
      .post('/api/tasks/da-t3/submissions')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ link: 'https://colab.research.google.com/drive/abc', notes: 'first try' })
      .expect(201);
    submissionId = first.body.submission.id;
    assert.equal(first.body.submission.track, 'data');
    assert.equal(first.body.submission.level, 'intermediate');

    const again = await request(app)
      .post('/api/tasks/da-t3/submissions')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ link: 'https://github.com/sara/eda' })
      .expect(201);
    assert.equal(again.body.submission.id, submissionId);
    assert.equal(again.body.submission.link, 'https://github.com/sara/eda');
  });

  test('a task that students submitted cannot disappear from the content', async () => {
    const files = readContentFiles();
    files.byTrack.data.tasks = files.byTrack.data.tasks.filter((t) => t.id !== 'da-t3');
    await assert.rejects(seed(files), /foreign key/i);
    const still = await query("SELECT count(*)::int AS n FROM tasks WHERE id = 'da-t3'");
    assert.equal(still.rows[0].n, 1, 'the sync was cancelled as a whole');
  });

  test('students cannot open admin routes', async () => {
    await request(app).get('/api/admin/stats').set('Authorization', `Bearer ${studentToken}`).expect(403);
  });

  test('admin sees stats and reviews a submission', async () => {
    await request(app).post('/api/auth/register').send({ name: 'Admin', email: 'admin@example.com', password: 'adminpass1' }).expect(201);
    await query("UPDATE users SET role = 'admin' WHERE email = $1", ['admin@example.com']);
    const login = await request(app).post('/api/auth/login').send({ email: 'admin@example.com', password: 'adminpass1' }).expect(200);
    adminToken = login.body.token;

    const stats = await request(app).get('/api/admin/stats').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.equal(stats.body.students, 1);
    assert.equal(stats.body.recommended.data, 1);
    assert.equal(stats.body.levelsByTrack.data.intermediate, 1);
    assert.equal(stats.body.submissions.pending, 1);
    // Where students are on the journey: Sara has submitted but nothing is approved yet.
    assert.deepEqual(stats.body.funnel, { registered: 1, trackQuiz: 1, levelTest: 1, submitted: 1, approved: 0 });
    assert.equal(stats.body.quiet, 0);

    const list = await request(app).get('/api/admin/students?search=sara').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.equal(list.body.students.length, 1);
    assert.deepEqual([list.body.page, list.body.total, list.body.pages], [1, 1, 1]);
    const empty = await request(app).get('/api/admin/students?page=2&pageSize=1').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.equal(empty.body.students.length, 0);
    assert.equal(empty.body.pages, 1);
    assert.equal(list.body.students[0].level, 'intermediate');
    assert.ok(Date.parse(list.body.students[0].lastSeenAt), 'last activity is recorded');
    // % and _ in a search are plain characters, not SQL wildcards.
    const wildcard = await request(app).get('/api/admin/students?search=%25').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.equal(wildcard.body.total, 0);

    // The supervisor sees the student's plan progress and next task.
    const details = await request(app).get(`/api/admin/students/${list.body.students[0].id}`).set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.equal(details.body.plan.stepsDone, 1);
    assert.equal(details.body.plan.stepsTotal, 4);
    assert.ok(details.body.plan.nextTask);
    await request(app).get('/api/admin/students/not-a-number').set('Authorization', `Bearer ${adminToken}`).expect(400);
    await request(app).get('/api/admin/students/999999').set('Authorization', `Bearer ${adminToken}`).expect(404);

    // A student who hasn't been back for ten days shows up as gone quiet.
    await request(app).post('/api/auth/register').send({ name: 'Omar Quiet', email: 'omar@example.com', password: 'secret123' }).expect(201);
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000);
    await query('UPDATE users SET last_seen_at = $2, created_at = $2 WHERE email = $1', ['omar@example.com', tenDaysAgo]);
    const quietStats = await request(app).get('/api/admin/stats').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.equal(quietStats.body.quiet, 1);
    assert.equal(quietStats.body.funnel.registered, 2);
    assert.equal(quietStats.body.funnel.trackQuiz, 1);
    const quiet = await request(app).get('/api/admin/students?quiet=1').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.deepEqual(quiet.body.students.map((x) => x.name), ['Omar Quiet']);
    const quietSara = await request(app).get('/api/admin/students?quiet=1&search=sara').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.equal(quietSara.body.total, 0);

    const subs = await request(app).get('/api/admin/submissions?status=pending').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.equal(subs.body.submissions[0].user.name, 'Sara Test');
    assert.equal(subs.body.total, 1);

    await request(app).patch(`/api/admin/submissions/${submissionId}`).set('Authorization', `Bearer ${adminToken}`).send({ status: 'done' }).expect(400);
    await request(app).patch('/api/admin/submissions/999999').set('Authorization', `Bearer ${adminToken}`).send({ status: 'approved' }).expect(404);
    const reviewed = await request(app)
      .patch(`/api/admin/submissions/${submissionId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ status: 'approved', feedback: 'Great work' })
      .expect(200);
    assert.equal(reviewed.body.submission.status, 'approved');
    assert.equal(reviewed.body.submission.user.name, 'Sara Test');

    // The student is told about the reply until they open their tasks.
    const studentAuth = { Authorization: `Bearer ${studentToken}` };
    const unseen = await request(app).get('/api/me/notifications').set(studentAuth).expect(200);
    assert.equal(unseen.body.unseenReviews, 1);
    assert.equal(unseen.body.items[0].status, 'approved');
    // Earned badges come with the notifications so the app can celebrate them.
    assert.deepEqual(unseen.body.badges.map((b) => b.id).sort(), [
      'firstApproval',
      'firstSubmission',
      'levelTest',
      'trackQuiz',
    ]);
    assert.ok(unseen.body.badges.every((b) => !Number.isNaN(Date.parse(b.earnedAt))));
    await request(app).post('/api/me/notifications/seen').set(studentAuth).expect(200);
    const seen = await request(app).get('/api/me/notifications').set(studentAuth).expect(200);
    assert.equal(seen.body.unseenReviews, 0);

    const progress = await request(app).get('/api/me/progress').set('Authorization', `Bearer ${studentToken}`).expect(200);
    assert.equal(progress.body.summary.approved, 1);
    const badges = Object.fromEntries(progress.body.badges.map((b) => [b.id, b.earned]));
    assert.deepEqual(badges, { trackQuiz: true, levelTest: true, firstSubmission: true, firstApproval: true });
  });

  test('admin exports results as an Excel-ready CSV', async () => {
    await request(app).get('/api/admin/export.csv').set('Authorization', `Bearer ${studentToken}`).expect(403);
    const res = await request(app).get('/api/admin/export.csv').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.match(res.headers['content-type'], /text\/csv/);
    assert.match(res.headers['content-disposition'], /attachment; filename="skillmap-students-/);
    assert.ok(res.text.startsWith('﻿'), 'starts with a BOM so Excel reads Arabic');
    const lines = res.text.trim().split('\r\n');
    assert.equal(lines.length, 3, 'header + two students (admins are not exported)');
    assert.match(lines[0], /الاسم/);
    assert.match(lines[0], /آخر نشاط/);
    const sara = lines.find((l) => l.includes('sara@example.com'));
    assert.match(sara, /4\/4/);
    const en = await request(app).get('/api/admin/export.csv?lang=en').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.match(en.text, /^﻿Name,Email/);
  });

  test('student updates profile and changes password; old sessions end', async () => {
    const auth = { Authorization: `Bearer ${studentToken}` };
    await request(app).patch('/api/auth/me').set(auth).send({ name: 'S' }).expect(400);
    const me = await request(app).patch('/api/auth/me').set(auth).send({ name: 'Sara Ahmed', university: 'Alexandria' }).expect(200);
    assert.equal(me.body.user.name, 'Sara Ahmed');
    assert.equal(me.body.user.tokenVersion, undefined);

    await request(app).post('/api/auth/change-password').set(auth).send({ currentPassword: 'wrong-pass', newPassword: 'newsecret1' }).expect(400);
    await request(app).post('/api/auth/change-password').set(auth).send({ currentPassword: 'secret123', newPassword: 'short' }).expect(400);
    await request(app).post('/api/auth/change-password').set(auth).send({ currentPassword: 'secret123', newPassword: 'secret123' }).expect(400);
    const changed = await request(app).post('/api/auth/change-password').set(auth).send({ currentPassword: 'secret123', newPassword: 'newsecret1' }).expect(200);

    await request(app).get('/api/auth/me').set(auth).expect(401);
    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${changed.body.token}`).expect(200);
    await request(app).post('/api/auth/login').send({ email: 'sara@example.com', password: 'secret123' }).expect(401);
    const login = await request(app).post('/api/auth/login').send({ email: 'sara@example.com', password: 'newsecret1' }).expect(200);
    studentToken = login.body.token;
  });

  test('admin resets a forgotten password with a temporary one', async () => {
    const admin = { Authorization: `Bearer ${adminToken}` };
    const saraId = await idOf('sara@example.com');
    const adminId = await idOf('admin@example.com');

    await request(app).post(`/api/admin/students/${saraId}/reset-password`).set('Authorization', `Bearer ${studentToken}`).expect(403);
    await request(app).post(`/api/admin/students/${adminId}/reset-password`).set(admin).expect(404);

    // The student asks on the "Forgot password" page; unknown emails get the same answer.
    await request(app).post('/api/auth/forgot-password').send({ email: 'not-an-email' }).expect(400);
    await request(app).post('/api/auth/forgot-password').send({ email: 'nobody@example.com' }).expect(202);
    await request(app).post('/api/auth/forgot-password').send({ email: ' Sara@Example.com ' }).expect(202);
    const asked = await request(app).get('/api/admin/stats').set(admin).expect(200);
    assert.equal(asked.body.resetRequests, 1);
    const waiting = await request(app).get('/api/admin/students?reset=1').set(admin).expect(200);
    assert.deepEqual(waiting.body.students.map((s) => s.email), ['sara@example.com']);
    assert.ok(waiting.body.students[0].resetRequestedAt);

    const reset = await request(app).post(`/api/admin/students/${saraId}/reset-password`).set(admin).expect(200);
    assert.equal(reset.body.student.resetRequestedAt, null, 'the reset answers the request');
    assert.equal((await request(app).get('/api/admin/stats').set(admin).expect(200)).body.resetRequests, 0);
    const temp = reset.body.temporaryPassword;
    assert.match(temp, /^[A-Za-z2-9]{10}$/);

    await request(app).get('/api/auth/me').set('Authorization', `Bearer ${studentToken}`).expect(401);
    const login = await request(app).post('/api/auth/login').send({ email: 'sara@example.com', password: temp }).expect(200);
    assert.equal(login.body.user.mustChangePassword, true);

    const changed = await request(app)
      .post('/api/auth/change-password')
      .set('Authorization', `Bearer ${login.body.token}`)
      .send({ currentPassword: temp, newPassword: 'mynewpass9' })
      .expect(200);
    assert.equal(changed.body.user.mustChangePassword, false);
  });

  test('the sample students fill every stage of the journey, once, and can be removed', async () => {
    const { addSampleStudents, removeSampleStudents, SAMPLE_EMAILS } = await import('../src/services/sampleData.js');
    const quiet = { log: { log: () => {} } };
    const auth = { Authorization: `Bearer ${adminToken}` };
    await removeSampleStudents(quiet); // an earlier test may have registered one of these emails
    const before = (await request(app).get('/api/admin/stats').set(auth).expect(200)).body.funnel;

    assert.equal(await addSampleStudents(quiet), 10);
    assert.equal(await addSampleStudents(quiet), 0, 'running it again adds nobody');
    const after = (await request(app).get('/api/admin/stats').set(auth).expect(200)).body.funnel;
    assert.deepEqual(
      Object.fromEntries(Object.keys(before).map((k) => [k, after[k] - before[k]])),
      { registered: 10, trackQuiz: 8, levelTest: 6, submitted: 3, approved: 1 }
    );
    // They sign in like real students, and find replies to their posts in the bell.
    const omar = await request(app).post('/api/auth/login').send({ email: 'omar@example.com', password: 'student123' }).expect(200);
    const bell = await request(app).get('/api/notifications').set({ Authorization: `Bearer ${omar.body.token}` }).expect(200);
    assert.deepEqual(bell.body.items.map((n) => n.kind), ['reply', 'comment']);
    // They posted in the community (with pictures), and one of them reported a question.
    const { posts } = (await request(app).get('/api/community/posts').expect(200)).body;
    const theirs = posts.filter((p) => p.attachments.length === 1);
    assert.equal(theirs.length, 3);
    await request(app).get(`/api/community/files/${theirs[0].attachments[0].id}`).expect(200).expect('Content-Type', /image\/png/);
    const open = await request(app).get('/api/admin/open-reports').set(auth).expect(200);
    assert.equal(open.body.questions, 1);

    assert.equal(await removeSampleStudents(quiet), 10);
    const left = await query('SELECT count(*)::int AS n FROM users WHERE email = ANY($1)', [SAMPLE_EMAILS]);
    assert.equal(left.rows[0].n, 0);
  });

  test('the certificate is earned with every plan step ticked and every level task approved', async () => {
    const reg = await request(app).post('/api/auth/register').send({ name: 'Nada Cert', email: 'nada.cert@example.com', password: 'secret123' }).expect(201);
    const me = { Authorization: `Bearer ${reg.body.token}` };
    const admin = { Authorization: `Bearer ${adminToken}` };
    assert.equal((await request(app).get('/api/me/certificate').set(me).expect(200)).body.needs, 'track');

    await request(app).put('/api/me/track').set(me).send({ track: 'frontend' }).expect(200);
    const served = (await request(app).get('/api/tracks/frontend/level-test').set(me).expect(200)).body.questions;
    const bank = content.getTrackContent('frontend').levelTest;
    const answers = Object.fromEntries(served.map((q) => [q.id, bank.find((b) => b.id === q.id).options.find((o) => o.id !== bank.find((b) => b.id === q.id).answer).id]));
    const level = (await request(app).post('/api/tracks/frontend/level-test/submit').set(me).send({ answers }).expect(201)).body.result.level;
    assert.equal(level, 'beginner');

    const plan = (await request(app).get('/api/me/plan').set(me).expect(200)).body.plan;
    for (const step of plan.steps) await request(app).put(`/api/me/plan/steps/${step.id}`).set(me).send({ done: true }).expect(200);
    const tasks = content.getTrackContent('frontend').tasks.filter((t) => t.level === 'beginner');
    const ids = [];
    for (const task of tasks) {
      const sent = await request(app).post(`/api/tasks/${task.id}/submissions`).set(me).send({ link: `https://github.com/nada/${task.id}` }).expect(201);
      ids.push(sent.body.submission.id);
    }
    const waiting = (await request(app).get('/api/me/certificate').set(me).expect(200)).body;
    assert.deepEqual(
      { earned: waiting.earned, stepsDone: waiting.stepsDone, tasksApproved: waiting.tasksApproved, tasksTotal: waiting.tasksTotal },
      { earned: false, stepsDone: plan.steps.length, tasksApproved: 0, tasksTotal: 2 }
    );
    assert.equal(waiting.code, undefined);

    for (const id of ids) await request(app).patch(`/api/admin/submissions/${id}`).set(admin).send({ status: 'approved', feedback: 'Good' }).expect(200);
    const cert = (await request(app).get('/api/me/certificate').set(me).expect(200)).body;
    assert.equal(cert.earned, true);
    assert.equal(cert.name, 'Nada Cert');
    assert.equal(cert.track.id, 'frontend');
    assert.equal(cert.level, 'beginner');
    assert.match(cert.code, /^SKM-FR-\d{4}-[0-9A-F]{6}$/);
    assert.ok(new Date(cert.completedAt) <= new Date());
    await query('DELETE FROM users WHERE id = $1', [reg.body.user.id]);
  });

  test('the supervisor edits the content from the dashboard, and the pages use it at once', async () => {
    const admin = { Authorization: `Bearer ${adminToken}` };
    const student = await request(app).post('/api/auth/register').send({ name: 'Rana Edit', email: 'rana.edit@example.com', password: 'secret123' }).expect(201);
    await request(app).get('/api/admin/content/frontend').set('Authorization', `Bearer ${student.body.token}`).expect(403);
    await query('DELETE FROM users WHERE id = $1', [student.body.user.id]);
    const editor = (await request(app).get('/api/admin/content/frontend').set(admin).expect(200)).body;
    assert.equal(editor.track.id, 'frontend');
    assert.equal(editor.levelTest.length, 30);
    assert.ok(editor.levelTest.every((q) => q.answer), 'the editor sees the answers');
    assert.equal(editor.tasks.length, 6);

    // A new question: both languages are required.
    const question = {
      difficulty: 'easy',
      q: { ar: 'ما وظيفة وسم <ul>؟', en: 'What does the <ul> tag do?' },
      options: [
        { text: { ar: 'قائمة نقطية', en: 'A bulleted list' } },
        { text: { ar: 'جدول', en: 'A table' } },
        { text: { ar: 'رابط', en: 'A link' } },
        { text: { ar: 'صورة', en: 'An image' } },
      ],
      answer: 'a',
      explain: { ar: 'ul قائمة غير مرتبة.', en: 'ul is an unordered list.' },
    };
    const missing = await request(app).post('/api/admin/content/frontend/questions').set(admin).send({ ...question, q: { ar: 'سؤال' } }).expect(400);
    assert.deepEqual(missing.body.error.details.fields, ['q.en']);
    const added = await request(app).post('/api/admin/content/frontend/questions').set(admin).send(question).expect(201);
    assert.equal(added.body.id, 'fe31');
    assert.equal(content.getTrackContent('frontend').levelTest.length, 31, 'the server uses it without a restart');
    const row = await query('SELECT correct_option, text_en FROM level_questions WHERE id = $1', ['fe31']);
    assert.deepEqual(row.rows[0], { correct_option: 'a', text_en: 'What does the <ul> tag do?' });

    await request(app).put('/api/admin/content/frontend/questions/fe31').set(admin).send({ ...question, answer: 'b' }).expect(200);
    assert.equal(content.getTrackContent('frontend').levelTest.find((q) => q.id === 'fe31').answer, 'b');
    await request(app).delete('/api/admin/content/frontend/questions/fe31').set(admin).expect(200);
    assert.equal(content.getTrackContent('frontend').levelTest.length, 30);

    // A question students answered stays, so their history stays whole.
    const answered = (await query("SELECT a.question_id FROM level_result_answers a JOIN level_questions q ON q.id = a.question_id WHERE q.track_id = 'data' LIMIT 1")).rows[0].question_id;
    const inUse = await request(app).delete(`/api/admin/content/data/questions/${answered}`).set(admin).expect(409);
    assert.equal(inUse.body.error.code, 'QUESTION_IN_USE');

    // Tasks: add, refuse deleting one with submissions, delete the new one.
    const task = {
      level: 'beginner',
      title: { ar: 'صفحة أسعار', en: 'Pricing page' },
      description: { ar: 'ابنِ صفحة أسعار بثلاث باقات.', en: 'Build a pricing page with three plans.' },
      deliverable: { ar: 'رابط المستودع', en: 'A repository link' },
    };
    const newTask = await request(app).post('/api/admin/content/frontend/tasks').set(admin).send(task).expect(201);
    assert.equal(newTask.body.id, 'fe-t7');
    const submitted = (await query('SELECT task_id FROM submissions LIMIT 1')).rows[0].task_id;
    const track = submitted.split('-')[0] === 'fe' ? 'frontend' : (await query('SELECT track_id FROM tasks WHERE id = $1', [submitted])).rows[0].track_id;
    assert.equal((await request(app).delete(`/api/admin/content/${track}/tasks/${submitted}`).set(admin).expect(409)).body.error.code, 'TASK_IN_USE');
    await request(app).delete('/api/admin/content/frontend/tasks/fe-t7').set(admin).expect(200);

    // Plan steps and resources.
    await request(app)
      .put('/api/admin/content/frontend/plans/beginner/steps/s1')
      .set(admin)
      .send({ title: { ar: 'HTML أولًا', en: 'HTML first' }, details: { ar: 'العناوين والقوائم.', en: 'Headings and lists.' } })
      .expect(200);
    assert.equal(content.getTrackContent('frontend').plans.beginner.steps[0].title.en, 'HTML first');
    await request(app).put('/api/admin/content/frontend/resources').set(admin).send({ resources: [{ title: 'X', url: 'not a url', lang: 'en', type: 'docs' }] }).expect(400);
    await request(app)
      .put('/api/admin/content/frontend/resources')
      .set(admin)
      .send({ resources: [{ title: 'MDN', url: 'https://developer.mozilla.org/', lang: 'en', type: 'docs' }] })
      .expect(200);
    assert.equal(content.getTrackContent('frontend').resources.length, 1);

    // A restart keeps the dashboard's edits; "npm run db:seed" (seed()) brings the files back.
    await prepareDatabase({ seedContent: 'if-empty', log: { error: () => {} } });
    assert.equal(content.getTrackContent('frontend').plans.beginner.steps[0].title.en, 'HTML first');
    await seed();
    await prepareDatabase({ seedContent: false, log: { error: () => {} } });
    assert.notEqual(content.getTrackContent('frontend').plans.beginner.steps[0].title.en, 'HTML first');
    assert.ok(content.getTrackContent('frontend').resources.length > 1);
  });

  test('the database itself refuses bad data', async () => {
    await assert.rejects(
      query("INSERT INTO users (name, email, password_hash) VALUES ('X', 'sara@example.com', 'h')"),
      /duplicate key/
    );
    await assert.rejects(
      query("UPDATE submissions SET status = 'done' WHERE id = $1", [submissionId]),
      /check constraint/
    );
    await assert.rejects(
      query("INSERT INTO users (name, email, password_hash) VALUES ('X', 'Upper@Example.com', 'h')"),
      /check constraint/
    );
  });
});
