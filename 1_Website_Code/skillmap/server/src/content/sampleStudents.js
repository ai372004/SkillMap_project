// The ten sample students, spread along the journey: the same ones on a fresh
// site (services/sampleData.js) and in the offline demo (client/demo/seed.js).
// Times are in days before now (1.5 is a day and a half ago). `likes` is how
// many answers of the track quiz went to other tracks. In `levels`, `right` is
// how many of the five easy, medium and hard questions they got right, and
// `steps` is when they finished each step of the plan. `code` names a folder
// in content/sample/code, reviewed in sampleReviews.js.
export const SAMPLE_PASSWORD = 'student123';
export const SAMPLE_UNIVERSITY = 'جامعة الإسكندرية';

export const SAMPLE_STUDENTS = [
  {
    // The full story: finished the beginner level, got its certificate, took
    // the test again a week later and is close to the next certificate.
    name: 'عمر خالد',
    email: 'omar@example.com',
    academicYear: 'الثالثة',
    joined: 20,
    lastSeen: 0.02,
    track: 'frontend',
    likes: { uiux: 3, backend: 1, data: 1 },
    levels: [
      {
        tested: 19.9,
        right: [4, 2, 1],
        steps: [18.6, 16.5, 14.2, 13],
        tasks: [
          { id: 'fe-t1', sent: 17.1, reply: [16.8, 'approved', 'صفحة مرتبة وتعمل جيدًا على الموبايل.'] },
          {
            id: 'fe-t2',
            sent: 12.4,
            code: 'todo-list',
            reply: [12, 'approved', 'شغل ممتاز وشرح واضح. أصلح ملاحظة innerHTML قبل أن تضع المشروع في معرض أعمالك.'],
          },
        ],
        // The number in the box of the "check a certificate" page.
        certificate: { code: 'SKM-7K4Q-M2XD', showWork: true },
      },
      {
        tested: 11,
        right: [4, 4, 2],
        steps: [8.7, 5.9, 3.1],
        tasks: [
          {
            id: 'fe-t3',
            sent: 1.9,
            code: 'cafe-landing',
            reply: [0.8, 'approved', 'مطابقة للتصميم ومتجاوبة. أضف وصف الصور كما في المراجعة.'],
          },
        ],
      },
    ],
  },
  {
    name: 'مريم حسن',
    email: 'mariam@example.com',
    academicYear: 'الثانية',
    joined: 17,
    lastSeen: 0.05,
    track: 'uiux',
    likes: { frontend: 4 },
    levels: [{ tested: 16.8, right: [4, 2, 1], steps: [12.3, 6.4], tasks: [{ id: 'ux-t1', sent: 1.2 }] }],
  },
  {
    name: 'يوسف إبراهيم',
    email: 'youssef@example.com',
    academicYear: 'الرابعة',
    joined: 16,
    lastSeen: 0.6,
    track: 'backend',
    likes: { data: 3, frontend: 1 },
    levels: [
      {
        tested: 15.7,
        right: [5, 4, 3],
        steps: [10.2, 4.8],
        tasks: [{ id: 'be-t3', sent: 0.7, code: 'notes-postgres' }],
      },
    ],
  },
  {
    name: 'نور الهدى علي',
    email: 'nour@example.com',
    academicYear: 'الرابعة',
    joined: 15,
    lastSeen: 0.65,
    track: 'data',
    likes: { backend: 3 },
    levels: [
      {
        tested: 14.8,
        right: [5, 4, 2],
        steps: [11.1, 7.3, 2.6],
        tasks: [{ id: 'da-t3', sent: 5.5, reply: [4.6, 'approved', 'تحليل منظم، والرسوم تجيب عن الأسئلة التي بدأت بها.'] }],
      },
    ],
  },
  {
    name: 'ليلى سامي',
    email: 'laila@example.com',
    academicYear: 'الثانية',
    joined: 12,
    lastSeen: 1.1,
    track: 'backend',
    likes: { frontend: 3, data: 2 },
    levels: [
      {
        tested: 11.6,
        right: [4, 2, 0],
        steps: [8.9, 5.2],
        tasks: [
          {
            id: 'be-t2',
            sent: 3.2,
            code: 'notes-api',
            reply: [2.4, 'needs_revision', 'الكود يعمل، لكن إجاباتك في «اشرح كودك» لا توضّح مسار التعديل. راجع خطوة Express، وأضف التحقق من العنوان، ثم أعد التسليم.'],
          },
        ],
      },
    ],
  },
  {
    name: 'هنا محمود',
    email: 'hana@example.com',
    academicYear: 'الأولى',
    joined: 6,
    lastSeen: 0.24,
    track: 'frontend',
    likes: { uiux: 4, backend: 1 },
    levels: [{ tested: 5.6, right: [3, 1, 0], steps: [2.2], tasks: [] }],
  },
  {
    name: 'سلمى عادل',
    email: 'salma@example.com',
    academicYear: 'الثالثة',
    joined: 14,
    lastSeen: 8.2,
    track: 'uiux',
    likes: { frontend: 3, data: 1 },
    levels: [],
  },
  {
    name: 'كريم مصطفى',
    email: 'karim@example.com',
    academicYear: 'الأولى',
    joined: 12.4,
    lastSeen: 11.8,
    track: 'data',
    likes: { backend: 4, uiux: 1 },
    levels: [],
  },
  { name: 'أحمد طارق', email: 'ahmed.t@example.com', academicYear: 'الأولى', joined: 13.2, lastSeen: 13, track: null, levels: [] },
  { name: 'زياد وليد', email: 'ziad@example.com', academicYear: 'الثانية', joined: 0.13, lastSeen: 0.01, track: null, levels: [] },
];

export const SAMPLE_EMAILS = SAMPLE_STUDENTS.map((s) => s.email);
