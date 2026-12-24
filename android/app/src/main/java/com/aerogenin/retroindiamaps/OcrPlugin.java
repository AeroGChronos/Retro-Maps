package com.aerogenin.retroindiamaps;

import android.app.ActivityManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.ServiceConnection;
import android.os.Bundle;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * Main-process Capacitor bridge to isolated OcrService (android:process=":ocr") and OcrDatabase.
 * Coordinates RAM with LlmPlugin on <= 8 GB phones so LLM and OCR never thrash memory together.
 */
@CapacitorPlugin(name = "OcrWorker")
public class OcrPlugin extends Plugin {

    private static final int AREA_WARN_THRESHOLD = 20;
    private Messenger service;
    private boolean bound = false;
    private OcrDatabase db;

    private final ServiceConnection conn = new ServiceConnection() {
        @Override
        public void onServiceConnected(ComponentName name, IBinder binder) {
            service = new Messenger(binder);
            bound = true;
        }
        @Override
        public void onServiceDisconnected(ComponentName name) {
            service = null;
            bound = false;
        }
    };

    @Override
    public void load() {
        try {
            Context ctx = getContext();
            db = new OcrDatabase(ctx);
            ctx.bindService(new Intent(ctx, OcrService.class), conn, Context.BIND_AUTO_CREATE);
        } catch (Throwable t) {
            // Never crash app startup because of the OCR bridge; search() lazily retries the DB.
        }
    }

    private synchronized OcrDatabase db() {
        if (db == null) db = new OcrDatabase(getContext());
        return db;
    }

    private static String errText(Throwable t) {
        String m = t.getMessage();
        return t.getClass().getSimpleName() + (m != null && !m.isEmpty() ? ": " + m : "");
    }

    @Override
    protected void handleOnDestroy() {
        if (bound) {
            try { getContext().unbindService(conn); } catch (Exception ignored) {}
            bound = false;
        }
        try { if (db != null) db.close(); } catch (Throwable ignored) {}
    }

    private void coordinateMemoryWithLlm() {
        ActivityManager am = (ActivityManager) getContext().getSystemService(Context.ACTIVITY_SERVICE);
        if (am != null) {
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            am.getMemoryInfo(mi);
            long totalGb = mi.totalMem / (1024L * 1024L * 1024L);
            if (totalGb <= 9 && getBridge() != null && getBridge().getPlugin("LlmWorker") != null) {
                Plugin p = getBridge().getPlugin("LlmWorker").getInstance();
                if (p instanceof LlmPlugin) ((LlmPlugin) p).requestUnloadForOcr();
            }
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
      try {
        if (!bound || service == null) {
            JSObject o = new JSObject();
            o.put("running", false);
            o.put("wifi_only_default", true);
            call.resolve(o);
            return;
        }
        Message msg = Message.obtain(null, OcrService.MSG_STATUS);
        msg.replyTo = new Messenger(new Handler(Looper.getMainLooper()) {
            @Override
            public void handleMessage(Message reply) {
              try {
                Bundle b = reply.getData();
                JSObject o = new JSObject();
                o.put("running", b.getBoolean("running"));
                o.put("ortAvailable", b.getBoolean("ortAvailable"));
                o.put("active_sheet_id", b.getString("activeSheet", ""));
                o.put("tiles_done", b.getInt("tilesDone"));
                o.put("tiles_total", b.getInt("tilesTotal"));
                o.put("last_error", b.getString("lastError", ""));
                o.put("wifi_only_default", true);
                call.resolve(o);
              } catch (Throwable t) {
                call.reject("OCR status failed: " + errText(t));
              }
            }
        });
        try { service.send(msg); } catch (Exception e) { call.reject(e.getMessage()); }
      } catch (Throwable t) {
        call.reject("OCR status failed: " + errText(t));
      }
    }

    @PluginMethod
    public void scanSheet(PluginCall call) {
      try {
        if (!bound || service == null) {
            call.reject("OCR service is starting; please retry in a moment.");
            return;
        }
        coordinateMemoryWithLlm();
        String sheetId = call.getString("sheetId", "");
        String relPath = call.getString("path", "");
        File scanFile = new File(getContext().getFilesDir(), relPath);
        Bundle b = new Bundle();
        b.putString("sheetId", sheetId);
        b.putString("scanPath", scanFile.getAbsolutePath());
        Message msg = Message.obtain(null, OcrService.MSG_SCAN_SHEET);
        msg.setData(b);
        msg.replyTo = new Messenger(new Handler(Looper.getMainLooper()) {
            @Override
            public void handleMessage(Message reply) {
              try {
                Bundle rb = reply.getData();
                String err = rb.getString("lastError", "");
                if (!err.isEmpty() && rb.getInt("tilesDone", 0) == 0) {
                    call.reject(err);
                    return;
                }
                JSObject o = new JSObject();
                o.put("running", rb.getBoolean("running"));
                o.put("tiles_done", rb.getInt("tilesDone"));
                o.put("tiles_total", rb.getInt("tilesTotal"));
                o.put("last_error", err);
                call.resolve(o);
              } catch (Throwable t) {
                call.reject("OCR scan failed: " + errText(t));
              }
            }
        });
        try { service.send(msg); } catch (Exception e) { call.reject(e.getMessage()); }
      } catch (Throwable t) {
        call.reject("OCR scan failed: " + errText(t));
      }
    }

    @PluginMethod
    public void scanArea(PluginCall call) {
      try {
        JSArray ids = call.getArray("sheetIds", new JSArray());
        int count = ids != null ? ids.length() : 0;
        JSObject o = new JSObject();
        o.put("sheet_ids", ids);
        o.put("count", count);
        o.put("warn_over_limit", count > AREA_WARN_THRESHOLD);
        o.put("warn_threshold", AREA_WARN_THRESHOLD);
        o.put("wifi_only_default", true);
        call.resolve(o);
      } catch (Throwable t) {
        call.reject("OCR area scan failed: " + errText(t));
      }
    }

    @PluginMethod
    public void search(PluginCall call) {
        try {
            String q = call.getString("query", "");
            String sid = call.getString("sheetId", "");
            Integer lim = call.getInt("limit", 50);
            int limit = lim != null ? lim : 50;
            JSONArray hits = db().searchFts(q, sid, limit);
            JSObject ret = new JSObject();
            ret.put("hits", hits);
            call.resolve(ret);
        } catch (Throwable t) {
            // A native DB error must reject the JS promise, never kill the app while typing in #q.
            call.reject("OCR search failed: " + errText(t));
        }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
      try {
        if (bound && service != null) {
            try { service.send(Message.obtain(null, OcrService.MSG_CANCEL)); } catch (Exception ignored) {}
        }
        JSObject o = new JSObject();
        o.put("cancelled", true);
        call.resolve(o);
      } catch (Throwable t) {
        call.reject("OCR cancel failed: " + errText(t));
      }
    }

    @PluginMethod
    public void exportBundle(PluginCall call) {
        try {
            JSArray arr = call.getArray("sheetIds", new JSArray());
            List<String> ids = new ArrayList<>();
            if (arr != null) for (int i = 0; i < arr.length(); i++) ids.add(arr.getString(i));
            String name = call.getString("filename", "retro-india-maps.rimocr").replaceAll("[^a-zA-Z0-9._-]", "_");
            if (!name.endsWith(".rimocr")) name += ".rimocr";
            File out = new File(new File(getContext().getFilesDir(), "exports"), name);
            long sz = db().exportRimocr(ids, out);
            JSObject ret = new JSObject();
            ret.put("path", out.getAbsolutePath());
            ret.put("bytes", sz);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject(errText(e));
        }
    }

    @PluginMethod
    public void importBundle(PluginCall call) {
        try {
            String name = call.getString("filename", "").replaceAll("[^a-zA-Z0-9._-]", "_");
            JSArray catArr = call.getArray("catalogIds", new JSArray());
            Set<String> cat = new HashSet<>();
            if (catArr != null) for (int i = 0; i < catArr.length(); i++) cat.add(catArr.getString(i));
            File f = new File(new File(getContext().getFilesDir(), "exports"), name);
            JSONObject rep = db().importRimocr(f, cat);
            JSObject ret = JSObject.fromJSONObject(rep);
            call.resolve(ret);
        } catch (Throwable e) {
            call.reject(errText(e));
        }
    }
}
