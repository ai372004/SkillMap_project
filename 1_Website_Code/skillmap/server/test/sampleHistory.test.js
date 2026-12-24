// The story of the sample students must hold together: what they did comes in
// order, and nobody writes before joining or after their last visit. No
// database needed: npm test
import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { SAMPLE_POSTS } from '../src/content/samplePosts.js';
import { SAMPLE_STUDENTS } from '../src/content/sampleStudents.js';
import { getTrackContent } from '../src/content/index.js';
import { readCertificateCode } from '../src/services/certificateCode.js';
import { sampleHistory } from '../src/services/sampleHistory.js';
import { LEVEL_RETAKE_DAYS } from '../src/services/scoring.js';

const HOUR = 60 * 60 * 1000;
const now = Date.now();
const samples = new URL('../src/content/sample/', import.meta.url);
const codeOf = (name) =>
  readdirSync(new URL(`code/${name}/`, samples)).map((file) => ({
    name: file,
    content: readFileSync(new URL(`code/${name}/${file}`, samples), 'utf8'),
  }));
const history = sampleHistory({ codeOf, now });
const inOrder = (what, times) => {
  const known = times.filter(Boolean).map(Number);
  assert.deepEqual(known, [...known].sort((a, b) => a - b), `${what}: ${times.map((t) => t?.toISOString())}`);
};

describe('the sample students', () => {
  test('lead to the track and level they are meant to have', () => {
    for (const student of history.filter((s) => s.track)) assert.equal(student.quiz.recommendedTrack, student.track, student.name);
    const levels = Object.fromEntries(history.map((s) => [s.email.split('@')[0], s.levels.map((l) => l.result.level)]));
    assert.deepEqual(levels.omar, ['beginner', 'intermediate']);
    assert.deepEqual([levels.youssef, levels.laila, levels.karim, levels.ziad], [['intermediate'], ['beginner'], [], []]);
  });

  test('are the same when Git on Windows changed the line endings of their files', () => {
    const windows = (name) => codeOf(name).map((f) => ({ ...f, content: f.content.replaceAll('\n', '\r\n') }));
    assert.deepEqual(sampleHistory({ codeOf: windows, now }), history);
  });

  test('do things in order, between joining and their last visit', () => {
    for (const { name, createdAt, lastSeenAt, quiz, levels } of history) {
      inOrder(name, [createdAt, quiz?.at, levels[0]?.at, lastSeenAt]);
      if (levels[1]) assert.ok(levels[1].at - levels[0].at >= LEVEL_RETAKE_DAYS * 24 * HOUR, `${name} waits before a new test`);
      for (const { at, steps, submissions } of levels) {
        inOrder(`${name}'s steps`, [at, ...steps.map((s) => s.at), lastSeenAt]);
        for (const { taskId, sentAt, reviewedAt, review, explanation } of submissions) {
          inOrder(`${name}'s ${taskId}`, [at, sentAt, review?.createdAt, explanation?.askedAt, explanation?.answeredAt, lastSeenAt]);
          inOrder(`the reply to ${name}'s ${taskId}`, [explanation?.answeredAt ?? sentAt, reviewedAt]);
        }
      }
    }
  });

  test('one of them earned a certificate, with the number the check page shows as an example', () => {
    const [omar] = history;
    const [first, second] = omar.levels;
    assert.equal(first.steps.length, getTrackContent('frontend').plans.beginner.steps.length);
    assert.equal(readCertificateCode(first.certificate.code), 'SKM-7K4Q-M2XD');
    assert.equal(second.certificate, null);
    assert.ok(omar.levels[1].at > first.certificate.completedAt);
  });

  test('the reviews and explanations point at the lines they talk about', () => {
    const sent = history.flatMap((s) => s.levels.flatMap((l) => l.submissions)).filter((s) => s.review);
    assert.equal(sent.length, 4);
    for (const { taskId, files, review, explanation } of sent) {
      const lines = Object.fromEntries(files.map((f) => [f.name, f.content.split('\n')]));
      // The notes in PostgreSQL wait for the supervisor with a hole to close first.
      assert.equal(review.verdict, taskId === 'be-t3' ? 'needs_work' : 'pass');
      for (const note of review.notes) assert.ok(lines[note.file][note.line - 1].trim(), `${note.file}:${note.line}`);
      assert.equal(explanation.questions.length, 3);
      for (const q of explanation.questions) assert.ok(lines[q.file].join('\n').includes(q.code), q.question);
    }
    // Code that works, and answers that show it wasn't understood: why the questions exist.
    const [laila] = sent.filter((s) => s.taskId === 'be-t2');
    assert.ok(laila.review.score >= 80 && laila.explanation.score < 50 && laila.status === 'needs_revision');
  });
});

describe('the sample community', () => {
  const people = Object.fromEntries(SAMPLE_STUDENTS.map((s) => [s.email, { from: s.joined * 24, to: s.lastSeen * 24 }]));
  const wasHere = (who, hours, what) => {
    if (who === 'admin') return;
    const { from, to } = people[who];
    assert.ok(hours <= from && hours >= to, `${who}: ${what} ${hours} hours ago, here from ${from} to ${to}`);
  };

  test('everyone writes while they are around, and answers what is already there', () => {
    for (const post of SAMPLE_POSTS) {
      wasHere(post.by, post.hours, post.title);
      for (const who of post.likes) if (who !== 'admin') assert.ok(people[who].to < post.hours, `${who} likes "${post.title}"`);
      assert.equal(new Set(post.likes).size, post.likes.length, post.title);
      assert.ok(!post.likes.includes(post.by), post.title);
      for (const comment of post.comments) {
        wasHere(comment.by, comment.hours, comment.body);
        assert.ok(comment.hours < post.hours, comment.body);
        assert.ok(!comment.accepted || post.kind === 'question', comment.body);
        for (const reply of comment.replies ?? []) {
          wasHere(reply.by, reply.hours, reply.body);
          assert.ok(reply.hours < comment.hours, reply.body);
        }
      }
    }
    const hours = SAMPLE_POSTS.map((p) => p.hours);
    assert.deepEqual(hours, [...hours].sort((a, b) => b - a), 'from the oldest to the newest');
  });

  test('the posts fit the limits of a real one, and their pictures exist', () => {
    for (const { title, body, tags, image } of SAMPLE_POSTS) {
      assert.ok(title.length <= 120 && body.length <= 5000 && tags.length <= 8, title);
      if (image) assert.ok(existsSync(new URL(`${image.name}.webp`, samples)), image.name);
    }
  });
});
