// What the AI said about the sample students' code (content/sample/code), and
// how they explained it. Written by hand in the shape the AI answers in and
// read through the same checks as its answers, so a site that has no AI key
// yet can still show what a review looks like. `at` is a piece of the line a
// note or a question is about: the line number is looked up in the code.
export const SAMPLE_REVIEWS = {
  'todo-list': {
    review: {
      score: 84,
      summary:
        'القائمة تعمل كما تطلب المهمة: إضافة وحذف وتعليم كمكتملة، والقائمة تبقى بعد تحديث الصفحة. أهم ما يحتاج إصلاحًا هو عرض نص المستخدم بـ `innerHTML`.',
      notes: [
        {
          kind: 'fix',
          file: 'app.js',
          at: 'li.innerHTML = task.text',
          text: 'نص المهمة يوضع داخل `innerHTML`، فلو كُتب فيه وسم HTML سينفذه المتصفح. اعرض النص بـ `textContent`، وأضف زر الحذف كعنصر منفصل.',
          fix: "li.textContent = task.text;\nconst button = document.createElement('button');\nbutton.textContent = 'حذف';\nli.append(button);",
        },
        {
          kind: 'good',
          file: 'app.js',
          at: "localStorage.setItem('tasks'",
          text: 'الحفظ في دالة واحدة تُستدعى بعد كل تغيير، فلا يختلف ما على الشاشة عمّا هو محفوظ.',
        },
        {
          kind: 'good',
          file: 'app.js',
          at: 'if (!text) return;',
          text: 'المهمة الفارغة لا تُضاف، حتى لو كانت مسافات فقط.',
        },
        {
          kind: 'tip',
          file: 'app.js',
          at: "li.addEventListener('click'",
          text: 'الضغط على `li` لا يصل إليه من يستخدم لوحة المفاتيح. ضع `<input type="checkbox">` بجانب كل مهمة.',
        },
        {
          kind: 'tip',
          file: 'index.html',
          at: '<input id="task-input"',
          text: 'الحقل بلا اسم لقارئ الشاشة. أضف `aria-label="مهمة جديدة"`.',
        },
      ],
    },
    explanation: {
      minutes: 6,
      questions: [
        {
          file: 'app.js',
          at: 'let tasks = JSON.parse',
          question: 'ماذا يحدث في هذا السطر عند أول زيارة، قبل حفظ أي مهمة؟',
          expected: 'getItem ترجع null، و JSON.parse(null) تعطي null، فتأخذ tasks مصفوفة فارغة من || [].',
          answer: 'مفيش حاجة محفوظة فـ getItem بترجع null، و || بتخلي tasks مصفوفة فاضية بدل ما الكود يقع.',
          result: 'clear',
          comment: 'إجابة كاملة: القيمة null هي سبب وجود `|| []`.',
        },
        {
          file: 'app.js',
          at: 'event.stopPropagation();',
          lines: 2,
          question: 'لماذا تحتاج هنا إلى `stopPropagation`؟ ماذا يحدث لو حذفت السطر؟',
          expected: 'ضغطة الحذف تصعد إلى li فتُستدعى toggle أيضًا، وتعلّم مهمة أخرى بعد أن تغيّر ترتيب المصفوفة.',
          answer: 'عشان الضغطة على حذف كانت بتوصل للـ li كمان، فالمهمة اللي بعدها كانت بتتعلم مكتملة لوحدها.',
          result: 'clear',
          comment: 'صحيح، ووصفت الخطأ الذي يظهر للمستخدم بدقة.',
        },
        {
          file: 'app.js',
          at: 'tasks.splice(index, 1);',
          lines: 3,
          question: 'بعد الحذف تستدعي `save` ثم `render`. ماذا يرى المستخدم لو نسيت `save`؟',
          expected: 'المهمة تختفي من الشاشة لكنها تبقى في localStorage، فترجع عند تحديث الصفحة.',
          answer: 'هتختفي من الشاشة، ولما يعمل refresh هترجع تاني لأنها لسه في localStorage.',
          result: 'clear',
          comment: 'تمام، هذا هو الفرق بين تحديث الشاشة وحفظ البيانات.',
        },
      ],
      summary: 'الإجابات الثلاث توضّح فهمًا كاملًا للكود، من قراءة البيانات المحفوظة إلى انتقال الضغطة بين العناصر.',
    },
  },

  'cafe-landing': {
    review: {
      score: 91,
      summary:
        'صفحة متجاوبة ومكتوبة للموبايل أولًا، وقائمة التنقل تعمل. ينقصها وصف صور المشروبات، وأن تُغلق القائمة بعد اختيار رابط منها.',
      notes: [
        {
          kind: 'good',
          file: 'style.css',
          at: 'repeat(auto-fit',
          text: 'الكروت تتوزع حسب عرض الشاشة بدون `media query` لكل مقاس.',
        },
        {
          kind: 'good',
          file: 'menu.js',
          at: "setAttribute('aria-expanded'",
          text: 'قارئ الشاشة يعرف هل القائمة مفتوحة أم مغلقة.',
        },
        {
          kind: 'fix',
          file: 'index.html',
          at: 'images/latte.jpg',
          text: 'صور المشروبات بلا `alt`. من لا يرى الصورة لن يعرف ما فيها.',
          fix: '<img src="images/latte.jpg" alt="كوب لاتيه" />',
        },
        {
          kind: 'tip',
          file: 'menu.js',
          at: "button.addEventListener('click'",
          text: 'بعد اختيار رابط من القائمة تبقى مفتوحة وتغطي الصفحة. أغلقها عند الضغط على أي رابط فيها.',
          fix: "menu.addEventListener('click', () => {\n  menu.classList.remove('open');\n  button.setAttribute('aria-expanded', 'false');\n});",
        },
      ],
    },
    explanation: {
      minutes: 9,
      questions: [
        {
          file: 'style.css',
          at: 'grid-template-columns: repeat(auto-fit',
          question: 'كم كارتًا يظهر في الصف على شاشة عرضها 390 بكسل، ولماذا؟',
          expected: 'كارت واحد: المتاح بعد الحواف 358، وعمودان يحتاجان 220 + 16 + 220 = 456.',
          answer: 'كارت واحد، لأن أقل عرض للعمود 220 واتنين مع المسافة بينهم مش هيكفّوا في 390.',
          result: 'clear',
          comment: 'صحيح، والحساب نفسه هو ما يفعله المتصفح.',
        },
        {
          file: 'menu.js',
          at: "const open = menu.classList.toggle('open');",
          lines: 2,
          question: 'ما القيمة التي ترجع من `toggle`، وفيمَ استخدمتها؟',
          expected: 'true إذا أُضيف الكلاس و false إذا أُزيل، وتُكتب في aria-expanded.',
          answer: 'بترجع true لو ضافت الكلاس و false لو شالته، وبحطها في aria-expanded.',
          result: 'clear',
          comment: 'إجابة دقيقة.',
        },
        {
          file: 'style.css',
          at: '.menu {\n    display: flex;',
          lines: 5,
          question: 'القائمة مخفية بـ `display: none` في أول الملف. لماذا تظهر على الشاشات الأكبر؟',
          expected: 'قاعدة داخل media query لعرض 768 فأكثر تأتي بعدها بنفس الأولوية، فتغلبها.',
          answer: 'عشان الـ media query بتخليها flex.',
          result: 'partly',
          comment: 'الجزء الأول صحيح. الناقص هو السبب: القاعدتان بنفس القوة، والتي تأتي بعد الأخرى في الملف هي التي تُطبَّق.',
        },
      ],
      summary: 'فهم جيد للـ Grid وللقائمة. راجع كيف يختار المتصفح بين قاعدتين على نفس العنصر.',
    },
  },

  'notes-api': {
    review: {
      score: 82,
      summary:
        'المسارات الأربعة تعمل وتحفظ في ملف JSON، ورموز الحالة صحيحة. ينقص التحقق من البيانات قبل حفظها، وملف README.',
      notes: [
        {
          kind: 'fix',
          file: 'server.js',
          at: 'const note = { id: Date.now()',
          text: 'يمكن إضافة ملاحظة بلا عنوان. تحقق من `title` وارجع 400 قبل الحفظ.',
          fix: "if (!req.body.title?.trim()) {\n  return res.status(400).json({ error: 'title is required' });\n}",
        },
        {
          kind: 'fix',
          file: 'server.js',
          at: 'Object.assign(note, req.body);',
          text: 'من يرسل `id` في الطلب يغيّر رقم الملاحظة. خذ الحقول المسموح بتعديلها فقط.',
          fix: 'const { title, body } = req.body;\nif (title !== undefined) note.title = title;\nif (body !== undefined) note.body = body;',
        },
        {
          kind: 'good',
          file: 'server.js',
          at: 'if (rest.length === notes.length)',
          text: 'حذف ملاحظة غير موجودة يرجع 404 بدل أن يبدو ناجحًا.',
        },
        {
          kind: 'tip',
          file: 'server.js',
          at: 'fs.writeFileSync',
          text: 'الكتابة المتزامنة توقف الخادم حتى تنتهي. جرّب `fs.promises.writeFile` مع `await`.',
        },
      ],
    },
    explanation: {
      minutes: 2,
      questions: [
        {
          file: 'server.js',
          at: 'Object.assign(note, req.body);',
          lines: 2,
          question: 'ماذا يفعل `Object.assign` هنا، ولماذا تستدعي `saveNotes` بعده؟',
          expected: 'ينسخ حقول الطلب فوق الملاحظة في الذاكرة، و saveNotes تكتب القائمة كلها في الملف.',
          answer: 'مش فاكرة بالظبط، لقيتها في شرح على النت.',
          result: 'missing',
          comment: 'هذا قلب مسار التعديل: `Object.assign` ينسخ حقول الطلب فوق الملاحظة، و`saveNotes` تكتبها في الملف.',
        },
        {
          file: 'server.js',
          at: 'const note = notes.find',
          question: 'لماذا كتبت `Number(req.params.id)` بدل `req.params.id`؟',
          expected: 'ما في الرابط نص دائمًا، و === لا تساوي بين النص "5" والرقم 5.',
          answer: 'عشان الـ id رقم.',
          result: 'partly',
          comment: 'صحيح، والناقص أن ما يصل من الرابط نص دائمًا، و`===` لا تساوي بين النص والرقم.',
        },
        {
          file: 'server.js',
          at: 'saveNotes(rest);',
          lines: 2,
          question: 'لماذا ترجع 204 هنا وليس 200؟',
          expected: '204 تعني أن الطلب نجح ولا يوجد محتوى في الرد.',
          answer: 'علشان الحذف نجح.',
          result: 'partly',
          comment: 'نصف الإجابة: 204 تعني أيضًا أن الرد بلا محتوى، أما 200 فتأتي معها بيانات عادة.',
        },
      ],
      summary: 'الكود يعمل، لكن الإجابات لا توضّح مسار التعديل. راجع خطوة Express ثم اشرح كل سطر فيه بكلامك.',
    },
  },

  'notes-postgres': {
    review: {
      score: 66,
      summary:
        'نقل جيد إلى PostgreSQL مع تحقق من المدخلات ورموز حالة صحيحة. البحث يبني جملة SQL بلصق النصوص، وهذا ثغرة يجب إغلاقها قبل الاعتماد.',
      notes: [
        {
          kind: 'fix',
          file: 'server.js',
          at: "title ILIKE '%",
          text: 'نص البحث يُلصق داخل جملة SQL، فيمكن حقن أوامر فيها (SQL Injection). مرّره كمعامل مثل باقي المسارات.',
          fix: "const { rows } = await db.query(\n  'SELECT * FROM notes WHERE title ILIKE $1 ORDER BY created_at DESC',\n  ['%' + search + '%']\n);",
        },
        {
          kind: 'fix',
          file: 'db.js',
          at: 'process.env.DATABASE_URL',
          text: 'المهمة تطلب ملف `.env.example` فيه `DATABASE_URL` بقيمة وهمية، ليعرف من يشغّل المشروع ما يحتاجه. الملف غير موجود.',
          fix: 'DATABASE_URL=postgres://user:password@localhost:5432/notes',
        },
        {
          kind: 'good',
          file: 'server.js',
          at: 'function checkNote',
          text: 'التحقق في دالة واحدة تستخدمها الإضافة والتعديل، وحدّ الطول هو نفسه في الجدول.',
        },
        {
          kind: 'good',
          file: 'server.js',
          at: "'INSERT INTO notes",
          text: '`RETURNING *` توفّر استعلامًا ثانيًا لقراءة الملاحظة بعد حفظها.',
        },
      ],
    },
    explanation: {
      minutes: 7,
      questions: [
        {
          file: 'server.js',
          at: "'INSERT INTO notes",
          lines: 3,
          question: 'لماذا تكتب `$1` و`$2` بدل وضع القيم داخل الجملة مباشرة؟',
          expected: 'القيم تُرسل منفصلة عن الجملة فلا تُقرأ كأوامر SQL، وهذا يمنع الحقن.',
          answer: 'القيم بتتبعت لوحدها فـ PostgreSQL بيعاملها كبيانات، حتى لو فيها علامة تنصيص أو أمر SQL.',
          result: 'clear',
          comment: 'إجابة كاملة. طبّق الفكرة نفسها على مسار البحث.',
        },
        {
          file: 'server.js',
          at: 'if (rows.length === 0) return res',
          question: 'متى تكون `rows` فارغة بعد `UPDATE`؟',
          expected: 'عندما لا يوجد صف بهذا الرقم، فلا يُحدَّث شيء ولا ترجع RETURNING أي صف.',
          answer: 'لما الـ id مش موجود، ساعتها مفيش صف اتعدل فـ RETURNING مش بترجع حاجة.',
          result: 'clear',
          comment: 'صحيح.',
        },
        {
          file: 'db.js',
          at: 'new Pool',
          question: 'ما فائدة `Pool` مقارنة بفتح اتصال جديد في كل طلب؟',
          expected: 'يعيد استخدام اتصالات مفتوحة، ففتح اتصال لكل طلب بطيء وقد يتجاوز حد الاتصالات.',
          answer: 'أسرع.',
          result: 'partly',
          comment: 'نعم أسرع، والسبب أنه يعيد استخدام الاتصالات المفتوحة ولا يتجاوز الحد الذي تسمح به قاعدة البيانات.',
        },
      ],
      summary: 'فهم واضح للاستعلامات بالمعاملات ولنتائجها. اقرأ أكثر عن سبب وجود `Pool`.',
    },
  },
};
