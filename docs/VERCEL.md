# نشر ستايلو على Vercel مع Supabase

يُنشر المشروع كله على Vercel كـ**دالة واحدة**: الـ API وموقع الزبائن ولوحة الإدارة، بالكود نفسه الذي يعمل على `npm start`. أما قاعدة البيانات والصور ففي **Supabase**.

| ما يعمل على Vercel | ما يعمل على Supabase |
|---|---|
| الدالة `index` (`api/src/vercel.ts`): كل الطلبات | قاعدة PostgreSQL |
| كل ملفات الموقعين غير صفحات HTML (السكربتات، الخطوط، الصور) من الـ CDN، فالدالة لا تقدّم ملفات | صور المنتجات (Storage، حاوية `media`) |
| Vercel Cron: التنظيف اليومي (`/v1/internal/cron/daily`) | النسخ الاحتياطي اليومي لقاعدة البيانات |

البناء يتولاه `scripts/vercel-build.mjs` عبر `vercel.json`. هذا السكربت يثبّت الحزم ويبني التطبيقات الثلاثة، ويطبّق migrations في نشر الإنتاج، ثم يُخرج المجلد `.vercel/output`.

**ملاحظة:** الإعداد `builds` في `vercel.json` ضروري. بدونه يحوّل Vercel كل ملف داخل `api/` إلى عنوان عام، بما فيها الاختبارات وسكربت البيانات التجريبية.

## 1) Supabase (مرة واحدة)

1. أنشئي مشروعاً في Supabase، واختاري منطقة قريبة من ليبيا (Frankfurt `eu-central-1` مثلاً). Vercel يجب أن يكون في المنطقة نفسها، انظري الخطوة 2.
2. **عنوان قاعدة البيانات:** من **Connect** ← **Connection String** ← **Transaction pooler** (المنفذ **6543**). هذا هو الأنسب لـ Vercel لأن الدوال كثيرة وقصيرة العمر:
   ```
   postgresql://postgres.<project-ref>:<كلمة-المرور>@aws-0-<region>.pooler.supabase.com:6543/postgres
   ```
   وعلى جهازك، لتشغيل `db:migrate` و`db:reset`، استخدم **Session pooler** (المنفذ 5432) كما في [SUPABASE.md](SUPABASE.md).
3. **الصور:** من **Storage** ← **New bucket**، الاسم `media`، وفعّلي **Public bucket**. ثم من **Project Settings ← API** انسخ `Project URL` ومفتاح `service_role`. هذا المفتاح سرّي للخادم فقط.
4. **تنبيهات الأمان من Supabase** (`rls_disabled_in_public`، `sensitive_columns_exposed`): يغلقها الترحيل `0017_lock_supabase_data_api.sql`. يفعّل RLS على كل الجداول ويسحب صلاحيات `anon` و`authenticated`، فلا يصل أحد إلى البيانات عبر واجهة Supabase العامة، والخادم يعمل كما هو. يُطبَّق تلقائياً مع نشر الإنتاج، أو بلصقه في **SQL Editor** (آمن لو تكرر).
5. **كلمة المرور:** إن ظهرت كلمة مرور قاعدة البيانات في أي مكان (محادثة، لقطة شاشة، ملف مرفوع)، غيّريها من **Database ← Settings ← Reset database password**، ثم حدّثي `DATABASE_URL` في `api/.env` وفي Vercel.

## 2) Vercel (مرة واحدة)

1. **Add New → Project** ← استيراد المستودع `esmil5531-lab/stylo` من GitHub.
2. **Framework Preset:** Other، و**Root Directory** هو جذر المستودع `./`. اتركي أوامر البناء والتثبيت كما هي، لأن `vercel.json` يحددها.
   - إن عرض Vercel قائمة **Services** (مثل `admin` و`api` و`mobile`) لأنه وجد عدة ملفات `package.json`، فلا تنشري كل خدمة وحدها: انشري **مشروعاً واحداً** من الجذر بزر **Deploy** واحد. لوحة الإدارة وموقع الزبائن يطلبان `/v1` من النطاق نفسه، والخادم هو الذي يقدّم صفحات الموقع (روابط مثل `/product/<id>` ووسوم SEO)، فتقسيمها إلى مشاريع منفصلة يكسر الدخول والطلبات والـ SEO.
3. **المنطقة:** محددة في `vercel.json` (`regions: dub1`، دبلن) لتكون بجانب قاعدة Supabase في `eu-west-1`. إن نقلتِ القاعدة إلى منطقة أخرى، غيّر القيمة هناك وفي `STYLO_VERCEL_REGION`.
4. **Settings → Environment Variables** (للبيئة **Production**):

| المتغير | القيمة |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | عنوان **Transaction pooler** (المنفذ 6543) |
| `MEDIA_STORAGE` | `supabase` |
| `SUPABASE_URL` | `https://<project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | مفتاح service_role (سرّي) |
| `PUBLIC_SITE_URL` | `https://<نطاقك>` (أو `https://<اسم-المشروع>.vercel.app`) |
| `OTP_PEPPER` | نص عشوائي طويل: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `CRON_SECRET` | نص عشوائي طويل (16 حرفاً على الأقل)، يرسله Vercel Cron تلقائياً |
| `MESSAGING_PROVIDER` | `whatsapp` |
| `WHATSAPP_TOKEN`، `WHATSAPP_PHONE_NUMBER_ID` | من Meta (حساب WhatsApp Business) |
| `SEO_INDEXING` | `true` عند الإطلاق الفعلي فقط |

لمراقبة الأخطاء (اختياري): `SENTRY_DSN` من مشروع Sentry (Node). القيمة نفسها تُفعّل المراقبة في الخادم والموقع ولوحة الإدارة معاً (يُنسخ وقت البناء إلى `EXPO_PUBLIC_SENTRY_DSN` و `VITE_SENTRY_DSN`)، ويُسمح لعنوانه في CSP تلقائياً. فارغ = متوقفة دون أي أثر. بعد إضافته أعد النشر (Redeploy).

لإشعارات المتاجر في لوحة الإدارة: `VAPID_PUBLIC_KEY` و `VAPID_PRIVATE_KEY` (من `npx web-push generate-vapid-keys`؛ الخاص سرّي).

لتطبيق الهاتف: `APPLE_TEAM_ID` و `ANDROID_CERT_SHA256` (روابط تفتح التطبيق)، و `REVIEW_LOGIN_PHONE` + `REVIEW_LOGIN_CODE` **أثناء مراجعة Apple/Google فقط** ثم احذفهما (`mobile/README.md`).

اختياري: `DATABASE_POOL_MAX` (الافتراضي 3 على Vercel)، و`PENDING_AUTO_CANCEL_MINUTES` (انظري «المهام الدورية» أدناه).

5. **Deploy.** في نشر الإنتاج تُطبَّق migrations تلقائياً قبل البناء. لإيقاف ذلك: `STYLO_MIGRATE_ON_BUILD=0`.
6. **أول مدير عام** (قاعدة الإنتاج فارغة). من جهازك، و`DATABASE_URL` في `api/.env` يشير إلى Supabase بعنوان Session pooler:
   ```bash
   npm --prefix api run build
   ```
   ```bash
   node --env-file=api/.env api/dist/scripts/bootstrap.js --phone 0912345678 --name "اسم المدير"
   ```
7. **التحقق:**
   ```bash
   npm run check:site -- https://<نطاقك>
   ```

## مرحلة التجربة (قبل WhatsApp)

الإنتاج يرفض العمل دون مزوّد رسائل حقيقي. للتجربة قبل اعتماد قوالب WhatsApp، استخدم مشروع Supabase **منفصلاً للتجربة**، ونشراً من نوع **Preview** في Vercel.

**تنبيه:** Vercel يعدّ الفرع الافتراضي للمستودع على GitHub فرعَ الإنتاج. إن كان فرع العمل هو الافتراضي (لا يوجد `main`)، فكل نشر منه **Production**. للتجربة عندها: ضع المتغيرات للبيئة Production مع `NODE_ENV=development`، وتأكدي من أن رابط الموقع محمي (افتحيه في نافذة خاصة: يجب أن يطلب تسجيل الدخول إلى Vercel)، وإلا فاجعلي `NODE_ENV=production` مع WhatsApp.

1. في Vercel ضع المتغيرات للبيئة **Preview** وليس Production، ولا تضعي `NODE_ENV` أو اجعله `development`. الرمز سيظهر على الشاشة.
2. **مهم:** في وضع التطوير يمكن لأي شخص يفتح الرابط الدخول بأي رقم، لأن الرمز يظهر على الشاشة. لذلك:
   - أبقي **Vercel Authentication** مفعّلة (Settings ← Deployment Protection)، وهي مفعّلة افتراضياً لنشرات Preview، فلا يفتح الرابط إلا أعضاء فريقك.
   - لا تضعي بيانات حقيقية في مشروع التجربة.
3. البيانات التجريبية (المتاجر و39 منتجاً مع صورها) تُرفع إلى Supabase من جهازك. ضع في `api/.env`: `DATABASE_URL` لمشروع التجربة (Session pooler)، و`MEDIA_STORAGE=supabase`، و`SUPABASE_URL`، و`SUPABASE_SERVICE_ROLE_KEY`. ثم:
   ```bash
   npm run db:reset
   ```
   تُرفع الصور المرسومة إلى حاوية `media`. لا تشغّلي هذا الأمر أبداً على قاعدة الإنتاج، فهو يمسح كل البيانات، وهو يرفض العمل إذا كان `NODE_ENV=production`.
4. migrations لا تُطبَّق تلقائياً في Preview. شغّليها من جهازك:
   ```bash
   npm run db:migrate
   ```

## المهام الدورية

- **التنظيف اليومي:** يستدعيه Vercel Cron يومياً الساعة 03:15 بتوقيت ليبيا، ويعمل على كل الخطط.
- **الإلغاء التلقائي للطلبات غير المؤكدة** (`PENDING_AUTO_CANCEL_MINUTES`): يحتاج استدعاءً كل دقيقة، وهذا لا يتاح إلا في خطة Vercel Pro. هو معطّل افتراضياً. لتفعيله في خطة Pro أضف إلى `crons` في `scripts/vercel-build.mjs`:
  ```js
  { path: '/v1/internal/cron/auto-cancel', schedule: '* * * * *' }
  ```

## حدود يجب معرفتها

- **حجم الصورة المرفوعة:** 4 ميغابايت على Vercel، لأن حد الطلب الواحد 4.5 ميغابايت. لوحة الإدارة تصغّر الصور الكبيرة تلقائياً قبل الرفع (2400 بكسل، JPEG)، فصور الهاتف العادية تمرّ بلا مشكلة.
- **حدود الطلبات لكل جهاز** محفوظة في ذاكرة كل نسخة من الدالة، فهي أقل دقة مما على خادم واحد. الحماية الأساسية (عدد الرموز لكل رقم، ومحاولات الرمز الخاطئ) محفوظة في قاعدة البيانات وتبقى كاملة.
- **النسخ الاحتياطي:** خدمة `backup` في Docker لا تعمل على Vercel. اعتمدي على النسخ اليومية في Supabase (وفي خطة Pro: الاستعادة إلى أي لحظة). والصور في Storage. لنسخة إضافية خارج Supabase: `npm run backup` من جهاز آخر، انظري [BACKUP.md](BACKUP.md).
- **أول طلب بعد فترة هدوء** أبطأ قليلاً، بين ثانية وثانيتين، لأن الدالة تبدأ من جديد.

## البناء والتجربة محلياً

```bash
npm run vercel-build
```
يُنشئ `.vercel/output`. وللتجربة بأداة Vercel نفسها (`npx vercel build`)، تحتاجين أولاً `npx vercel link`.
