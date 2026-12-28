// The supervisor's oversight and the bell, against a PostgreSQL test database
// (same rule as api.test.js): wrong questions, reported content, notifications
// and the limits on uploaded files.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';

const TEST_DB = process.env.DATABASE_URL_TEST;
process.env.JWT_SECRET ||= 'test-secret';
process.env.AUTH_RATE_LIMIT ||= '1000';
if (TEST_DB) process.env.DATABASE_URL = TEST_DB;

const { createApp } = await import('../src/app.js');
const { query, closePool } = await import('../src/db/pool.js');
const { prepareDatabase } = await import('../src/db/setup.js');
const { setAi } = await import('../src/services/ai.js');
const { UPLOAD_LIMITS } = await import('../src/db/community.js');
const content = await import('../src/content/index.js');

const app = createApp();
setAi(null);

describe('oversight', { skip: !TEST_DB && 'set DATABASE_URL_TEST to run' }, () => {
  const tokens = {};
  const as = (who) => ({ Authorization: `Bearer ${tokens[who]}` });
  const get = (who, url) => request(app).get(url).set(as(who));
  const send = (who, method, url, body) => request(app)[method](url).set(as(who)).send(body);
  const bell = async (who) => (await get(who, '/api/notifications').expect(200)).body;
  const read = async (who, upTo) =>
    (await send(who, 'post', '/api/notifications/read', { upTo: upTo ?? (await bell(who)).items[0].id }).expect(200)).body.unread;

  before(async () => {
    assert.match(new URL(TEST_DB).pathname, /test/);
    await query('DROP SCHEMA IF EXISTS public CASCADE');
    await query('CREATE SCHEMA public');
    await prepareDatabase({ log: { error: (m) => assert.fail(m) } });
    for (const who of ['sara', 'omar', 'mona']) {
      const res = await request(app).post('/api/auth/register').send({ name: who, email: `${who}@example.com`, password: 'secret123' }).expect(201);
      tokens[who] = res.body.token;
    }
    await query("INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@example.com', $1, 'admin')", [
      await bcrypt.hash('admin12345', 10),
    ]);
    tokens.admin = (await request(app).post('/api/auth/login').send({ email: 'admin@example.com', password: 'admin12345' }).expect(200)).body.token;
  });

  after(async () => {
    await closePool();
  });

  test('an accepted report takes a wrong question out of the score', async () => {
    const test1 = (await get('sara', '/api/tracks/frontend/level-test').expect(200)).body;
    const bank = content.getTrackContent('frontend').levelTest;
    const answerOf = (id) => bank.find((b) => b.id === id).answer;
    const hard = test1.questions.filter((q) => q.difficulty === 'hard');
    const easy = test1.questions.find((q) => q.difficulty === 'easy');
    // Two hard questions wrong: 24 of 30 points is 80%; one more easy one wrong makes 77%, intermediate.
    const wrong = new Set([hard[0].id, hard[1].id, easy.id]);
    const answers = Object.fromEntries(
      test1.questions.map((q) => [q.id, wrong.has(q.id) ? q.options.find((o) => o.id !== answerOf(q.id)).id : answerOf(q.id)])
    );
    const { result } = (await send('sara', 'post', '/api/tracks/frontend/level-test/submit', { answers, source: 'bank' }).expect(201)).body;
    assert.deepEqual([result.percent, result.level], [77, 'intermediate']);

    // The answers can be opened again later, with the explanations.
    const later = (await get('sara', '/api/me/level-results/frontend/review').expect(200)).body;
    assert.equal(later.review.length, 15);
    assert.equal(later.review.filter((r) => !r.isCorrect).length, 3);
    assert.equal(later.review[0].options.length, 4);
    assert.ok(later.review[0].explain.ar);

    const report = { resultId: result.id, questionId: hard[0].id, note: 'Two options are right' };
    await send('omar', 'post', '/api/me/question-reports', report).expect(404); // not their attempt
    await send('sara', 'post', '/api/me/question-reports', { ...report, questionId: 'zz1' }).expect(404);
    await send('sara', 'post', '/api/me/question-reports', report).expect(201);
    assert.equal((await send('sara', 'post', '/api/me/question-reports', report).expect(409)).body.error.code, 'ALREADY_REPORTED');
    const right = test1.questions.find((q) => !wrong.has(q.id));
    await send('sara', 'post', '/api/me/question-reports', { resultId: result.id, questionId: right.id }).expect(201);

    await get('sara', '/api/admin/question-reports').expect(403);
    const list = (await get('admin', '/api/admin/question-reports').expect(200)).body;
    assert.equal(list.total, 2);
    const mine = list.reports.find((r) => r.question.id === hard[0].id);
    assert.deepEqual([mine.student, mine.source, mine.chosen, mine.question.answer], ['sara', 'bank', answers[hard[0].id], answerOf(hard[0].id)]);
    assert.equal((await get('admin', '/api/admin/open-reports').expect(200)).body.questions, 2);

    // 23 of 27 points is 85%: the level goes up, and the question stops counting.
    const decided = (await send('admin', 'patch', `/api/admin/question-reports/${mine.id}`, { accepted: true, reply: 'You are right' }).expect(200)).body;
    assert.deepEqual(decided.report.change, { before: { percent: 77, level: 'intermediate' }, after: { percent: 85, level: 'advanced' } });
    await send('admin', 'patch', `/api/admin/question-reports/${mine.id}`, { accepted: false }).expect(409);
    const now = (await get('sara', '/api/me/level-results/frontend/review').expect(200)).body;
    assert.deepEqual([now.result.percent, now.result.level, now.result.total], [85, 'advanced', 14]);
    assert.deepEqual(now.result.byDifficulty.hard, { correct: 3, total: 4 });
    assert.equal(now.review.find((r) => r.id === hard[0].id).voided, true);
    assert.deepEqual(now.reports[hard[0].id], { status: 'accepted', reply: 'You are right' });

    // Accepting a report about an answer that was right never lowers the score.
    const other = list.reports.find((r) => r.question.id === right.id);
    assert.equal((await send('admin', 'patch', `/api/admin/question-reports/${other.id}`, { accepted: true }).expect(200)).body.report.change, null);
    assert.equal((await get('sara', '/api/me/level-results/frontend/review')).body.result.percent, 85);

    const { unread, items } = await bell('sara');
    assert.equal(unread, 2);
    assert.deepEqual(items.map((n) => n.kind), ['report_accepted', 'report_accepted']);
    assert.equal(items[1].track, 'frontend');
    assert.equal(items[1].attempt, result.id);
    assert.ok(items[1].about.ar);

    // The bank's answer to a question is corrected later: the review says so.
    const other3 = later.review.find((r) => r.id === easy.id);
    assert.equal(other3.changed, false);
    await query('UPDATE level_questions SET correct_option = $2 WHERE id = $1', [easy.id, answers[easy.id]]);
    const corrected = (await get('sara', '/api/me/level-results/frontend/review')).body.review.find((r) => r.id === easy.id);
    assert.deepEqual([corrected.isCorrect, corrected.changed, corrected.correct], [false, true, answers[easy.id]]);
    await query('UPDATE level_questions SET correct_option = $2 WHERE id = $1', [easy.id, answerOf(easy.id)]);

    // After another attempt, the reply is still found on the attempt it was about.
    await query("UPDATE level_results SET created_at = now() - interval '30 days' WHERE id = $1", [result.id]);
    const test2 = (await get('sara', '/api/tracks/frontend/level-test').expect(200)).body;
    const again = Object.fromEntries(test2.questions.map((q) => [q.id, answerOf(q.id)]));
    await send('sara', 'post', '/api/tracks/frontend/level-test/submit', { answers: again, source: 'bank' }).expect(201);
    const review = async (who, attempt = '') => (await get(who, `/api/me/level-results/frontend/review${attempt}`).expect(200)).body;
    assert.deepEqual([(await review('sara')).result.percent, (await review('sara')).latest], [100, true]);
    const earlier = await review('sara', `?attempt=${result.id}`);
    assert.deepEqual([earlier.result.id, earlier.latest, earlier.reports[hard[0].id].reply], [result.id, false, 'You are right']);
    assert.equal((await review('omar', `?attempt=${result.id}`)).result, null, 'not someone else’s');
  });

  let postId;
  let commentId;

  test('the bell tells people what concerns them, and only that', async () => {
    postId = (await send('sara', 'post', '/api/community/posts', { kind: 'question', title: 'How do I center a div?' }).expect(201)).body.post.id;
    assert.equal(await read('sara'), 0);

    const like = (liked) => send('omar', 'put', `/api/community/posts/${postId}/like`, { liked }).expect(200);
    await like(true);
    await like(false);
    await like(true);
    await send('sara', 'put', `/api/community/posts/${postId}/like`, { liked: true }).expect(200); // her own like
    const comment = (who, body, parentId) => send(who, 'post', `/api/community/posts/${postId}/comments`, { body, parentId }).expect(201);
    commentId = (await comment('omar', 'Use place-items: center')).body.comment.id;
    await comment('sara', 'Thanks!', commentId);
    await comment('mona', 'Worked for me too', commentId);
    await send('sara', 'put', `/api/community/posts/${postId}/answer`, { commentId }).expect(200);

    assert.deepEqual((await bell('sara')).items.filter((n) => !n.read).map((n) => [n.kind, n.actor.name]), [
      ['comment', 'mona'],
      ['comment', 'omar'],
      ['like', 'omar'],
    ]);
    const omar = await bell('omar');
    assert.deepEqual(omar.items.map((n) => [n.kind, n.actor.name]), [['answer', 'sara'], ['reply', 'mona'], ['reply', 'sara']]);
    assert.equal(omar.items[0].about, 'How do I center a div?');
    assert.equal(omar.items[0].commentId, commentId);
    assert.equal((await bell('mona')).items.length, 0);

    // Only what the bell showed is marked as read; what came after it stays new.
    assert.equal(await read('omar', omar.items[1].id), 1);
    assert.deepEqual((await bell('omar')).items.map((n) => n.read), [false, true, true]);
    assert.equal(await read('omar'), 0);
    assert.equal((await bell('omar')).unread, 0);
    await send('omar', 'post', '/api/notifications/read', {}).expect(400);
    await request(app).get('/api/notifications').expect(401);

    // A reviewed task rings too.
    const task = content.getTrackContent('frontend').tasks[0];
    const sub = (await send('omar', 'post', `/api/tasks/${task.id}/submissions`, { link: 'https://example.com' }).expect(201)).body.submission;
    await send('admin', 'patch', `/api/admin/submissions/${sub.id}`, { status: 'approved', feedback: 'Great' }).expect(200);
    const [newest] = (await bell('omar')).items;
    assert.deepEqual([newest.kind, newest.status, newest.about.en], ['task_review', 'approved', task.title.en]);
  });

  test('members report content; the supervisor keeps or removes it', async () => {
    const report = (who, url, body = { reason: 'spam' }) => send(who, 'post', url, body);
    assert.equal((await report('sara', `/api/community/posts/${postId}/report`).expect(400)).body.error.code, 'OWN_CONTENT');
    await report('omar', `/api/community/posts/${postId}/report`, { reason: 'because' }).expect(400);
    await report('omar', `/api/community/posts/${postId}/report`).expect(201);
    await report('omar', `/api/community/posts/${postId}/report`).expect(201); // twice is one report
    await report('mona', `/api/community/posts/${postId}/report`, { reason: 'other', note: 'Not about tech' }).expect(201);
    await report('mona', `/api/community/comments/${commentId}/report`, { reason: 'rude' }).expect(201);

    const list = (await get('admin', '/api/admin/content-reports').expect(200)).body;
    assert.equal(list.total, 2);
    assert.deepEqual([list.items[0].commentId, list.items[0].count, list.items[0].author], [null, 2, 'sara']);
    assert.deepEqual(list.items[0].reports.map((r) => r.reason), ['spam', 'other']);
    assert.equal(list.items[1].body, 'Use place-items: center');

    await send('admin', 'post', '/api/admin/content-reports/keep', { postId, commentId: null }).expect(200);
    assert.equal((await get('admin', '/api/admin/content-reports')).body.total, 1, 'the comment is still waiting');
    // The post can change after that, so a new report from the same person reaches the supervisor.
    await report('omar', `/api/community/posts/${postId}/report`, { reason: 'rude', note: 'It was edited' }).expect(201);
    const back = (await get('admin', '/api/admin/content-reports')).body.items.find((x) => !x.commentId);
    assert.deepEqual(back.reports, [{ reason: 'rude', note: 'It was edited' }]);
    await send('admin', 'post', '/api/admin/content-reports/keep', { postId, commentId: null }).expect(200);
    await send('admin', 'delete', `/api/community/comments/${commentId}`).expect(204);
    assert.equal((await get('admin', '/api/admin/content-reports')).body.total, 0);
    const [told] = (await bell('omar')).items;
    assert.deepEqual([told.kind, told.about], ['comment_removed', 'How do I center a div?']);
    await send('admin', 'delete', `/api/community/posts/${postId}`).expect(204);
    const [post] = (await bell('sara')).items;
    assert.deepEqual([post.kind, post.about, post.postId], ['post_removed', 'How do I center a div?', null]);
  });

  test('the supervisor hears about a task that waits, once, until it is reviewed', async () => {
    const task = content.getTrackContent('frontend').tasks[0];
    const sent = async () => (await bell('admin')).items.filter((n) => n.kind === 'task_submitted');
    const submit = (link) => send('mona', 'post', `/api/tasks/${task.id}/submissions`, { link }).expect(201);
    const { id } = (await submit('https://github.com/mona/one')).body.submission;
    const [first] = await sent();
    assert.deepEqual([first.actor.name, first.about, first.taskId, first.read], ['mona', task.title, task.id, false]);

    // Sent again before anybody read about the first one: still one notification.
    await submit('https://github.com/mona/two');
    assert.equal((await sent()).length, 1);
    assert.equal((await bell('mona')).items.some((n) => n.kind === 'task_submitted'), false, 'the student is not told');

    // A reviewed task leaves the bell, and the student is told.
    await send('admin', 'patch', `/api/admin/submissions/${id}`, { status: 'needs_revision', feedback: 'Add a link' }).expect(200);
    assert.equal((await sent()).length, 0);
    assert.equal((await bell('mona')).items[0].kind, 'task_review');

    // One that was read stays as history, and the new version is news again.
    await submit('https://github.com/mona/three');
    await read('admin');
    await submit('https://github.com/mona/four');
    assert.deepEqual((await sent()).map((n) => n.read), [false, true]);
  });

  test('the tasks say whether the AI reads the code', async () => {
    assert.equal((await get('mona', '/api/tracks/frontend/tasks').expect(200)).body.ai, false);
    setAi({});
    assert.equal((await get('mona', '/api/tracks/frontend/tasks').expect(200)).body.ai, true);
    setAi(null);
  });

  test('the supervisor opens a level test again before the 7 days are over, for one attempt', async () => {
    const { id } = (await get('omar', '/api/auth/me').expect(200)).body.user;
    const open = `/api/admin/students/${id}/level-tests/data/reopen`;
    const bank = content.getTrackContent('data').levelTest;
    const take = async () => {
      const { questions } = (await get('omar', '/api/tracks/data/level-test').expect(200)).body;
      const answers = Object.fromEntries(questions.map((q) => [q.id, bank.find((b) => b.id === q.id).answer]));
      const { result } = (await send('omar', 'post', '/api/tracks/data/level-test/submit', { answers, source: 'bank' }).expect(201)).body;
      return { ids: questions.map((q) => q.id).sort(), result };
    };
    assert.equal((await send('admin', 'post', open).expect(404)).body.error.code, 'NO_ATTEMPT');
    const one = await take();
    await get('omar', '/api/tracks/data/level-test').expect(429);

    await send('omar', 'post', open).expect(403);
    await send('admin', 'post', `/api/admin/students/${id}/level-tests/nothing/reopen`).expect(404);
    await send('admin', 'post', '/api/admin/students/999999/level-tests/data/reopen').expect(404);
    const seen = async () => (await get('admin', `/api/admin/students/${id}`).expect(200)).body.levelResults[0].retakeAt;
    assert.ok(new Date(await seen()) > new Date());
    for (let i = 0; i < 2; i += 1) assert.deepEqual((await send('admin', 'post', open).expect(200)).body, { open: true });
    assert.equal(await seen(), null, 'nothing to wait for');
    const told = (await bell('omar')).items.filter((n) => n.kind === 'test_open');
    assert.deepEqual(told.map((n) => [n.track, n.about]), [['data', content.getTrack('data').short]], 'told once');

    // The next attempt has other questions, and after it the usual wait is back.
    const two = await take();
    assert.notDeepEqual(two.ids, one.ids);
    assert.ok(new Date(two.result.retakeAt) - Date.now() > 6 * 24 * 60 * 60 * 1000);
    await get('omar', '/api/tracks/data/level-test').expect(429);
  });

  test('nobody can fill the database with files', async () => {
    const limits = { ...UPLOAD_LIMITS };
    const upload = (who, kb) =>
      request(app)
        .post('/api/community/uploads?name=a.zip')
        .set(as(who))
        .set('Content-Type', 'application/octet-stream')
        .send(Buffer.alloc(kb * 1024, 1));
    assert.ok(limits.perPerson >= 6 * 5 * 1024 * 1024, 'one full post always fits');
    Object.assign(UPLOAD_LIMITS, { perPerson: 300 * 1024, site: 500 * 1024 });
    const first = (await upload('sara', 150).expect(201)).body.attachment;
    await send('sara', 'post', '/api/community/posts', { kind: 'post', title: 'My files', attachments: [first.id] }).expect(201);
    await upload('sara', 100).expect(201);
    assert.equal((await upload('sara', 100).expect(413)).body.error.code, 'UPLOADS_FULL'); // 250 KB used, 300 KB allowed
    // The files of a post she started and left an hour ago make room for a new one.
    await query("UPDATE attachments SET created_at = now() - interval '2 hours' WHERE post_id IS NULL");
    await upload('sara', 100).expect(201);
    await upload('omar', 200).expect(201);
    assert.equal((await upload('mona', 100).expect(507)).body.error.code, 'STORAGE_FULL', 'the whole site has a limit too');
    // An upload nobody published is gone after a day, and makes room.
    await query("UPDATE attachments SET created_at = now() - interval '2 days' WHERE post_id IS NULL");
    await upload('mona', 100).expect(201);
    Object.assign(UPLOAD_LIMITS, limits);
  });
});
