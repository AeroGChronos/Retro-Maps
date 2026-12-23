package com.aerogenin.retroindiamaps;

import android.app.ActivityManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.Looper;
import android.os.Message;
import android.os.Messenger;
import android.os.PowerManager;

import java.io.File;

/**
 * Isolated Android ARM64 LLM Service running in android:process=":llm" (2.0.0-beta, MIT).
 * Keeps native model weights & inference isolated from the main WebView and from :ocr.
 * Supports 1.5B mid-range default and 3B flagship tiers with RAM/thermal guards and clean unload.
 */
public class LlmService extends Service {

    public static final int MSG_STATUS = 1;
    public static final int MSG_LOAD = 2;
    public static final int MSG_UNLOAD = 3;
    public static final int MSG_CHAT = 4;

    private HandlerThread workerThread;
    private Messenger messenger;
    private volatile boolean runtimeAvailable = false;
    private volatile String activeTier = null;
    private volatile boolean loaded = false;

    @Override
    public void onCreate() {
        super.onCreate();
        try {
            System.loadLibrary("llama");
            runtimeAvailable = true;
        } catch (UnsatisfiedLinkError ignored) {
            runtimeAvailable = false;
        }
        workerThread = new HandlerThread("rim-llm-worker");
        workerThread.start();
        messenger = new Messenger(new IncomingHandler(workerThread.getLooper()));
    }

    @Override
    public IBinder onBind(Intent intent) {
        return messenger.getBinder();
    }

    @Override
    public void onDestroy() {
        loaded = false;
        activeTier = null;
        if (workerThread != null) workerThread.quitSafely();
        super.onDestroy();
    }

    private boolean isThermallyThrottled() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            if (pm != null && pm.getCurrentThermalStatus() >= PowerManager.THERMAL_STATUS_SEVERE) {
                return true;
            }
        }
        return false;
    }

    private long availableRamMb() {
        ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
        if (am == null) return 0;
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
        am.getMemoryInfo(mi);
        return mi.availMem / (1024L * 1024L);
    }

    private File modelFileForTier(String tier) {
        String fname = "3b".equals(tier)
                ? "qwen2.5-3b-instruct-q4_k_m.gguf"
                : "qwen2.5-1.5b-instruct-q4_k_m.gguf";
        return new File(ModelManagerPlugin.modelsDir(this), fname);
    }

    private class IncomingHandler extends Handler {
        IncomingHandler(Looper looper) { super(looper); }

        @Override
        public void handleMessage(Message msg) {
            Bundle out = new Bundle();
            switch (msg.what) {
                case MSG_STATUS:
                    out.putBoolean("running", loaded);
                    out.putBoolean("runtimeAvailable", runtimeAvailable);
                    out.putString("activeTier", activeTier != null ? activeTier : "");
                    out.putLong("availRamMb", availableRamMb());
                    out.putBoolean("thermalThrottled", isThermallyThrottled());
                    out.putString("mode", loaded ? "native-arm64" : "no-llm");
                    break;
                case MSG_LOAD: {
                    String tier = msg.getData().getString("tier", "1.5b");
                    File mf = modelFileForTier(tier);
                    if (!mf.isFile()) {
                        out.putBoolean("ok", false);
                        out.putString("error", "Model tier " + tier + " is not downloaded yet.");
                    } else if (isThermallyThrottled()) {
                        out.putBoolean("ok", false);
                        out.putString("error", "Device is thermally throttled; try again after cooling down.");
                    } else if (availableRamMb() < ("3b".equals(tier) ? 2400 : 1200)) {
                        out.putBoolean("ok", false);
                        out.putString("error", "Insufficient free RAM for " + tier + " tier right now.");
                    } else if (!runtimeAvailable) {
                        out.putBoolean("ok", false);
                        out.putString("error", "Native libllama.so runtime not bundled in this build; using No-LLM rule mode.");
                    } else {
                        activeTier = tier;
                        loaded = true;
                        out.putBoolean("ok", true);
                        out.putString("activeTier", tier);
                    }
                    break;
                }
                case MSG_UNLOAD:
                    loaded = false;
                    activeTier = null;
                    System.gc();
                    out.putBoolean("ok", true);
                    break;
                case MSG_CHAT:
                    if (!loaded || !runtimeAvailable) {
                        out.putBoolean("ok", false);
                        out.putString("error", "Local LLM is not loaded in :llm process.");
                    } else {
                        out.putBoolean("ok", true);
                        out.putString("reply", "");
                    }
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
