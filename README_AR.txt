خدمة الإدارة المركزية — Farm Manager DZ
======================================

الغرض
-----
بديل Cloud Functions متوافق مع بقاء Firebase على Spark. تنفذ الخدمة عمليات إنشاء مدير الفرع وإدارة الفروع وقراءة مؤشرات Firestore من جهة الخادم.

مهم جداً
--------
- لا تنشر Cloud Functions ولا تربط Billing ولا تنتقل إلى Blaze.
- لا تضع مفتاح حساب الخدمة في ملفات المشروع أو GitHub.
- ملف wrangler.toml يحتوي فقط على معرف المشروع ومفتاح Firebase Web API العام، وليس مفتاحاً إدارياً.
- لا تنشر هذه الخدمة قبل إنشاء حساب خدمة محدود الصلاحيات واختبار Emulator/مشروع اختبار.

متطلبات حساب الخدمة
-------------------
أنشئ Service Account مخصصاً للمشروع ferm-manager-dz. امنحه فقط:
1) صلاحية قراءة/كتابة مستندات Firestore اللازمة (يفضل Custom IAM role محدود بعمليات قراءة/كتابة المستندات؛ لا تستخدم Owner أو Editor).
2) monitoring.timeSeries.list عبر Monitoring Viewer أو دور مخصص مماثل لقراءة المؤشرات فقط.
3) لا تمنحه صلاحيات إدارة IAM أو إدارة الفوترة.

أضف القيم التالية إلى Cloudflare Worker Secrets:
wrangler secret put GCP_SERVICE_ACCOUNT_EMAIL
wrangler secret put GCP_SERVICE_ACCOUNT_PRIVATE_KEY

المفتاح الخاص بصيغة PEM كاملة. لا ترسله في المحادثات ولا تضعه في ملف ZIP.

النشر بعد الموافقة والاختبار
----------------------------
من هذا المجلد:
  npx wrangler deploy

ثم اختبر:
  GET https://<worker-subdomain>/health

بعدها أضف عنوان Worker النهائي في index.html داخل CENTRAL_ADMIN_API_URL (الموضع المحدد في الكود). لا تستبدل العنوان قبل نشر Worker واختبار /health.

المسارات
--------
POST /central/status
POST /branches/list
POST /branches/create
POST /branches/status
POST /usage/firestore
كل المسارات POST تتطلب Firebase ID token في Authorization: Bearer <token>، ويتحقق Worker من وثيقة central_admins/{UID} ذات active=true.

مراقبة الاستهلاك
----------------
تعرض الخدمة قراءات/كتابات/حذوفات Firestore اليومية اعتماداً على Cloud Monitoring. الأرقام تقديرية ومتأخرة وقد تختلف عن الاستخدام المفوتر، لذلك لا تعتبر ضماناً لمنع بلوغ الحد. الحصص المرجعية: 50,000 قراءة و20,000 كتابة و20,000 حذف يومياً، وتُعاد تقريباً عند منتصف الليل بتوقيت Pacific. تنبيه 80% و95% و100%.
لا توفر هذه المؤشرات وحدها قياساً موثوقاً لحجم التخزين أو نقل البيانات أو كل منتج Firebase. راجع Firebase Console أيضاً.

إنشاء مدير الفرع
----------------
ينشئ Worker مستخدم Firebase Authentication عبر Identity Toolkit API بمفتاح Web API العام، ثم يكتب وثائق الفرع والمالك ودليل العضوية عبر Firestore REST باستخدام حساب الخدمة. إذا فشلت كتابة Firestore يحاول حذف مستخدم Auth الذي أنشأه.

ملاحظة أمان
-----------
حساب الخدمة يتجاوز Firestore Security Rules عند استعمال REST OAuth. لذلك يجب أن يكون المفتاح محفوظاً كـ Secret، وألا تُقبل أي عملية إلا بعد التحقق من توقيع Firebase ID token وقراءة central_admins/{UID} على الخادم. راجع الكود واختبره أمنياً قبل الإنتاج.
