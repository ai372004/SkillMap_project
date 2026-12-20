// The demo opens with a supervisor account and ten students spread along the
// journey, so every screen (including the supervisor's) has something to show.
// Answers are picked to steer each student to a track and a level, then scored
// by the server's own scoring code.
import { TRACK_IDS, TRACK_QUIZ, getTrackContent, isTrack } from './content.js';
import { pickLevelTest, scoreLevelTest, scoreTrackQuiz } from '../../server/src/services/scoring.js';

export const DEMO_ADMIN = { email: 'admin@skillmap.test', password: 'admin1234' };
export const DEMO_STUDENT = { email: 'omar@example.com', password: 'student123' };

// No-login demo (VITE_DEMO_GUEST=1): one visitor, already signed in, with no
// other students. They have done the track quiz and level test so every page has content.
export const GUEST_MODE = Boolean(import.meta.env.VITE_DEMO_GUEST);
export const DEMO_GUEST = { email: 'visitor@skillmap.demo', password: 'visitor-demo' };

const DAY = 24 * 60 * 60 * 1000;
const STAGES = ['registered', 'quiz', 'level', 'plan', 'submitted', 'revision', 'approved'];

// name, email, how far they got, aimed track, how well they do in the level test (0–1), days since last visit
const ALL_STUDENTS = [
  ['عمر خالد', 'omar@example.com', 'approved', 'frontend', 0.6, 0],
  ['مريم حسن', 'mariam@example.com', 'submitted', 'uiux', 0.4, 0],
  ['يوسف إبراهيم', 'youssef@example.com', 'plan', 'backend', 0.75, 2],
  ['نور الهدى علي', 'nour@example.com', 'level', 'data', 0.5, 3],
  ['كريم مصطفى', 'karim@example.com', 'quiz', 'data', 0, 11],
  ['سلمى عادل', 'salma@example.com', 'quiz', 'uiux', 0, 4],
  ['أحمد طارق', 'ahmed.t@example.com', 'registered', null, 0, 13],
  ['هنا محمود', 'hana@example.com', 'level', 'frontend', 0.3, 9],
  ['ليلى سامي', 'laila@example.com', 'revision', 'backend', 0.45, 2],
  ['زياد وليد', 'ziad@example.com', 'registered', null, 0, 0],
];
const STUDENTS = GUEST_MODE ? [['زائر', DEMO_GUEST.email, 'plan', 'frontend', 0.6, 0]] : ALL_STUDENTS;

const iso = (ms) => new Date(ms).toISOString();

// The option on each question that gives the most points to `track`.
function quizAnswersFor(track) {
  return Object.fromEntries(
    TRACK_QUIZ.questions.map((q) => {
      const best = [...q.options].sort((a, b) => (b.points?.[track] || 0) - (a.points?.[track] || 0))[0];
      return [q.id, best.id];
    })
  );
}

// Right answers on roughly `skill` of the questions, spread across the test.
function levelAnswersFor(questions, skill) {
  return Object.fromEntries(
    questions.map((q, i) => {
      const right = (i * 7) % 10 < skill * 10;
      const wrong = q.options.find((o) => o.id !== q.answer);
      return [q.id, right ? q.answer : wrong.id];
    })
  );
}

// ---------- Community ----------

// Small drawings standing in for screenshots, so the demo's posts have images.
const svg = (body, w = 800, h = 500) =>
  `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>`
  )}`;

const PORTFOLIO = svg(
  `<rect width="800" height="500" fill="#edf3ee"/><rect x="40" y="30" width="720" height="440" rx="14" fill="#fff" stroke="#c8d1cb"/>` +
    `<rect x="40" y="30" width="720" height="38" rx="14" fill="#1d5e50"/><circle cx="66" cy="49" r="6" fill="#c9a23c"/>` +
    `<circle cx="86" cy="49" r="6" fill="#fff" opacity=".6"/><rect x="80" y="100" width="300" height="26" rx="6" fill="#16201c"/>` +
    `<rect x="80" y="140" width="380" height="12" rx="6" fill="#57615c"/><rect x="80" y="162" width="320" height="12" rx="6" fill="#57615c"/>` +
    `<rect x="80" y="196" width="140" height="40" rx="20" fill="#1d5e50"/><circle cx="600" cy="170" r="80" fill="#c9a23c" opacity=".85"/>` +
    [0, 1, 2]
      .map(
        (i) => `<rect x="${80 + i * 220}" y="290" width="190" height="140" rx="12" fill="#f6f7f3" stroke="#e2e7e2"/>`
      )
      .join('')
);

const DASHBOARD = svg(
  `<rect width="800" height="500" fill="#16191d"/><rect x="30" y="30" width="740" height="440" rx="14" fill="#24282c"/>` +
    `<rect x="60" y="60" width="220" height="20" rx="6" fill="#f2f3ef"/>` +
    [120, 210, 160, 260, 230, 300, 280]
      .map(
        (h, i) =>
          `<rect x="${70 + i * 60}" y="${420 - h}" width="38" height="${h}" rx="6" fill="${i % 2 ? '#a6b46e' : '#c9a23c'}"/>`
      )
      .join('') +
    `<polyline points="500,360 560,300 620,320 680,240 730,200" fill="none" stroke="#a6b46e" stroke-width="6" stroke-linecap="round"/>` +
    `<circle cx="615" cy="150" r="55" fill="none" stroke="#c9a23c" stroke-width="22"/>`
);

const OVERFLOW = svg(
  `<rect width="600" height="460" fill="#f6f7f3"/><rect x="200" y="20" width="200" height="420" rx="26" fill="#fff" stroke="#16201c" stroke-width="4"/>` +
    [0, 1, 2]
      .map(
        (i) =>
          `<rect x="${215 + i * 150}" y="110" width="135" height="170" rx="10" fill="${i < 1 ? '#1d5e50' : '#d92d4e'}" opacity=".85"/>`
      )
      .join('') +
    `<text x="300" y="330" font-family="sans-serif" font-size="22" text-anchor="middle" fill="#b42318">overflow!</text>`,
  600,
  460
);

/** Adds the community: a few posts, comments and likes by the demo's people. */
export function seedCommunity(db) {
  Object.assign(db, { posts: [], comments: [], likes: [], files: [], submissionCode: {}, aiUsage: {}, aiDrafts: {} });
  const by = (email) =>
    db.users.find((u) => u.email === email) || db.users.find((u) => u.role === 'student') || db.users[0];
  const admin = db.users.find((u) => u.role === 'admin');
  const now = Date.now();
  const ago = (hours) => iso(now - hours * 60 * 60 * 1000);
  const next = () => `c${(db.seq += 1).toString(36)}`;
  const image = (user, name, url, width, height) => {
    const file = {
      id: next(),
      user: user.id,
      kind: 'image',
      name,
      mimeType: 'image/svg+xml',
      size: url.length,
      width,
      height,
      url,
      createdAt: ago(80),
    };
    db.files.push(file);
    return file.id;
  };
  const post = (user, hours, fields) => {
    const p = {
      id: next(),
      user: user.id,
      tags: [],
      attachments: [],
      projectUrl: null,
      repoUrl: null,
      track: null,
      body: '',
      ...fields,
      createdAt: ago(hours),
      updatedAt: ago(hours),
    };
    db.posts.push(p);
    return p;
  };
  const comment = (p, user, hours, body, extra = {}) => {
    const c = {
      id: next(),
      post: p.id,
      user: user.id,
      parentId: null,
      body,
      accepted: false,
      attachments: [],
      createdAt: ago(hours),
      editedAt: null,
      ...extra,
    };
    db.comments.push(c);
    return c;
  };
  const like = (p, ...people) => people.forEach((u) => db.likes.push({ post: p.id, user: u.id }));

  const omar = by('omar@example.com');
  const mariam = by('mariam@example.com');
  const youssef = by('youssef@example.com');
  const nour = by('nour@example.com');
  const hana = by('hana@example.com');

  post(admin, 72, {
    kind: 'post',
    title: 'أهلًا بكم في مجتمع skillmap',
    body: 'هنا تعرضون مشاريعكم وتسألون عمّا يقف أمامكم. شاركوا الصور والروابط والكود، وساعدوا زملاءكم بالرد على أسئلتهم.\n\nبالتوفيق للجميع!',
  });

  const portfolio = post(omar, 26, {
    kind: 'project',
    track: 'frontend',
    title: 'موقعي الشخصي (Portfolio) بـ HTML و CSS',
    body: 'أول موقع كامل أعمله بعد خطة المستوى المتوسط: صفحة رئيسية، قسم للمشاريع، ونموذج تواصل.\n\nأكثر حاجة تعلمتها: **Flexbox** و **Grid** وإزاي أخلي الصفحة تشتغل على الموبايل بـ `media queries`.',
    tags: ['HTML', 'CSS', 'JavaScript'],
    projectUrl: 'https://example.com/omar-portfolio',
    repoUrl: 'https://example.com/omar-portfolio/code',
  });
  portfolio.attachments.push(image(omar, 'portfolio.svg', PORTFOLIO, 800, 500));
  like(portfolio, mariam, youssef, nour, admin);
  const c1 = comment(portfolio, mariam, 20, 'التصميم نظيف جدًا! الألوان مريحة والخط واضح.');
  comment(portfolio, omar, 19, 'شكرًا يا مريم، استخدمت ألوان شعار skillmap نفسها.', { parentId: c1.id });
  comment(portfolio, admin, 12, 'عمل ممتاز يا عمر. جرّب تضيف `alt` لكل الصور عشان قارئات الشاشة.');

  const question = post(hana, 9, {
    kind: 'question',
    track: 'frontend',
    title: 'الكروت بتطلع برا الشاشة على الموبايل، أعمل إيه؟',
    body: 'عاملة 3 كروت جنب بعض بـ Flexbox، على الكمبيوتر تمام لكن على الموبايل بيطلعوا برا الشاشة:\n\n```css\n.cards {\n  display: flex;\n}\n.card {\n  width: 300px;\n}\n```',
    tags: ['CSS', 'Flexbox'],
  });
  question.attachments.push(image(hana, 'overflow.svg', OVERFLOW, 600, 460));
  like(question, omar);
  const answer = comment(
    question,
    omar,
    7,
    'ضيفي `flex-wrap: wrap` للـ container، وخلي عرض الكارت مرن:\n\n```css\n.cards {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 16px;\n}\n.card {\n  flex: 1 1 260px;\n}\n```',
    { accepted: true }
  );
  comment(question, hana, 6, 'اشتغلت! شكرًا جدًا 🙏', { parentId: answer.id });

  const dashboard = post(nour, 50, {
    kind: 'project',
    track: 'data',
    title: 'Dashboard لتحليل مبيعات متجر إلكتروني',
    body: 'حللت بيانات مبيعات سنة كاملة: أكثر المنتجات مبيعًا، والمبيعات حسب الشهر، ونسبة العملاء اللي بيرجعوا يشتروا تاني.\n\nالأدوات: Python (pandas) للتنظيف و Power BI للعرض.',
    tags: ['Python', 'pandas', 'Power BI'],
    repoUrl: 'https://example.com/nour-sales-analysis',
  });
  dashboard.attachments.push(image(nour, 'dashboard.svg', DASHBOARD, 800, 500));
  like(dashboard, omar, youssef);
  comment(dashboard, youssef, 30, 'فكرة نسبة العملاء اللي بيرجعوا حلوة جدًا. عملتيها بـ SQL ولا pandas؟');
}

export function seedDemo() {
  const db = { version: 2, seq: 0, users: [], trackResults: [], levelResults: [], submissions: [] };
  const id = () => `s${(db.seq += 1).toString(36)}`;
  const start = Date.now() - 20 * DAY;

  const admin = {
    id: id(),
    name: 'المشرف',
    email: DEMO_ADMIN.email,
    password: DEMO_ADMIN.password,
    role: 'admin',
    university: '',
    academicYear: '',
    recommendedTrack: null,
    chosenTrack: null,
    tokenVersion: 0,
    mustChangePassword: false,
    lastSeenAt: null,
    planDone: [],
    createdAt: iso(start),
    updatedAt: iso(start),
  };
  db.users.push(admin);

  STUDENTS.forEach(([name, email, stage, track, skill, idleDays], n) => {
    const reached = (s) => STAGES.indexOf(stage) >= STAGES.indexOf(s);
    const lastSeen = Date.now() - idleDays * DAY - n * 60 * 60 * 1000;
    let t = Math.min(lastSeen - 2 * DAY, start + n * DAY); // each step happens a little after the previous one
    const step = () => iso((t += 3 * 60 * 60 * 1000));
    const userId = id();
    const user = {
      id: userId,
      name,
      email,
      password: GUEST_MODE ? DEMO_GUEST.password : 'student123',
      role: 'student',
      university: GUEST_MODE ? '' : 'جامعة الإسكندرية',
      academicYear: ['الأولى', 'الثانية', 'الثالثة', 'الرابعة'][n % 4],
      recommendedTrack: null,
      chosenTrack: null,
      tokenVersion: 0,
      mustChangePassword: false,
      lastSeenAt: iso(lastSeen),
      planDone: [],
      createdAt: iso(t),
      updatedAt: iso(t),
    };
    db.users.push(user);
    if (!reached('quiz')) return;

    const quiz = scoreTrackQuiz(quizAnswersFor(isTrack(track) ? track : TRACK_IDS[0]));
    const quizAt = step();
    db.trackResults.push({ id: id(), user: userId, ...quiz, createdAt: quizAt, updatedAt: quizAt });
    user.recommendedTrack = quiz.recommendedTrack;
    user.chosenTrack = quiz.recommendedTrack;
    if (!reached('level')) return;

    const chosen = user.chosenTrack;
    const drawn = pickLevelTest(chosen, `seed:${email}`);
    const { review: _review, ...level } = scoreLevelTest(chosen, levelAnswersFor(drawn, skill), drawn);
    const levelAt = step();
    db.levelResults.push({ id: id(), user: userId, track: chosen, ...level, createdAt: levelAt, updatedAt: levelAt });
    if (!reached('plan')) return;

    const content = getTrackContent(chosen);
    const steps = content.plans[level.level].steps;
    user.planDone = steps.slice(0, stage === 'approved' ? 3 : 2).map((s) => `${chosen}:${level.level}:${s.id}`);
    if (!reached('submitted')) return;

    const task = content.tasks.find((x) => x.level === level.level);
    const sentAt = step();
    const submission = {
      id: id(),
      user: userId,
      taskId: task.id,
      track: chosen,
      level: task.level,
      link: `https://github.com/${email.split('@')[0]}/${task.id}`,
      notes: '',
      status: 'pending',
      feedback: '',
      reviewedBy: null,
      reviewedAt: null,
      seenByStudent: true,
      createdAt: sentAt,
      updatedAt: sentAt,
    };
    db.submissions.push(submission);
    if (stage === 'revision' || stage === 'approved') {
      const reviewedAt = step();
      Object.assign(submission, {
        status: stage === 'approved' ? 'approved' : 'needs_revision',
        feedback:
          stage === 'approved'
            ? 'عمل ممتاز، الصفحة واضحة ومنظمة.'
            : 'أضف ملف README يشرح طريقة التشغيل ثم أعد التسليم.',
        reviewedBy: admin.id,
        reviewedAt,
        updatedAt: reviewedAt,
      });
    }
  });

  seedCommunity(db);
  return db;
}
