// The AI features end to end, against a PostgreSQL test database (same rule
// as api.test.js), with a stand-in for the AI model so no request leaves the
// machine: AI-written level tests, the assistant chat and code reviews.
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
const { AI_LIMITS, setAi } = await import('../src/services/ai.js');
const { QUESTIONS_SCHEMA, REVIEW_SCHEMA } = await import('../src/ai/prompts.js');
const content = await import('../src/content/index.js');

const app = createApp();

// A stand-in for the model. It writes numbered questions whose right answer
// is always the second option, reviews code with a set score, and chats in
// two pieces. Every request is recorded.
function fakeAi() {
  let n = 0;
  const fake = {
    model: 'fake-model',
    calls: { json: [], chat: [] },
    failQuestions: false,
    async json(req) {
      fake.calls.json.push(req);
      if (req.schema === REVIEW_SCHEMA) {
        return {
          score: 82,
          summary: 'Good structure.',
          notes: [{ kind: 'fix', file: 'index.html', line: 2, text: 'Add alt text', fix: '<img alt="logo">' }],
        };
      }
      assert.equal(req.schema, QUESTIONS_SCHEMA);
      if (fake.failQuestions) throw Object.assign(new Error('model unavailable'), { code: 'AI_ERROR' });
      const difficulty = /Write 5 new (\w+) questions/.exec(req.prompt)[1];
      return {
        questions: Array.from({ length: 5 }, () => {
          n += 1;
          return {
            question_en: `AI ${difficulty} question ${n}?`,
            question_ar: `سؤال ${n}؟`,
            options: ['w', 'x', 'y', 'z'].map((o) => ({ en: `${o}${n}`, ar: `${o}${n}` })),
            correct: 1,
            explain_en: 'Because.',
            explain_ar: 'لأن.',
          };
        }),
      };
    },
    async chat(req) {
      fake.calls.chat.push(req);
      req.onText('Hello ');
      req.onText('Omar');
      return { text: 'Hello Omar' };
    },
  };
  return fake;
}

// Reads a server-sent-events body into its events.
const eventsOf = (text) =>
  text
    .split('\n\n')
    .filter((chunk) => chunk.startsWith('data: '))
    .map((chunk) => JSON.parse(chunk.slice(6)));

describe('AI features', { skip: !TEST_DB && 'set DATABASE_URL_TEST to run' }, () => {
  let ai;
  let token;
  let adminToken;
  const auth = () => ({ Authorization: `Bearer ${token}` });

  before(async () => {
    assert.match(new URL(TEST_DB).pathname, /test/);
    await query('DROP SCHEMA IF EXISTS public CASCADE');
    await query('CREATE SCHEMA public');
    await prepareDatabase({ log: { error: (m) => assert.fail(m) } });
    const reg = await request(app).post('/api/auth/register').send({ name: 'Omar', email: 'omar@example.com', password: 'secret123' }).expect(201);
    token = reg.body.token;
    await request(app).put('/api/me/track').set(auth()).send({ track: 'frontend' }).expect(200);
    await query("INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@example.com', $1, 'admin')", [
      await bcrypt.hash('admin12345', 10),
    ]);
    adminToken = (await request(app).post('/api/auth/login').send({ email: 'admin@example.com', password: 'admin12345' }).expect(200)).body.token;
  });

  after(async () => {
    setAi(null);
    await closePool();
  });

  test('without the AI, nothing changes: bank questions, no assistant', async () => {
    setAi(null);
    const test1 = await request(app).get('/api/tracks/frontend/level-test').set(auth()).expect(200);
    assert.equal(test1.body.source, 'bank');
    assert.ok(test1.body.questions.every((q) => /^fe\d+$/.test(q.id)));
    const status = await request(app).get('/api/ai/status').set(auth()).expect(200);
    assert.equal(status.body.enabled, false);
    const chat = await request(app).post('/api/ai/chat').set(auth()).send({ messages: [{ role: 'user', content: 'hi' }] }).expect(503);
    assert.equal(chat.body.error.code, 'AI_DISABLED');
  });

  test('every attempt gets a new test written by the AI', async () => {
    ai = fakeAi();
    setAi(ai);
    const prep = await request(app).post('/api/tracks/frontend/level-test/prepare').set(auth()).expect(202);
    assert.equal(prep.body.preparing, true);

    const first = await request(app).get('/api/tracks/frontend/level-test').set(auth()).expect(200);
    assert.equal(first.body.source, 'ai');
    assert.equal(first.body.questions.length, 15);
    assert.deepEqual(first.body.questions.map((q) => q.difficulty), [...Array(5).fill('easy'), ...Array(5).fill('medium'), ...Array(5).fill('hard')]);
    for (const q of first.body.questions) {
      assert.match(q.id, /^ai\d+$/);
      assert.equal(q.answer, undefined, 'the right answers stay on the server');
      assert.equal(q.options.length, 4);
    }
    assert.equal(ai.calls.json.length, 3, 'written once: the early request and the page shared the job');

    // A reload shows the same test without asking the AI again.
    const reload = await request(app).get('/api/tracks/frontend/level-test').set(auth()).expect(200);
    assert.deepEqual(reload.body.questions.map((q) => q.id), first.body.questions.map((q) => q.id));
    assert.equal(ai.calls.json.length, 3);

    // The page says which test it answered; answers to a bank test don't match.
    const answers = Object.fromEntries(first.body.questions.map((q, i) => [q.id, q.options.find((o) => o.id === (i < 10 ? 'b' : 'a')).id]));
    await request(app).post('/api/tracks/frontend/level-test/submit').set(auth()).send({ answers, source: 'bank' }).expect(400);
    const res = await request(app).post('/api/tracks/frontend/level-test/submit').set(auth()).send({ answers, source: 'ai' }).expect(201);
    assert.equal(res.body.result.source, 'ai');
    assert.equal(res.body.result.percent, 50, 'easy and medium right (15 of 30 points)');
    assert.equal(res.body.result.level, 'intermediate');
    assert.deepEqual(res.body.result.byDifficulty, { easy: { correct: 5, total: 5 }, medium: { correct: 5, total: 5 }, hard: { correct: 0, total: 5 } });
    assert.equal(res.body.review.length, 15);
    assert.equal(res.body.review[0].correct, 'b');

    // The answers are kept on the AI's questions, and the result reads them back.
    const stored = await query('SELECT count(*)::int AS n FROM ai_questions WHERE result_id = $1 AND is_correct', [res.body.result.id]);
    assert.equal(stored.rows[0].n, 10);
    const progress = await request(app).get('/api/me/progress').set(auth()).expect(200);
    assert.deepEqual(progress.body.levelResults.frontend.byDifficulty.hard, { correct: 0, total: 5 });

    // A week later the next attempt is a new test that avoids the old questions.
    await query("UPDATE level_results SET created_at = now() - interval '8 days'");
    const second = await request(app).get('/api/tracks/frontend/level-test').set(auth()).expect(200);
    assert.equal(second.body.source, 'ai');
    const firstIds = new Set(first.body.questions.map((q) => q.id));
    assert.ok(second.body.questions.every((q) => !firstIds.has(q.id)));
    assert.match(ai.calls.json.at(-1).prompt, /do not repeat or rephrase them/);
    assert.match(ai.calls.json.at(-1).prompt, /AI \w+ question 1\?/);
  });

  test('if the AI fails, the attempt uses the question bank', async () => {
    // A test that is no longer there can't be submitted.
    await query('DELETE FROM ai_questions WHERE result_id IS NULL');
    const gone = await request(app).post('/api/tracks/frontend/level-test/submit').set(auth()).send({ answers: {}, source: 'ai' }).expect(409);
    assert.equal(gone.body.error.code, 'TEST_CHANGED');

    ai.failQuestions = true;
    const res = await request(app).get('/api/tracks/frontend/level-test').set(auth()).expect(200);
    assert.equal(res.body.source, 'bank');
    const bank = content.getTrackContent('frontend').levelTest;
    const answers = Object.fromEntries(res.body.questions.map((q) => [q.id, bank.find((b) => b.id === q.id).answer]));
    const done = await request(app).post('/api/tracks/frontend/level-test/submit').set(auth()).send({ answers, source: 'bank' }).expect(201);
    assert.equal(done.body.result.source, 'bank');
    assert.equal(done.body.result.percent, 100);
    ai.failQuestions = false;
  });

  test('the assistant answers as a stream and knows the student', async () => {
    const res = await request(app)
      .post('/api/ai/chat')
      .set(auth())
      .send({ messages: [{ role: 'user', content: 'What should I learn next?' }], lang: 'en', page: '/plan' })
      .expect(200);
    assert.match(res.headers['content-type'], /text\/event-stream/);
    const events = eventsOf(res.text);
    assert.deepEqual(events.map((e) => e.type), ['start', 'text', 'text', 'done']);
    assert.equal(events.filter((e) => e.type === 'text').map((e) => e.text).join(''), 'Hello Omar');

    const { system, messages } = ai.calls.chat.at(-1);
    assert.match(system[1].text, /Name: Omar/);
    assert.match(system[1].text, /Track: Front-end/);
    assert.match(system[1].text, /Level: Advanced \(100%/);
    assert.match(system[1].text, /page: \/plan/);
    assert.deepEqual(messages, [{ role: 'user', content: 'What should I learn next?' }]);

    await request(app).post('/api/ai/chat').set(auth()).send({ messages: [{ role: 'assistant', content: 'hi' }] }).expect(400);

    // A daily limit keeps the costs predictable.
    const limit = AI_LIMITS.chat;
    AI_LIMITS.chat = 2;
    await request(app).post('/api/ai/chat').set(auth()).send({ messages: [{ role: 'user', content: 'again' }] }).expect(200);
    const over = await request(app).post('/api/ai/chat').set(auth()).send({ messages: [{ role: 'user', content: 'more' }] }).expect(429);
    assert.equal(over.body.error.code, 'AI_LIMIT');
    const status = await request(app).get('/api/ai/status').set(auth()).expect(200);
    assert.deepEqual(status.body, { enabled: true, chat: { used: 2, limit: 2 } });
    AI_LIMITS.chat = limit;
  });

  test('code sent with a task gets an AI review, once per version', async () => {
    const task = content.getTrackContent('frontend').tasks.find((t) => t.level === 'advanced');
    const url = `/api/tasks/${task.id}/submissions`;
    await request(app).post(url).set(auth()).send({ notes: 'no link, no code' }).expect(400);
    const bad = await request(app).post(url).set(auth()).send({ files: [{ name: 'app.exe', content: 'MZ' }] }).expect(400);
    assert.equal(bad.body.error.code, 'CODE_FILE');

    const files = [
      { name: 'index.html', content: '<!doctype html>\n<img src="logo.png">\n' },
      { name: 'style.css', content: 'body { margin: 0; }\n' },
    ];
    const sent = await request(app).post(url).set(auth()).send({ files, notes: 'My landing page' }).expect(201);
    const sub = sent.body.submission;
    assert.equal(sub.link, '');
    assert.deepEqual(sub.files, [
      { name: 'index.html', size: files[0].content.length },
      { name: 'style.css', size: files[1].content.length },
    ]);
    assert.equal(sub.review, null);

    const reviewed = await request(app).post(`/api/submissions/${sub.id}/ai-review`).set(auth()).send({ lang: 'en' }).expect(200);
    assert.equal(reviewed.body.review.score, 82);
    assert.equal(reviewed.body.review.verdict, 'pass');
    assert.equal(reviewed.body.review.notes[0].line, 2);
    assert.match(ai.calls.json.at(-1).prompt, /<file name="index.html">\n1 \| <!doctype html>/);
    const calls = ai.calls.json.length;
    await request(app).post(`/api/submissions/${sub.id}/ai-review`).set(auth()).expect(200);
    assert.equal(ai.calls.json.length, calls, 'the saved review is returned');

    // The supervisor sees the review and can open the files.
    const list = await request(app).get('/api/admin/submissions').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.equal(list.body.submissions[0].review.score, 82);
    const opened = await request(app).get(`/api/admin/submissions/${sub.id}/files`).set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.deepEqual(opened.body.files, files);
    await request(app).get(`/api/admin/submissions/${sub.id}/files`).set(auth()).expect(403);

    // Sending the task again starts over; a link-only submission has nothing to review.
    const again = await request(app).post(url).set(auth()).send({ link: 'https://github.com/omar/landing' }).expect(201);
    assert.equal(again.body.submission.review, null);
    assert.deepEqual(again.body.submission.files, []);
    const noCode = await request(app).post(`/api/submissions/${sub.id}/ai-review`).set(auth()).expect(400);
    assert.equal(noCode.body.error.code, 'NO_CODE');

    const stats = await request(app).get('/api/admin/stats').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.equal(stats.body.ai.enabled, true);
    assert.equal(stats.body.ai.aiTests, 1);
    assert.equal(stats.body.ai.chatsToday, 2);
  });
});
