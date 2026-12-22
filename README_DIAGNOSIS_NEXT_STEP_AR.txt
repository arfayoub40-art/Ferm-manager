مهم قبل الاختبار — مساعد التشخيص الزراعي
========================================

تم تجهيز كود الخدمة وسكربت النشر. لا تزال الخدمة غير منشورة على Cloudflare لأن النشر يحتاج تسجيل الدخول إلى حساب Cloudflare الخاص بصاحب المشروع ومفتاح Gemini الخاص به.

لتفعيلها:
1) فك ضغط المشروع على كمبيوتر Windows.
2) افتح PowerShell داخل مجلد المشروع الرئيسي.
3) نفّذ:
   powershell -ExecutionPolicy Bypass -File .\diagnosis-worker\deploy-diagnosis.ps1
4) سجّل الدخول إلى Cloudflare، ثم أدخل مفتاح Gemini عندما يطلبه Wrangler.
5) انتظر تأكيد health: ok=true و configured=true.
6) انشر مجلد www عبر GitHub/Hosting. إذا أردت تحديث تطبيق Android فأعد بناء APK.

السكربت يربط عنوان Worker الفعلي تلقائياً في ملفات index.html الثلاثة ويزامن رقم Service Worker.
لا ترسل مفتاح Gemini في المحادثة ولا تضعه في GitHub أو ملفات التطبيق.
