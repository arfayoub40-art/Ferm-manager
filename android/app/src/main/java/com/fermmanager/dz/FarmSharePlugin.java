package com.fermmanager.dz;

import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;

// يشارك ملف PDF أو يفتحه (للطباعة): WebView لا يدعم مشاركة الملفات ولا الطباعة.
@CapacitorPlugin(name = "FarmShare")
public class FarmSharePlugin extends Plugin {
    @PluginMethod
    public void sharePdf(PluginCall call) {
        String data = call.getString("data");
        String name = call.getString("fileName", "report.pdf");
        String title = call.getString("title", "PDF");
        boolean view = "view".equals(call.getString("mode"));
        if (data == null || data.isEmpty()) { call.reject("empty"); return; }
        try {
            File dir = new File(getContext().getCacheDir(), "shared");
            if (!dir.exists() && !dir.mkdirs()) { call.reject("cache"); return; }
            File file = new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_"));
            try (FileOutputStream out = new FileOutputStream(file)) {
                out.write(Base64.decode(data, Base64.DEFAULT));
            }
            Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(view ? Intent.ACTION_VIEW : Intent.ACTION_SEND);
            if (view) {
                intent.setDataAndType(uri, "application/pdf");
            } else {
                intent.setType("application/pdf");
                intent.putExtra(Intent.EXTRA_STREAM, uri);
                intent.putExtra(Intent.EXTRA_SUBJECT, title);
            }
            intent.setClipData(ClipData.newRawUri(title, uri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(intent, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            getContext().startActivity(chooser);
            call.resolve();
        } catch (Exception e) {
            call.reject(e.getMessage(), e);
        }
    }
}
