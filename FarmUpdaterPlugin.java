package com.fermmanager.dz;

import android.app.DownloadManager;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "FarmUpdater")
public class FarmUpdaterPlugin extends Plugin {
    private static final String PREFS = "farm_updater";
    private static final String PENDING_URI = "pending_apk_uri";
    private DownloadManager downloadManager;

    @Override
    public void load() {
        super.load();
        downloadManager = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String url = call.getString("url");
        String fileName = call.getString("fileName");
        if (fileName == null || fileName.trim().isEmpty()) fileName = "Farm-Manager-DZ-update.apk";
        if (url == null || url.trim().isEmpty()) { call.reject("رابط التحديث غير صالح."); return; }
        Uri parsed = Uri.parse(url);
        String host = parsed.getHost() == null ? "" : parsed.getHost().toLowerCase();
        if (!"https".equalsIgnoreCase(parsed.getScheme()) || !(host.equals("github.com") || host.endsWith(".githubusercontent.com"))) {
            call.reject("يسمح بتنزيل التحديثات من GitHub فقط."); return;
        }
        // لا نعيد استعمال ملف تنزيل يخص إصداراً سابقاً.
        android.content.SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        if (!fileName.equals(prefs.getString("download_file", null))) {
            prefs.edit().remove(PENDING_URI).remove("download_id").apply();
        }
        Uri pending = getPendingUri();
        if (pending != null) {
            if (canInstallPackages()) { launchInstaller(pending); call.resolve(new JSObject().put("status", "installer_opened")); }
            else { openUnknownSourcesSettings(); call.resolve(new JSObject().put("status", "permission_required")); }
            return;
        }
        long previousId = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).getLong("download_id", -1);
        if (previousId > 0) {
            DownloadManager.Query activeQuery = new DownloadManager.Query().setFilterById(previousId);
            try (Cursor activeCursor = downloadManager.query(activeQuery)) {
                if (activeCursor != null && activeCursor.moveToFirst()) {
                    int statusIndex = activeCursor.getColumnIndex(DownloadManager.COLUMN_STATUS);
                    int statusValue = statusIndex >= 0 ? activeCursor.getInt(statusIndex) : -1;
                    if (statusValue == DownloadManager.STATUS_PENDING || statusValue == DownloadManager.STATUS_RUNNING || statusValue == DownloadManager.STATUS_PAUSED) {
                        call.resolve(new JSObject().put("status", "downloading").put("downloadId", previousId));
                        return;
                    }
                    // اكتمل التنزيل ولم يصل إشعار الاكتمال: نثبّت الملف الموجود بدل تنزيله من جديد.
                    if (statusValue == DownloadManager.STATUS_SUCCESSFUL) {
                        Uri done = downloadManager.getUriForDownloadedFile(previousId);
                        if (done != null) {
                            if (canInstallPackages()) { launchInstaller(done); call.resolve(new JSObject().put("status", "installer_opened")); }
                            else { openUnknownSourcesSettings(); call.resolve(new JSObject().put("status", "permission_required")); }
                            return;
                        }
                    }
                }
            } catch (Exception ignored) {}
        }
        try {
            DownloadManager.Request request = new DownloadManager.Request(parsed);
            request.setTitle("تحديث Farm Manager DZ");
            request.setDescription("جارٍ تنزيل إصدار التطبيق الجديد");
            request.setMimeType("application/vnd.android.package-archive");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalFilesDir(getContext(), Environment.DIRECTORY_DOWNLOADS, sanitizeFileName(fileName));
            long downloadId = downloadManager.enqueue(request);
            getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putLong("download_id", downloadId).putString("download_file", fileName).apply();
            call.resolve(new JSObject().put("status", "downloading").put("downloadId", downloadId));
        } catch (Exception e) { call.reject("تعذر بدء تنزيل التحديث: " + e.getMessage(), e); }
    }

    private String sanitizeFileName(String name) {
        String clean = name == null ? "Farm-Manager-DZ-update.apk" : name.replaceAll("[^A-Za-z0-9._-]", "_");
        return clean.toLowerCase().endsWith(".apk") ? clean : clean + ".apk";
    }

    private Uri getPendingUri() {
        String value = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(PENDING_URI, null);
        return value == null ? null : Uri.parse(value);
    }

    private boolean canInstallPackages() {
        return Build.VERSION.SDK_INT < Build.VERSION_CODES.O || getContext().getPackageManager().canRequestPackageInstalls();
    }

    private void openUnknownSourcesSettings() {
        try {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
            settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(settings);
            notifyListeners("installPermissionRequired", new JSObject().put("message", "اسمح للتطبيق بتثبيت التطبيقات من هذا المصدر، ثم ارجع واضغط تنزيل التحديث مرة أخرى."));
        } catch (Exception e) { notifyError("تعذر فتح إعداد السماح بالتثبيت: " + e.getMessage()); }
    }

    private void launchInstaller(Uri uri) {
        try {
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(uri, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(install);
            getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().remove(PENDING_URI).apply();
            notifyListeners("installerOpened", new JSObject().put("message", "تم فتح مثبت Android. أكّد التثبيت من شاشة النظام."));
        } catch (Exception e) { notifyError("تعذر فتح مثبت Android: " + e.getMessage()); }
    }

    private void notifyError(String message) { notifyListeners("downloadError", new JSObject().put("message", message)); }

}
