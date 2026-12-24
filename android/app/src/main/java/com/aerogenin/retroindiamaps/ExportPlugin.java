package com.aerogenin.retroindiamaps;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.util.regex.Pattern;

/**
 * Opens files the app made (a KMZ of the placed sheet for Google Earth, finds as KML/KMZ/GPX/CSV) in another app on the phone.
 * The file stays on the phone: it is handed over as a content:// URI with a temporary read permission, never uploaded.
 * open: ACTION_VIEW with the file's type (Google Earth handles application/vnd.google-earth.kmz); share: the share sheet.
 */
@CapacitorPlugin(name = "RimExport")
public class ExportPlugin extends Plugin {
    private static final Pattern NAME = Pattern.compile("^[A-Za-z0-9_\\-\\. \\(\\)]{1,100}\\.(kmz|kml|gpx|csv)$");

    private File exportFile(String name) throws Exception {
        if (name == null || !NAME.matcher(name).matches() || name.contains("..")) throw new Exception("bad file name");
        File dir = new File(getContext().getFilesDir(), "exports");
        return new File(dir, name);
    }

    private String mime(String name) {
        if (name.endsWith(".kmz")) return "application/vnd.google-earth.kmz";
        if (name.endsWith(".kml")) return "application/vnd.google-earth.kml+xml";
        if (name.endsWith(".gpx")) return "application/gpx+xml";
        return "text/csv";
    }

    private Uri uriFor(String name) throws Exception {
        File f = exportFile(name);
        if (!f.isFile()) throw new Exception("file not found");
        return FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
    }

    @PluginMethod
    public void open(PluginCall call) {
        String name = call.getString("name");
        try {
            Uri uri = uriFor(name);
            Intent view = new Intent(Intent.ACTION_VIEW);
            view.setDataAndType(uri, mime(name));
            view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            JSObject ret = new JSObject();
            try {
                getContext().startActivity(view);
                ret.put("opened", true);
            } catch (ActivityNotFoundException e) {
                ret.put("opened", false);
            }
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    @PluginMethod
    public void share(PluginCall call) {
        String name = call.getString("name");
        try {
            Uri uri = uriFor(name);
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType(mime(name));
            send.putExtra(Intent.EXTRA_STREAM, uri);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            Intent chooser = Intent.createChooser(send, "Open or save " + name);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);
            JSObject ret = new JSObject();
            ret.put("opened", true);
            call.resolve(ret);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    private static final Pattern GEO = Pattern.compile("^geo:-?\\d{1,3}(\\.\\d+)?,-?\\d{1,3}(\\.\\d+)?\\?q=-?\\d{1,3}(\\.\\d+)?,-?\\d{1,3}(\\.\\d+)?$");

    /** "Open in…": a geo: URI with coordinates only, so Android offers every installed map app. */
    @PluginMethod
    public void openGeo(PluginCall call) {
      try {
        String uri = call.getString("uri");
        if (uri == null || !GEO.matcher(uri).matches()) { call.reject("refused"); return; }
        JSObject ret = new JSObject();
        try {
            Intent view = new Intent(Intent.ACTION_VIEW, Uri.parse(uri));
            view.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(view);
            ret.put("opened", true);
        } catch (ActivityNotFoundException e) {
            ret.put("opened", false);
        }
        call.resolve(ret);
      } catch (Throwable t) {
        call.reject("Could not open map app: " + t);
      }
    }
}
