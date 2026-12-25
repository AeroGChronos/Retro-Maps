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

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;

/**
 * Isolated Android ARM64 LLM Service running in android:process=":llm" (2.0.0-beta, MIT).
 * Keeps native model weights & inference isolated from the main WebView and from :ocr.
 * Loads the downloaded Qwen2.5-Instruct GGUF through libllama.so (llama.cpp b7536) via LlamaBridge,
 * with RAM/thermal guards and clean unload. Chat accepts an OpenAI-style JSON body
 * ({messages:[{role,content}], max_tokens, temperature}) and returns {ok, text, tokens_est, tier}.
 */
public class LlmService extends Service {

    public static final int MSG_STATUS = 1;
    public static final int MSG_LOAD = 2;
    public static final int MSG_UNLOAD = 3;
    public static final int MSG_CHAT = 4;

    private static final String DEFAULT_SYSTEM =
            "You are a helpful assistant for Retro India Maps, a historical map app. Answer briefly.";

    private HandlerThread workerThread;
    private Messenger messenger;
    private volatile boolean runtimeAvailable = false;
    private volatile String activeTier = null;
    private volatile boolean loaded = false;
    private volatile long handle = 0L;

    @Override
    public void onCreate() {
        super.onCreate();
        runtimeAvailable = LlamaBridge.ensureLoaded();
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
        freeHandle();
        if (workerThread != null) workerThread.quitSafely();
        super.onDestroy();
    }

    private void freeHandle() {
        long h = handle;
        handle = 0L;
        loaded = false;
        activeTier = null;
        if (h != 0L && runtimeAvailable) {
            try { LlamaBridge.nativeFreeModel(h); } catch (Throwable ignored) {}
        }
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
                ? "Qwen3-4B-Instruct-2507-Q4_K_M.gguf"
                : "qwen2.5-1.5b-instruct-q4_k_m.gguf";
        return new File(ModelManagerPlugin.modelsDir(this), fname);
    }

    private static String normTier(String tier) {
        return tier != null && tier.toLowerCase().contains("3b") ? "3b" : "1.5b";
    }

    /** Load a tier if possible. Returns null on success, otherwise a readable error. */
    private String loadTier(String tierRaw) {
        String tier = normTier(tierRaw);
        if (loaded && handle != 0L && tier.equals(activeTier)) return null;
        File mf = modelFileForTier(tier);
        if (!mf.isFile()) return "Model tier " + tier + " is not downloaded yet.";
        if (isThermallyThrottled()) return "Device is thermally throttled; try again after cooling down.";
        if (availableRamMb() < ("3b".equals(tier) ? 2400 : 1200)) return "Insufficient free RAM for " + tier + " tier right now.";
        if (!runtimeAvailable) runtimeAvailable = LlamaBridge.ensureLoaded();
        if (!runtimeAvailable) return "Native libllama.so runtime could not be loaded; using No-LLM rule mode.";
        freeHandle();
        long h;
        try {
            h = LlamaBridge.nativeLoadModel(mf.getAbsolutePath(), LlamaBridge.N_CTX, LlamaBridge.defaultThreads());
        } catch (Throwable t) {
            h = 0L;
        }
        if (h == 0L) return "Could not load the " + tier + " model (file damaged or not enough memory).";
        handle = h;
        activeTier = tier;
        loaded = true;
        return null;
    }

    private String pickDownloadedTier(String preferred) {
        String p = normTier(preferred);
        if (modelFileForTier(p).isFile()) return p;
        String other = "3b".equals(p) ? "1.5b" : "3b";
        return modelFileForTier(other).isFile() ? other : null;
    }

    private static String errText(Throwable t) {
        String m = t.getMessage();
        return t.getClass().getSimpleName() + (m != null && !m.isEmpty() ? ": " + m : "");
    }

    /** Build a ChatML prompt from an OpenAI-style body; returns {prompt, maxTokens, temperature}. */
    private static Object[] parseChatBody(String body) throws Exception {
        String system = null;
        StringBuilder user = new StringBuilder();
        int maxTokens = LlamaBridge.MAX_TOKENS_DEFAULT;
        float temperature = 0.2f;
        String trimmed = body == null ? "" : body.trim();
        if (trimmed.startsWith("{")) {
            JSONObject o = new JSONObject(trimmed);
            maxTokens = o.optInt("max_tokens", maxTokens);
            temperature = (float) o.optDouble("temperature", temperature);
            JSONArray msgs = o.optJSONArray("messages");
            if (msgs != null) {
                for (int i = 0; i < msgs.length(); i++) {
                    JSONObject m = msgs.optJSONObject(i);
                    if (m == null) continue;
                    String role = m.optString("role", "user");
                    String content = m.optString("content", "");
                    if ("system".equals(role)) system = system == null ? content : system + "\n" + content;
                    else user.append(user.length() > 0 ? "\n" : "").append(content);
                }
            } else if (o.has("prompt")) {
                user.append(o.optString("prompt", ""));
            }
        } else {
            user.append(trimmed);
        }
        if (maxTokens < 1) maxTokens = 1;
        if (maxTokens > 512) maxTokens = 512;
        if (system == null) system = DEFAULT_SYSTEM;
        String u = user.toString();
        if (u.length() > 6000) u = u.substring(u.length() - 6000);
        return new Object[]{LlamaBridge.chatMl(system, u), maxTokens, temperature};
    }

    private class IncomingHandler extends Handler {
        IncomingHandler(Looper looper) { super(looper); }

        @Override
        public void handleMessage(Message msg) {
            Bundle out = new Bundle();
            try {
                switch (msg.what) {
                    case MSG_STATUS:
                        out.putBoolean("running", loaded && handle != 0L);
                        out.putBoolean("runtimeAvailable", runtimeAvailable);
                        out.putString("activeTier", activeTier != null ? activeTier : "");
                        out.putLong("availRamMb", availableRamMb());
                        out.putBoolean("thermalThrottled", isThermallyThrottled());
                        out.putString("mode", loaded ? "native-arm64" : "no-llm");
                        break;
                    case MSG_LOAD: {
                        String tier = normTier(msg.getData() != null ? msg.getData().getString("tier", "1.5b") : "1.5b");
                        String e = loadTier(tier);
                        out.putBoolean("ok", e == null);
                        if (e != null) out.putString("error", e);
                        out.putString("activeTier", activeTier != null ? activeTier : "");
                        break;
                    }
                    case MSG_UNLOAD:
                        freeHandle();
                        System.gc();
                        out.putBoolean("ok", true);
                        break;
                    case MSG_CHAT: {
                        Bundle in = msg.getData();
                        String body = in != null ? in.getString("body", "") : "";
                        if (!loaded || handle == 0L) {
                            // Auto-load a downloaded tier (subject to RAM / thermal checks).
                            String pref = in != null ? in.getString("tier", "") : "";
                            if (pref == null || pref.isEmpty()) {
                                try { if (body != null && body.trim().startsWith("{")) pref = new JSONObject(body.trim()).optString("tier", ""); } catch (Throwable ignored) {}
                            }
                            if (pref == null || pref.isEmpty()) pref = "1.5b";
                            String tier = pickDownloadedTier(pref);
                            String e = tier == null ? "No local LLM model downloaded yet." : loadTier(tier);
                            if (e != null) {
                                out.putBoolean("ok", false);
                                out.putString("error", e);
                                break;
                            }
                        }
                        Object[] p = parseChatBody(body);
                        long t0 = System.currentTimeMillis();
                        String text;
                        try {
                            text = LlamaBridge.nativeGenerate(handle, (String) p[0], (Integer) p[1], (Float) p[2]);
                        } catch (Throwable t) {
                            text = null;
                            out.putString("error", "Native generation failed: " + errText(t));
                        }
                        if (text == null || text.startsWith("\u0001ERR:")) {
                            out.putBoolean("ok", false);
                            if (!out.containsKey("error")) out.putString("error", text == null ? "Local LLM returned no text." : text.substring(5));
                        } else {
                            text = text.replace("<|im_end|>", "").replace("<|endoftext|>", "").trim();
                            out.putBoolean("ok", true);
                            out.putString("text", text);
                            out.putInt("tokens_est", (text.length() + 3) / 4);
                            out.putString("tier", activeTier != null ? activeTier : "");
                            out.putLong("ms", System.currentTimeMillis() - t0);
                        }
                        break;
                    }
                    default:
                        out.putBoolean("ok", false);
                        out.putString("error", "Unknown LLM request.");
                }
            } catch (Throwable t) {
                out.putBoolean("ok", false);
                out.putString("error", "LLM service error: " + errText(t));
            }
            if (msg.replyTo != null) {
                Message reply = Message.obtain(null, msg.what);
                reply.setData(out);
                try { msg.replyTo.send(reply); } catch (Exception ignored) {}
            }
        }
    }
}
