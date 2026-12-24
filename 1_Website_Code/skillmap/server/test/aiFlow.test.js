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
const { prepareDatabase, seed } = await import('../src/db/setup.js');
const { readContentFiles } = await import('../src/content/files.js');
const { AI_LIMITS, setAi } = await import('../src/services/ai.js');
const { EXPLAIN_SCHEMA, MARKS_SCHEMA, QUESTIONS_SCHEMA, REVIEW_SCHEMA } = await import('../src/ai/prompts.js');
const content = await import('../src/content/index.js');
const { readCodeFiles } = await import('../src/services/codeFiles.js');
const { setRepositoryReader } = await import('../src/services/codeReview.js');

const app = createApp();
const right = (q) => q.options.find((o) => o.text.en.startsWith('x')).id;
const wrong = (q) => q.options.find((o) => o.text.en.startsWith('w')).id;

// The topic (a step number in the track's three plans) of each difficulty's questions.
const TOPICS = { easy: 2, medium: 6, hard: 7 };

// A stand-in for the model. It writes numbered questions whose right answer
// is always the "x" option, reviews code with a set score, asks about the
// first three lines of a file and marks the answers clear, partly and clear,
// and chats in two pieces. Every request is recorded.
function fakeAi() {
  let n = 0;
  const fake = {
    model: 'fake-model',
    calls: { json: [], chat: [] },
    failQuestions: false,
    async json(req) {
      fake.calls.json.push(req);
      if (req.schema === REVIEW_SCHEMA) {
        await fake.hold?.(req);
        return {
          score: 82,
          summary: 'Good structure.',
          notes: [{ kind: 'fix', file: 'index.html', line: 2, text: 'Add alt text', fix: '<img alt="logo">' }],
        };
      }
      if (req.schema === EXPLAIN_SCHEMA) {
        await fake.hold?.(req);
        if (fake.failExplain) throw Object.assign(new Error('model unavailable'), { code: 'AI_ERROR' });
        const file = /<file name="([^"]+)">/.exec(req.prompt)[1];
        return {
          questions: [1, 2, 3].map((line) => ({ file, first_line: line, last_line: line, question: `Why line ${line}?`, expected: `secret ${line}` })),
        };
      }
      if (req.schema === MARKS_SCHEMA) {
        return {
          answers: ['clear', 'partly', 'clear'].map((result, i) => ({ result, comment: `Comment ${i + 1}` })),
          summary: 'You know the structure; go over the loop.',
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
            topic: TOPICS[difficulty],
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
    const answers = Object.fromEntries(first.body.questions.map((q, i) => [q.id, i < 10 ? right(q) : wrong(q)]));
    await request(app).post('/api/tracks/frontend/level-test/submit').set(auth()).send({ answers, source: 'bank' }).expect(400);
    const res = await request(app).post('/api/tracks/frontend/level-test/submit').set(auth()).send({ answers, source: 'ai' }).expect(201);
    assert.equal(res.body.result.source, 'ai');
    assert.equal(res.body.result.percent, 50, 'easy and medium right (15 of 30 points)');
    assert.equal(res.body.result.level, 'intermediate');
    assert.deepEqual(res.body.result.byDifficulty, { easy: { correct: 5, total: 5 }, medium: { correct: 5, total: 5 }, hard: { correct: 0, total: 5 } });
    assert.equal(res.body.review.length, 15);
    const reviewed = res.body.review[0];
    assert.equal(reviewed.correct, right(first.body.questions.find((q) => q.id === reviewed.id)));

    // The answers are kept on the AI's questions, and the result reads them back.
    const stored = await query('SELECT count(*)::int AS n FROM ai_questions WHERE result_id = $1 AND is_correct', [res.body.result.id]);
    assert.equal(stored.rows[0].n, 10);
    const progress = await request(app).get('/api/me/progress').set(auth()).expect(200);
    assert.deepEqual(progress.body.levelResults.frontend.byDifficulty.hard, { correct: 0, total: 5 });

    // All five hard questions were about step 3 of the intermediate plan: it comes first.
    const plan = await request(app).get('/api/me/plan').set(auth()).expect(200);
    assert.deepEqual(plan.body.plan.steps.map((s) => s.id), ['s3', 's1', 's2', 's4']);
    assert.deepEqual(plan.body.plan.steps[0].test, { wrong: 5, total: 5 });
    assert.deepEqual(plan.body.plan.steps[2].test, { wrong: 0, total: 5 });
    assert.deepEqual(plan.body.review, []);

    // A week later the next attempt is a new test that avoids the old questions.
    await query("UPDATE level_results SET created_at = now() - interval '8 days'");
    const second = await request(app).get('/api/tracks/frontend/level-test').set(auth()).expect(200);
    assert.equal(second.body.source, 'ai');
    const firstIds = new Set(first.body.questions.map((q) => q.id));
    assert.ok(second.body.questions.every((q) => !firstIds.has(q.id)));
    assert.match(ai.calls.json.at(-1).prompt, /do not repeat or rephrase them/);
    assert.match(ai.calls.json.at(-1).prompt, /AI \w+ question 1\?/);
  });

  test('a step that leaves the content takes its topic off the AI questions, which stay', async () => {
    const files = readContentFiles();
    const { frontend } = files.byTrack;
    frontend.plans.intermediate.steps = frontend.plans.intermediate.steps.filter((s) => s.id !== 's3');
    await assert.rejects(seed(files), /its topic is not a step/, 'a bank question still points to it');
    for (const q of frontend.levelTest) if (q.topic?.level === 'intermediate' && q.topic.step === 's3') q.topic = null;

    const count = async (where) => (await query(`SELECT count(*)::int AS n FROM ai_questions WHERE ${where}`)).rows[0].n;
    const before = await count('TRUE');
    assert.ok((await count("topic_level = 'intermediate' AND topic_step = 's3'")) > 0);
    await seed(files);
    assert.equal(await count('topic_step IS NULL'), before / 3, 'only the hard questions lost their topic');
    assert.equal(await count('TRUE'), before);
    await seed(); // the files' content again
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
    assert.match(system[1].text, /- lesson: .+ <https:\/\//);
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
    const many = await request(app)
      .post(url)
      .set(auth())
      .send({ files: Array.from({ length: 9 }, (_, i) => ({ name: `${i}.js`, content: 'a' })) })
      .expect(400);
    assert.equal(many.body.error.code, 'CODE_TOO_MANY');
    // Two files with one name (from two folders) stay two files.
    const same = ['a', 'b', 'c'].map((content) => ({ name: 'app.test.js', content }));
    assert.deepEqual(readCodeFiles(same).map((f) => f.name), ['app.test.js', 'app.test-2.js', 'app.test-3.js']);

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

    // Changing only the link or the notes keeps the code and its review...
    const kept = await request(app).post(url).set(auth()).send({ link: 'https://omar.example.com', notes: 'New link' }).expect(201);
    assert.equal(kept.body.submission.files.length, 2);
    assert.equal(kept.body.submission.review.score, 82);
    assert.equal(kept.body.submission.status, 'pending');
    await request(app).post(url).set(auth()).send({ notes: 'the files are enough' }).expect(201);
    // ...new files replace both...
    const replaced = await request(app).post(url).set(auth()).send({ files: [files[1]] }).expect(201);
    assert.deepEqual(replaced.body.submission.files.map((f) => f.name), ['style.css']);
    assert.equal(replaced.body.submission.review, null);
    // ...and an empty list removes the code, so a link is needed again.
    await request(app).post(url).set(auth()).send({ files: [] }).expect(400);
    const again = await request(app).post(url).set(auth()).send({ link: 'https://www.figma.com/file/x', files: [] }).expect(201);
    assert.equal(again.body.submission.review, null);
    assert.deepEqual(again.body.submission.files, []);
    const noCode = await request(app).post(`/api/submissions/${sub.id}/ai-review`).set(auth()).expect(400);
    assert.equal(noCode.body.error.code, 'NO_CODE');

    const stats = await request(app).get('/api/admin/stats').set('Authorization', `Bearer ${adminToken}`).expect(200);
    assert.equal(stats.body.ai.enabled, true);
    assert.equal(stats.body.ai.aiTests, 1);
    assert.equal(stats.body.ai.chatsToday, 2);
  });

  test('new code sent during a review gets its own review', async () => {
    const task = content.getTrackContent('frontend').tasks.find((t) => t.level === 'intermediate');
    const send = (code) => request(app).post(`/api/tasks/${task.id}/submissions`).set(auth()).send({ files: [{ name: 'app.js', content: code }] });
    const sub = (await send('old();').expect(201)).body.submission;
    const review = () => request(app).post(`/api/submissions/${sub.id}/ai-review`).set(auth()).send({ lang: 'en' });

    // The review of the old code is still being written when the new code arrives.
    let finishOld;
    const oldStarted = new Promise((started) => {
      ai.hold = (req) => req.prompt.includes('old();') && new Promise((done) => ((finishOld = done), started()));
    });
    const old = review().then((res) => res);
    await oldStarted;
    await send('fixed();').expect(201);
    const fresh = await review().expect(200);
    assert.match(ai.calls.json.at(-1).prompt, /fixed\(\);/);
    assert.equal(fresh.body.review.score, 82);
    finishOld();
    assert.equal((await old).body.error.code, 'SUBMISSION_CHANGED');
    ai.hold = null;
    const kept = (await request(app).get('/api/tracks/frontend/tasks').set(auth()).expect(200)).body.tasks.find((t) => t.id === task.id);
    assert.equal(kept.submission.review.score, 82);

    // A database from before `code_source` existed: files mean the code was uploaded.
    await query('UPDATE submissions SET code_source = NULL WHERE id = $1', [sub.id]);
    await prepareDatabase({ log: { error: (m) => assert.fail(m) } });
    const { rows } = await query('SELECT code_source FROM submissions WHERE id = $1', [sub.id]);
    assert.equal(rows[0].code_source, 'upload');
  });

  test('a GitHub link is read and reviewed, again after each submission', async () => {
    const task = content.getTrackContent('frontend').tasks.find((t) => t.level === 'beginner');
    const url = `/api/tasks/${task.id}/submissions`;
    const asked = [];
    let code = 'console.log(1);';
    setRepositoryReader(async (link) => {
      asked.push(link);
      return [{ name: 'src/app.js', content: code }];
    });
    const link = 'https://github.com/omar/landing';
    const sent = await request(app).post(url).set(auth()).send({ link }).expect(201);
    assert.deepEqual(sent.body.submission.files, [], 'nothing is read until a review is asked for');
    const review = `/api/submissions/${sent.body.submission.id}/ai-review`;
    // Two clicks at once make one request.
    const calls = ai.calls.json.length;
    const [a, b] = await Promise.all([request(app).post(review).set(auth()), request(app).post(review).set(auth())]);
    assert.deepEqual([a.status, b.status], [200, 200]);
    assert.equal(ai.calls.json.length, calls + 1);
    assert.deepEqual(asked, [link]);
    assert.equal(a.body.submission.codeSource, 'github');
    assert.deepEqual(a.body.submission.files.map((f) => f.name), ['src/app.js']);
    assert.match(ai.calls.json.at(-1).prompt, /GitHub repository/);

    // The repository moves on, so sending the same link again reads it again.
    code = 'console.log(2);';
    const again = await request(app).post(url).set(auth()).send({ link }).expect(201);
    assert.equal(again.body.submission.review, null);
    await request(app).post(review).set(auth()).expect(200);
    assert.equal(asked.length, 2);
    assert.match(ai.calls.json.at(-1).prompt, /console\.log\(2\)/);
  });

  test('"explain your code": three questions about the files, marked once', async () => {
    const task = content.getTrackContent('frontend').tasks.filter((t) => t.level === 'beginner')[1];
    const url = `/api/tasks/${task.id}/submissions`;
    const asAdmin = { Authorization: `Bearer ${adminToken}` };
    const linkOnly = await request(app).post(url).set(auth()).send({ link: 'https://www.figma.com/file/x' }).expect(201);
    const { id } = linkOnly.body.submission;
    assert.equal(linkOnly.body.submission.explanation, null);
    const ask = () => request(app).post(`/api/submissions/${id}/explain`).set(auth()).send({ lang: 'en' });
    const answer = (explanationId, answers) => request(app).post(`/api/submissions/${id}/explain/answers`).set(auth()).send({ explanationId, answers });
    assert.equal((await ask().expect(400)).body.error.code, 'NO_CODE');
    assert.equal((await answer(1, ['x', 'y', 'z']).expect(409)).body.error.code, 'EXPLAIN_CHANGED');

    await request(app).post(url).set(auth()).send({ files: [{ name: 'app.js', content: 'const a = 1;\nlet b = 2;\nb += a;\n' }] }).expect(201);
    // Two clicks at once make one request.
    const calls = ai.calls.json.length;
    const [first, second] = await Promise.all([ask(), ask()]);
    assert.deepEqual([first.status, second.status], [200, 200]);
    assert.equal(ai.calls.json.length, calls + 1);
    const { explanation } = first.body.submission;
    assert.deepEqual([explanation.attempt, explanation.score, explanation.answeredAt], [1, null, null]);
    assert.deepEqual(explanation.questions[1], { file: 'app.js', line: 2, code: 'let b = 2;', question: 'Why line 2?', answer: '', result: null, comment: '' });
    assert.ok(!JSON.stringify(first.body).includes('secret'), 'what a good answer says stays on the server');
    // The set waits for its answers: asking again doesn't bring easier questions.
    assert.equal((await ask().expect(200)).body.submission.explanation.id, explanation.id);
    assert.equal(ai.calls.json.length, calls + 1);

    assert.equal((await answer(explanation.id, [' ', '', null]).expect(400)).body.error.code, 'EXPLAIN_EMPTY');
    assert.equal((await answer(explanation.id + 1, ['a', 'b', 'c']).expect(409)).body.error.code, 'EXPLAIN_CHANGED');
    const marked = (await answer(explanation.id, ['It holds one. ', 'Not sure', '']).expect(200)).body.submission.explanation;
    assert.match(ai.calls.json.at(-1).prompt, /secret 2/);
    assert.equal(marked.score, 50, 'the empty answer counts as missing');
    assert.deepEqual(marked.questions.map((q) => [q.answer, q.result, q.comment]), [
      ['It holds one.', 'clear', 'Comment 1'],
      ['Not sure', 'partly', 'Comment 2'],
      ['', 'missing', 'Comment 3'],
    ]);
    assert.ok(marked.answeredAt >= marked.askedAt);
    await answer(explanation.id, ['a', 'b', 'c']).expect(409);

    // The supervisor reads the answers next to the task, and the numbers count them.
    const list = await request(app).get('/api/admin/submissions?track=frontend').set(asAdmin).expect(200);
    const seen = list.body.submissions.find((s) => s.id === id).explanation;
    assert.deepEqual([seen.score, seen.questions[1].answer], [50, 'Not sure']);
    assert.ok(!JSON.stringify(list.body).includes('secret'));
    const stats = await request(app).get('/api/admin/stats').set(asAdmin).expect(200);
    assert.deepEqual([stats.body.ai.explanations, stats.body.ai.averageUnderstanding], [1, 50]);

    // A new set takes the place of the marked one, within the day's limit.
    const limit = AI_LIMITS.explain;
    AI_LIMITS.explain = 2;
    ai.failExplain = true;
    assert.equal((await ask().expect(502)).body.error.code, 'AI_ERROR');
    ai.failExplain = false;
    const next = (await ask().expect(200)).body.submission.explanation;
    assert.deepEqual([next.attempt, next.score, next.questions[0].answer], [2, null, '']);
    await answer(next.id, ['a', 'b', 'c']).expect(200);
    assert.equal((await ask().expect(429)).body.error.code, 'AI_LIMIT');
    AI_LIMITS.explain = limit;

    // Only their own code...
    const other = await request(app).post('/api/auth/register').send({ name: 'Sara', email: 'sara@example.com', password: 'secret123' }).expect(201);
    await request(app).post(`/api/submissions/${id}/explain`).set({ Authorization: `Bearer ${other.body.token}` }).expect(404);
    // ...and only about the code as it is now: questions written meanwhile about the old code are dropped.
    let finish;
    const started = new Promise((resolve) => {
      ai.hold = () => new Promise((done) => ((finish = done), resolve()));
    });
    const late = ask().then((res) => res);
    await started;
    const replaced = await request(app).post(url).set(auth()).send({ files: [{ name: 'new.js', content: 'one();\ntwo();\nthree();\n' }] }).expect(201);
    assert.equal(replaced.body.submission.explanation, null);
    ai.hold = null;
    finish();
    assert.equal((await late).body.error.code, 'SUBMISSION_CHANGED');
    assert.equal((await ask().expect(200)).body.submission.explanation.questions[0].code, 'one();');

    setAi(null);
    assert.equal((await answer(id, ['a', 'b', 'c'])).status, 409);
    assert.equal((await request(app).post(url).set(auth()).send({ files: [{ name: 'a.js', content: 'x();' }] })).status, 201);
    assert.equal((await ask().expect(503)).body.error.code, 'AI_DISABLED');
    setAi(ai);
  });

  test('a database from before "explain your code" accepts its requests', async () => {
    await query(`ALTER TABLE ai_usage DROP CONSTRAINT ai_usage_kind_check;
                 DELETE FROM ai_usage WHERE kind = 'explain';
                 ALTER TABLE ai_usage ADD CONSTRAINT ai_usage_kind_check CHECK (kind IN ('chat', 'review', 'questions'));
                 ALTER TABLE ai_calls DROP CONSTRAINT ai_calls_kind_check,
                   ADD CONSTRAINT ai_calls_kind_check CHECK (kind IN ('chat', 'review', 'questions', 'check'));`);
    await prepareDatabase({ log: { error: (m) => assert.fail(m) } });
    await query("INSERT INTO ai_usage (user_id, kind, count) SELECT id, 'explain', 1 FROM users WHERE email = 'omar@example.com'");
    await query("INSERT INTO ai_calls (kind, model, ok, ms) VALUES ('explain', 'fake-model', TRUE, 10)");
    await assert.rejects(query("INSERT INTO ai_calls (kind, model, ok, ms) VALUES ('other', 'fake-model', TRUE, 10)"), /ai_calls_kind_check/);
  });

  test('the supervisor can check that the AI works', async () => {
    const check = () => request(app).post('/api/admin/ai-check').set('Authorization', `Bearer ${adminToken}`).send({ track: 'data' });
    await request(app).post('/api/admin/ai-check').set(auth()).expect(403);
    const good = await check().expect(200);
    assert.equal(good.body.ok, true);
    assert.equal(good.body.questions.length, 5);
    assert.equal(good.body.questions[0].answer, right(good.body.questions[0]));
    assert.equal((await query("SELECT count(*)::int AS n FROM ai_questions WHERE text_en LIKE '%medium%' AND track_id = 'data'")).rows[0].n, 0, 'not saved');

    const real = ai.json;
    ai.json = async () => {
      throw Object.assign(new Error('invalid x-api-key'), { status: 401 });
    };
    const bad = await check().expect(200);
    assert.deepEqual([bad.body.ok, bad.body.reason], [false, 'key']);
    ai.json = real;
  });
});
