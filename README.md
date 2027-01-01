# FARM MANAGER DZ — التسيير الفلاحي

تطبيق تسيير فلاحي: ويب (PWA) وAndroid وWindows، مع Firebase.

## هيكلة المشروع

| المجلد | المحتوى |
|---|---|
| `www/` | **المصدر الوحيد** لواجهة التطبيق. عدّل هنا فقط |
| `android/` | مشروع Android (Capacitor) |
| `desktop/` | تطبيق Windows (Electron) |
| `diagnosis-worker/` | Cloudflare Worker للتشخيص وصور الأقمار |
| `central-admin-worker/` | Cloudflare Worker للإدارة المركزية |
| `scripts/` | مزامنة الملفات وترقيم الإصدارات |
| `tests/` | الاختبارات |
| `docs/guides/` | أدلة الإعداد والنشر |
| `docs/reports/` | تقارير الإصلاحات القديمة |
| `docs/architecture/` | وثائق البنية |
| `firestore.rules` | قواعد أمان Firestore |

## الأوامر

```
npm ci
npm test      # ينسخ www إلى Android ثم يشغّل الاختبارات
```

التشغيل المحلي على Windows: `RUN_LOCAL.bat`.

## النشر

كل push على `main` يبني APK ونسخة Windows وينشر إصداراً يُجبر المستخدمين على التحديث.
ارفع المشروع بـ GitHub Desktop: الرفع من المتصفح يضيّع المجلدات ومجلد `.github`.
