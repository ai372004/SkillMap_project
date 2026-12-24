// Community tests: posts, files, likes, comments and answers, against a
// PostgreSQL test database (same rule as api.test.js: DATABASE_URL_TEST must
// name a database whose name contains "test"; it is emptied first).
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

const app = createApp();
setAi(null);

// The smallest valid PNG (1 x 1 pixel).
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

describe('community', { skip: !TEST_DB && 'set DATABASE_URL_TEST to run' }, () => {
  const tokens = {};
  const auth = (who) => ({ Authorization: `Bearer ${tokens[who]}` });

  before(async () => {
    assert.match(new URL(TEST_DB).pathname, /test/);
    await query('DROP SCHEMA IF EXISTS public CASCADE');
    await query('CREATE SCHEMA public');
    await prepareDatabase({ log: { error: (m) => assert.fail(m) } });

    for (const [who, email] of [
      ['sara', 'sara@example.com'],
      ['omar', 'omar@example.com'],
    ]) {
      const res = await request(app).post('/api/auth/register').send({ name: who, email, password: 'secret123' }).expect(201);
      tokens[who] = res.body.token;
    }
    await query("INSERT INTO users (name, email, password_hash, role) VALUES ('Admin', 'admin@example.com', $1, 'admin')", [
      await bcrypt.hash('admin12345', 10),
    ]);
    const login = await request(app).post('/api/auth/login').send({ email: 'admin@example.com', password: 'admin12345' }).expect(200);
    tokens.admin = login.body.token;
    // Sara chose front-end and reached intermediate: her posts show it.
    await query("UPDATE users SET chosen_track = 'frontend' WHERE email = 'sara@example.com'");
    await query(
      `INSERT INTO level_results (user_id, track_id, correct_count, total, weighted_score, max_score, percent, level)
       SELECT id, 'frontend', 10, 15, 18, 30, 60, 'intermediate' FROM users WHERE email = 'sara@example.com'`
    );
  });

  after(async () => {
    await closePool();
  });

  let imageId;
  let zipId;
  let projectId;
  let questionId;

  test('anyone can read; only members can write', async () => {
    const empty = await request(app).get('/api/community/posts').expect(200);
    // Photos are previewed from blob: addresses before they are uploaded.
    assert.match(empty.headers['content-security-policy'], /img-src 'self' data: blob:/);
    // It would leave the page white at http://localhost in Safari, and at the computer's address from a phone.
    assert.doesNotMatch(empty.headers['content-security-policy'], /upgrade-insecure-requests/);
    assert.deepEqual(empty.body.posts, []);
    assert.equal(empty.body.total, 0);
    await request(app).post('/api/community/posts').send({ kind: 'post', title: 'Hello all' }).expect(401);
    await request(app).post('/api/community/uploads').set('Content-Type', 'image/png').send(PNG).expect(401);
  });

  test('images must really be images; other files must be a known kind', async () => {
    const img = await request(app)
      .post('/api/community/uploads?name=shot.png&width=1&height=1')
      .set(auth('sara'))
      .set('Content-Type', 'image/png')
      .send(PNG)
      .expect(201);
    assert.equal(img.body.attachment.kind, 'image');
    assert.equal(img.body.attachment.width, 1);
    imageId = img.body.attachment.id;

    // Says it is a PNG, but the bytes are not: refused (and .png is not a shareable file).
    const fake = await request(app)
      .post('/api/community/uploads?name=evil.png')
      .set(auth('sara'))
      .set('Content-Type', 'image/png')
      .send(Buffer.from('<script>alert(1)</script>'))
      .expect(400);
    assert.equal(fake.body.error.code, 'FILE_TYPE');

    const exe = await request(app)
      .post('/api/community/uploads?name=tool.exe')
      .set(auth('sara'))
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('MZ...'))
      .expect(400);
    assert.equal(exe.body.error.code, 'FILE_TYPE');

    const zip = await request(app)
      .post(`/api/community/uploads?name=${encodeURIComponent('مشروعي.zip')}`)
      .set(auth('sara'))
      .set('Content-Type', 'application/octet-stream')
      .send(Buffer.from('PK\u0003\u0004 project files'))
      .expect(201);
    assert.equal(zip.body.attachment.kind, 'file');
    assert.equal(zip.body.attachment.name, 'مشروعي.zip');
    zipId = zip.body.attachment.id;

    // Not published yet: nobody can download it.
    await request(app).get(`/api/community/files/${imageId}`).expect(404);
  });

  test('publishing a project with technologies, links and files', async () => {
    const bad = await request(app)
      .post('/api/community/posts')
      .set(auth('sara'))
      .send({ kind: 'project', title: 'My portfolio', repoUrl: 'javascript:alert(1)', tags: ['<b>'] })
      .expect(400);
    assert.deepEqual(bad.body.error.details.fields.sort(), ['repoUrl', 'tags']);

    // Omar can't attach Sara's uploads.
    const stolen = await request(app)
      .post('/api/community/posts')
      .set(auth('omar'))
      .send({ kind: 'post', title: 'Look at this', attachments: [imageId] })
      .expect(400);
    assert.equal(stolen.body.error.code, 'INVALID_ATTACHMENT');

    const res = await request(app)
      .post('/api/community/posts')
      .set(auth('sara'))
      .send({
        kind: 'project',
        title: 'My portfolio website',
        body: 'Built with HTML, CSS and a bit of JavaScript.',
        track: 'frontend',
        tags: ['HTML', 'css', 'CSS', 'JavaScript'],
        projectUrl: 'https://sara.example.com',
        repoUrl: 'https://github.com/sara/portfolio',
        attachments: [imageId, zipId],
      })
      .expect(201);
    const post = res.body.post;
    projectId = post.id;
    assert.deepEqual(post.tags, ['css', 'HTML', 'JavaScript'], 'duplicates (any case) are dropped');
    assert.deepEqual(post.author, { id: post.author.id, name: 'sara', role: 'student', track: 'frontend', level: 'intermediate' });
    assert.equal(post.author.email, undefined, 'no emails in public posts');
    assert.equal(post.attachments.length, 2);
    assert.equal(post.likeCount, 0);
    assert.equal(post.liked, false);

    const image = await request(app).get(`/api/community/files/${imageId}`).expect(200);
    assert.equal(image.headers['content-type'], 'image/png');
    assert.match(image.headers['content-disposition'], /^inline/);
    const zip = await request(app).get(`/api/community/files/${zipId}`).expect(200);
    assert.equal(zip.headers['content-type'], 'application/octet-stream');
    assert.match(zip.headers['content-disposition'], /^attachment; filename="_+\.zip"; filename\*=UTF-8''/);
  });

  test('likes are counted once per person', async () => {
    const url = `/api/community/posts/${projectId}/like`;
    await request(app).put(url).send({ liked: true }).expect(401);
    assert.equal((await request(app).put(url).set(auth('omar')).send({ liked: true }).expect(200)).body.likeCount, 1);
    assert.equal((await request(app).put(url).set(auth('omar')).send({ liked: true }).expect(200)).body.likeCount, 1);
    assert.equal((await request(app).put(url).set(auth('admin')).send({ liked: true }).expect(200)).body.likeCount, 2);
    assert.equal((await request(app).put(url).set(auth('admin')).send({ liked: false }).expect(200)).body.likeCount, 1);
    await request(app).put(url).set(auth('omar')).send({ liked: 'yes' }).expect(400);

    const asOmar = await request(app).get(`/api/community/posts/${projectId}`).set(auth('omar')).expect(200);
    assert.equal(asOmar.body.post.liked, true);
    const asGuest = await request(app).get(`/api/community/posts/${projectId}`).expect(200);
    assert.equal(asGuest.body.post.liked, false);
    assert.equal(asGuest.body.post.likeCount, 1);
    // An expired or broken token reads like a guest instead of failing.
    await request(app).get(`/api/community/posts/${projectId}`).set('Authorization', 'Bearer broken').expect(200);
  });

  test('questions get comments, replies and an accepted answer', async () => {
    const q = await request(app)
      .post('/api/community/posts')
      .set(auth('omar'))
      .send({ kind: 'question', title: 'Why does my flexbox overflow?', body: 'The cards go off the screen on phones.', tags: ['CSS'] })
      .expect(201);
    questionId = q.body.post.id;

    const c1 = await request(app)
      .post(`/api/community/posts/${questionId}/comments`)
      .set(auth('sara'))
      .send({ body: 'Add flex-wrap: wrap to the container.' })
      .expect(201);
    assert.equal(c1.body.comment.author.level, 'intermediate');
    const reply = await request(app)
      .post(`/api/community/posts/${questionId}/comments`)
      .set(auth('omar'))
      .send({ body: 'That fixed it, thanks!', parentId: c1.body.comment.id })
      .expect(201);
    // A reply to a reply joins the same thread (one level deep).
    const deeper = await request(app)
      .post(`/api/community/posts/${questionId}/comments`)
      .set(auth('sara'))
      .send({ body: 'Happy to help.', parentId: reply.body.comment.id })
      .expect(201);
    assert.equal(deeper.body.comment.parentId, c1.body.comment.id);
    // A comment from another post can't be the parent.
    await request(app)
      .post(`/api/community/posts/${projectId}/comments`)
      .set(auth('sara'))
      .send({ body: 'Wrong thread', parentId: c1.body.comment.id })
      .expect(404);
    await request(app).post(`/api/community/posts/${questionId}/comments`).set(auth('sara')).send({ body: '   ' }).expect(400);

    // Only the question's writer picks the answer, and only on a question.
    await request(app).put(`/api/community/posts/${questionId}/answer`).set(auth('sara')).send({ commentId: c1.body.comment.id }).expect(403);
    await request(app).put(`/api/community/posts/${projectId}/answer`).set(auth('sara')).send({ commentId: c1.body.comment.id }).expect(400);
    await request(app).put(`/api/community/posts/${questionId}/answer`).set(auth('omar')).send({ commentId: c1.body.comment.id }).expect(200);

    const page = await request(app).get(`/api/community/posts/${questionId}`).expect(200);
    assert.equal(page.body.post.solved, true);
    assert.equal(page.body.post.commentCount, 3);
    assert.deepEqual(
      page.body.comments.map((c) => [c.body, c.accepted, c.parentId]),
      [
        ['Add flex-wrap: wrap to the container.', true, null],
        ['That fixed it, thanks!', false, c1.body.comment.id],
        ['Happy to help.', false, c1.body.comment.id],
      ]
    );

    // Editing is for the writer; removing is for the writer, the post's writer or a supervisor.
    await request(app).patch(`/api/community/comments/${c1.body.comment.id}`).set(auth('omar')).send({ body: 'Changed' }).expect(403);
    const edited = await request(app)
      .patch(`/api/community/comments/${c1.body.comment.id}`)
      .set(auth('sara'))
      .send({ body: 'Add `flex-wrap: wrap` to the container.' })
      .expect(200);
    assert.ok(edited.body.comment.editedAt);
    assert.equal(edited.body.comment.accepted, true);
    await request(app).delete(`/api/community/comments/${deeper.body.comment.id}`).set(auth('omar')).expect(204);
  });

  test('the feed filters by kind, technology and words, and sorts by likes', async () => {
    await request(app).post('/api/community/posts').set(auth('omar')).send({ kind: 'post', title: '100% done with my plan_1' }).expect(201);

    const all = await request(app).get('/api/community/posts').expect(200);
    assert.equal(all.body.total, 3);
    assert.equal(all.body.posts[0].title, '100% done with my plan_1', 'newest first');

    const questions = await request(app).get('/api/community/posts?kind=question').expect(200);
    assert.deepEqual(questions.body.posts.map((p) => p.id), [questionId]);
    const css = await request(app).get('/api/community/posts?tag=Css').expect(200);
    assert.equal(css.body.total, 2);
    // % and _ in a search are plain characters.
    const percent = await request(app).get(`/api/community/posts?q=${encodeURIComponent('100%')}`).expect(200);
    assert.equal(percent.body.total, 1);
    const none = await request(app).get(`/api/community/posts?q=${encodeURIComponent('%_')}`).expect(200);
    assert.equal(none.body.total, 0);
    // The database takes no NUL character: the mistake of the sender, not a server error.
    await request(app).get('/api/community/posts?q=a%00b').expect(400);
    const top = await request(app).get('/api/community/posts?sort=top').expect(200);
    assert.equal(top.body.posts[0].id, projectId, 'the liked project comes first');

    const tags = await request(app).get('/api/community/tags').expect(200);
    assert.deepEqual(tags.body.tags[0], { tag: 'CSS', count: 2 }, 'one entry whatever the case');
  });

  test('writers edit their posts; supervisors can remove any post', async () => {
    await request(app).patch(`/api/community/posts/${projectId}`).set(auth('omar')).send({ kind: 'post', title: 'Mine now' }).expect(403);
    const edited = await request(app)
      .patch(`/api/community/posts/${projectId}`)
      .set(auth('sara'))
      .send({ kind: 'project', title: 'My portfolio (v2)', tags: ['React'], attachments: [imageId] })
      .expect(200);
    assert.equal(edited.body.post.title, 'My portfolio (v2)');
    assert.deepEqual(edited.body.post.tags, ['React']);
    assert.deepEqual(edited.body.post.attachments.map((a) => a.id), [imageId], 'the zip was removed');
    await request(app).get(`/api/community/files/${zipId}`).expect(404);

    // Turning a question into a post clears its accepted answer.
    await request(app).patch(`/api/community/posts/${questionId}`).set(auth('omar')).send({ kind: 'post', title: 'Flexbox overflow (solved)' }).expect(200);
    assert.equal((await request(app).get(`/api/community/posts/${questionId}`).expect(200)).body.post.solved, false);

    await request(app).delete(`/api/community/posts/${projectId}`).set(auth('omar')).expect(403);
    await request(app).delete(`/api/community/posts/${projectId}`).set(auth('admin')).expect(204);
    await request(app).get(`/api/community/posts/${projectId}`).expect(404);
    await request(app).get(`/api/community/files/${imageId}`).expect(404);

    const stats = await request(app).get('/api/admin/stats').set(auth('admin')).expect(200);
    assert.equal(stats.body.community.posts, 2);
    assert.equal(stats.body.community.questions, 0);
    assert.equal(stats.body.ai.enabled, false);
  });
});
