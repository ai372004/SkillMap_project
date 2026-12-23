// The offline demo's community and AI routes answer like the real server.
// The AI is replaced by a stand-in, so nothing is sent to Anthropic.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const ai = vi.hoisted(() => {
  const state = { key: '', calls: [] };
  let n = 0;
  const fake = {
    model: 'fake-model',
    async json(req) {
      state.calls.push(req);
      if (req.kind === 'explain') {
        if (req.schema.properties.answers) {
          const results = ['clear', 'missing', 'partly'];
          return { answers: results.map((result) => ({ result, comment: 'Good try.' })), summary: 'Go over line 2.' };
        }
        const questions = [1, 2, 3].map((n) => ({
          file: 'index.html',
          first_line: n,
          last_line: n,
          question: `Why line ${n}?`,
          expected: `secret ${n}`,
        }));
        return { questions };
      }
      if (req.schema.properties.questions) {
        const difficulty = /Write 5 new (\w+) questions/.exec(req.prompt)[1];
        return {
          questions: Array.from({ length: 5 }, () => {
            n += 1;
            return {
              question_en: `${difficulty} question ${n}?`,
              question_ar: `سؤال ${n}؟`,
              options: ['a', 'b', 'c', 'd'].map((o) => ({ en: `${o}${n}`, ar: `${o}${n}` })),
              correct: 2,
              explain_en: 'Because.',
              explain_ar: 'لأن.',
            };
          }),
        };
      }
      return {
        score: 64,
        summary: 'Almost there.',
        notes: [{ kind: 'fix', file: 'index.html', line: 2, text: 'Close the tag.', fix: '' }],
      };
    },
    async chat(req) {
      state.calls.push(req);
      req.onText('Hi ');
      req.onText('there');
      return { text: 'Hi there' };
    },
  };
  return { state, fake };
});

vi.mock('../../demo/ai.js', () => ({
  demoKey: () => ai.state.key,
  setDemoKey: (key) => {
    ai.state.key = key;
  },
  onAiCall: () => {},
  demoAi: () => (ai.state.key ? ai.fake : null),
}));

const { handle, resetDemo } = await import('../../demo/server.js');
const { DEMO_ADMIN, DEMO_STUDENT } = await import('../../demo/seed.js');

async function call(method, path, { body, token, raw, type } = {}) {
  const headers = new Headers(token ? { Authorization: `Bearer ${token}` } : {});
  if (type) headers.set('Content-Type', type);
  const res = await handle(method, path, headers, raw ?? (body === undefined ? undefined : JSON.stringify(body)));
  const kind = res.headers.get('Content-Type') || '';
  return { status: res.status, data: kind.includes('json') ? await res.json() : await res.text() };
}
const login = async (who) => (await call('POST', '/auth/login', { body: who })).data.token;

describe('Offline demo: community', () => {
  beforeEach(() => {
    localStorage.clear();
    resetDemo();
    ai.state.key = '';
  });

  it('opens with posts anyone can read, and members can like, post and comment', async () => {
    const feed = await call('GET', '/community/posts');
    expect(feed.data.total).toBe(13);
    const question = feed.data.posts.find((p) => p.kind === 'question' && p.attachments.length);
    expect(question.solved).toBe(true);
    expect(question.attachments[0].url).toMatch(/^data:image\/webp;base64,/);
    // The sample pictures are part of the page, so they take no room in the browser's storage.
    expect(localStorage.getItem('skillmap.demo.db')).not.toContain('data:image');

    const omar = await login(DEMO_STUDENT);
    const liked = await call('PUT', `/community/posts/${question.id}/like`, { token: omar, body: { liked: false } });
    expect(liked.data.likeCount).toBe(question.likeCount - 1);

    // A real PNG becomes an image; an .exe is refused.
    const png = Uint8Array.from(
      atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='),
      (c) => c.charCodeAt(0)
    );
    const up = await call('POST', '/community/uploads?name=shot.png&width=1&height=1', {
      token: omar,
      raw: new Blob([png], { type: 'image/png' }),
      type: 'image/png',
    });
    expect(up.status).toBe(201);
    expect(up.data.attachment.kind).toBe('image');
    const exe = await call('POST', '/community/uploads?name=x.exe', {
      token: omar,
      raw: new Blob(['MZ']),
      type: 'application/octet-stream',
    });
    expect(exe.data.error.code).toBe('FILE_TYPE');

    const created = await call('POST', '/community/posts', {
      token: omar,
      body: {
        kind: 'project',
        title: 'XO game',
        tags: ['JavaScript', 'javascript'],
        attachments: [up.data.attachment.id],
      },
    });
    expect(created.status).toBe(201);
    expect(created.data.post.tags).toEqual(['JavaScript']);
    expect(created.data.post.attachments[0].url).toMatch(/^data:image\/png;base64,/);

    const comment = await call('POST', `/community/posts/${created.data.post.id}/comments`, {
      token: omar,
      body: { body: 'Try it!' },
    });
    expect(comment.status).toBe(201);
    const page = await call('GET', `/community/posts/${created.data.post.id}`);
    expect(page.data.comments.map((c) => c.body)).toEqual(['Try it!']);

    // A supervisor can remove any post.
    const admin = await login(DEMO_ADMIN);
    expect((await call('DELETE', `/community/posts/${created.data.post.id}`, { token: admin })).status).toBe(204);
    expect((await call('GET', `/community/posts/${created.data.post.id}`)).status).toBe(404);
  });
});

describe('Offline demo: AI with the visitor’s own key', () => {
  beforeEach(() => {
    localStorage.clear();
    resetDemo();
    ai.state.key = '';
    ai.state.calls = [];
  });

  it('works without AI until a key is added', async () => {
    const omar = await login(DEMO_STUDENT);
    expect((await call('GET', '/ai/status', { token: omar })).data).toMatchObject({
      enabled: false,
      demoKey: 'missing',
    });
    const off = await call('POST', '/ai/chat', { token: omar, body: { messages: [{ role: 'user', content: 'hi' }] } });
    expect(off.data.error.code).toBe('AI_DISABLED');
    expect((await call('POST', '/ai/key', { token: omar, body: { key: 'nope' } })).data.error.code).toBe('DEMO_KEY');

    await call('POST', '/ai/key', { token: omar, body: { key: 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz' } });
    expect((await call('GET', '/ai/status', { token: omar })).data).toMatchObject({ enabled: true, demoKey: 'set' });

    const chat = await call('POST', '/ai/chat', {
      token: omar,
      body: { messages: [{ role: 'user', content: 'What next?' }], lang: 'en', page: '/plan' },
    });
    const events = chat.data
      .split('\n\n')
      .filter(Boolean)
      .map((e) => JSON.parse(e.slice(6)));
    expect(events.map((e) => e.type)).toEqual(['start', 'text', 'text', 'done']);
    // It knows the student's plan, the lessons of the next steps and their weak topics.
    expect(ai.state.calls[0].system[1].text).toMatch(/Track: /);
    expect(ai.state.calls[0].system[1].text).toMatch(/ {4}- lesson: .+ <https:\/\/.+>/);
  });

  it('asks about the code that was sent and marks the answers once', async () => {
    ai.state.key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz';
    const token = await login(DEMO_STUDENT);
    const { tasks } = (await call('GET', '/tracks/frontend/tasks', { token })).data;
    const task = tasks.find((t) => !t.submission);
    const send = (content) =>
      call('POST', `/tasks/${task.id}/submissions`, { token, body: { files: [{ name: 'index.html', content }] } });
    const { submission } = (await send('<main>\n<h1>Hi</h1>\n</main>')).data;
    const explain = (path = '', body = { lang: 'en' }) =>
      call('POST', `/submissions/${submission.id}/explain${path}`, { token, body });

    const asked = await explain();
    expect(asked.data.submission.explanation).toMatchObject({ attempt: 1, answeredAt: null, score: null });
    expect(asked.data.submission.explanation.questions[1]).toMatchObject({
      file: 'index.html',
      line: 2,
      code: '<h1>Hi</h1>',
      question: 'Why line 2?',
    });
    expect(JSON.stringify(asked.data)).not.toContain('secret');
    const { id } = asked.data.submission.explanation;
    await explain(); // the same set, without asking the AI again
    expect(ai.state.calls).toHaveLength(1);

    const empty = await explain('/answers', { explanationId: id, answers: ['', ' ', null] });
    expect(empty.data.error.code).toBe('EXPLAIN_EMPTY');
    const marked = await explain('/answers', {
      explanationId: id,
      answers: ['It holds the page', 'No idea', 'Closes it'],
    });
    expect(ai.state.calls.at(-1).prompt).toContain('secret 3');
    expect(marked.data.submission.explanation).toMatchObject({ score: 50, summary: 'Go over line 2.' });
    expect(marked.data.submission.explanation.questions[2]).toMatchObject({ answer: 'Closes it', result: 'partly' });
    const twice = await explain('/answers', { explanationId: id, answers: ['a', 'b', 'c'] });
    expect(twice.data.error.code).toBe('EXPLAIN_CHANGED');

    const admin = await login(DEMO_ADMIN);
    const list = (await call('GET', '/admin/submissions', { token: admin })).data.submissions;
    expect(list.find((s) => s.id === submission.id).explanation.score).toBe(50);
    expect((await explain()).data.submission.explanation).toMatchObject({ attempt: 2, score: null });
    expect((await send('<p>New</p>')).data.submission.explanation).toBeNull();
  });

  it('writes a new level test with the AI and reviews code', async () => {
    ai.state.key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz';
    const { data } = await call('POST', '/auth/register', {
      body: { name: 'Mona', email: 'mona@example.com', password: 'secret123' },
    });
    const token = data.token;
    await call('PUT', '/me/track', { token, body: { track: 'frontend' } });

    const test = await call('GET', '/tracks/frontend/level-test', { token });
    expect(test.data.source).toBe('ai');
    expect(test.data.questions).toHaveLength(15);
    const again = await call('GET', '/tracks/frontend/level-test', { token });
    expect(again.data.questions.map((q) => q.id)).toEqual(test.data.questions.map((q) => q.id));
    const answers = Object.fromEntries(
      test.data.questions.map((q) => [q.id, q.options.find((o) => o.text.en.startsWith('c')).id])
    );
    const done = await call('POST', '/tracks/frontend/level-test/submit', { token, body: { answers, source: 'ai' } });
    expect(done.status).toBe(201);
    expect(done.data.result).toMatchObject({ source: 'ai', percent: 100, level: 'advanced' });

    const task = (await call('GET', '/tracks/frontend/tasks', { token })).data.tasks[0];
    const sent = await call('POST', `/tasks/${task.id}/submissions`, {
      token,
      body: { files: [{ name: 'index.html', content: '<!doctype html>\n<p>hi' }] },
    });
    expect(sent.data.submission.files).toEqual([{ name: 'index.html', size: 21 }]);
    const review = await call('POST', `/submissions/${sent.data.submission.id}/ai-review`, {
      token,
      body: { lang: 'en' },
    });
    expect(review.data.review).toMatchObject({ score: 64, verdict: 'needs_work' });

    const admin = await login(DEMO_ADMIN);
    const stats = await call('GET', '/admin/stats', { token: admin });
    expect(stats.data.ai).toMatchObject({ enabled: true, reviews: 5, averageScore: 79, aiTests: 1 });
    const files = await call('GET', `/admin/submissions/${sent.data.submission.id}/files`, { token: admin });
    expect(files.data.files[0].content).toContain('<!doctype html>');
  });
});

describe('Offline demo: the bell, reports and limits', () => {
  beforeEach(() => {
    localStorage.clear();
    resetDemo();
    ai.state.key = '';
  });
  afterEach(() => vi.restoreAllMocks());

  const KEY = 'skillmap.demo.db';
  const saved = () => JSON.parse(localStorage.getItem(KEY));

  it('starts with something in the bell and a report for the supervisor, whose decision reaches the student', async () => {
    const omar = await login(DEMO_STUDENT);
    const bell = await call('GET', '/notifications', { token: omar });
    expect(bell.data.unread).toBeGreaterThan(0);
    expect(bell.data.items.map((n) => n.kind)).toContain('reply');
    // Only what was shown is marked as read.
    const read = (upTo) => call('POST', '/notifications/read', { token: omar, body: { upTo } });
    expect((await read(bell.data.items[1].id)).data.unread).toBe(1);
    expect((await read(bell.data.items[0].id)).data.unread).toBe(0);
    expect((await call('GET', '/notifications', { token: omar })).data.unread).toBe(0);

    const admin = await login(DEMO_ADMIN);
    expect((await call('GET', '/admin/open-reports', { token: admin })).data).toEqual({ questions: 1, content: 0 });
    const report = (await call('GET', '/admin/question-reports', { token: admin })).data.reports[0];
    expect(report.chosen).not.toBe(report.question.answer);
    const mariam = await login({ email: 'mariam@example.com', password: 'student123' });
    const review = () => call('GET', '/me/level-results/uiux/review', { token: mariam });
    const before = (await review()).data;
    const decided = await call('PATCH', `/admin/question-reports/${report.id}`, {
      token: admin,
      body: { accepted: true, reply: 'Right!' },
    });
    expect(decided.data.report.change.after.percent).toBeGreaterThanOrEqual(before.result.percent);
    const after = (await review()).data;
    expect(after.result.total).toBe(before.result.total - 1);
    expect(after.review.find((q) => q.id === report.question.id).voided).toBe(true);
    expect(after.reports[report.question.id]).toEqual({ status: 'accepted', reply: 'Right!' });
    expect((await call('GET', '/notifications', { token: mariam })).data.items[0]).toMatchObject({
      kind: 'report_accepted',
      track: 'uiux',
      attempt: before.result.id,
    });

    // The reply stays with the attempt it was about, after another one.
    const db = saved();
    const first = db.levelResults.find((r) => r.id === before.result.id);
    db.levelResults.push({ ...first, id: 'later', voided: [], createdAt: new Date().toISOString() });
    localStorage.setItem(KEY, JSON.stringify(db));
    vi.resetModules();
    const again = await import('../../demo/server.js');
    const open = async (query) => {
      const headers = new Headers({ Authorization: `Bearer ${mariam}` });
      return (await again.handle('GET', `/me/level-results/uiux/review${query}`, headers)).json();
    };
    expect(await open('')).toMatchObject({ latest: true, result: { id: 'later' }, reports: {} });
    expect(await open(`?attempt=${before.result.id}`)).toMatchObject({
      latest: false,
      result: { id: before.result.id },
      reports: { [report.question.id]: { reply: 'Right!' } },
    });
  });

  it('members report content, and the supervisor removes it', async () => {
    const omar = await login(DEMO_STUDENT);
    const posts = (await call('GET', '/community/posts')).data.posts;
    const theirs = posts.find((p) => p.kind === 'question');
    const own = posts.find((p) => p.author.name === 'عمر خالد');
    const send = (id) => call('POST', `/community/posts/${id}/report`, { token: omar, body: { reason: 'spam' } });
    expect((await send(own.id)).data.error.code).toBe('OWN_CONTENT');
    expect((await send(theirs.id)).status).toBe(201);

    const admin = await login(DEMO_ADMIN);
    const list = await call('GET', '/admin/content-reports', { token: admin });
    expect(list.data.items).toMatchObject([{ postId: theirs.id, commentId: null, count: 1 }]);
    // Kept once, reported again after a change: it comes back to the supervisor.
    await call('POST', '/admin/content-reports/keep', { token: admin, body: { postId: theirs.id, commentId: null } });
    expect((await call('GET', '/admin/open-reports', { token: admin })).data.content).toBe(0);
    await send(theirs.id);
    expect((await call('GET', '/admin/open-reports', { token: admin })).data.content).toBe(1);
    await call('DELETE', `/community/posts/${theirs.id}`, { token: admin });
    expect((await call('GET', '/admin/content-reports', { token: admin })).data.total).toBe(0);
    const hana = await login({ email: 'hana@example.com', password: 'student123' });
    expect((await call('GET', '/notifications', { token: hana })).data.items[0]).toMatchObject({
      kind: 'post_removed',
      about: theirs.title,
    });
  });

  it('reads a GitHub repository for the AI review, and checks the AI', async () => {
    ai.state.key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz';
    ai.state.calls = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation((url) =>
      Promise.resolve(
        String(url).includes('api.github.com')
          ? Response.json({ tree: [{ type: 'blob', path: 'index.html', size: 20 }] })
          : new Response('<h1>From GitHub</h1>')
      )
    );
    const omar = await login(DEMO_STUDENT);
    const task = (await call('GET', '/tracks/frontend/tasks', { token: omar })).data.tasks[0];
    const sent = await call('POST', `/tasks/${task.id}/submissions`, {
      token: omar,
      body: { link: 'https://github.com/omar/landing' },
    });
    const url = `/submissions/${sent.data.submission.id}/ai-review`;
    const review = await call('POST', url, { token: omar, body: { lang: 'en' } });
    expect(review.data.submission).toMatchObject({ codeSource: 'github', files: [{ name: 'index.html' }] });
    expect(review.data.review.score).toBe(64);
    expect(ai.state.calls[0].prompt).toContain('<h1>From GitHub</h1>');

    const admin = await login(DEMO_ADMIN);
    const check = await call('POST', '/admin/ai-check', { token: admin, body: {} });
    expect(check.data).toMatchObject({ ok: true, cost: null });
    expect(check.data.questions).toHaveLength(5);
  });

  it('refuses files before the browser’s storage is full, so nothing already saved is lost', async () => {
    const omar = await login(DEMO_STUDENT);
    const upload = () =>
      call('POST', '/community/uploads?name=a.zip', {
        token: omar,
        raw: new Blob([new Uint8Array(500 * 1024)]),
        type: 'application/zip',
      });
    const results = [];
    for (let i = 0; i < 6; i++) results.push(await upload());
    expect(results.map((r) => r.status)).toEqual([201, 201, 201, 201, 507, 507]);
    expect(results[5].data.error.code).toBe('STORAGE_FULL');
    const post = await call('POST', '/community/posts', { token: omar, body: { kind: 'post', title: 'Still works' } });
    expect(post.status).toBe(201);
    expect(saved().posts.at(-1).title).toBe('Still works');
  });

  it('brings accounts made in an earlier version of the demo along, with what they did', async () => {
    const mona = (
      await call('POST', '/auth/register', {
        body: { name: 'Mona', email: 'mona@example.com', password: 'secret123' },
      })
    ).data.token;
    const { questions } = (await call('GET', '/track-quiz')).data;
    const answers = Object.fromEntries(questions.map((q) => [q.id, q.options[0].id]));
    await call('POST', '/track-quiz/submit', { token: mona, body: { answers } });
    const post = (await call('POST', '/community/posts', { token: mona, body: { kind: 'post', title: 'Mine' } })).data
      .post;
    await call('POST', `/community/posts/${post.id}/comments`, { token: mona, body: { body: 'By me' } });
    const omar = await login(DEMO_STUDENT);
    await call('POST', `/community/posts/${post.id}/comments`, { token: omar, body: { body: 'By a sample student' } });
    await call('PUT', `/community/posts/${post.id}/like`, { token: omar, body: { liked: true } });
    const task = (await call('GET', '/tracks/frontend/tasks', { token: mona })).data.tasks[0];
    const files = [{ name: 'index.html', content: '<h1>Hi</h1>' }];
    await call('POST', `/tasks/${task.id}/submissions`, { token: mona, body: { files } });
    const now = saved();

    // Opens the demo with what an earlier version had saved.
    const open = async (version, missing) => {
      const old = { ...structuredClone(now), version };
      for (const key of missing) delete old[key];
      localStorage.setItem(KEY, JSON.stringify(old));
      vi.resetModules();
      const again = await import('../../demo/server.js');
      const get = async (path) => {
        const res = await again.handle('GET', path, new Headers({ Authorization: `Bearer ${mona}` }));
        return res.json();
      };
      expect((await get('/auth/me')).user.name).toBe('Mona');
      expect(saved().version).toBe(5);
      return get;
    };
    const later = ['notifications', 'questionReports', 'contentReports', 'aiCalls', 'explainKeys', 'certificates'];

    const second = await open(2, later);
    expect((await second('/me/progress')).trackResult).toBeTruthy();
    expect((await second(`/community/posts/${post.id}`)).comments.map((c) => c.body)).toEqual(['By me']);
    const submission = saved().submissions.find((s) => s.taskId === task.id && s.files[0]?.name === 'index.html');
    expect(saved().submissionCode[submission.id]).toEqual(files);
    // The sample students are the new ones.
    expect((await second('/community/posts')).total).toBe(14);
    expect((await second('/certificates/SKM-7K4Q-M2XD')).certificate.valid).toBe(true);

    // The first version had no community.
    const community = ['posts', 'comments', 'likes', 'files', 'submissionCode', 'aiUsage', 'aiDrafts'];
    const first = await open(1, [...later, ...community]);
    expect((await first('/community/posts')).total).toBe(13);
  });
});
