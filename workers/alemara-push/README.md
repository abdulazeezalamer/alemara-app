# alemara-push — Cloudflare Worker (مجاني)

يسوي ثلاث أشياء للإمارة:

| المسار | الشغل |
|---|---|
| `POST /push` | يرسل إشعار (FCM) للأعضاء حسب إعدادات كل واحد (`notifyPref` والكتم) |
| `POST /turn` | يعطي بيانات TURN مؤقتة من Cloudflare عشان المكالمات تزبط على كل الشبكات |
| cron كل دقيقة | الأذان: إشعار «حان وقت صلاة …» لاللي مفعّله، وسطر بالقروب (إذا المدير مخلّيه شغّال). يسحب مواقيت الموصل من athkarapp مرة باليوم ويحفظها بـ `prayerTimes/{YYYY-MM-DD}` |
| نفس الـ cron كل ٣٠ دقيقة | تذكير المناسبات (قبلها بيوم وقبلها بساعتين) وموعد الجمعية لاللي ما دفع |

كل طلب لازم يجي معه `Authorization: Bearer <Firebase ID token>`. الـ Worker يتحقق من التوكن ومن العضوية بنفسه.

## النشر (مرة وحدة)

```bash
cd workers/alemara-push
npm install
npx wrangler login            # حساب Cloudflare حقك

# 1) مفتاح حساب الخدمة من Firebase:
#    Firebase Console → Project settings → Service accounts → Generate new private key
#    (ملف JSON — لا ترفعه على GitHub)
npx wrangler secret put FIREBASE_SERVICE_ACCOUNT < ~/Downloads/<اسم-الملف>.json

# 2) TURN من Cloudflare:
#    Cloudflare Dashboard → Realtime → TURN Server → Create → خذ Token ID و API Token
npx wrangler secret put TURN_KEY_ID
npx wrangler secret put TURN_KEY_API_TOKEN

# 3) انشر
npx wrangler deploy
```

بعد النشر يطلع لك رابط مثل `https://alemara-push.<subdomain>.workers.dev`.

## في Vercel (فريق alemara → مشروع alemara-app → Settings → Environment Variables)

| المتغير | القيمة |
|---|---|
| `VITE_PUSH_ENDPOINT` | `https://alemara-push.<subdomain>.workers.dev/push` |
| `VITE_TURN_ENDPOINT` | `https://alemara-push.<subdomain>.workers.dev/turn` |
| `VITE_FIREBASE_VAPID_KEY` | مفتاح Web Push من Firebase (Cloud Messaging → Web Push certificates) — موجود عندك |

وبعدها **Redeploy** للمشروع عشان تدخل القيم في البناء.

## ملاحظات
- لازم يكون **Firebase Cloud Messaging API (V1)** مفعّل في المشروع (Firebase Console → Project settings → Cloud Messaging).
- حساب الخدمة الافتراضي `firebase-adminsdk-…` عنده الصلاحيات اللازمة (Firestore + FCM).
- إذا غيّرت دومين التطبيق، أضفه في `ALLOWED_ORIGINS` داخل `wrangler.toml` (مفصولة بفواصل) وانشر من جديد.
- التذكيرات تقرأ وقت المناسبة على توقيت العراق (`TZ_OFFSET_MINUTES = 180`).
- الأذان ينرسل مرة وحدة بس: كل صلاة لها قفل `pushState/adhan_YYYY-MM-DD_<الصلاة>` ورسالة القروب id ثابت بنفس الاسم.
- الـ Action اللي ينشر الـ Worker يسوي KV namespace اسمه `alemara-push-kv` ويربطه (`ALEMARA_KV`) بنفسه. إذا نشرت يدوي بدونه يشتغل عادي والكاش بالذاكرة.
- حالة التذكيرات تنحفظ في `pushState/reminders` (القواعد تمنع التطبيق من قراءتها، والـ Worker يتجاوزها بحساب الخدمة).
