// What the home page shows of a sample student's journey, in both languages.
// It is the story of Omar, the first student of the sample data on the server
// (server/src/content/sampleStudents.js); homeExample.test.js keeps the two alike.
import { EXAMPLE_CODE } from '../../certificates.js';

const daysAgo = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

export const TRACK = 'frontend';
export const NAME = { ar: 'عمر خالد', en: 'Omar Khaled' };

// 1. How well each track fits.
export const MATCH = [
  { track: 'frontend', percent: 67 },
  { track: 'uiux', percent: 24 },
  { track: 'backend', percent: 7 },
  { track: 'data', percent: 7 },
];

// 2. The two level tests, and what the first one said to work on.
export const ATTEMPTS = [
  { level: 'beginner', percent: 37, createdAt: daysAgo(19.9) },
  { level: 'intermediate', percent: 60, createdAt: daysAgo(11) },
];
export const WEAK_TOPICS = [
  { title: { ar: 'أساسيات JavaScript', en: 'JavaScript basics' }, wrong: 3, total: 4 },
  { title: { ar: 'CSS والتخطيط', en: 'CSS and layout' }, wrong: 1, total: 1 },
];

// 3. A step of the plan. On the site only the server knows the right answer.
export const ANSWER = 'a';
export const EXPLAIN = {
  ar: 'نمرر اسم الدالة بلا أقواس، فتُستدعى عند الضغط. لو كتبنا `save()` لعملت فورًا عند قراءة السطر.',
  en: 'We pass the function name without brackets, so it is called on the click. Writing `save()` would run it at once, when the line is read.',
};
export const STEP = {
  hours: 20,
  title: WEAK_TOPICS[0].title,
  details: {
    ar: 'المتغيرات، الشروط، الحلقات، الدوال، المصفوفات، والتعامل مع الـ DOM والأحداث. نفّذ المهمة الثانية.',
    en: 'Variables, conditions, loops, functions, arrays, and working with the DOM and events. Complete task 2.',
  },
  test: { wrong: WEAK_TOPICS[0].wrong, total: WEAK_TOPICS[0].total },
  lessons: [
    {
      title: 'كورس JavaScript بالعربي (Elzero)',
      url: 'https://elzero.org/category/courses/javascript/',
      lang: 'ar',
      type: 'course',
    },
    { title: 'دروس JavaScript الحديثة', url: 'https://ar.javascript.info/', lang: 'ar', type: 'docs' },
    {
      title: 'JavaScript بالعربي: Create And Append Elements',
      url: 'https://www.youtube.com/watch?v=JNCu3XIjluk',
      lang: 'ar',
      type: 'video',
    },
  ],
  check: {
    q: {
      ar: "ماذا يفعل هذا السطر؟ `button.addEventListener('click', save)`",
      en: "What does this line do? `button.addEventListener('click', save)`",
    },
    options: [
      {
        id: 'b',
        text: {
          ar: 'يشغّل `save` مرة واحدة الآن ثم يحذف الزر',
          en: 'Runs `save` once now, then removes the button',
        },
      },
      {
        id: 'a',
        text: {
          ar: 'يشغّل الدالة `save` كلما ضغط المستخدم الزر',
          en: 'Runs the `save` function each time the button is clicked',
        },
      },
      {
        id: 'c',
        text: { ar: 'يضغط الزر تلقائيًا كل ثانية', en: 'Clicks the button by itself every second' },
      },
      { id: 'd', text: { ar: 'يحفظ الصفحة على جهاز المستخدم', en: "Saves the page on the user's device" } },
    ],
  },
};

// 4. The review of the code sent for the second task, and one of the questions about it.
export const REVIEW = {
  ar: {
    score: 84,
    verdict: 'pass',
    summary: 'القائمة تعمل كما تطلب المهمة. أهم ما يحتاج إصلاحًا هو عرض نص المستخدم بـ `innerHTML`.',
    notes: [
      {
        kind: 'fix',
        file: 'app.js',
        line: 16,
        text: 'نص المهمة يوضع داخل `innerHTML`، فلو كُتب فيه وسم HTML سينفذه المتصفح. اعرض النص بـ `textContent`، وأضف زر الحذف كعنصر منفصل.',
        fix: "li.textContent = task.text;\nconst button = document.createElement('button');\nbutton.textContent = 'حذف';\nli.append(button);",
      },
      {
        kind: 'good',
        file: 'app.js',
        line: 8,
        text: 'الحفظ في دالة واحدة تُستدعى بعد كل تغيير، فلا يختلف ما على الشاشة عمّا هو محفوظ.',
      },
    ],
  },
  en: {
    score: 84,
    verdict: 'pass',
    summary:
      'The list does everything the task asks for. The main thing to fix is showing the user’s text with `innerHTML`.',
    notes: [
      {
        kind: 'fix',
        file: 'app.js',
        line: 16,
        text: 'The task text goes into `innerHTML`, so an HTML tag typed in it would run in the browser. Show the text with `textContent`, and add the delete button as a separate element.',
        fix: "li.textContent = task.text;\nconst button = document.createElement('button');\nbutton.textContent = 'Delete';\nli.append(button);",
      },
      {
        kind: 'good',
        file: 'app.js',
        line: 8,
        text: 'Saving is one function, called after every change, so the screen never differs from what is stored.',
      },
    ],
  },
};
export const QUESTION = {
  file: 'app.js',
  line: 18,
  code: "    li.querySelector('button').addEventListener('click', (event) => {\n      event.stopPropagation();\n      remove(index);\n    });",
  result: 'clear',
  question: {
    ar: 'لماذا تحتاج هنا إلى `stopPropagation`؟ ماذا يحدث لو حذفت السطر؟',
    en: 'Why do you need `stopPropagation` here? What happens if you delete the line?',
  },
  answer: {
    ar: 'عشان الضغطة على حذف كانت بتوصل للـ li كمان، فالمهمة اللي بعدها كانت بتتعلم مكتملة لوحدها.',
    en: 'Clicking delete also reached the li, so the next task was marked as done by itself.',
  },
  comment: {
    ar: 'صحيح، ووصفت الخطأ الذي يظهر للمستخدم بدقة.',
    en: 'Right, and an exact description of the bug the user would see.',
  },
};

// 5. The certificate of the level.
export const CERTIFICATE = { code: EXAMPLE_CODE, level: 'beginner', completedAt: daysAgo(12) };

// A question to the assistant about that review.
export const CHAT = {
  ar: {
    question: 'المراجعة بتقول أستخدم textContent بدل innerHTML. إيه الفرق؟',
    answer:
      '`innerHTML` يقرأ النص على أنه HTML، فلو كُتب وسم داخل اسم المهمة سينفذه المتصفح. أما `textContent` فيعرض النص كما كُتب:\n\n```js\nli.textContent = task.text;\n```\n\nفي خطتك درس يضيف العناصر بهذه الطريقة، في خطوة «أساسيات JavaScript»: [Create And Append Elements](https://www.youtube.com/watch?v=JNCu3XIjluk)',
  },
  en: {
    question: 'The review says to use textContent instead of innerHTML. What is the difference?',
    answer:
      '`innerHTML` reads the text as HTML, so a tag typed into a task name would run in the browser. `textContent` shows the text exactly as it was written:\n\n```js\nli.textContent = task.text;\n```\n\nYour plan has a lesson that adds elements this way, in the step “JavaScript basics”: [Create And Append Elements](https://www.youtube.com/watch?v=JNCu3XIjluk)',
  },
};
