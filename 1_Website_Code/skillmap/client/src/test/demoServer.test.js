// The offline demo's in-browser API (demo/server.js) must answer like the real server.
import { describe, it, expect, beforeEach } from 'vitest';
import { handle, resetDemo } from '../../demo/server.js';
import { getTrackContent } from '../../demo/content.js';
import { DEMO_ADMIN, DEMO_STUDENT } from '../../demo/seed.js';

async function call(method, path, { body, token } = {}) {
  const headers = new Headers(token ? { Authorization: `Bearer ${token}` } : {});
  const res = await handle(method, path, headers, body === undefined ? undefined : JSON.stringify(body));
  const type = res.headers.get('Content-Type') || '';
  return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
}

describe('Offline demo API', () => {
  beforeEach(() => {
    localStorage.clear();
    resetDemo();
  });

  it('starts with the sample supervisor and students', async () => {
    const admin = await call('POST', '/auth/login', { body: DEMO_ADMIN });
    expect(admin.status).toBe(200);
    const stats = await call('GET', '/admin/stats', { token: admin.data.token });
    expect(stats.data.funnel).toEqual({
      registered: 10,
      trackQuiz: 8,
      levelTest: 6,
      submitted: 5,
      approved: 2,
      certified: 1,
    });
    expect(stats.data.quiet).toBe(3);

    const omar = await call('POST', '/auth/login', { body: DEMO_STUDENT });
    const progress = await call('GET', '/me/progress', { token: omar.data.token });
    expect(progress.data.summary.approved).toBe(3);
    expect(progress.data.trackResult.reasons).toHaveLength(3);
    // The number in the box of the check page is a real certificate here.
    const { certificate } = (await call('GET', '/certificates/skm7k4qm2xd')).data;
    expect(certificate).toMatchObject({ valid: true, name: 'عمر خالد', level: 'beginner' });
    expect(certificate.projects).toHaveLength(2);
    // Work waiting for the supervisor comes with its review and explanation.
    const pending = await call('GET', '/admin/submissions?status=pending', { token: admin.data.token });
    const notes = pending.data.submissions.find((s) => s.taskId === 'be-t3');
    expect(notes).toMatchObject({ review: { verdict: 'needs_work' }, explanation: { score: 83 } });
    const student = await call('GET', `/admin/students/${notes.user.id}`, { token: admin.data.token });
    expect(student.data.submissions[0]).toMatchObject({
      link: '',
      title: { ar: 'ربط الـ API بقاعدة بيانات PostgreSQL' },
    });
    const code = await call('GET', `/admin/submissions/${notes.id}/files`, { token: admin.data.token });
    expect(code.data.files.map((f) => f.name)).toEqual(['db.js', 'schema.sql', 'server.js']);
  });

  it('runs a new student journey with the real scoring and the real error codes', async () => {
    const weak = await call('POST', '/auth/register', {
      body: { name: 'Mona', email: 'mona@example.com', password: 'short' },
    });
    expect(weak.status).toBe(400);
    expect(weak.data.error.details.fields).toEqual(['password']);

    const { data } = await call('POST', '/auth/register', {
      body: { name: 'Mona', email: 'mona@example.com', password: 'secret123' },
    });
    const token = data.token;
    expect(
      (
        await call('POST', '/auth/register', {
          body: { name: 'Mona', email: 'MONA@example.com', password: 'secret123' },
        })
      ).data.error.code
    ).toBe('EMAIL_TAKEN');

    const quiz = await call('GET', '/track-quiz');
    const answers = Object.fromEntries(quiz.data.questions.map((q) => [q.id, q.options[0].id]));
    const incomplete = await call('POST', '/track-quiz/submit', { token, body: { answers: {} } });
    expect(incomplete.data.error.code).toBe('INCOMPLETE_ANSWERS');
    const result = await call('POST', '/track-quiz/submit', { token, body: { answers } });
    expect(result.status).toBe(201);
    expect(result.data.result.answers).toBeUndefined();
    const track = result.data.user.chosenTrack;

    expect((await call('GET', '/me/plan', { token })).data).toEqual(expect.objectContaining({ needs: 'level' }));
    const test = await call('GET', `/tracks/${track}/level-test`, { token });
    const levelAnswers = Object.fromEntries(test.data.questions.map((q) => [q.id, q.options[0].id]));
    expect(
      (await call('POST', `/tracks/${track}/level-test/submit`, { token, body: { answers: levelAnswers } })).status
    ).toBe(201);
    // Like the real server, the test stays locked for a few days after an attempt.
    const locked = await call('GET', `/tracks/${track}/level-test`, { token });
    expect(locked.status).toBe(429);
    expect(locked.data.error.code).toBe('RETAKE_TOO_SOON');

    // The plan starts from the mistakes in the test, and a step is finished by
    // answering its check question.
    const plan = await call('GET', '/me/plan', { token });
    const [first] = plan.data.plan.steps;
    expect(first.check.answer).toBeUndefined();
    const { check } = getTrackContent(track).plans[plan.data.level].steps.find((s) => s.id === first.id);
    const finish = (answer) => call('PUT', `/me/plan/steps/${first.id}`, { token, body: { done: true, answer } });
    expect((await finish()).data.error.code).toBe('CHECK_NEEDED');
    expect((await finish(check.options.find((o) => o.id !== check.answer).id)).data).toMatchObject({
      correct: false,
      done: [],
    });
    expect((await finish(check.answer)).data).toMatchObject({
      correct: true,
      explain: check.explain,
      done: [first.id],
    });
    const review = await call('GET', `/me/level-results/${track}/review`, { token });
    expect(review.data.topics.length).toBeGreaterThan(0);

    const task = plan.data.tasks.find((t) => t.recommended);
    expect(
      (await call('POST', `/tasks/${task.id}/submissions`, { token, body: { link: 'not a link' } })).data.error.code
    ).toBe('INVALID_LINK');
    expect(
      (await call('POST', `/tasks/${task.id}/submissions`, { token, body: { link: 'https://github.com/mona/x' } }))
        .status
    ).toBe(201);

    // Students can't open supervisor pages; the supervisor sees the new work and can export it.
    expect((await call('GET', '/admin/stats', { token })).status).toBe(403);
    const admin = (await call('POST', '/auth/login', { body: DEMO_ADMIN })).data.token;
    const { hardTopics } = (await call('GET', '/admin/stats', { token: admin })).data;
    expect(hardTopics.length).toBeGreaterThan(0);
    expect(hardTopics[0].wrong / hardTopics[0].total).toBeGreaterThanOrEqual(
      hardTopics.at(-1).wrong / hardTopics.at(-1).total
    );
    const pending = await call('GET', '/admin/submissions?status=pending', { token: admin });
    expect(pending.data.submissions.some((s) => s.user.email === 'mona@example.com')).toBe(true);
    const csv = await call('GET', '/admin/export.csv?lang=en', { token: admin });
    expect(csv.data.split('\r\n')[0]).toMatch(/^\uFEFF?Name,Email/);
    expect(csv.data).toContain('mona@example.com');
  });

  it('tells the supervisor about a task that waits, and lets them open a level test again', async () => {
    const student = (await call('POST', '/auth/login', { body: DEMO_STUDENT })).data;
    const boss = (await call('POST', '/auth/login', { body: DEMO_ADMIN })).data;
    const track = student.user.chosenTrack;
    const waits = async () =>
      (await call('GET', '/notifications', { token: boss.token })).data.items.filter(
        (n) => n.kind === 'task_submitted'
      );
    const before = (await waits()).length;
    const { tasks, ai } = (await call('GET', `/tracks/${track}/tasks`, { token: student.token })).data;
    expect(ai).toBe(false);
    const send = () =>
      call('POST', `/tasks/${tasks.at(-1).id}/submissions`, {
        token: student.token,
        body: { link: 'https://github.com/a/b', notes: '' },
      });
    const { submission } = (await send()).data;
    await send();
    expect(await waits()).toHaveLength(before + 1);
    expect((await waits())[0]).toMatchObject({ actor: { name: student.user.name }, about: tasks.at(-1).title });
    await call('PATCH', `/admin/submissions/${submission.id}`, { token: boss.token, body: { status: 'approved' } });
    expect(await waits()).toHaveLength(before);

    const test = `/tracks/${track}/level-test`;
    const reopen = () =>
      call('POST', `/admin/students/${student.user.id}/level-tests/${track}/reopen`, { token: boss.token });
    const { questions } = (await call('GET', test, { token: student.token })).data;
    if (questions) {
      const answers = Object.fromEntries(questions.map((q) => [q.id, q.options[0].id]));
      await call('POST', `${test}/submit`, { token: student.token, body: { answers } });
    }
    expect((await call('GET', test, { token: student.token })).status).toBe(429);
    expect((await reopen()).status).toBe(200);
    expect((await call('GET', test, { token: student.token })).status).toBe(200);
    expect((await call('GET', '/notifications', { token: student.token })).data.items[0]).toMatchObject({
      kind: 'test_open',
      track,
    });
  });

  it('gives a certificate for a finished level, and withdraws it with an approval', async () => {
    const omar = (await call('POST', '/auth/login', { body: DEMO_STUDENT })).data.token;
    const admin = (await call('POST', '/auth/login', { body: DEMO_ADMIN })).data.token;
    const plan = async () => (await call('GET', '/me/plan', { token: omar })).data;
    const current = async () =>
      (await call('GET', '/me/certificates', { token: omar })).data.certificates.filter((c) => c.level === level);
    const { track, level, plan: mine, done, tasks } = await plan();
    const { steps } = getTrackContent(track.id).plans[level];

    for (const task of tasks.filter((t) => t.level === level && !t.submission)) {
      const sent = await call('POST', `/tasks/${task.id}/submissions`, {
        token: omar,
        body: { link: 'https://github.com/omar/x' },
      });
      const { id } = sent.data.submission;
      await call('PATCH', `/admin/submissions/${id}`, { token: admin, body: { status: 'approved' } });
    }
    expect(await current()).toEqual([]);
    expect((await call('GET', '/me/certificates', { token: omar })).data.next).toMatchObject({
      level,
      stepsDone: done.length,
      stepsTotal: steps.length,
      tasksApproved: 2,
      tasksTotal: 2,
    });

    // The last step gives it, and the bell leads to it.
    let last;
    for (const { id } of mine.steps.filter((s) => !done.includes(s.id))) {
      const answer = steps.find((s) => s.id === id).check.answer;
      last = await call('PUT', `/me/plan/steps/${id}`, { token: omar, body: { done: true, answer } });
    }
    const [certificate] = await current();
    expect(last.data.certificate.code).toBe(certificate.code);
    expect((await call('GET', '/notifications', { token: omar })).data.items[0]).toMatchObject({
      kind: 'certificate',
      certificate: certificate.code,
      about: track.short,
    });

    // Anyone can check it; the projects show only when the student wants that.
    const check = async (code) => (await call('GET', `/certificates/${encodeURIComponent(code)}`)).data;
    expect((await check(certificate.code.toLowerCase())).certificate).toMatchObject({ valid: true, projects: null });
    await call('PATCH', `/me/certificates/${certificate.code}`, { token: omar, body: { showWork: true } });
    expect((await check(certificate.code)).certificate.projects).toHaveLength(2);
    expect((await check('SKM-2222-2222')).error.code).toBe('UNKNOWN_CERTIFICATE');

    const [task] = (await plan()).tasks.filter((t) => t.level === level);
    const review = (status) =>
      call('PATCH', `/admin/submissions/${task.submission.id}`, { token: admin, body: { status } });
    await review('needs_revision');
    expect((await check(certificate.code)).certificate).toEqual({ code: certificate.code, valid: false });
    expect((await plan()).certificate).toBeNull();
    await review('approved');
    expect((await plan()).certificate).toMatchObject({ code: certificate.code, withdrawn: false });
  });

  it('signs out other sessions when the password changes', async () => {
    const first = (await call('POST', '/auth/login', { body: DEMO_STUDENT })).data.token;
    const changed = await call('POST', '/auth/change-password', {
      token: first,
      body: { currentPassword: DEMO_STUDENT.password, newPassword: 'another123' },
    });
    expect(changed.status).toBe(200);
    expect((await call('GET', '/auth/me', { token: first })).status).toBe(401);
    expect((await call('GET', '/auth/me', { token: changed.data.token })).status).toBe(200);
  });
});
