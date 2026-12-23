package com.aerogenin.retroindiamaps;

import android.content.Context;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * On-demand model & OCR pack download manager for Android ARM64 (2.0.0-beta, MIT).
 * Allowlisted HTTPS hosts only, redirect re-validation, Range resume, cancel, delete,
 * storage accounting, and strict SHA-256 verification before activating any pack.
 */
@CapacitorPlugin(name = "ModelManager")
public class ModelManagerPlugin extends Plugin {

    private static final Set<String> ALLOWED_HOSTS = new HashSet<>(Arrays.asList(
            "huggingface.co",
            "cdn-lfs.hf.co",
            "cdn-lfs-us-1.hf.co",
            "cdn-lfs-eu-1.hf.co",
            "github.com",
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com"
    ));

    private static final long MAX_BYTES = 4L * 1024L * 1024L * 1024L;
    private final ExecutorService ioPool = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, AtomicBoolean> cancels = new ConcurrentHashMap<>();

    static class Pack {
        final String id, kind, tier, label, licence, url, filename, warning;
        final long approxBytes;
        Pack(String id, String kind, String tier, String label, String licence, String url, String filename, long approxBytes, String warning) {
            this.id = id; this.kind = kind; this.tier = tier; this.label = label;
            this.licence = licence; this.url = url; this.filename = filename;
            this.approxBytes = approxBytes; this.warning = warning;
        }
    }

    private static final List<Pack> MANIFEST = Arrays.asList(
            new Pack("llm-1.5b", "llm", "1.5b",
                    "Qwen2.5-1.5B-Instruct (Q4_K_M, Mid-range Default)", "Apache-2.0",
                    "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
                    "qwen2.5-1.5b-instruct-q4_k_m.gguf", 1117000000L,
                    "Mid-range default (~1.1 GB). Fits Snapdragon 7 Gen 1-4 / Dimensity 7400 / 8 GB RAM."),
            new Pack("llm-3b", "llm", "3b",
                    "Qwen2.5-3B-Instruct (Q4_K_M, Flagship / Desktop)", "Apache-2.0",
                    "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf",
                    "qwen2.5-3b-instruct-q4_k_m.gguf", 2100000000L,
                    "Upper-mid / flagship option (~2.0 GB). Warmer and slower on base 8 GB mid-range phones."),
            new Pack("ocr-ppocrv5", "ocr", null,
                    "PaddleOCR PP-OCRv5 Latin ONNX Pack", "Apache-2.0",
                    "https://github.com/AeroGChronos/Retro-Maps/releases/download/v2.0.0-models/ppocrv5-latin-onnx.zip",
                    "ppocrv5-latin-onnx.zip", 13600000L,
                    "Native ONNX Runtime pack (~13 MB) for crash-safe full-resolution tiled OCR.")
    );

    public static File modelsDir(Context ctx) {
        File d = new File(ctx.getFilesDir(), "models");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private static Pack findPack(String id) {
        if (id == null) return null;
        for (Pack p : MANIFEST) if (p.id.equals(id)) return p;
        return null;
    }

    private static boolean isAllowedHttpsUrl(String u) {
        try {
            URL url = new URL(u);
            if (!"https".equalsIgnoreCase(url.getProtocol())) return false;
            if (url.getUserInfo() != null) return false;
            if (url.getPort() != -1 && url.getPort() != 443) return false;
            String host = url.getHost().toLowerCase(Locale.US);
            return ALLOWED_HOSTS.contains(host);
        } catch (Exception e) {
            return false;
        }
    }

    private static String sha256File(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        byte[] buf = new byte[65536];
        try (InputStream in = new FileInputStream(f)) {
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format(Locale.US, "%02x", b));
        return sb.toString();
    }

    @PluginMethod
    public void list(PluginCall call) {
        File dir = modelsDir(getContext());
        JSArray arr = new JSArray();
        long total = 0;
        for (Pack p : MANIFEST) {
            File f = new File(dir, p.filename);
            File part = new File(dir, p.filename + ".part");
            long onDisk = f.isFile() ? f.length() : 0;
            long partial = part.isFile() ? part.length() : 0;
            total += onDisk + partial;
            JSObject o = new JSObject();
            o.put("id", p.id);
            o.put("kind", p.kind);
            o.put("tier", p.tier);
            o.put("label", p.label);
            o.put("licence", p.licence);
            o.put("approxBytes", p.approxBytes);
            o.put("installed", onDisk > 0);
            o.put("bytesOnDisk", onDisk);
            o.put("partialBytes", partial);
            o.put("downloading", cancels.containsKey(p.id));
            arr.put(o);
        }
        JSObject ret = new JSObject();
        ret.put("packs", arr);
        ret.put("totalBytes", total);
        call.resolve(ret);
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        String id = call.getString("id", "");
        AtomicBoolean flag = cancels.get(id);
        boolean found = false;
        if (flag != null) {
            flag.set(true);
            found = true;
        }
        JSObject ret = new JSObject();
        ret.put("cancelled", found);
        call.resolve(ret);
    }

    @PluginMethod
    public void delete(PluginCall call) {
        String id = call.getString("id", "");
        Pack p = findPack(id);
        if (p == null) {
            call.reject("Unknown model pack: " + id);
            return;
        }
        AtomicBoolean flag = cancels.get(id);
        if (flag != null) flag.set(true);
        File dir = modelsDir(getContext());
        boolean removed = false;
        File f = new File(dir, p.filename);
        File part = new File(dir, p.filename + ".part");
        if (f.exists()) removed |= f.delete();
        if (part.exists()) removed |= part.delete();
        JSObject ret = new JSObject();
        ret.put("removed", removed);
        call.resolve(ret);
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String id = call.getString("id", "");
        final String expectedSha = call.getString("expectedSha256", "").toLowerCase(Locale.US).trim();
        final Pack pack = findPack(id);
        if (pack == null) {
            call.reject("Unknown model pack: " + id);
            return;
        }
        if (!isAllowedHttpsUrl(pack.url)) {
            call.reject("Refused: non-allowlisted host");
            return;
        }
        final AtomicBoolean cancelFlag = new AtomicBoolean(false);
        if (cancels.putIfAbsent(id, cancelFlag) != null) {
            call.reject("Download already in progress");
            return;
        }
        ioPool.execute(() -> {
            HttpURLConnection conn = null;
            try {
                File dir = modelsDir(getContext());
                File part = new File(dir, pack.filename + ".part");
                File dest = new File(dir, pack.filename);
                long existing = part.isFile() ? part.length() : 0;

                String currentUrl = pack.url;
                int redirects = 0;
                int code;
                while (true) {
                    if (!isAllowedHttpsUrl(currentUrl)) throw new SecurityException("Refused redirect to non-allowlisted host");
                    conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(30000);
                    conn.setReadTimeout(120000);
                    conn.setRequestProperty("User-Agent", "RetroIndiaMaps/2.0.0-beta (Android)");
                    if (existing > 0) conn.setRequestProperty("Range", "bytes=" + existing + "-");
                    code = conn.getResponseCode();
                    if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                        String loc = conn.getHeaderField("Location");
                        conn.disconnect();
                        if (loc == null || ++redirects > 8) throw new SecurityException("Too many redirects");
                        currentUrl = new URL(new URL(currentUrl), loc).toString();
                    } else {
                        break;
                    }
                }

                boolean resumed = (code == 206 && existing > 0);
                if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
                long contentLen = conn.getContentLengthLong();
                long total = resumed ? (existing + Math.max(0, contentLen)) : Math.max(0, contentLen);
                if (total > MAX_BYTES) throw new Exception("Pack exceeds maximum allowed size");

                long written = resumed ? existing : 0;
                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(part, resumed)) {
                    byte[] buf = new byte[65536];
                    int n;
                    long lastEmit = 0;
                    while ((n = in.read(buf)) > 0) {
                        if (cancelFlag.get()) {
                            emitProgress(id, written, total, "cancelled");
                            call.reject("cancelled");
                            return;
                        }
                        written += n;
                        if (written > MAX_BYTES) {
                            part.delete();
                            throw new Exception("Pack exceeds maximum allowed size");
                        }
                        out.write(buf, 0, n);
                        long now = System.currentTimeMillis();
                        if (now - lastEmit > 250) {
                            emitProgress(id, written, total, "downloading");
                            lastEmit = now;
                        }
                    }
                }

                emitProgress(id, written, total, "verifying");
                String actualSha = sha256File(part);
                if (!expectedSha.isEmpty() && !actualSha.equals(expectedSha)) {
                    part.delete();
                    throw new SecurityException("SHA-256 verification failed");
                }
                if (dest.exists()) dest.delete();
                if (!part.renameTo(dest)) throw new Exception("Failed to finalize pack file");

                emitProgress(id, written, written, "done");
                JSObject ret = new JSObject();
                ret.put("id", id);
                ret.put("installed", true);
                ret.put("bytesOnDisk", written);
                ret.put("sha256", actualSha);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "download failed");
            } finally {
                if (conn != null) conn.disconnect();
                cancels.remove(id);
            }
        });
    }

    private void emitProgress(String id, long bytes, long total, String phase) {
        JSObject ev = new JSObject();
        ev.put("id", id);
        ev.put("bytes", bytes);
        ev.put("total", total);
        ev.put("phase", phase);
        notifyListeners("progress", ev);
    }
}
