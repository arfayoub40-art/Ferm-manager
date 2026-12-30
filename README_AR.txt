خدمة مساعد التشخيص الزراعي — FARM MANAGER DZ
================================================

الحالة
------
- ملف Worker موجود في هذا المجلد، ويستخدم Gemini 3.5 Flash-Lite.
- يتحقق من Firebase ID Token قبل التحليل.
- لا يوجد مفتاح Gemini في ملفات الواجهة أو Android.
- الصور لا تُخزّن في Worker؛ نتيجة التحليل تحفظ مع الزيارة عند الضغط على حفظ.
- الخدمة مستقلة عن Firebase Spark ولا تستخدم Cloud Functions.

النشر والربط التلقائي على Windows
----------------------------------
1) تأكد من تثبيت Node.js LTS على الكمبيوتر.
2) أنشئ مفتاح Gemini من Google AI Studio: https://aistudio.google.com/app/apikey
3) افتح PowerShell من مجلد المشروع الرئيسي.
4) نفّذ:
   powershell -ExecutionPolicy Bypass -File .\diagnosis-worker\deploy-diagnosis.ps1
5) سجّل الدخول إلى حساب Cloudflare عند فتح صفحة المتصفح.
6) عندما يطلب Wrangler قيمة GEMINI_API_KEY، ألصق المفتاح في نافذة الطرفية. سيُحفظ كـ Secret في Cloudflare، وليس في ملفات المشروع.
7) ينتظر السكربت حتى يتأكد من أن /health يعرض ok=true و configured=true، ثم يضع رابط /diagnose تلقائياً في:
   - index.html
   - www/index.html
   - android/app/src/main/assets/public/index.html
8) يحدّث رقم Service Worker ويزامن نسخه الثلاث.
9) انشر ملفات www عبر GitHub/طريقة النشر المعتادة. أعد بناء APK إذا أردت تحديث نسخة Android.

إعدادات Cloudflare
------------------
- اسم Worker: farm-manager-dz-diagnosis
- مشروع Firebase للتحقق: ferm-manager-dz
- النطاقات المسموح بها: ferm-manager-dz.web.app و ferm-manager-dz.firebaseapp.com و capacitor://localhost. كما يسمح localhost و127.0.0.1 بمنافذ التطوير المختلفة عبر HTTP/HTTPS، ولا يسمح بأصل file:// (null).
- التحقق من الصلاحية يعتمد على صلاحيات field_visits أو engineer_space أو all، بما يشمل المناصب المخصصة ذات المعرفات الديناميكية. حالة إيقاف المنصب تُزامن إلى team_directory.active.
- لا تغيّر FIREBASE_PROJECT_ID إلى مشروع آخر دون تعديل إعدادات التطبيق ومراجعة الأمان.

اختبار الخدمة
-------------
افتح رابط /health الذي يطبعه السكربت. النتيجة المطلوبة:
{"ok":true,"configured":true,"geminiKeyValid":true,"modelAvailable":true,"service":"farm-manager-diagnosis"}
إذا ظهر geminiKeyValid=false فالمفتاح الموجود في Cloudflare غير صالح أو لا يملك وصولاً إلى Gemini API؛ أنشئ مفتاحاً جديداً من Google AI Studio ثم حدّثه بالأمر: npx wrangler@4 secret put GEMINI_API_KEY --config .\wrangler.toml. لا يكفي أن يكون السر موجوداً؛ فحص /health الآن يختبر قبول Google للمفتاح وقابلية النموذج generateContent دون توليد نص أو استهلاك مخرجات.
ثم جرّب تحليل صورة من زيارة تجريبية بعد نشر تحديث الواجهة وتسجيل الدخول.

الأمان والخصوصية
----------------
- لا تضع GEMINI_API_KEY في index.html أو GitHub أو ملفات Android.
- لا ترسل المفتاح في المحادثة. أدخله فقط في مطالبة Wrangler المحلية.
- Worker يقبل نطاقات التطبيق المحددة ويتحقق من توقيع وصلاحية Firebase ID Token. عند البحث عن العضوية يتجاوز رفض قراءة وثيقة UID غير الموجودة ويواصل البحث بمعرف البريد الإلكتروني، كما يفعل التطبيق.
- التحليل يحتاج الإنترنت وتسجيل الدخول وموافقة المستخدم قبل إرسال الصور.
- لا ترسل صور أشخاص أو معلومات شخصية حساسة.
- التشخيص احتمالي ولا يعوّض المعاينة الميدانية أو التحليل المخبري. لا تعتمد جرعات المبيدات إلا وفق ملصق المنتج المسجل محلياً.
- Gemini Free Tier يخضع للحصص والتوفر وشروط Google المتغيرة؛ لا توجد ضمانة باستمرار المجانية.

ملاحظة مهمة
------------
لا يمكن وضع رابط workers.dev الحقيقي في index.html قبل إنشاء Worker في حساب Cloudflare الخاص بك؛ اسم الحساب الفرعي يُحدد من Cloudflare. لذلك يتولى السكربت استخراج الرابط الفعلي بعد النشر ثم يربطه تلقائياً بالنسخ الثلاث. تشغيل السكربت يتطلب تسجيل الدخول إلى Cloudflare ومفتاح Gemini الخاص بك.


تحديث Copernicus بعد إضافة الأسرار في Cloudflare
------------------------------------------------
- تأكد أن CDSE_CLIENT_ID وCDSE_CLIENT_SECRET محفوظان كـ Secret في بيئة Production.
- إذا كان ALLOWED_ORIGINS محفوظاً كـ Secret في Cloudflare، فلا تضفه أيضاً إلى [vars] في wrangler.toml؛ النسخة الحالية تتركه ليُقرأ من Secret الموجود.
- افتح PowerShell داخل مجلد diagnosis-worker ونفّذ: .\deploy-satellite-worker.ps1
- هذا السكربت ينشر worker.js فقط، ولا يعيد كتابة أسرار Gemini أو Copernicus ولا يعدّل ملفات الواجهة.
- بعد النشر يختبر /health ثم /satellite/health. النجاح في /satellite/health يعني أن OAuth قُبل فعلياً؛ ولا يعني وحده أن تحليل صورة Sentinel-2 قد اكتمل.
