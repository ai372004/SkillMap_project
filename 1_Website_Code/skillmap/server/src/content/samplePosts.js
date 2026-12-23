// The community's sample posts, and one report about a test question: the
// offline demo and the sample students of a fresh site show the same ones.
// `by` is a sample student's email, or 'admin' (the demo only: on a real site
// nobody writes in the supervisor's name). `hours` is how long ago; `image`
// names a picture in content/sample.

// Sent about the first question this student got wrong, so the supervisor has a report to decide on.
export const SAMPLE_REPORT = { by: 'mariam@example.com', hours: 27, note: 'أعتقد أن هناك إجابتين صحيحتين هنا، هل يمكن مراجعة السؤال؟' };

const OMAR = 'omar@example.com';
const MARIAM = 'mariam@example.com';
const YOUSSEF = 'youssef@example.com';
const NOUR = 'nour@example.com';
const LAILA = 'laila@example.com';
const HANA = 'hana@example.com';
const SALMA = 'salma@example.com';
const KARIM = 'karim@example.com';
const AHMED = 'ahmed.t@example.com';
const ZIAD = 'ziad@example.com';

export const SAMPLE_POSTS = [
  {
    by: 'admin',
    hours: 470,
    kind: 'post',
    title: 'أهلًا بكم في مجتمع skillmap',
    body: 'هنا تعرضون مشاريعكم وتسألون عمّا يقف أمامكم. شاركوا الصور والروابط والكود، وساعدوا زملاءكم بالرد على أسئلتهم.\n\nبالتوفيق للجميع!',
    tags: [],
    likes: [OMAR, MARIAM, YOUSSEF, NOUR, SALMA],
    comments: [],
  },
  {
    by: AHMED,
    hours: 315,
    kind: 'question',
    title: 'محتار بين UI/UX و Front-end',
    body: 'سجلت النهارده. بحب الرسم والألوان من زمان، وعاجبني كمان إن الصفحة تشتغل قدامي.\n\nاللي اختار واحد منهم، إيه اللي حسم معاك؟',
    tags: ['UI/UX', 'Front-end'],
    likes: [SALMA, HANA],
    comments: [
      {
        by: MARIAM,
        hours: 314,
        body: 'حل أسئلة المسار الأول، 15 سؤال بيطلعولك نسبة توافقك مع كل مسار. أنا كنت داخلة على برمجة وطلعلي UI/UX.',
      },
      {
        by: OMAR,
        hours: 313,
        body: 'أنا اللي حسم معايا إني كنت بقعد ساعات أظبط CSS من غير ما أزهق. جرّب تعمل صفحة صغيرة وشوف هتنبسط بشكلها أكتر ولا بكودها.',
      },
    ],
  },
  {
    by: KARIM,
    hours: 296,
    kind: 'question',
    track: 'data',
    title: 'Excel ولا Python في بداية مسار Data؟',
    body: 'طلعلي Data في أسئلة المسار، بس عمري ما كتبت سطر كود. أبدأ بـ Excel ولا أدخل على Python على طول؟',
    tags: ['Excel', 'Python'],
    likes: [NOUR],
    comments: [
      {
        by: NOUR,
        hours: 294,
        accepted: true,
        body: 'Excel الأول. خطة المستوى المبتدئ ماشية كده برضه: إحصاء، وبعده Excel، وبعده الرسوم، وآخر حاجة Python.\n\nلما توصل لـ pandas هتلاقي نفس الأفكار بأسماء تانية: الـ Pivot Table هي `groupby` والـ VLOOKUP هي `merge`.',
        replies: [{ by: KARIM, hours: 284, body: 'كده وضحت، شكرًا يا نور.' }],
      },
    ],
  },
  {
    by: OMAR,
    hours: 282,
    kind: 'post',
    track: 'frontend',
    title: 'أخدت شهادة المستوى المبتدئ في Front-end',
    body: "خلصت الأربع خطوات والمهمتين، والمشرف اعتمد آخر مهمة النهارده.\n\nأكتر حاجة وقفتني كانت `localStorage`: كنت بحفظ المصفوفة على طول فبترجعلي `[object Object]`. الحل إنها تتحول لنص الأول:\n\n```js\nlocalStorage.setItem('tasks', JSON.stringify(tasks));\n```",
    tags: ['JavaScript', 'localStorage'],
    likes: [MARIAM, YOUSSEF, NOUR, LAILA, HANA, SALMA, 'admin'],
    comments: [
      {
        by: MARIAM,
        hours: 280,
        body: 'مبروك! الشهادة بتتأكد إزاي لو حطيتها في الـ CV؟',
        replies: [
          {
            by: OMAR,
            hours: 279,
            body: 'عليها QR بيفتح صفحة فيها الاسم والمستوى والمشاريع المعتمدة، من غير ما اللي بيراجع يعمل حساب.',
          },
        ],
      },
    ],
  },
  {
    by: SALMA,
    hours: 205,
    kind: 'post',
    track: 'uiux',
    title: 'نفس الصفحة قبل وبعد ما ظبطت التباين',
    body: 'كنت فاكرة الألوان الهادية دايمًا أحلى، لحد ما جربت أقرا صفحتي في الشمس.\n\nبستخدم **WebAIM Contrast Checker**: بتحط لون الكلام ولون الخلفية وبيديك نسبة. النص العادي محتاج 4.5:1 على الأقل. الصورة فيها الأرقام قبل وبعد.\n\nوللخطوط العربي: في Google Fonts اختار Arabic من فلتر اللغة، عندك Cairo و Tajawal و Readex Pro.',
    tags: ['Colors', 'Accessibility', 'Fonts'],
    image: { name: 'palette', width: 1200, height: 603 },
    likes: [MARIAM, OMAR, HANA, LAILA],
    comments: [
      {
        by: MARIAM,
        hours: 202,
        body: 'في plugin اسمه Stark بيقيس التباين من جوه Figma نفسها.',
        replies: [{ by: SALMA, hours: 198, body: 'جربته، أسرع بكتير. شكرًا!' }],
      },
    ],
  },
  {
    by: LAILA,
    hours: 150,
    kind: 'question',
    track: 'backend',
    title: 'أستخدم PUT ولا PATCH لما العنوان بس يتغير؟',
    body: 'عندي مسار بيعدل الملاحظة. لو العنوان بس هو اللي اتغير، أكتبه `PUT /notes/:id` ولا `PATCH /notes/:id`؟ الاتنين شغالين معايا في Thunder Client فمش عارفة الفرق.',
    tags: ['Express', 'REST API'],
    likes: [YOUSSEF, OMAR],
    comments: [
      {
        by: YOUSSEF,
        hours: 147,
        accepted: true,
        body: '`PUT` معناها إنك بتبعت الملاحظة كاملة وبتستبدل القديمة. `PATCH` بتبعت اللي اتغير بس. في حالتك `PATCH`.\n\nالفرق هيبان لو بعتّ العنوان بس مع `PUT`: المفروض النص القديم يتمسح، لأنك ما بعتهوش.',
        replies: [{ by: LAILA, hours: 146, body: 'المثال ده اللي فهمني. هخليها `PATCH`.' }],
      },
    ],
  },
  {
    by: NOUR,
    hours: 120,
    kind: 'project',
    track: 'data',
    title: 'Dashboard لمبيعات متجر إلكتروني في سنة',
    body: 'تمرين على ملف طلبات فيه 6,412 طلب. كنت عايزة أجاوب على 3 أسئلة: أنهي شهر الأعلى، وإيه أكتر منتجات بتتباع، وكام عميل بيرجع يشتري تاني.\n\nنوفمبر لوحده 13% من مبيعات السنة، و38% من العملاء رجعوا اشتروا.\n\nالتنضيف بـ pandas والعرض في Power BI.',
    tags: ['Python', 'pandas', 'Power BI'],
    image: { name: 'dashboard', width: 1200, height: 750 },
    likes: [OMAR, YOUSSEF, MARIAM, LAILA],
    comments: [
      {
        by: YOUSSEF,
        hours: 112,
        body: 'نسبة اللي رجعوا دي اتحسبت إزاي؟',
        replies: [{ by: NOUR, hours: 110, body: '`groupby` على رقم العميل وعدّيت طلباته، واللي عنده أكتر من واحد يبقى رجع.' }],
      },
    ],
  },
  {
    by: MARIAM,
    hours: 76,
    kind: 'project',
    track: 'uiux',
    title: 'تصميم حجز عيادة في 3 شاشات',
    body: 'قبل ما أفتح Figma سألت 4 من العيلة: إيه أكتر حاجة بتضايقك في الحجز بالتليفون؟ كلهم قالوا نفس الحاجة: مش عارفين دورهم هييجي إمتى.\n\nعشان كده رقم الدور أكبر حاجة في شاشة التأكيد.\n\nرأيكم في شاشة المواعيد؟ حاسة إنها زحمة.',
    tags: ['Figma', 'UI Design'],
    image: { name: 'clinic', width: 1200, height: 750 },
    likes: [OMAR, HANA, LAILA, NOUR, 'admin'],
    comments: [
      {
        by: OMAR,
        hours: 72,
        body: 'المواعيد المحجوزة باهتة وواضح إنها مش متاحة، دي حلوة. ممكن تختفي خالص لو عايزة الشاشة أهدى.',
        replies: [{ by: MARIAM, hours: 71, body: 'فكرة، هجرب النسختين وأسأل نفس الأربعة.' }],
      },
      { by: HANA, hours: 66, body: 'رقم الدور ده محتاجاه في كل عيادة بروحها.' },
    ],
  },
  {
    by: YOUSSEF,
    hours: 52,
    kind: 'project',
    track: 'backend',
    title: 'API لمكتبة: كتب واستعارات',
    body: 'Express و PostgreSQL. بيدور بالمؤلف، ويسجل الاستعارة بتاريخ الرجوع، ومسار `/loans/late` بيجيب المتأخرين.\n\nجربته على 200 ألف كتاب: البحث بالمؤلف كان بياخد 14 ms، وبعد الفهرس ده بقى أقل من 1 ms:\n\n```sql\nCREATE INDEX books_author_idx ON books (author);\n```\n\nالقياس بـ `EXPLAIN ANALYZE`.',
    tags: ['Node.js', 'Express', 'PostgreSQL'],
    image: { name: 'api', width: 1200, height: 750 },
    likes: [LAILA, NOUR, OMAR],
    comments: [
      {
        by: LAILA,
        hours: 48,
        body: 'أنا داخلة على PostgreSQL الأسبوع ده. جدول الاستعارات شكله إيه؟',
        replies: [
          {
            by: YOUSSEF,
            hours: 47,
            body: '```sql\nCREATE TABLE loans (\n  id SERIAL PRIMARY KEY,\n  book_id INTEGER NOT NULL REFERENCES books (id),\n  borrower VARCHAR(80) NOT NULL,\n  due_date DATE NOT NULL,\n  returned_at DATE\n);\n```\n\nلو `returned_at` فاضي يبقى الكتاب لسه برا.',
          },
        ],
      },
      { by: 'admin', hours: 40, body: 'القياس قبل وبعد خطوة ممتازة. اكتب الأرقام دي في README المشروع.' },
    ],
  },
  {
    by: OMAR,
    hours: 30,
    kind: 'project',
    track: 'frontend',
    title: 'موقعي الشخصي بـ HTML و CSS',
    body: 'أول موقع كامل أعمله بعد ما خلصت المستوى المبتدئ: تعريف، ومشاريعي، ونموذج تواصل.\n\nأصعب جزء كان إن الكروت تبقى 3 على الكمبيوتر وواحد على الموبايل. `grid` مع `auto-fit` حلتها في سطر.',
    tags: ['HTML', 'CSS', 'Grid'],
    projectUrl: 'https://example.com',
    image: { name: 'portfolio', width: 1200, height: 750 },
    likes: [MARIAM, YOUSSEF, NOUR, HANA, LAILA, 'admin'],
    comments: [
      {
        by: MARIAM,
        hours: 26,
        body: 'الألوان مريحة والصفحة هادية. اللوحة دي منين؟',
        replies: [{ by: OMAR, hours: 25, body: 'من Coolors، وبعدها قست التباين زي ما سلمى كتبت.' }],
      },
      { by: 'admin', hours: 20, body: 'عمل ممتاز. زوّد `alt` للصور عشان قارئ الشاشة.' },
    ],
  },
  {
    by: NOUR,
    hours: 22,
    kind: 'question',
    track: 'data',
    title: 'ليه استعلام نوفمبر بينقص طلبات آخر يوم؟',
    body: "بعدّ طلبات الشهر كده:\n\n```sql\nSELECT count(*) FROM orders\nWHERE created_at BETWEEN '2025-11-01' AND '2025-11-30';\n```\n\nالرقم أقل من التقرير، ولما دورت لقيت طلبات يوم 30 مش موجودة خالص. مش `BETWEEN` المفروض بتشمل الطرفين؟",
    tags: ['SQL', 'PostgreSQL'],
    likes: [YOUSSEF],
    comments: [
      {
        by: YOUSSEF,
        hours: 18,
        accepted: true,
        body: "بتشملهم، بس `created_at` فيه وقت كمان. `'2025-11-30'` لوحدها معناها يوم 30 الساعة 12 بالليل، وكل طلبات اليوم بعدها.\n\n```sql\nWHERE created_at >= '2025-11-01' AND created_at < '2025-12-01'\n```",
        replies: [{ by: NOUR, hours: 17, body: 'الرقم بقى زي التقرير بالظبط. شكرًا يا يوسف!' }],
      },
    ],
  },
  {
    by: HANA,
    hours: 9,
    kind: 'question',
    track: 'frontend',
    title: 'الكروت بتطلع برا الشاشة على الموبايل',
    body: 'عاملة 3 كروت جنب بعض بـ Flexbox. على الكمبيوتر تمام، وعلى الموبايل بيطلعوا برا زي الصورة:\n\n```css\n.cards {\n  display: flex;\n  gap: 12px;\n}\n.card {\n  flex: none;\n  width: 180px;\n}\n```',
    tags: ['CSS', 'Flexbox'],
    image: { name: 'overflow', width: 960, height: 720 },
    likes: [OMAR],
    comments: [
      {
        by: OMAR,
        hours: 7,
        accepted: true,
        body: '`flex: none` بتمنع الكارت إنه يصغر، ومفيش `wrap` ينزّله سطر جديد. جربي كده:\n\n```css\n.cards {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 12px;\n}\n.card {\n  flex: 1 1 180px;\n}\n```',
        replies: [{ by: HANA, hours: 6, body: 'اشتغلت! شكرًا جدًا 🙏' }],
      },
    ],
  },
  {
    by: ZIAD,
    hours: 2.5,
    kind: 'post',
    title: 'أول يوم ليا هنا',
    body: 'لسه عامل الحساب، وهحل أسئلة المسار النهارده. نصيحة واحدة لحد في أول الطريق؟',
    tags: [],
    likes: [MARIAM, OMAR],
    comments: [
      { by: OMAR, hours: 1.5, body: 'جاوب باللي بتحبه فعلًا، مش باللي بيقولوا إن شغله كتير.' },
      { by: MARIAM, hours: 1.3, body: 'خد الخطة خطوة خطوة، ولو حاجة وقفتك اكتبها هنا. غالبًا حد عدّى عليها قبلك.' },
    ],
  },
];
