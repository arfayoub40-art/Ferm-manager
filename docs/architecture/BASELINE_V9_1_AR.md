# خط أساس البنية — FARM MANAGER DZ v9.1

تاريخ إعداد هذا الجرد: 17-12-2026
المصدر: ملفات مشروع `FarmManagerDZ_v9_1_REPAIRED.zip` بعد فك ضغطها وفحصها مباشرة.

## 1. قرار المرحلة

هذه وثيقة جرد واختبارات مرجعية فقط. لم يتم نقل وظائف التطبيق أو تغيير مخطط Firestore أو قواعده أو بيانات الإنتاج في هذه المرحلة. الغرض هو تثبيت نقطة مرجعية قبل أي تفكيك تدريجي للواجهة.

## 2. خريطة التشغيل الحالية

- واجهة الويب المنشورة: `www/` وفق `firebase.json`، وملف الدخول `www/index.html`.
- مصدر الواجهة الجذري: `index.html`.
- نسخة الواجهة المضمنة في Android: `android/app/src/main/assets/public/index.html`.
- Capacitor: `webDir: www` و`appId: com.fermmanager.dz`.
- Firebase: Authentication وFirestore؛ ملف القواعد هو `firestore.rules`.
- Cloudflare Worker للإدارة المركزية: `central-admin-worker/worker.js`.
- Cloudflare Worker للتشخيص: `diagnosis-worker/worker.js`.
- بناء Android: `.github/workflows/build-android.yml`.
- اختبارات Workers: `tests/worker-smoke.test.mjs`.

## 3. ملاحظة تقنية على الواجهة الحالية

`index.html` ملف أحادي كبير (حوالي 400 KB في هذه النسخة) يحتوي HTML/CSS/JavaScript، وفيه 16 وسم script، و135 تعريف function تقليدياً، و65 تعريف دالة سهمية بنمط const/let/var، و133 خاصية onclick وفق جرد regex أولي. هذه أرقام تقريبية للجرد وليست مقياساً لجودة الكود أو عدد الوظائف.

يُحمّل Firebase JS SDK compat 10.12.5 من Google CDN، كما يُحمّل `auth-rbac.js` و`app-version.js`. لا توجد حالياً بنية وحدات مستقلة داخل `src/modules`.

## 4. نسخ الملفات المتكررة

في نقطة الفحص كانت البصمات SHA-256 متطابقة لكل مجموعة:

- `index.html` و`www/index.html` و`android/app/src/main/assets/public/index.html`.
- `sw.js` و`www/sw.js` و`android/app/src/main/assets/public/sw.js`.
- `auth-rbac.js` و`www/auth-rbac.js` و`android/app/src/main/assets/public/auth-rbac.js`.
- `app-version.js` و`www/app-version.js` و`android/app/src/main/assets/public/app-version.js`.

يجب أن يبقى هذا الشرط قائماً أثناء الانتقال، أو أن نستبدل النسخ المتعددة بمصدر بناء واحد يولّدها آلياً بعد إثبات التكافؤ.

## 5. خريطة Firestore المرصودة

### بيانات الشركة والسجلات

- المسار الموسمي: `users/{companyUid}/seasons/{seasonId}/collections/{collectionId}/records/{recordId}`.
- المسار القديم: `users/{companyUid}/collections/{collectionId}/records/{recordId}`.
- ملف الشركة: `users/{userId}`.
- العاملون: `users/{userId}/team_users/{workerUid}`.
- المناصب المخصصة: `users/{userId}/roles/{roleId}`.
- المهام: `users/{userId}/tasks/{taskId}`.
- سجل التدقيق: `users/{userId}/audit_logs/{logId}`.
- تنبيهات الطقس: `users/{userId}/weather_alerts/{alertId}`.
- دليل العضويات: `team_directory/{emailId}`.
- الفروع: `branches/{branchId}`.
- قائمة المدير المركزي: `central_admins/{adminUid}` (قراءة/كتابة العميل ممنوعة بالقواعد).

### مجموعات السجلات المسموح بها في القواعد

`land_plots`, `farmers`, `farmer_files`, `products`, `orders`, `order_lines`, `distributions`, `entries`, `exits`, `field_visits`, `fertilizer_programs`, `pv_records`, `admin_forms`.

ملاحظة: وجود المسارين الموسمي والقديم يعني أن توحيدهما يتطلب خطة ترحيل منفصلة وموافقة صريحة، وليس إعادة تسمية مباشرة.

## 6. خريطة الأدوار والصلاحيات الحالية

- المالك/المدير: يتحقق منه `isAdmin(ownerId)` في قواعد Firestore.
- العضو: يتحقق منه `isMember(ownerId)` باستخدام `team_users/{uid}` وحالة الفرع.
- الأدوار المعرفة في واجهة RBAC: `field`, `files`, `warehouse`, `admin`.
- قواعد Firestore تتعامل كذلك مع `worker`, `engineer`، والأدوار المخصصة عبر وثائق `roles`.
- صلاحيات واجهة المستخدم في `auth-rbac.js` هي بوابة عرض وليست بديلاً عن قواعد Firestore.
- التشخيص يتحقق من عضوية `team_directory` وصلاحيات `field_visits` أو `engineer_space` أو المدير وفق Worker الحالي.

أي توحيد للصلاحيات يجب أن يختبر جميع هذه الحالات قبل تغيير السلوك.

## 7. واجهات Workers الحالية

### central-admin-worker

- `GET /health`
- `GET /central/status`
- `GET /branches/list`
- `POST /branches/create`
- `POST /branches/status`
- `GET /usage/firestore`

### diagnosis-worker

- `GET /health`
- `POST /diagnose`
- `OPTIONS` لمعالجة CORS.

## 8. أقسام التطبيق التي ظهرت في الواجهة

لوحة التحكم، الفلاحون، القطع الأرضية، ملفات الفلاحين، المنتجات والمخزون، الطلبيات وتفاصيلها، التوزيعات، الدخول والخروج والتحويلات، فضاء المهندس، الزيارات الميدانية، التقارير الأسبوعية، برامج التسميد وأرشيفها، محاضر PV، النماذج الإدارية، إدارة الفروع، إدارة العمال والمناصب، سجل التدقيق، التنبيهات، النسخ الاحتياطي والاستعادة، إعدادات المظهر والتحديث.

هذا جرد للأقسام الظاهرة/المذكورة في الكود، ولا يعني أن كل تدفق استخدام قد اختُبر ميدانياً.

## 9. ضوابط عدم الكسر

1. لا حذف أو ترحيل لسجلات Firestore في مرحلة تقسيم الواجهة.
2. لا تعديل لقواعد Firestore أو صلاحيات المالك/العمال دون موافقة منفصلة.
3. لا نقل أسرار الخدمة أو مفاتيح الإدارة إلى الواجهة.
4. لا تغيير لمعرف Firebase أو مشروعه أو إعدادات Spark.
5. لا نشر تلقائي إلى Hosting أو Workers من بيئة التدقيق.
6. كل وحدة تُنقل مع اختبار سلوك قبل حذف النسخة القديمة.
7. الحفاظ على تطابق ملفات الويب وAndroid إلى أن يصبح التوليد من مصدر واحد موثوقاً.

## 10. مراحل الانتقال بعد خط الأساس

- المرحلة 1: تثبيت الجرد والاختبارات المرجعية (هذه الحزمة).
- المرحلة 2: إنشاء طبقات `core` و`services` مع واجهات توافق، دون تغيير التخزين.
- المرحلة 3: نقل وحدة واحدة منخفضة المخاطر، ثم اختبارها على الويب وAndroid.
- المرحلة 4: نقل بقية الوحدات تدريجياً مع اختبارات لكل وحدة.
- المرحلة 5: توحيد مصدر ملفات الويب وAndroid في عملية بناء واحدة.
- المرحلة 6: مراجعة مستقلة للمزامنة والصلاحيات والتعارضات قبل أي نشر إنتاجي.

لا يبدأ توحيد مسارات Firestore أو ترحيل البيانات ضمن هذه المراحل إلا بخطة منفصلة وموافقة صريحة.
