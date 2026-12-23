// The demo opens with a supervisor account and the ten sample students, so
// every screen (including the supervisor's) has something to show. They are
// the same students a fresh real site can start with: what each one did is
// worked out by the server's sampleHistory.js and only stored here.
import { isTrack } from './content.js';
import { SAMPLE_POSTS, SAMPLE_REPORT } from '../../server/src/content/samplePosts.js';
import { SAMPLE_PASSWORD, SAMPLE_STUDENTS, SAMPLE_UNIVERSITY } from '../../server/src/content/sampleStudents.js';
import { sampleHistory } from '../../server/src/services/sampleHistory.js';
import { notify, reviewOf } from './oversight.js';

export const DEMO_ADMIN = { email: 'admin@skillmap.test', password: 'admin1234' };
export const DEMO_STUDENT = { email: 'omar@example.com', password: SAMPLE_PASSWORD };

// No-login demo (VITE_DEMO_GUEST=1): one visitor, already signed in, with no
// other students. They have done the track quiz and level test so every page has content.
export const GUEST_MODE = Boolean(import.meta.env.VITE_DEMO_GUEST);
export const DEMO_GUEST = { email: 'visitor@skillmap.demo', password: 'visitor-demo' };
const GUEST = {
  name: 'زائر',
  email: DEMO_GUEST.email,
  academicYear: '',
  joined: 3,
  lastSeen: 0,
  track: 'frontend',
  levels: [{ tested: 2.8, right: [4, 4, 2], steps: [2, 1], tasks: [] }],
};

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const iso = (time) => new Date(time).toISOString();
const hoursAgo = (hours) => iso(Date.now() - hours * HOUR);

// The sample files, put inside the demo's one html file by the build.
const PICTURES = import.meta.glob('../../server/src/content/sample/*.webp', {
  eager: true,
  query: '?inline',
  import: 'default',
});
const CODE = import.meta.glob('../../server/src/content/sample/code/*/*', {
  eager: true,
  query: '?raw',
  import: 'default',
});

/** The picture of a sample post. The saved data keeps its name only: a browser has little room. */
export const samplePicture = (name) => PICTURES[`../../server/src/content/sample/${name}.webp`];

const codeOf = (project) =>
  Object.entries(CODE)
    .map(([path, content]) => [...path.split('/').slice(-2), content])
    .filter(([folder]) => folder === project)
    .map(([, name, content]) => ({ name, content }));

/** The version of the saved data; server.js brings older ones up to it. */
export const VERSION = 5;

// ---------- Students ----------

function addSubmission(db, next, admin, user, { level }, sample) {
  const { taskId, link, status, feedback, sentAt, reviewedAt, files, review, explanation } = sample;
  const submission = {
    id: next('s'),
    user: user.id,
    taskId,
    track: user.chosenTrack,
    level,
    link,
    notes: '',
    status,
    feedback,
    reviewedBy: reviewedAt && admin.id,
    reviewedAt: reviewedAt && iso(reviewedAt),
    seenByStudent: !reviewedAt || Date.now() - reviewedAt > DAY,
    createdAt: iso(sentAt),
    updatedAt: iso(reviewedAt ?? sentAt),
    files: files.map((f) => ({ name: f.name, size: f.content.length })),
    codeSource: files.length ? 'upload' : null,
    codeVersion: files.length ? 1 : 0,
    review: null,
    explanation: null,
  };
  db.submissions.push(submission);
  db.submissionCode[submission.id] = files;
  if (review) submission.review = { submissionId: submission.id, ...review, createdAt: iso(review.createdAt) };
  if (explanation) {
    const { lang, askedAt, answeredAt, score, summary, questions, answers, marks } = explanation;
    submission.explanation = {
      id: next('s'),
      attempt: 1,
      lang,
      askedAt: iso(askedAt),
      answeredAt: iso(answeredAt),
      score,
      summary,
      questions: questions.map(({ expected: _e, ...q }, i) => ({ ...q, answer: answers[i], ...marks[i] })),
    };
    db.explainKeys[submission.id] = questions.map((q) => q.expected);
  }
  return submission;
}

function addStudent(db, next, admin, bell, student) {
  const { name, email, academicYear, createdAt, lastSeenAt, track, quiz, levels } = student;
  const user = {
    id: next('s'),
    name,
    email,
    password: GUEST_MODE ? DEMO_GUEST.password : SAMPLE_PASSWORD,
    role: 'student',
    university: GUEST_MODE ? '' : SAMPLE_UNIVERSITY,
    academicYear,
    recommendedTrack: quiz?.recommendedTrack ?? null,
    chosenTrack: track,
    tokenVersion: 0,
    mustChangePassword: false,
    lastSeenAt: iso(lastSeenAt),
    planDone: [],
    createdAt: iso(createdAt),
    updatedAt: iso(createdAt),
  };
  db.users.push(user);
  if (!quiz) return;
  const { at: quizAt, ...trackResult } = quiz;
  db.trackResults.push({
    id: next('s'),
    user: user.id,
    ...trackResult,
    createdAt: iso(quizAt),
    updatedAt: iso(quizAt),
  });

  for (const { result, at, steps, submissions, certificate } of levels) {
    const { review: _review, ...scored } = result;
    const saved = { id: next('s'), user: user.id, track, ...scored, createdAt: iso(at), updatedAt: iso(at) };
    db.levelResults.push(saved);
    const wrong = email === SAMPLE_REPORT.by && reviewOf(saved).find((q) => !q.isCorrect);
    if (wrong) {
      const about = { user: user.id, result: saved.id, question: wrong.id, note: SAMPLE_REPORT.note };
      const createdAt = hoursAgo(SAMPLE_REPORT.hours);
      db.questionReports.push({ id: next('r'), ...about, status: 'open', reply: '', createdAt });
    }
    user.planDone.push(...steps.map((step) => `${track}:${result.level}:${step.id}`));
    for (const sample of submissions) {
      const submission = addSubmission(db, next, admin, user, result, sample);
      if (!submission.reviewedAt) continue;
      const about = { submission: submission.id, createdAt: submission.reviewedAt };
      bell.push({ userId: user.id, actorId: admin.id, kind: 'task_review', ...about });
    }
    if (certificate) {
      const { code, showWork, completedAt } = certificate;
      const about = { track, level: result.level, completedAt: iso(completedAt), showWork, withdrawn: false };
      db.certificates.push({ code, user: user.id, ...about });
      bell.push({
        userId: user.id,
        actorId: null,
        kind: 'certificate',
        certificate: code,
        createdAt: iso(completedAt),
      });
    }
  }
}

// ---------- Community ----------

function addPosts(db, next, bell) {
  const admin = db.users.find((u) => u.role === 'admin');
  // In the no-login demo there is one student, who then wrote everything.
  const by = (who) =>
    (who === 'admin' ? admin : db.users.find((u) => u.email === who) || db.users.find((u) => u.role === 'student')).id;

  for (const sample of SAMPLE_POSTS) {
    const at = hoursAgo(sample.hours);
    const post = {
      id: next('c'),
      user: by(sample.by),
      kind: sample.kind,
      track: isTrack(sample.track) ? sample.track : null,
      title: sample.title,
      body: sample.body,
      tags: sample.tags,
      projectUrl: sample.projectUrl ?? null,
      repoUrl: null,
      attachments: [],
      createdAt: at,
      updatedAt: at,
    };
    db.posts.push(post);
    if (sample.image) {
      const { name, width, height } = sample.image;
      const size = Math.round(samplePicture(name).length * 0.75);
      const file = { kind: 'image', name: `${name}.webp`, mimeType: 'image/webp', size, width, height, sample: name };
      db.files.push({ id: next('c'), user: post.user, post: post.id, ...file, createdAt: at });
      post.attachments.push(db.files.at(-1).id);
    }
    for (const user of new Set(sample.likes.map(by))) db.likes.push({ post: post.id, user });

    const comment = (c, parent = null) => {
      const saved = {
        id: next('c'),
        post: post.id,
        user: by(c.by),
        parentId: parent?.id ?? null,
        body: c.body,
        accepted: !!c.accepted,
        attachments: [],
        createdAt: hoursAgo(c.hours),
        editedAt: null,
      };
      db.comments.push(saved);
      const about = { post: post.id, comment: saved.id };
      const kind = parent ? 'reply' : 'comment';
      bell.push({ userId: (parent ?? post).user, actorId: saved.user, kind, ...about, createdAt: saved.createdAt });
      if (c.accepted) {
        const createdAt = hoursAgo(c.hours - 0.5);
        bell.push({ userId: saved.user, actorId: post.user, kind: 'answer', ...about, createdAt });
      }
      for (const reply of c.replies ?? []) comment(reply, saved);
    };
    for (const c of sample.comments) comment(c);
  }
}

// ---------- All of it ----------

export function seedDemo() {
  const db = {
    version: VERSION,
    seq: 0,
    users: [],
    trackResults: [],
    levelResults: [],
    submissions: [],
    submissionCode: {},
    explainKeys: {},
    certificates: [],
    posts: [],
    comments: [],
    likes: [],
    files: [],
    notifications: [],
    questionReports: [],
    contentReports: [],
    aiUsage: {},
    aiDrafts: {},
    aiSeen: {},
    aiCalls: [],
  };
  const next = (kind) => `${kind}${(db.seq += 1).toString(36)}`;
  const bell = []; // put in order of time at the end

  const start = iso(Date.now() - 21 * DAY);
  const admin = {
    id: next('s'),
    name: 'المشرف',
    ...DEMO_ADMIN,
    role: 'admin',
    university: '',
    academicYear: '',
    recommendedTrack: null,
    chosenTrack: null,
    tokenVersion: 0,
    mustChangePassword: false,
    lastSeenAt: null,
    planDone: [],
    createdAt: start,
    updatedAt: start,
  };
  db.users.push(admin);
  for (const student of sampleHistory({ codeOf, students: GUEST_MODE ? [GUEST] : SAMPLE_STUDENTS }))
    addStudent(db, next, admin, bell, student);
  addPosts(db, next, bell);

  bell.sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1));
  for (const about of bell) notify(db, about);
  for (const n of db.notifications) if (Date.now() - new Date(n.createdAt) > DAY) n.readAt = n.createdAt;
  return db;
}
