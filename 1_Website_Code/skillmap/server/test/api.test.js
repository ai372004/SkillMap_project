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
const { query, transaction, getPool, closePool } = await import('../src/db/pool.js');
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

  test('a request that cannot be read gets a clear answer, not a server error', async () => {
    const address = await request(app).get('/api/tracks/%E0%A4%A/resources').expect(400);
    assert.equal(address.body.error.code, 'VALIDATION');
    await request(app).post('/api/auth/login').set('Content-Type', 'application/json').send('{bad').expect(400);
    await request(app).post('/api/auth/login').set('Content-Type', 'application/json; charset=latin1').send('{}').expect(415);
    // A field that should be text and holds something else counts as empty.
    const odd = await request(app).post('/api/auth/register').send({ name: {}, email: ['a@example.com'], password: { toString: null } }).expect(400);
    assert.deepEqual(odd.body.error.details.fields.sort(), ['email', 'name', 'password']);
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
    const counts = async () => ({
      tracks: await count('tracks'),
      options: await count('level_options'),
      steps: await count('plan_steps'),
      checks: await count('step_checks'),
      checkOptions: await count('step_check_options'),
    });
    const before = await counts();
    assert.deepEqual(before, { tracks: 4, options: 480, steps: 48, checks: 48, checkOptions: 192 });

    await migrate();
    await seed();
    assert.deepEqual(await counts(), before);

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
    for (const step of plan.body.plan.steps) {
      assert.ok(step.hours > 0 && step.lessons.length >= 2, `${step.id} has its time and lessons`);
      assert.deepEqual(Object.keys(step.check).sort(), ['options', 'q'], 'the right answer stays on the server');
    }

    // A step is ticked by answering its check question. Ticks are saved on the
    // account, listed in the plan's own order, and can be undone.
    const auth = { Authorization: `Bearer ${studentToken}` };
    const steps = content.getTrackContent('data').plans.intermediate.steps;
    const [first, second] = steps;
    const tick = (step, answer) => request(app).put(`/api/me/plan/steps/${step.id}`).set(auth).send({ done: true, answer });
    const unanswered = await tick(first).expect(400);
    assert.equal(unanswered.body.error.code, 'CHECK_NEEDED');
    const wrong = await tick(first, first.check.options.find((o) => o.id !== first.check.answer).id).expect(200);
    assert.equal(wrong.body.correct, false);
    assert.deepEqual(wrong.body.done, []);
    assert.equal(wrong.body.explain, undefined, 'a wrong answer does not give the right one away');
    assert.equal(wrong.body.check.answer, undefined);
    assert.equal((await tick(second, second.check.answer).expect(200)).body.correct, true);
    const ticked = await tick(first, first.check.answer).expect(200);
    assert.deepEqual(ticked.body.done, [first.id, second.id]);
    assert.deepEqual(ticked.body.explain, first.check.explain);
    await tick(first).expect(200); // already done: nothing to answer again
    const untick = await request(app).put(`/api/me/plan/steps/${second.id}`).set(auth).send({ done: false }).expect(200);
    assert.deepEqual(untick.body.done, [first.id]);
    await request(app).put('/api/me/plan/steps/nope').set(auth).send({ done: true, answer: 'a' }).expect(404);
    await request(app).put(`/api/me/plan/steps/${first.id}`).set(auth).send({ done: 'yes' }).expect(400);
    const again = await request(app).get('/api/me/plan').set(auth).expect(200);
    assert.deepEqual(again.body.done, [first.id]);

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

  test('the plan starts from the topics the student got wrong in the level test', async () => {
    const reg = await request(app).post('/api/auth/register').send({ name: 'Hana Topics', email: 'hana.topics@example.com', password: 'secret123' }).expect(201);
    const auth = { Authorization: `Bearer ${reg.body.token}` };
    await request(app).put('/api/me/track').set(auth).send({ track: 'frontend' }).expect(200);
    const served = (await request(app).get('/api/tracks/frontend/level-test').set(auth).expect(200)).body.questions.map((q) => q.id);
    const questions = content.getTrackContent('frontend').levelTest.filter((q) => served.includes(q.id));

    // Right everywhere except one question about a topic of each level: at most
    // 9 of the 30 points are lost, so the level is intermediate or advanced.
    const missed = ['beginner', 'intermediate', 'advanced'].map((level) => questions.find((q) => q.topic?.level === level)).filter(Boolean);
    const wrongTopics = missed.map((q) => q.topic);
    const isWrong = (q) => missed.includes(q);
    const answers = Object.fromEntries(questions.map((q) => [q.id, isWrong(q) ? q.options.find((o) => o.id !== q.answer).id : q.answer]));
    const { level } = (await request(app).post('/api/tracks/frontend/level-test/submit').set(auth).send({ answers }).expect(201)).body.result;
    assert.notEqual(level, 'beginner');

    const { plan, review, reviewDone } = (await request(app).get('/api/me/plan').set(auth).expect(200)).body;
    const natural = content.getTrackContent('frontend').plans[level].steps.map((s) => s.id);
    const own = wrongTopics.filter((t) => t.level === level).map((t) => t.step);
    assert.deepEqual(plan.steps.map((s) => s.id), [...own, ...natural.filter((id) => !own.includes(id))], 'mistakes first, then the plan as it is');
    for (const step of plan.steps) {
      const about = questions.filter((q) => q.topic?.level === level && q.topic.step === step.id);
      assert.deepEqual(step.test, about.length ? { wrong: about.filter(isWrong).length, total: about.length } : null);
    }
    // Mistakes in lower levels are offered apart, under their own level; higher levels are for later.
    const lower = wrongTopics.filter((t) => t.level === 'beginner' || (t.level === 'intermediate' && level === 'advanced'));
    assert.deepEqual(review.map((s) => ({ level: s.level, step: s.id })), lower);
    assert.ok(review.every((s) => s.test.wrong > 0 && s.check.answer === undefined));
    assert.deepEqual(reviewDone, []);

    // Ticking a review step keeps its level and changes nothing in the plan itself.
    const [topic] = lower;
    const step = content.getTrackContent('frontend').plans[topic.level].steps.find((s) => s.id === topic.step);
    const ticked = await request(app)
      .put(`/api/me/plan/steps/${topic.step}`)
      .set(auth)
      .send({ done: true, level: topic.level, answer: step.check.answer })
      .expect(200);
    assert.deepEqual(ticked.body.reviewDone, [`${topic.level}:${topic.step}`]);
    assert.deepEqual(ticked.body.done, []);
    const higher = level === 'advanced' ? 'expert' : 'advanced';
    await request(app).put('/api/me/plan/steps/s1').set(auth).send({ done: true, level: higher, answer: 'a' }).expect(404);

    // The test's review names the same topics, in the order of the levels.
    const answersReview = (await request(app).get('/api/me/level-results/frontend/review').set(auth).expect(200)).body;
    assert.deepEqual(answersReview.topics.map(({ level: of, step: id }) => ({ level: of, step: id })), wrongTopics);
    await query('DELETE FROM users WHERE id = $1', [reg.body.user.id]);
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
    // Sara got every hard question wrong: the topics they belong to come out hardest.
    for (const topic of stats.body.hardTopics) {
      assert.ok(topic.track === 'data' && topic.title.ar && topic.wrong > 0 && topic.total >= 3, JSON.stringify(topic));
    }
    // Where students are on the journey: Sara has submitted but nothing is approved yet.
    assert.deepEqual(stats.body.funnel, { registered: 1, trackQuiz: 1, levelTest: 1, submitted: 1, approved: 0, certified: 0 });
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
    // The supervisor sees the topics Sara should work on, the same ones Sara sees.
    const own = await request(app).get('/api/me/level-results/data/review').set('Authorization', `Bearer ${studentToken}`).expect(200);
    assert.ok(own.body.topics.length > 0);
    assert.deepEqual(details.body.weakTopics, own.body.topics);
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
      { registered: 10, trackQuiz: 8, levelTest: 6, submitted: 5, approved: 2, certified: 1 }
    );
    // They sign in like real students, and find what happened in the bell.
    const signIn = async (email) => {
      const { body } = await request(app).post('/api/auth/login').send({ email, password: 'student123' }).expect(200);
      return { Authorization: `Bearer ${body.token}` };
    };
    const omar = await signIn('omar@example.com');
    const bell = (await request(app).get('/api/notifications').set(omar).expect(200)).body;
    assert.equal(bell.unread, 3, 'only what is less than a day old');
    assert.deepEqual([...new Set(bell.items.map((n) => n.kind))].sort(), ['answer', 'certificate', 'comment', 'reply', 'task_review']);
    // One has a certificate that anyone can check, with the approved projects.
    const { certificate } = (await request(app).get('/api/certificates/SKM-7K4Q-M2XD').expect(200)).body;
    assert.deepEqual([certificate.valid, certificate.level, certificate.projects.length], [true, 'beginner', 2]);
    // The supervisor reads the code, its review and how it was explained.
    const pending = (await request(app).get('/api/admin/submissions?status=pending').set(auth).expect(200)).body.submissions;
    const notes = pending.find((s) => s.taskId === 'be-t3');
    assert.deepEqual([notes.review.verdict, notes.explanation.score, notes.explanation.questions[2].result], ['needs_work', 83, 'partly']);
    const their = (await request(app).get(`/api/admin/students/${notes.user.id}`).set(auth).expect(200)).body.submissions[0];
    assert.deepEqual([their.title, their.link], [{ ar: 'ربط الـ API بقاعدة بيانات PostgreSQL', en: their.title.en }, '']);
    const code = (await request(app).get(`/api/admin/submissions/${notes.id}/files`).set(auth).expect(200)).body.files;
    assert.deepEqual(code.map((f) => f.name).sort(), ['db.js', 'schema.sql', 'server.js']);
    // They posted in the community (with pictures), and one of them reported a question.
    const { posts } = (await request(app).get('/api/community/posts?pageSize=50').expect(200)).body;
    const theirs = posts.filter((p) => p.attachments.length === 1);
    assert.equal(theirs.length, 6);
    await request(app).get(`/api/community/files/${theirs[0].attachments[0].id}`).expect(200).expect('Content-Type', /image\/webp/);
    const open = await request(app).get('/api/admin/open-reports').set(auth).expect(200);
    assert.equal(open.body.questions, 1);

    assert.equal(await removeSampleStudents(quiet), 10);
    const left = await query('SELECT count(*)::int AS n FROM users WHERE email = ANY($1)', [SAMPLE_EMAILS]);
    assert.equal(left.rows[0].n, 0);
  });

  test('a certificate is given when the work is done, checked in public, and withdrawn with an approval', async () => {
    const reg = await request(app).post('/api/auth/register').send({ name: 'Nada Cert', email: 'nada.cert@example.com', password: 'secret123' }).expect(201);
    const me = { Authorization: `Bearer ${reg.body.token}` };
    const admin = { Authorization: `Bearer ${adminToken}` };
    const mine = async () => (await request(app).get('/api/me/certificates').set(me).expect(200)).body;
    const bell = async () => (await request(app).get('/api/notifications').set(me).expect(200)).body.items.filter((n) => n.kind === 'certificate');
    const review = (id, status) => request(app).patch(`/api/admin/submissions/${id}`).set(admin).send({ status, feedback: 'Seen' }).expect(200);
    assert.deepEqual(await mine(), { name: 'Nada Cert', certificates: [], next: { needs: 'track' } });

    await request(app).put('/api/me/track').set(me).send({ track: 'frontend' }).expect(200);
    assert.deepEqual((await mine()).next, { needs: 'level' });
    const served = (await request(app).get('/api/tracks/frontend/level-test').set(me).expect(200)).body.questions;
    const bank = content.getTrackContent('frontend').levelTest;
    const answers = Object.fromEntries(served.map((q) => [q.id, bank.find((b) => b.id === q.id).options.find((o) => o.id !== bank.find((b) => b.id === q.id).answer).id]));
    const level = (await request(app).post('/api/tracks/frontend/level-test/submit').set(me).send({ answers }).expect(201)).body.result.level;
    assert.equal(level, 'beginner');

    const plan = content.getTrackContent('frontend').plans.beginner;
    for (const step of plan.steps) {
      const saved = await request(app).put(`/api/me/plan/steps/${step.id}`).set(me).send({ done: true, answer: step.check.answer }).expect(200);
      assert.equal(saved.body.certificate, null, 'the tasks are still missing');
    }
    const tasks = content.getTrackContent('frontend').tasks.filter((t) => t.level === 'beginner');
    const ids = [];
    for (const task of tasks) {
      const sent = await request(app).post(`/api/tasks/${task.id}/submissions`).set(me).send({ link: `https://github.com/nada/${task.id}` }).expect(201);
      ids.push(sent.body.submission.id);
    }
    await review(ids[0], 'approved');
    const waiting = await mine();
    assert.deepEqual(waiting.certificates, []);
    assert.deepEqual(
      { ...waiting.next, track: waiting.next.track.id },
      { track: 'frontend', level: 'beginner', stepsDone: plan.steps.length, stepsTotal: plan.steps.length, tasksApproved: 1, tasksTotal: 2 }
    );
    assert.deepEqual(await bell(), []);

    // The last approval gives the certificate at once, and the bell says so.
    await review(ids[1], 'approved');
    const [told] = await bell();
    assert.equal(told.about.en, 'Front-end');
    const earned = await mine();
    assert.equal(earned.next, null);
    const [certificate] = earned.certificates;
    assert.match(certificate.code, /^SKM-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$/);
    assert.equal(told.certificate, certificate.code);
    assert.ok(new Date(certificate.completedAt) <= new Date());
    const shown = (await request(app).get('/api/me/plan').set(me).expect(200)).body;
    assert.equal(shown.certificate.code, certificate.code);

    // Anyone can check it, without an account and however the number is typed.
    const typed = certificate.code.toLowerCase().replaceAll('-', ' ');
    const page = async (code = certificate.code) => (await request(app).get(`/api/certificates/${encodeURIComponent(code)}`).expect(200)).body.certificate;
    const checked = await page(typed);
    assert.deepEqual(
      { ...checked, track: checked.track.id },
      { code: certificate.code, valid: true, name: 'Nada Cert', track: 'frontend', level: 'beginner', completedAt: certificate.completedAt, projects: null }
    );
    for (const wrong of ['SKM-2222-2222', 'hello', "' OR 1=1 --"]) {
      const none = await request(app).get(`/api/certificates/${encodeURIComponent(wrong)}`).expect(404);
      assert.equal(none.body.error.code, 'UNKNOWN_CERTIFICATE');
    }

    // The approved tasks are listed only while the student wants that.
    const mineUrl = `/api/me/certificates/${certificate.code}`;
    await request(app).patch(mineUrl).set(me).send({ showWork: 'yes' }).expect(400);
    await request(app).patch(mineUrl).set(admin).send({ showWork: true }).expect(404);
    await request(app).patch(mineUrl).send({ showWork: true }).expect(401);
    await request(app).patch(mineUrl).set(me).send({ showWork: true }).expect(200);
    assert.deepEqual((await page()).projects, tasks.map((t) => ({ title: t.title, link: `https://github.com/nada/${t.id}` })));
    await request(app).patch(mineUrl).set(me).send({ showWork: false }).expect(200);
    assert.equal((await page()).projects, null);

    // It stays if a tick is taken back, but not without the approvals; the
    // same number works again after the next one.
    await request(app).put(`/api/me/plan/steps/${plan.steps[0].id}`).set(me).send({ done: false }).expect(200);
    assert.equal((await page()).valid, true);
    await request(app).put(`/api/me/plan/steps/${plan.steps[0].id}`).set(me).send({ done: true, answer: plan.steps[0].check.answer }).expect(200);
    await review(ids[0], 'needs_revision');
    assert.deepEqual(await page(), { code: certificate.code, valid: false });
    const without = await mine();
    assert.equal(without.certificates[0].withdrawn, true);
    assert.equal(without.next.tasksApproved, 1);
    await review(ids[0], 'approved');
    assert.equal((await page()).valid, true);
    assert.equal((await mine()).certificates.length, 1);
    assert.equal((await bell()).length, 2);

    await query('DELETE FROM users WHERE id = $1', [reg.body.user.id]);
    await request(app).get(`/api/certificates/${certificate.code}`).expect(404);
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
      topic: { level: 'beginner', step: 's1' },
    };
    const missing = await request(app).post('/api/admin/content/frontend/questions').set(admin).send({ ...question, q: { ar: 'سؤال' } }).expect(400);
    assert.deepEqual(missing.body.error.details.fields, ['q.en']);
    const added = await request(app).post('/api/admin/content/frontend/questions').set(admin).send(question).expect(201);
    assert.equal(added.body.id, 'fe31');
    assert.equal(content.getTrackContent('frontend').levelTest.length, 31, 'the server uses it without a restart');
    const row = await query('SELECT correct_option, text_en FROM level_questions WHERE id = $1', ['fe31']);
    assert.deepEqual(row.rows[0], { correct_option: 'a', text_en: 'What does the <ul> tag do?' });

    const fe31 = () => content.getTrackContent('frontend').levelTest.find((q) => q.id === 'fe31');
    assert.deepEqual(fe31().topic, { level: 'beginner', step: 's1' });
    const noStep = await request(app).put('/api/admin/content/frontend/questions/fe31').set(admin).send({ ...question, topic: { level: 'beginner', step: 's9' } }).expect(400);
    assert.deepEqual(noStep.body.error.details.fields, ['topic']);
    await request(app).put('/api/admin/content/frontend/questions/fe31').set(admin).send({ ...question, answer: 'b', topic: null }).expect(200);
    assert.equal(fe31().answer, 'b');
    assert.equal(fe31().topic, null);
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

    // Each difficulty keeps the five questions a test needs, and each level a task, also when one is moved.
    const { levelTest, tasks } = content.getTrackContent('frontend');
    const easy = levelTest.filter((q) => q.difficulty === 'easy');
    const moveQuestion = (q) => request(app).put(`/api/admin/content/frontend/questions/${q.id}`).set(admin).send({ ...q, difficulty: 'hard' });
    for (const q of easy.slice(0, 5)) await moveQuestion(q).expect(200);
    assert.equal((await moveQuestion(easy[5]).expect(409)).body.error.code, 'BANK_TOO_SMALL');
    const [first, last] = tasks.filter((t) => t.level === 'beginner');
    const moveTask = (t) => request(app).put(`/api/admin/content/frontend/tasks/${t.id}`).set(admin).send({ ...t, level: 'advanced' });
    await moveTask(first).expect(200);
    assert.equal((await moveTask(last).expect(409)).body.error.code, 'LEVEL_NEEDS_TASK');

    // Plan steps (with their lessons and check question) and resources.
    const { difficulty: _d, topic: _t, ...check } = question;
    const step = {
      hours: 5,
      title: { ar: 'HTML أولًا', en: 'HTML first' },
      details: { ar: 'العناوين والقوائم.', en: 'Headings and lists.' },
      lessons: [{ title: 'MDN: HTML', url: 'https://developer.mozilla.org/en-US/docs/Web/HTML', lang: 'en', type: 'docs' }],
      check,
    };
    const saveStep = (body) => request(app).put('/api/admin/content/frontend/plans/beginner/steps/s1').set(admin).send(body);
    const badStep = await saveStep({ ...step, hours: -1, lessons: [{ ...step.lessons[0], url: 'mdn' }], check: { ...check, answer: 'z' } }).expect(400);
    assert.deepEqual(badStep.body.error.details.fields, ['hours', 'lessons.0.url', 'check.answer']);
    await saveStep(step).expect(200);
    const firstStep = () => content.getTrackContent('frontend').plans.beginner.steps[0];
    assert.equal(firstStep().title.en, 'HTML first');
    assert.equal(firstStep().hours, 5);
    assert.deepEqual(firstStep().lessons, step.lessons);
    assert.equal(firstStep().check.answer, 'a');
    await saveStep({ ...step, lessons: [], check: null }).expect(200);
    assert.deepEqual([firstStep().lessons, firstStep().check], [[], null], 'a step can go without them');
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

  test('the server goes on when the database closes its connections', async (t) => {
    const warn = t.mock.method(console, 'warn', () => {});
    const closeOthers = () =>
      query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()');
    const pause = () => new Promise((done) => setTimeout(done, 100));

    // Connections waiting for the next request.
    await Promise.all([1, 2, 3].map(() => query('SELECT pg_sleep(0.05)')));
    await closeOthers();
    await pause();
    assert.ok(warn.mock.callCount() >= 2, 'the closed connections are noted in the log');
    const health = await request(app).get('/api/health').expect(200);
    assert.equal(health.body.db, 'connected');

    // One in the middle of a transaction: nothing of it is saved.
    await assert.rejects(
      transaction(async (db) => {
        await db.query("INSERT INTO users (name, email, password_hash) VALUES ('X', 'lost@example.com', 'h')");
        await closeOthers();
        await pause();
        await db.query('SELECT 1');
      })
    );
    const { rows } = await query("SELECT 1 FROM users WHERE email = 'lost@example.com'");
    assert.equal(rows.length, 0);
    await transaction((db) => db.query('SELECT 1')); // the next one works

    // A connection is watched from the moment it is handed over, before its first query.
    const client = await getPool().connect();
    assert.ok(client.listenerCount('error') > 0);
    client.release();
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
