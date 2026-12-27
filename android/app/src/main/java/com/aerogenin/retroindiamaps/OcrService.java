package com.aerogenin.retroindiamaps;

import android.app.ActivityManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.BitmapRegionDecoder;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;
import android.os.PowerManager;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;

import ai.onnxruntime.OrtEnvironment;

/**
 * Crash-safe isolated Android ARM64 OCR Foreground Service running in android:process=":ocr" (2.0.0-beta, MIT).
 * Reads full-resolution saved scans tile-by-tile via BitmapRegionDecoder (1536 px tiles, 200 px overlap),
 * recycles every tile Bitmap immediately, commits atomically to SQLite+FTS5 per tile,
 * and enforces thermal/OOM/cancel guards so an OCR abort never crashes the map app.
 */
public class OcrService extends Service {

    public static final int MSG_STATUS = 1;
    public static final int MSG_SCAN_SHEET = 2;
    public static final int MSG_CANCEL = 3;

    private static final String CHANNEL_ID = "rim_ocr_channel";
    private static final int NOTIF_ID = 2002;
    private static final int TILE_PX = 1536;
    private static final int OVERLAP_PX = 200;

    private HandlerThread workerThread;
    private Handler workerHandler;
    private Messenger messenger;
    private OcrDatabase db;
    private final AtomicBoolean cancelled = new AtomicBoolean(false);
    private volatile boolean running = false;
    private volatile String activeSheet = null;
    private volatile int tilesDone = 0;
    private volatile int tilesTotal = 0;
    private volatile String lastError = null;
    private volatile boolean ortAvailable = false;

    @Override
    public void onCreate() {
        super.onCreate();
        db = new OcrDatabase(this);
        try {
            OrtEnvironment.getEnvironment();
            ortAvailable = true;
        } catch (Throwable ignored) {
            ortAvailable = false;
        }
        createChannel();
        workerThread = new HandlerThread("rim-ocr-worker", android.os.Process.THREAD_PRIORITY_BACKGROUND);
        workerThread.start();
        workerHandler = new Handler(workerThread.getLooper());
        messenger = new Messenger(new IncomingHandler(Looper.getMainLooper()));
    }

    @Override
    public IBinder onBind(Intent intent) {
        return messenger.getBinder();
    }

    @Override
    public void onDestroy() {
        cancelled.set(true);
        if (db != null) db.close();
        if (workerThread != null) workerThread.quitSafely();
        super.onDestroy();
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "Map Text Reading (OCR)", NotificationManager.IMPORTANCE_LOW);
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.createNotificationChannel(ch);
        }
    }

    private Notification buildNotif(String text) {
        Notification.Builder b = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        return b.setContentTitle("Retro India Maps — Reading sheet text")
                .setContentText(text)
                .setSmallIcon(android.R.drawable.ic_menu_search)
                .setOngoing(true)
                .build();
    }

    private boolean isLowMemoryOrHot() {
        ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
        if (am != null) {
            ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
            am.getMemoryInfo(mi);
            if (mi.lowMemory) return true;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null && pm.getCurrentThermalStatus() >= PowerManager.THERMAL_STATUS_SEVERE) return true;
        }
        return false;
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[32768];
        try (InputStream in = new FileInputStream(f)) {
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format(Locale.US, "%02x", b));
        return sb.toString();
    }

    private void scanSheetInternal(String sheetId, String scanPath) {
        File f = new File(scanPath);
        if (!f.isFile()) {
            lastError = "Saved scan file not found";
            return;
        }
        if (!ModelManagerPlugin.ocrPackInstalled(this)) {
            lastError = "PaddleOCR PP-OCRv5 pack not downloaded yet. Download it in About -> Settings.";
            return;
        }
        cancelled.set(false);
        running = true;
        activeSheet = sheetId;
        tilesDone = 0;
        lastError = null;
        startForeground(NOTIF_ID, buildNotif("Preparing " + sheetId + "..."));

        BitmapRegionDecoder decoder = null;
        PpOcrEngine engine = null;
        try {
            engine = new PpOcrEngine(ModelManagerPlugin.ocrPackDir(this));
            decoder = BitmapRegionDecoder.newInstance(scanPath, false);
            int fullW = decoder.getWidth();
            int fullH = decoder.getHeight();
            int step = Math.max(1, TILE_PX - OVERLAP_PX);
            List<Rect> rects = new ArrayList<>();
            for (int y = 0; y < fullH; y += step) {
                int h = Math.min(TILE_PX, fullH - y);
                for (int x = 0; x < fullW; x += step) {
                    int w = Math.min(TILE_PX, fullW - x);
                    rects.add(new Rect(x, y, x + w, y + h));
                    if (x + w >= fullW) break;
                }
                if (y + h >= fullH) break;
            }
            tilesTotal = rects.size();
            db.upsertSheet(sheetId, sha256(f), fullW, fullH, "ppocrv5-onnx-1", "running", tilesTotal);

            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inPreferredConfig = Bitmap.Config.ARGB_8888;
            for (int i = 0; i < rects.size(); i++) {
                if (cancelled.get()) {
                    lastError = "Cancelled";
                    break;
                }
                if (isLowMemoryOrHot()) {
                    lastError = "Paused: device low memory or high temperature";
                    break;
                }
                Rect r = rects.get(i);
                Bitmap tileBmp = null;
                try {
                    tileBmp = decoder.decodeRegion(r, opts);
                    List<JSONObject> detected = tileBmp != null ? engine.recognizeTile(tileBmp, r.left, r.top) : new ArrayList<>();
                    db.commitTile(sheetId, i, r.left, r.top, r.width(), r.height(), detected);
                    tilesDone = i + 1;
                } finally {
                    if (tileBmp != null && !tileBmp.isRecycled()) tileBmp.recycle();
                }
            }
        } catch (Throwable t) {
            lastError = t.getMessage() != null ? t.getMessage() : "OCR error";
        } finally {
            if (engine != null) engine.close();
            if (decoder != null && !decoder.isRecycled()) decoder.recycle();
            running = false;
            stopForeground(true);
        }
    }

    private class IncomingHandler extends Handler {
        IncomingHandler(Looper looper) { super(looper); }

        @Override
        public void handleMessage(Message msg) {
            Bundle out = new Bundle();
            switch (msg.what) {
                case MSG_STATUS:
                    out.putBoolean("running", running);
                    out.putBoolean("ortAvailable", ortAvailable);
                    out.putString("activeSheet", activeSheet != null ? activeSheet : "");
                    out.putInt("tilesDone", tilesDone);
                    out.putInt("tilesTotal", tilesTotal);
                    out.putString("lastError", lastError != null ? lastError : "");
                    break;
                case MSG_SCAN_SHEET: {
                    final String sid = msg.getData().getString("sheetId", "");
                    final String sp = msg.getData().getString("scanPath", "");
                    final Messenger replyTo = msg.replyTo;
                    workerHandler.post(() -> {
                        scanSheetInternal(sid, sp);
                        if (replyTo != null) {
                            Bundle rb = new Bundle();
                            rb.putBoolean("running", running);
                            rb.putInt("tilesDone", tilesDone);
                            rb.putInt("tilesTotal", tilesTotal);
                            rb.putString("lastError", lastError != null ? lastError : "");
                            Message rep = Message.obtain(null, MSG_SCAN_SHEET);
                            rep.setData(rb);
                            try { replyTo.send(rep); } catch (Exception ignored) {}
                        }
                    });
                    return;
                }
                case MSG_CANCEL:
                    cancelled.set(true);
                    out.putBoolean("cancelled", true);
                    break;
            }
            if (msg.replyTo != null) {
                Message reply = Message.obtain(null, msg.what);
                reply.setData(out);
                try { msg.replyTo.send(reply); } catch (Exception ignored) {}
            }
        }
    }
}
