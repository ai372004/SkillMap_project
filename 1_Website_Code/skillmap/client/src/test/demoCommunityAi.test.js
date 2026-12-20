// The offline demo's community and AI routes answer like the real server.
// The AI is replaced by a stand-in, so nothing is sent to Anthropic.
import { describe, it, expect, beforeEach, vi } from 'vitest';

const ai = vi.hoisted(() => {
  const state = { key: '', calls: [] };
  let n = 0;
  const fake = {
    model: 'fake-model',
    async json(req) {
      state.calls.push(req);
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
    expect(feed.data.total).toBe(4);
    const question = feed.data.posts.find((p) => p.kind === 'question');
    expect(question.solved).toBe(true);
    expect(question.attachments[0].url).toMatch(/^data:image\/svg\+xml/);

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
    expect(ai.state.calls[0].system[1].text).toMatch(/Track: /);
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
    const answers = Object.fromEntries(test.data.questions.map((q) => [q.id, 'c']));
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
    expect(stats.data.ai).toMatchObject({ enabled: true, reviews: 1, averageScore: 64, aiTests: 1 });
    const files = await call('GET', `/admin/submissions/${sent.data.submission.id}/files`, { token: admin });
    expect(files.data.files[0].content).toContain('<!doctype html>');
  });
});
