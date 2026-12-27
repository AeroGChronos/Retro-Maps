package com.aerogenin.retroindiamaps;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.File;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Capacitor plugin for localized PP-OCRv5 text recognition on a single cropped spot or area (MIT).
 * Never scans a whole sheet and never downloads tiles.
 */
@CapacitorPlugin(name = "OcrWorker")
public class OcrPlugin extends Plugin {
    private static final int MAX_IMAGE_BYTES = 8 * 1024 * 1024;
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private PpOcrEngine engine;

    private synchronized PpOcrEngine ensureEngine(Context ctx) throws Exception {
        if (!ModelManagerPlugin.ocrPackInstalled(ctx)) {
            throw new IllegalStateException("OCR pack not downloaded yet. Download the PaddleOCR PP-OCRv5 pack in About > Settings.");
        }
        if (engine == null) {
            File packDir = ModelManagerPlugin.ocrPackDir(ctx);
            engine = new PpOcrEngine(packDir);
        }
        return engine;
    }

    @Override
    protected void handleOnDestroy() {
        executor.shutdownNow();
        synchronized (this) {
            if (engine != null) {
                try { engine.close(); } catch (Throwable ignored) {}
                engine = null;
            }
        }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        try {
            boolean ready = ModelManagerPlugin.ocrPackInstalled(getContext());
            JSObject o = new JSObject();
            o.put("ready", ready);
            o.put("engine", PpOcrEngine.ENGINE_VERSION);
            call.resolve(o);
        } catch (Throwable t) {
            call.reject("OCR status failed: " + t.getMessage());
        }
    }

    @PluginMethod
    public void recognizeImage(PluginCall call) {
        String b64 = call.getString("image", "");
        if (b64 == null || b64.isEmpty()) {
            call.reject("Missing base64 image");
            return;
        }
        final Context ctx = getContext().getApplicationContext();
        executor.submit(() -> {
            Bitmap bmp = null;
            try {
                byte[] bytes = Base64.decode(b64, Base64.DEFAULT);
                if (bytes == null || bytes.length == 0 || bytes.length > MAX_IMAGE_BYTES) {
                    call.reject("Crop image size out of bounds");
                    return;
                }
                bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length);
                if (bmp == null) {
                    call.reject("Failed to decode crop image");
                    return;
                }
                PpOcrEngine eng = ensureEngine(ctx);
                List<JSONObject> hits = eng.recognizeTile(bmp, 0, 0);
                JSArray lines = new JSArray();
                for (JSONObject h : hits) {
                    lines.put(h);
                }
                JSObject out = new JSObject();
                out.put("lines", lines);
                out.put("engine", PpOcrEngine.ENGINE_VERSION);
                call.resolve(out);
            } catch (Throwable t) {
                String msg = t.getMessage();
                call.reject(msg != null && !msg.isEmpty() ? msg : t.getClass().getSimpleName());
            } finally {
                if (bmp != null) bmp.recycle();
            }
        });
    }
}
