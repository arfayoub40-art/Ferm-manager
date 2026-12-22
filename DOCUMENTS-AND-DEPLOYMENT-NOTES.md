# Farm Manager DZ — وثائق الشركة

تمت إضافة قسم **وثائق الشركة** إلى القائمة الرئيسية، مع إمكانية منح صلاحية الوصول إليه من إدارة المستخدمين.

## النماذج المضافة
1. شهادة العمل (Attestation de travail).
2. جدول إرسال ملفات الفلاحين (Bordereau d’envoi).
3. طلب ترخيص نقل ومرافقة أمنية للأسمدة — نموذج عام.
4. طلب إلى الوالي لترخيص النقل والمرافقة الأمنية.

## البيانات الثابتة المدرجة
- SARL AGROSUDVERT
- Agriculture Durable ... Avenir Meilleur
- Cité Taghit, Route Nationale N° 01, Hassi El Ghara, El Meniaa
- agrosudvert@gmail.com
- RC: 58/00-0863803 B 20
- NIF: 002047086380346
- Art. Imp.: 58010002173
- Banque: BADR
- Compte: 00300293000094230065
- Wilaya de Timimoune / DSA de Timimoune

## طريقة الاستخدام
افتح قسم وثائق الشركة، اختر النموذج، أدخل البيانات المتاحة (يمكن تركها فارغة)، ثم اختر معاينة/طباعة. من نافذة الطباعة يمكن اختيار Save as PDF أو الطباعة الورقية. زر مسح الحقول يعيد النموذج إلى حالته الفارغة.

## ملاحظات مهمة قبل النشر
- القوالب قابلة للطباعة وتُنشأ محلياً داخل المتصفح؛ لا تُحفظ بيانات النماذج في قاعدة Firebase.
- تم تحديث إصدار ذاكرة التخزين المؤقت للخدمة Service Worker لضمان وصول الملفات الجديدة بعد النشر.
- فحص صياغة JavaScript المضمّن نجح، وتمت إضافة شعار الشركة المقتطع من النموذج المرسل.
- لم يتم اختبار اتصال Firebase الحقيقي أو قواعد Firestore أو الصلاحيات على مشروع الإنتاج. يجب مراجعة `firestore.rules` ونشرها واختبار الأدوار قبل اعتماد النسخة كإصدار إنتاجي.
- نماذج النقل هي قوالب إدارية مساعدة ولا تحل محل الترخيص الرسمي الصادر عن الجهة المختصة.


## Firestore security update (2026-12-04)

- Added `firestore.rules` and linked it from `firebase.json`, so Firebase CLI can deploy Hosting and Firestore rules together.
- Membership documents are now keyed by Firebase Authentication UID: `team_directory/{uid}`.
- The main company owner is recognized only when `users/{uid}.role == "admin"`.
- Existing email-keyed membership documents are supported as a one-time migration source. On the employee's next sign-in, the app reads only the legacy document whose `uid` matches the signed-in account and writes the new UID-keyed membership. The rules validate that migration against `users/{ownerUid}/team_users/{uid}`.
- Employee task reads now query only tasks assigned to the signed-in UID, as required by Firestore Rules.
- Service worker cache changed to `farm-manager-v5`.

### Before deploying

1. Make a Firestore backup/export.
2. Deploy the new rules before publishing the updated Hosting app, or use `firebase deploy --only firestore:rules,hosting` from this project directory.
3. Keep at least one browser session signed in as the owner. Confirm the owner document `users/{ownerUid}` has `role: "admin"`.
4. Test one owner account, one employee account, and an unrelated authenticated account. The unrelated account must be denied.
5. Confirm employees can access only their assigned collections and only their own tasks.
6. Do not delete old email-keyed `team_directory` documents until all employee accounts have signed in successfully and their UID-keyed documents are present.

The rules intentionally deny unmatched paths by default. If additional Firestore collections are added later, add explicit rules for them rather than a broad authenticated-user wildcard.
