# نموذج بيانات Firestore — مرجع v9.1

هذا الملف يوثق المسارات الموجودة في `firestore.rules` والكود الحالي فقط؛ لا ينشئ مسارات جديدة ولا يغيّر البيانات.

| المجال | المسار | ملاحظة الوصول |
|---|---|---|
| ملف الشركة | `users/{companyUid}` | قراءة المالك فقط وفق القواعد الحالية |
| سجلات الموسم | `users/{companyUid}/seasons/{seasonId}/collections/{collectionId}/records/{recordId}` | قواعد حسب المجموعة والدور |
| السجلات القديمة | `users/{companyUid}/collections/{collectionId}/records/{recordId}` | باقية للتوافق |
| العاملون | `users/{companyUid}/team_users/{workerUid}` | إدارة المدير |
| المناصب | `users/{companyUid}/roles/{roleId}` | إدارة المدير |
| المهام | `users/{companyUid}/tasks/{taskId}` | المدير والمكلّف ضمن الحقول المسموح بها |
| التدقيق | `users/{companyUid}/audit_logs/{logId}` | إضافة من العضو؛ القراءة للمدير؛ لا تحديث/حذف |
| تنبيهات الطقس | `users/{companyUid}/weather_alerts/{alertId}` | حسب العضوية والدور |
| دليل العضويات | `team_directory/{emailId}` | قراءة وثيقة محددة لصاحبها/المدير؛ لا list |
| الفروع | `branches/{branchId}` | قراءة محدودة لمدير الفرع؛ إدارة الخادم |
| المديرون المركزيون | `central_admins/{adminUid}` | ممنوع على العميل |

المجموعات المعتمدة في `validCollection` هي: `land_plots`, `farmers`, `farmer_files`, `products`, `orders`, `order_lines`, `distributions`, `entries`, `exits`, `field_visits`, `fertilizer_programs`, `pv_records`, `admin_forms`.

**تحذير ترحيل:** لا تحذف المسار القديم ولا تنقل وثائقه قبل تحديد حالة `activeSeasonLegacy` ومراجعة جميع عمليات القراءة والكتابة والنسخ الاحتياطي.
