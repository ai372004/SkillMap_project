<div dir="rtl">

# skillmap

منصة ويب بتساعد طالب الجامعة يعرف المسار التقني المناسب له من 4 مسارات: تصميم الواجهات وتجربة المستخدم (UI/UX)، وتطوير الواجهات الأمامية (Front-end)، وتطوير الأنظمة الخلفية (Back-end)، وعلوم وتحليل البيانات (Data).

الطالب بيجاوب على 15 سؤال عن ميوله، فياخد المسار المقترح وسبب الاقتراح. بعدها بيحل اختبار مستوى من 15 سؤال بـ 3 درجات صعوبة، فياخد خطة تطوير ومصادر تناسب مستواه، ومهام عملية بيسلّمها والمشرف يراجعها ويرد عليها. والمشرف عنده لوحة بيتابع فيها كل الطلاب، ويعرف بيقفوا فين، ويصدّر النتايج في ملف Excel.

| | |
|---|---|
| **الواجهة** | React 19 و Vite و React Router |
| **السيرفر** | Node.js 20 و Express 5 |
| **قاعدة البيانات** | PostgreSQL، فيها 21 جدول مكتوبين بلغة SQL |
| **اللغة** | عربي وإنجليزي، ومعاه وضع ليلي، وشغال على الموبايل |
| **الاختبارات** | 102 اختبار آلي: 45 للسيرفر و57 للواجهة |

<img src="4_Screenshots/01_home.jpg" width="49%"> <img src="4_Screenshots/04_dashboard.jpg" width="49%">
<img src="4_Screenshots/05_track_quiz.jpg" width="49%"> <img src="4_Screenshots/12a_admin_overview.jpg" width="49%">

---

## المستودع فيه إيه

| الفولدر | فيه إيه |
|---|---|
| [`1_Website_Code/skillmap`](1_Website_Code/skillmap) | كود الموقع كامل: الواجهة في `client`، والسيرفر وقاعدة البيانات في `server` |
| [`2_Demo`](2_Demo) | نسخة عرض في ملف HTML واحد بتفتح بدبل كليك من غير سيرفر، ببيانات تجريبية |
| [`3_Documents`](3_Documents) | ملفات الشرح للفريق، وملف تسليم المرحلة الأولى |
| [`4_Screenshots`](4_Screenshots) | صور كل صفحات الموقع |
| [`docs`](docs) | نفس نسخة العرض، عشان تتفتح على GitHub Pages |
| `render.yaml` | إعدادات رفع الموقع على Render |

وجوه الكود:

| الفولدر | فيه إيه | الفريق |
|---|---|---|
| `client/src/pages` | الصفحات (15 صفحة في 13 ملف) | الفرونت اند |
| `client/src/components` | المكونات المشتركة (19 مكون) | الفرونت اند |
| `client/src/styles.css` | التصميم كله | الفرونت اند |
| `client/src/i18n/dict.js` | كل كلام الموقع بالعربي والإنجليزي | الفرونت اند |
| `server/src/routes` | عناوين الـ API (39 عنوان) | الباك اند |
| `server/src/middleware` | التحقق من الدخول، ومعالجة الأخطاء | الباك اند |
| `server/src/services` | حساب المسار والمستوى، والشارات، والخطة | الباك اند |
| `server/src/db` | الجداول (`schema.sql`) والاستعلامات بلغة SQL | الداتابيز |
| `server/src/content` | الأسئلة والمهام والخطط، ملف لكل مسار | فرق المسارات |

الشرح الكامل لكل ملف في [خريطة الملفات](3_Documents/1_Team_Guides/skillmap_Files_Map.pdf).

---

## خطوات التنفيذ

| المرحلة | فيها إيه | الحالة |
|---|---|---|
| 1. التحليل والتصميم | المتطلبات، وتصميم الشاشات، ومحتوى المسارات الأربعة | خلصت |
| 2. الواجهة الأمامية | 13 صفحة، و14 مكون، ولغتين، ووضع ليلي، وموبايل | اتسلمت 29 نوفمبر 2026 |
| 3. السيرفر وقاعدة البيانات | 39 عنوان API، وقاعدة PostgreSQL من 21 جدول، والصفحات كلها مربوطة بيهم | خلصت ومتجربة |
| 4. رفع الموقع على الإنترنت | قاعدة البيانات على Neon، والموقع على Render | الأسبوع الأول من ديسمبر 2026 |
| 5. الكتاب | 7 فصول بصور الموقع والكود والجداول | شغالين عليه، والفصلين الأول والتاني للتسليم الأول |

### تشغيل الموقع على جهازك

المطلوب: Node.js 20 أو أحدث، وقاعدة PostgreSQL فاضية، يا على الجهاز يا مجانية على [Neon](https://neon.com).

1. في فولدر `1_Website_Code/skillmap/server`، اعمل نسخة من `.env.example` واسمها `.env`، وحط فيها رابط قاعدة البيانات في `DATABASE_URL`.
2. في فولدر `1_Website_Code/skillmap` شغّل:

</div>

```bash
npm run build
npm start
```

<div dir="rtl">

3. افتح `http://localhost:5000`.

أول تشغيل بيعمل الجداول، وينسخ المحتوى، ويعمل حساب المشرف من `ADMIN_EMAIL` و `ADMIN_PASSWORD` اللي في `.env`.

ولو عايز تشتغل على الكود (الواجهة بتتحدث أول ما تحفظ)، الخطوات في [README الكود](1_Website_Code/skillmap/README.md).

### رفع الموقع على الإنترنت

1. اعمل مشروع مجاني على [neon.com](https://neon.com)، وانسخ الـ Connection string.
2. على [render.com](https://render.com)، اختار **New** ثم **Blueprint**، واختار المستودع ده. Render هيقرا `render.yaml` لوحده.
3. حط رابط Neon في `DATABASE_URL`، ولينك الموقع في `CLIENT_URL`، وبيانات المشرف، واضغط **Apply**.

الخطوات بالتفصيل، وإزاي تفتح الجداول من لوحة Neon، في [DEPLOY.md](1_Website_Code/skillmap/DEPLOY.md).

### الاختبارات

</div>

```bash
cd 1_Website_Code/skillmap/server && npm install && npm test
cd 1_Website_Code/skillmap/client && npm install && npm test
```

<div dir="rtl">

اختبارات السيرفر اللي بتجرب الرحلة كاملة على قاعدة بيانات حقيقية محتاجة `DATABASE_URL_TEST`، والشرح في [README الكود](1_Website_Code/skillmap/README.md).

---

## المستندات

| الملف | فيه إيه |
|---|---|
| [خريطة الملفات](3_Documents/1_Team_Guides/skillmap_Files_Map.pdf) | كل فولدر وكل ملف فيه إيه، ومين مسؤول عنه |
| [شرح الفرونت اند](3_Documents/1_Team_Guides/skillmap_Frontend_Full.pdf) | الواجهة كلها خطوة خطوة |
| [الأسئلة والإجابات](3_Documents/1_Team_Guides/skillmap_Questions.pdf) | أسئلة ممكن تتسأل في المناقشة وإجاباتها |
| [تسليم المرحلة الأولى](3_Documents/2_Phase1_Delivery/skillmap_Phase1_Frontend.pdf) | اللي اتسلم في الفرونت اند، وخطة الباك والداتابيز |
| [`3_Earlier_Work_Masar`](3_Documents/3_Earlier_Work_Masar) | شغل الفريق الأول لما كان اسم المشروع «مسار»: التقرير الأول، وبدائل التصميم، ومراجعة المحتوى، وأدوات اختبار المستخدمين |

ملفات الـ Word (`.docx`) جنب كل PDF، عشان التعديل.

</div>
