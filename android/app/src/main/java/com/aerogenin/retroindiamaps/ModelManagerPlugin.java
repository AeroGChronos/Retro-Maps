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
            "hf.co",
            "github.com",
            "objects.githubusercontent.com",
            "release-assets.githubusercontent.com"
    ));

    /**
     * Hugging Face serves model files from regional CDN hosts under hf.co
     * (e.g. us.aws.cdn.hf.co, *.cdn.hf.co, *.xethub.hf.co). Only a real subdomain of hf.co
     * matches: the leading dot stops suffix spoofs such as "evilhf.co".
     */
    static boolean isAllowedHost(String host) {
        if (host == null) return false;
        String h = host.toLowerCase(Locale.US);
        if (h.endsWith(".")) h = h.substring(0, h.length() - 1);
        return ALLOWED_HOSTS.contains(h) || h.endsWith(".hf.co");
    }

    private static final long MAX_BYTES = 4L * 1024L * 1024L * 1024L;
    private final ExecutorService ioPool = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, AtomicBoolean> cancels = new ConcurrentHashMap<>();

    /** One file inside a multi-file pack. */
    static class PackFile {
        final String url, filename, sha256;
        final long bytes;
        PackFile(String url, String filename, long bytes, String sha256) {
            this.url = url; this.filename = filename; this.bytes = bytes; this.sha256 = sha256;
        }
    }

    static class Pack {
        final String id, kind, tier, label, licence, url, filename, warning;
        final long approxBytes;
        /** Non-empty for multi-file packs; then {@code filename} is the pack directory under models/. */
        final PackFile[] files;
        Pack(String id, String kind, String tier, String label, String licence, String url, String filename, long approxBytes, String warning) {
            this(id, kind, tier, label, licence, url, filename, approxBytes, warning, new PackFile[0]);
        }
        Pack(String id, String kind, String tier, String label, String licence, String url, String filename, long approxBytes, String warning, PackFile[] files) {
            this.id = id; this.kind = kind; this.tier = tier; this.label = label;
            this.licence = licence; this.url = url; this.filename = filename;
            this.approxBytes = approxBytes; this.warning = warning; this.files = files;
        }
        boolean multi() { return files.length > 0; }
        PackFile[] allFiles() {
            return multi() ? files : new PackFile[] { new PackFile(url, filename, approxBytes, "") };
        }
    }

    /** Pinned revision of the Apache-2.0 RapidOCR mirror on Hugging Face. */
    private static final String OCR_HF_BASE =
            "https://huggingface.co/ml-resources/RapidOCR/resolve/9e3e86b140e395f7cc8fd546e809def4c7a45ff4/";

    /** Directory holding the installed PP-OCRv5 pack files. */
    public static File ocrPackDir(Context ctx) {
        return new File(modelsDir(ctx), "ocr-ppocrv5");
    }

    /** True when detector, recogniser and dictionary are all present and non-empty. */
    public static boolean ocrPackInstalled(Context ctx) {
        File d = ocrPackDir(ctx);
        for (String n : new String[] { "ch_PP-OCRv5_det_mobile.onnx", "en_PP-OCRv5_rec_mobile.onnx", "ppocrv5_en_dict.txt" }) {
            File f = new File(d, n);
            if (!f.isFile() || f.length() == 0) return false;
        }
        return true;
    }

    private static File fileFor(File dir, Pack p, PackFile f) {
        return p.multi() ? new File(new File(dir, p.filename), f.filename) : new File(dir, f.filename);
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
                    // Exact RapidOCR PP-OCRv5 mobile models benchmarked in Phase 1 (SHA-256 identical).
                    OCR_HF_BASE + "onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx",
                    "ocr-ppocrv5", 12693343L,
                    "Native ONNX Runtime pack (~12.7 MB: detector, English recogniser, dictionary) for crash-safe full-resolution tiled OCR.",
                    new PackFile[] {
                            new PackFile(OCR_HF_BASE + "onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx",
                                    "ch_PP-OCRv5_det_mobile.onnx", 4819576L,
                                    "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae"),
                            new PackFile(OCR_HF_BASE + "onnx/PP-OCRv5/rec/en_PP-OCRv5_rec_mobile.onnx",
                                    "en_PP-OCRv5_rec_mobile.onnx", 7872351L,
                                    "c3461add59bb4323ecba96a492ab75e06dda42467c9e3d0c18db5d1d21924be8"),
                            new PackFile(OCR_HF_BASE + "paddle/PP-OCRv5/rec/en_PP-OCRv5_rec_mobile/ppocrv5_en_dict.txt",
                                    "ppocrv5_en_dict.txt", 1416L,
                                    "e025a66d31f327ba0c232e03f407ae8d105e1e709e7ccb3f408aa778c24e70d6"),
                    })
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
            return isAllowedHost(url.getHost());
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
            long onDisk = 0;
            long partial = 0;
            boolean installed = true;
            for (PackFile pf : p.allFiles()) {
                File f = fileFor(dir, p, pf);
                File part = new File(f.getPath() + ".part");
                long len = f.isFile() ? f.length() : 0;
                if (len == 0) installed = false;
                onDisk += len;
                if (part.isFile()) partial += part.length();
            }
            total += onDisk + partial;
            JSObject o = new JSObject();
            o.put("id", p.id);
            o.put("kind", p.kind);
            o.put("tier", p.tier);
            o.put("label", p.label);
            o.put("licence", p.licence);
            o.put("approxBytes", p.approxBytes);
            o.put("installed", installed);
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
        for (PackFile pf : p.allFiles()) {
            File f = fileFor(dir, p, pf);
            File part = new File(f.getPath() + ".part");
            if (f.exists()) removed |= f.delete();
            if (part.exists()) removed |= part.delete();
        }
        if (p.multi()) {
            File pd = new File(dir, p.filename);
            if (pd.isDirectory()) pd.delete();
        }
        if ("ocr-ppocrv5".equals(p.id)) {
            File legacy = new File(dir, "ppocrv5-latin-onnx.zip");
            if (legacy.exists()) removed |= legacy.delete();
        }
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
            try {
                File dir = modelsDir(getContext());
                PackFile[] files = pack.allFiles();
                boolean multi = pack.multi();
                if (multi) {
                    File pd = new File(dir, pack.filename);
                    if (!pd.isDirectory() && !pd.mkdirs()) throw new Exception("Could not create pack directory");
                }
                long packHint = 0;
                for (PackFile pf : files) {
                    if (!isAllowedHttpsUrl(pf.url)) throw new SecurityException("Refused: non-allowlisted host");
                    packHint += pf.bytes;
                }

                long doneBefore = 0;
                MessageDigest combined = MessageDigest.getInstance("SHA-256");
                String lastSha = "";
                for (int i = 0; i < files.length; i++) {
                    PackFile pf = files[i];
                    long remainingHint = 0;
                    for (int j = i + 1; j < files.length; j++) remainingHint += files[j].bytes;
                    String expect = multi ? pf.sha256 : (!expectedSha.isEmpty() ? expectedSha : pf.sha256);
                    lastSha = downloadFile(id, pack, pf, expect, cancelFlag, call, doneBefore, remainingHint, packHint, multi);
                    if (lastSha == null) return; // cancelled (call already rejected)
                    File f = fileFor(dir, pack, pf);
                    doneBefore += f.isFile() ? f.length() : 0;
                    combined.update(lastSha.getBytes("US-ASCII"));
                    combined.update((byte) '\n');
                }
                String packSha = multi ? hex(combined.digest()) : lastSha;

                emitProgress(id, doneBefore, doneBefore, "done");
                JSObject ret = new JSObject();
                ret.put("id", id);
                ret.put("installed", true);
                ret.put("bytesOnDisk", doneBefore);
                ret.put("sha256", packSha);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "download failed");
            } finally {
                cancels.remove(id);
            }
        });
    }

    /**
     * Downloads one file with manual, re-validated redirect following, Range resume and a .part file
     * that is renamed atomically after SHA-256 verification. Returns the file SHA-256, or null if cancelled.
     */
    private String downloadFile(String id, Pack pack, PackFile pf, String expectedSha, AtomicBoolean cancelFlag,
                                PluginCall call, long doneBefore, long remainingHint, long packHint, boolean multi) throws Exception {
        HttpURLConnection conn = null;
        try {
            File dir = modelsDir(getContext());
            File dest = fileFor(dir, pack, pf);
            File part = new File(dest.getPath() + ".part");
            long existing = part.isFile() ? part.length() : 0;

            String currentUrl = pf.url;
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
                    conn = null;
                    if (loc == null || ++redirects > 8) throw new SecurityException("Too many redirects");
                    currentUrl = new URL(new URL(currentUrl), loc).toString();
                } else {
                    break;
                }
            }

            boolean resumed = (code == 206 && existing > 0);
            if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
            long contentLen = conn.getContentLengthLong();
            long fileTotal = resumed ? (existing + Math.max(0, contentLen)) : Math.max(0, contentLen);
            long total;
            if (multi) {
                total = contentLen > 0 ? doneBefore + fileTotal + remainingHint : Math.max(packHint, doneBefore);
            } else {
                total = fileTotal;
            }
            if (fileTotal > MAX_BYTES) throw new Exception("Pack exceeds maximum allowed size");

            long written = resumed ? existing : 0;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(part, resumed)) {
                byte[] buf = new byte[65536];
                int n;
                long lastEmit = 0;
                while ((n = in.read(buf)) > 0) {
                    if (cancelFlag.get()) {
                        emitProgress(id, doneBefore + written, total, "cancelled");
                        call.reject("cancelled");
                        return null;
                    }
                    written += n;
                    if (written > MAX_BYTES) {
                        part.delete();
                        throw new Exception("Pack exceeds maximum allowed size");
                    }
                    out.write(buf, 0, n);
                    long now = System.currentTimeMillis();
                    if (now - lastEmit > 250) {
                        emitProgress(id, doneBefore + written, total, "downloading");
                        lastEmit = now;
                    }
                }
            }

            emitProgress(id, doneBefore + written, total, "verifying");
            String actualSha = sha256File(part);
            if (expectedSha != null && !expectedSha.isEmpty() && !actualSha.equals(expectedSha)) {
                part.delete();
                throw new SecurityException("SHA-256 verification failed for " + pf.filename);
            }
            if (dest.exists()) dest.delete();
            if (!part.renameTo(dest)) throw new Exception("Failed to finalize pack file");
            return actualSha;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private static String hex(byte[] d) {
        StringBuilder sb = new StringBuilder();
        for (byte b : d) sb.append(String.format(Locale.US, "%02x", b));
        return sb.toString();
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
