// The community's sample posts, and one report about a test question: the offline demo and the sample students of a
// fresh site show the same ones. `by` is a sample student's email, or 'admin'
// (the demo only: on a real site nobody writes in the supervisor's name).
// `hours` is how long ago; `image` names a picture that each side supplies.
// Sent about the first question this student got wrong, so the supervisor has a report to decide on.
export const SAMPLE_REPORT = { by: 'mariam@example.com', note: 'أعتقد أن هناك إجابتين صحيحتين هنا، هل يمكن مراجعة السؤال؟' };

export const SAMPLE_POSTS = [
  {
    by: 'admin',
    hours: 72,
    kind: 'post',
    title: 'أهلًا بكم في مجتمع skillmap',
    body: 'هنا تعرضون مشاريعكم وتسألون عمّا يقف أمامكم. شاركوا الصور والروابط والكود، وساعدوا زملاءكم بالرد على أسئلتهم.\n\nبالتوفيق للجميع!',
  },
  {
    by: 'nour@example.com',
    hours: 50,
    kind: 'project',
    track: 'data',
    title: 'لوحة Dashboard لتحليل مبيعات متجر إلكتروني',
    body: 'حللت بيانات مبيعات سنة كاملة: أكثر المنتجات مبيعًا، والمبيعات حسب الشهر، ونسبة العملاء اللي بيرجعوا يشتروا تاني.\n\nالأدوات: Python (pandas) للتنظيف و Power BI للعرض.',
    tags: ['Python', 'pandas', 'Power BI'],
    image: { name: 'dashboard', width: 800, height: 500 },
    likes: ['omar@example.com', 'youssef@example.com'],
    comments: [{ by: 'youssef@example.com', hours: 30, body: 'فكرة نسبة العملاء اللي بيرجعوا حلوة جدًا. عملتيها بـ SQL ولا pandas؟' }],
  },
  {
    by: 'omar@example.com',
    hours: 26,
    kind: 'project',
    track: 'frontend',
    title: 'موقعي الشخصي (Portfolio) بـ HTML و CSS',
    body: 'أول موقع كامل أعمله بعد خطة المستوى المتوسط: صفحة رئيسية، قسم للمشاريع، ونموذج تواصل.\n\nأكثر حاجة تعلمتها: **Flexbox** و **Grid** وإزاي أخلي الصفحة تشتغل على الموبايل بـ `media queries`.',
    tags: ['HTML', 'CSS', 'JavaScript'],
    projectUrl: 'https://example.com',
    image: { name: 'portfolio', width: 800, height: 500 },
    likes: ['mariam@example.com', 'youssef@example.com', 'nour@example.com', 'admin'],
    comments: [
      {
        by: 'mariam@example.com',
        hours: 20,
        body: 'التصميم نظيف جدًا! الألوان مريحة والخط واضح.',
        replies: [{ by: 'omar@example.com', hours: 19, body: 'شكرًا يا مريم، استخدمت ألوان شعار skillmap نفسها.' }],
      },
      { by: 'admin', hours: 12, body: 'عمل ممتاز يا عمر. جرّب تضيف `alt` لكل الصور عشان قارئات الشاشة.' },
    ],
  },
  {
    by: 'hana@example.com',
    hours: 9,
    kind: 'question',
    track: 'frontend',
    title: 'الكروت بتطلع برا الشاشة على الموبايل، أعمل إيه؟',
    body: 'عاملة 3 كروت جنب بعض بـ Flexbox، على الكمبيوتر تمام لكن على الموبايل بيطلعوا برا الشاشة:\n\n```css\n.cards {\n  display: flex;\n}\n.card {\n  width: 300px;\n}\n```',
    tags: ['CSS', 'Flexbox'],
    image: { name: 'overflow', width: 600, height: 460 },
    likes: ['omar@example.com'],
    comments: [
      {
        by: 'omar@example.com',
        hours: 7,
        accepted: true,
        body: 'ضيفي `flex-wrap: wrap` للـ container، وخلي عرض الكارت مرن:\n\n```css\n.cards {\n  display: flex;\n  flex-wrap: wrap;\n  gap: 16px;\n}\n.card {\n  flex: 1 1 260px;\n}\n```',
        replies: [{ by: 'hana@example.com', hours: 6, body: 'اشتغلت! شكرًا جدًا 🙏' }],
      },
    ],
  },
];
