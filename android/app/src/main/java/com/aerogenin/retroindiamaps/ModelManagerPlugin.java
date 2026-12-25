package com.aerogenin.retroindiamaps;

import android.content.Context;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InterruptedIOException;
import java.net.HttpURLConnection;
import java.net.SocketException;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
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
 * Allowlisted HTTPS hosts only, redirect re-validation, Range resume, HTTP 416 recovery,
 * transient-error retry, cancel, delete, storage accounting, live progress events
 * (connecting / downloading / verifying / done / cancelled / error) and strict SHA-256
 * verification against pinned upstream hashes before activating any pack. Verified state is
 * persisted in models/&lt;id&gt;.meta.json and re-checkable with verify(id).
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
    private static final long EMIT_INTERVAL_MS = 200;
    /** Automatic resume retries after a transient network error (then fail with a readable message). */
    private static final int MAX_TRANSIENT_RETRIES = 2;
    private final ExecutorService ioPool = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, AtomicBoolean> cancels = new ConcurrentHashMap<>();
    private final Set<String> verifying = ConcurrentHashMap.newKeySet();

    /** Thrown when the user cancelled; carries no error semantics. */
    private static class CancelledException extends Exception {
        CancelledException() { super("cancelled"); }
    }

    /** One file inside a pack. */
    static class PackFile {
        final String url, filename, sha256;
        final long bytes;
        PackFile(String url, String filename, long bytes, String sha256) {
            this.url = url; this.filename = filename; this.bytes = bytes; this.sha256 = sha256;
        }
    }

    static class Pack {
        final String id, kind, tier, label, licence, url, filename, sha256, warning;
        final long approxBytes;
        /** Non-empty for multi-file packs; then {@code filename} is the pack directory under models/. */
        final PackFile[] files;
        Pack(String id, String kind, String tier, String label, String licence, String url, String filename, long approxBytes, String sha256, String warning) {
            this(id, kind, tier, label, licence, url, filename, approxBytes, sha256, warning, new PackFile[0]);
        }
        Pack(String id, String kind, String tier, String label, String licence, String url, String filename, long approxBytes, String sha256, String warning, PackFile[] files) {
            this.id = id; this.kind = kind; this.tier = tier; this.label = label;
            this.licence = licence; this.url = url; this.filename = filename;
            this.approxBytes = approxBytes; this.sha256 = sha256; this.warning = warning; this.files = files;
        }
        boolean multi() { return files.length > 0; }
        PackFile[] allFiles() {
            return multi() ? files : new PackFile[] { new PackFile(url, filename, approxBytes, sha256) };
        }
        /** True when every file of the pack has a pinned SHA-256. */
        boolean pinned() {
            for (PackFile f : allFiles()) if (f.sha256 == null || f.sha256.length() != 64) return false;
            return true;
        }
    }

    /** Per download/verify job: progress context shared by all files of the pack. */
    private static class Job {
        final String id;
        final int fileCount;
        int fileIndex = 1;
        String fileName = "";
        long lastEmit = 0;
        Job(String id, int fileCount) { this.id = id; this.fileCount = fileCount; }
    }

    /** Pinned revision of the Apache-2.0 RapidOCR mirror on Hugging Face. */
    private static final String OCR_HF_BASE =
            "https://huggingface.co/ml-resources/RapidOCR/resolve/9e3e86b140e395f7cc8fd546e809def4c7a45ff4/";

    /**
     * Pinned upstream Git LFS SHA-256 (lfs.oid from the Hugging Face API
     * /api/models/Qwen/Qwen2.5-*-Instruct-GGUF/tree/main).
     */
    static final String LLM_15B_SHA256 = "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e";
    // Qwen3-4B-Instruct-2507 Q4_K_M (2.0.0-beta.2): lfs.oid from /api/models/unsloth/Qwen3-4B-Instruct-2507-GGUF (Apache-2.0).
    static final String LLM_3B_SHA256 = "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597";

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

    private static File metaFile(File dir, Pack p) {
        return new File(dir, p.id + ".meta.json");
    }

    private static final List<Pack> MANIFEST = Arrays.asList(
            new Pack("llm-1.5b", "llm", "1.5b",
                    "Qwen2.5-1.5B-Instruct (Q4_K_M, Mid-range Default)", "Apache-2.0",
                    "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
                    "qwen2.5-1.5b-instruct-q4_k_m.gguf", 1117320736L, LLM_15B_SHA256,
                    "Mid-range default (~1.1 GB). Fits Snapdragon 7 Gen 1-4 / Dimensity 7400 / 8 GB RAM."),
            new Pack("llm-3b", "llm", "3b",
                    "Qwen3-4B-Instruct-2507 (Q4_K_M, Flagship / Desktop)", "Apache-2.0",
                    "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf",
                    "Qwen3-4B-Instruct-2507-Q4_K_M.gguf", 2497281120L, LLM_3B_SHA256,
                    "Upper-mid / flagship option (~2.5 GB). Warmer and slower on base 8 GB mid-range phones."),
            new Pack("ocr-ppocrv5", "ocr", null,
                    "PaddleOCR PP-OCRv5 Latin ONNX Pack", "Apache-2.0",
                    // Exact RapidOCR PP-OCRv5 mobile models benchmarked in Phase 1 (SHA-256 identical).
                    OCR_HF_BASE + "onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx",
                    "ocr-ppocrv5", 12693343L, "",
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
        return hex(md.digest());
    }

    private static String hex(byte[] d) {
        StringBuilder sb = new StringBuilder();
        for (byte b : d) sb.append(String.format(Locale.US, "%02x", b));
        return sb.toString();
    }

    /** Pack SHA-256: the file hash for single-file packs, SHA-256 over the ordered file hashes for multi-file packs. */
    private static String combineShas(List<String> shas) throws Exception {
        if (shas.size() == 1) return shas.get(0);
        MessageDigest h = MessageDigest.getInstance("SHA-256");
        for (String s : shas) {
            h.update(s.getBytes(StandardCharsets.US_ASCII));
            h.update((byte) '\n');
        }
        return hex(h.digest());
    }

    // ---------- verification metadata (models/<id>.meta.json) ----------

    private static JSONObject readMeta(File dir, Pack p) {
        File m = metaFile(dir, p);
        if (!m.isFile()) return null;
        try (InputStream in = new FileInputStream(m)) {
            byte[] buf = new byte[(int) Math.min(m.length(), 65536)];
            int off = 0, n;
            while (off < buf.length && (n = in.read(buf, off, buf.length - off)) > 0) off += n;
            return new JSONObject(new String(buf, 0, off, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return null;
        }
    }

    private static void writeMeta(File dir, Pack p, String sha, boolean verified, long bytes) {
        try {
            JSONObject o = new JSONObject();
            o.put("id", p.id);
            o.put("sha256", sha);
            o.put("verified", verified);
            o.put("verifiedAt", verified ? System.currentTimeMillis() : 0);
            o.put("checkedAt", System.currentTimeMillis());
            o.put("bytes", bytes);
            File m = metaFile(dir, p);
            File tmp = new File(m.getPath() + ".tmp");
            try (FileOutputStream out = new FileOutputStream(tmp)) {
                out.write(o.toString(2).getBytes(StandardCharsets.UTF_8));
            }
            Files.move(tmp.toPath(), m.toPath(), StandardCopyOption.REPLACE_EXISTING);
        } catch (Exception ignored) {
            // Metadata is advisory; list() falls back to "installed (unverified)".
        }
    }

    private static class DiskState {
        boolean installed = true;
        long bytes = 0;
        long partial = 0;
    }

    private static DiskState diskState(File dir, Pack p) {
        DiskState s = new DiskState();
        for (PackFile pf : p.allFiles()) {
            File f = fileFor(dir, p, pf);
            File part = new File(f.getPath() + ".part");
            long len = f.isFile() ? f.length() : 0;
            if (len == 0) s.installed = false;
            s.bytes += len;
            if (part.isFile()) s.partial += part.length();
        }
        // Files of a multi-file pack already finalised before an interruption are resumable progress too.
        if (!s.installed && p.multi()) s.partial += s.bytes;
        return s;
    }

    @PluginMethod
    public void list(PluginCall call) {
      try {
        File dir = modelsDir(getContext());
        JSArray arr = new JSArray();
        long total = 0;
        for (Pack p : MANIFEST) {
            DiskState s = diskState(dir, p);
            total += s.bytes + s.partial;
            JSONObject meta = readMeta(dir, p);
            boolean verified = s.installed && p.pinned() && meta != null && meta.optBoolean("verified", false);
            String sha = "";
            if (meta != null) sha = meta.optString("sha256", "");
            if (sha.isEmpty() && !p.multi()) sha = p.sha256;
            JSObject o = new JSObject();
            o.put("id", p.id);
            o.put("kind", p.kind);
            o.put("tier", p.tier);
            o.put("label", p.label);
            o.put("licence", p.licence);
            o.put("approxBytes", p.approxBytes);
            o.put("installed", s.installed);
            o.put("bytes", s.installed ? s.bytes : 0);
            o.put("bytesOnDisk", s.bytes);
            o.put("partialBytes", s.installed ? 0 : s.partial);
            o.put("downloading", cancels.containsKey(p.id));
            o.put("verifying", verifying.contains(p.id));
            o.put("sha256", sha);
            o.put("pinnedSha256", p.multi() ? "" : p.sha256);
            o.put("verified", verified);
            o.put("verifiedAt", verified && meta != null ? meta.optLong("verifiedAt", 0) : 0);
            arr.put(o);
        }
        JSObject ret = new JSObject();
        ret.put("packs", arr);
        ret.put("totalBytes", total);
        call.resolve(ret);
      } catch (Throwable t) {
        call.reject("Could not list model packs: " + t);
      }
    }

    @PluginMethod
    public void cancel(PluginCall call) {
      try {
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
      } catch (Throwable t) {
        call.reject("Cancel failed: " + t);
      }
    }

    @PluginMethod
    public void delete(PluginCall call) {
      try {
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
        File meta = metaFile(dir, p);
        if (meta.exists()) meta.delete();
        JSObject ret = new JSObject();
        ret.put("removed", removed);
        call.resolve(ret);
      } catch (Throwable t) {
        call.reject("Delete failed: " + t);
      }
    }

    /**
     * Re-hashes the installed file(s) on disk against the pinned SHA-256(s), emits "verifying"
     * progress, updates the stored verification metadata and resolves
     * { id, ok, sha256, bytes, verified, error? }.
     */
    @PluginMethod
    public void verify(PluginCall call) {
        final String id = call.getString("id", "");
        final Pack pack = findPack(id);
        if (pack == null) {
            call.reject("Unknown model pack: " + id);
            return;
        }
        if (cancels.containsKey(id)) {
            call.reject("Pack is downloading; wait for it to finish before verifying");
            return;
        }
        if (!verifying.add(id)) {
            call.reject("Verification already in progress");
            return;
        }
        try {
          ioPool.execute(() -> {
           try {
            File dir = modelsDir(getContext());
            Job job = new Job(id, pack.allFiles().length);
            try {
                DiskState s = diskState(dir, pack);
                emit(job, s.bytes, s.bytes, "verifying", true);
                JSObject ret = new JSObject();
                ret.put("id", id);
                if (!s.installed) {
                    ret.put("ok", false);
                    ret.put("verified", false);
                    ret.put("sha256", "");
                    ret.put("bytes", 0);
                    ret.put("error", "Pack is not installed");
                    call.resolve(ret);
                    return;
                }
                java.util.ArrayList<String> shas = new java.util.ArrayList<>();
                String mismatch = null;
                int idx = 0;
                for (PackFile pf : pack.allFiles()) {
                    idx++;
                    job.fileIndex = idx;
                    job.fileName = pf.filename;
                    File f = fileFor(dir, pack, pf);
                    String actual = sha256File(f);
                    shas.add(actual);
                    if (pf.sha256 == null || pf.sha256.isEmpty()) {
                        if (mismatch == null) mismatch = "No pinned SHA-256 for " + pf.filename + "; cannot verify";
                    } else if (!actual.equalsIgnoreCase(pf.sha256) && mismatch == null) {
                        mismatch = "SHA-256 mismatch for " + pf.filename + " (expected " + pf.sha256.substring(0, 12) + "…, got " + actual.substring(0, 12) + "…)";
                    }
                }
                String packSha = combineShas(shas);
                boolean ok = mismatch == null;
                writeMeta(dir, pack, packSha, ok, s.bytes);
                emit(job, s.bytes, s.bytes, ok ? "verified" : "error", true);
                ret.put("ok", ok);
                ret.put("verified", ok);
                ret.put("sha256", packSha);
                ret.put("bytes", s.bytes);
                if (!ok) ret.put("error", mismatch);
                call.resolve(ret);
            } catch (Throwable e) {
                call.reject("Verification failed: " + e);
            } finally {
                verifying.remove(id);
            }
           } catch (Throwable t) {
                verifying.remove(id);
                call.reject("Verification failed: " + t);
           }
          });
        } catch (Throwable t) {
            verifying.remove(id);
            call.reject("Verification failed: " + t);
        }
    }

    @PluginMethod
    public void download(PluginCall call) {
        final String id = call.getString("id", "");
        final String callerSha = call.getString("expectedSha256", "").toLowerCase(Locale.US).trim();
        final Pack pack = findPack(id);
        if (pack == null) {
            call.reject("Unknown model pack: " + id);
            return;
        }
        if (!isAllowedHttpsUrl(pack.url)) {
            call.reject("Refused: non-allowlisted host");
            return;
        }
        if (verifying.contains(id)) {
            call.reject("Pack is being verified; try again in a moment");
            return;
        }
        final AtomicBoolean cancelFlag = new AtomicBoolean(false);
        if (cancels.putIfAbsent(id, cancelFlag) != null) {
            call.reject("Download already in progress");
            return;
        }
        final Job job = new Job(id, pack.allFiles().length);
        // Instant feedback: the UI switches to "Connecting…" right away.
        emit(job, 0, pack.approxBytes, "connecting", true);
        try {
          ioPool.execute(() -> {
           try {
            File dir = modelsDir(getContext());
            try {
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
                java.util.ArrayList<String> shas = new java.util.ArrayList<>();
                boolean allPinned = true;
                for (int i = 0; i < files.length; i++) {
                    PackFile pf = files[i];
                    job.fileIndex = i + 1;
                    job.fileName = pf.filename;
                    long remainingHint = 0;
                    for (int j = i + 1; j < files.length; j++) remainingHint += files[j].bytes;
                    // The pinned upstream hash is authoritative; a caller hash is only used when nothing is pinned.
                    String pinned = pf.sha256 == null ? "" : pf.sha256.toLowerCase(Locale.US);
                    String expect = !pinned.isEmpty() ? pinned : (!multi ? callerSha : "");
                    if (expect.isEmpty()) allPinned = false;
                    File f = fileFor(dir, pack, pf);
                    // Skip files of a multi-file pack that are already installed and match their pinned hash.
                    if (multi && f.isFile() && f.length() > 0 && !expect.isEmpty() && sha256File(f).equals(expect)) {
                        shas.add(expect);
                        doneBefore += f.length();
                        continue;
                    }
                    String sha = downloadFile(job, pack, pf, expect, cancelFlag, doneBefore, remainingHint, packHint, multi);
                    doneBefore += f.isFile() ? f.length() : 0;
                    shas.add(sha);
                }
                String packSha = combineShas(shas);
                boolean verified = allPinned && pack.pinned();
                writeMeta(dir, pack, packSha, verified, doneBefore);

                emit(job, doneBefore, doneBefore, "done", true);
                JSObject ret = new JSObject();
                ret.put("id", id);
                ret.put("installed", true);
                ret.put("path", (multi ? new File(dir, pack.filename) : fileFor(dir, pack, files[0])).getAbsolutePath());
                ret.put("bytes", doneBefore);
                ret.put("bytesOnDisk", doneBefore);
                ret.put("sha256", packSha);
                ret.put("verified", verified);
                call.resolve(ret);
            } catch (CancelledException c) {
                DiskState s = diskState(dir, pack);
                emit(job, s.partial, pack.approxBytes, "cancelled", true);
                call.reject("cancelled");
            } catch (Exception e) {
                String msg = readable(e);
                DiskState s = diskState(dir, pack);
                emit(job, s.partial, pack.approxBytes, "error", true);
                call.reject(msg);
            } finally {
                cancels.remove(id);
            }
           } catch (Throwable t) {
                cancels.remove(id);
                call.reject("Download failed: " + t);
           }
          });
        } catch (Throwable t) {
            cancels.remove(id);
            call.reject("Download failed: " + t);
        }
    }

    /** Human-readable error text for the UI. */
    private static String readable(Exception e) {
        if (e instanceof java.net.UnknownHostException) return "No internet connection (could not reach the download server)";
        if (e instanceof java.net.SocketTimeoutException) return "The download server timed out. Check your connection and tap Retry to resume.";
        if (e instanceof SocketException) return "The connection was interrupted (" + e.getMessage() + "). Tap Retry to resume.";
        if (e instanceof javax.net.ssl.SSLException) return "Secure connection failed: " + e.getMessage();
        String m = e.getMessage();
        return (m == null || m.isEmpty()) ? e.getClass().getSimpleName() : m;
    }

    private static boolean isTransient(Throwable e) {
        if (e instanceof SecurityException) return false;
        return e instanceof SocketException || e instanceof InterruptedIOException
                || e instanceof javax.net.ssl.SSLException
                || (e instanceof IOException && !(e instanceof java.io.FileNotFoundException));
    }

    /**
     * Downloads one file with manual, re-validated redirect following, Range resume, HTTP 416 recovery,
     * transient-error retry and a .part file that is renamed atomically after SHA-256 verification
     * against the pinned hash. Returns the file SHA-256.
     */
    private String downloadFile(Job job, Pack pack, PackFile pf, String expectedSha, AtomicBoolean cancelFlag,
                                long doneBefore, long remainingHint, long packHint, boolean multi) throws Exception {
        File dir = modelsDir(getContext());
        File dest = fileFor(dir, pack, pf);
        File part = new File(dest.getPath() + ".part");
        int transientRetries = 0;
        boolean restartedFromZero = false;

        while (true) {
            if (cancelFlag.get()) throw new CancelledException();
            HttpURLConnection conn = null;
            try {
                long existing = part.isFile() ? part.length() : 0;
                emit(job, doneBefore + existing, multi ? packHint : Math.max(pf.bytes, existing), "connecting", true);

                String currentUrl = pf.url;
                int redirects = 0;
                int code;
                while (true) {
                    if (!isAllowedHttpsUrl(currentUrl)) throw new SecurityException("Refused redirect to non-allowlisted host");
                    conn = (HttpURLConnection) new URL(currentUrl).openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(30000);
                    conn.setReadTimeout(60000);
                    conn.setRequestProperty("User-Agent", "RetroIndiaMaps/2.0.0-beta (Android)");
                    conn.setRequestProperty("Accept-Encoding", "identity");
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

                if (code == 416 && existing > 0) {
                    // Range Not Satisfiable: the .part may already be complete, or stale.
                    conn.disconnect();
                    conn = null;
                    emit(job, doneBefore + existing, doneBefore + existing, "verifying", true);
                    String actual = sha256File(part);
                    boolean sizeOk = pf.bytes <= 0 || existing == pf.bytes;
                    if (!expectedSha.isEmpty() && actual.equals(expectedSha) && sizeOk) {
                        finalizeFile(part, dest);
                        return actual;
                    }
                    if (restartedFromZero) throw new Exception("Server refused to resume (HTTP 416) and the partial file did not verify");
                    restartedFromZero = true;
                    part.delete();
                    continue;
                }
                if (code == 408 || code == 429 || code >= 500) {
                    throw new IOException("HTTP " + code + " from download server");
                }

                boolean resumed = (code == 206 && existing > 0);
                if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
                if (existing > 0 && !resumed) {
                    // Server ignored the Range request: start again from byte 0.
                    existing = 0;
                }
                long contentLen = conn.getContentLengthLong();
                long fileTotal = resumed ? (existing + Math.max(0, contentLen)) : Math.max(0, contentLen);
                if (fileTotal <= 0) fileTotal = pf.bytes;
                long total;
                if (multi) {
                    total = fileTotal > 0 ? doneBefore + fileTotal + remainingHint : Math.max(packHint, doneBefore);
                } else {
                    total = fileTotal;
                }
                if (fileTotal > MAX_BYTES) throw new Exception("Pack exceeds maximum allowed size");

                long written = resumed ? existing : 0;
                emit(job, doneBefore + written, total, "downloading", true);
                try (InputStream in = conn.getInputStream();
                     FileOutputStream out = new FileOutputStream(part, resumed)) {
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        if (cancelFlag.get()) throw new CancelledException();
                        written += n;
                        if (written > MAX_BYTES) {
                            out.close();
                            part.delete();
                            throw new Exception("Pack exceeds maximum allowed size");
                        }
                        out.write(buf, 0, n);
                        emit(job, doneBefore + written, total, "downloading", false);
                    }
                    out.flush();
                    try { out.getFD().sync(); } catch (Exception ignored) { }
                }
                if (cancelFlag.get()) throw new CancelledException();
                if (fileTotal > 0 && written < fileTotal && contentLen > 0) {
                    throw new IOException("Connection closed early (" + written + " of " + fileTotal + " bytes)");
                }

                emit(job, doneBefore + written, total, "verifying", true);
                String actualSha = sha256File(part);
                if (!expectedSha.isEmpty() && !actualSha.equals(expectedSha)) {
                    part.delete();
                    throw new SecurityException("SHA-256 verification failed for " + pf.filename + " (expected " + expectedSha.substring(0, 12) + "…, got " + actualSha.substring(0, 12) + "…)");
                }
                finalizeFile(part, dest);
                return actualSha;
            } catch (CancelledException c) {
                throw c;
            } catch (IOException e) {
                if (cancelFlag.get()) throw new CancelledException();
                if (isTransient(e) && transientRetries < MAX_TRANSIENT_RETRIES) {
                    transientRetries++;
                    try { Thread.sleep(800L * transientRetries); } catch (InterruptedException ie) { Thread.currentThread().interrupt(); }
                    continue; // resume from the .part file
                }
                if (isTransient(e)) throw new IOException(readable(e) + (readable(e).contains("Retry") ? "" : ". Tap Retry to resume."), e);
                throw e;
            } finally {
                if (conn != null) conn.disconnect();
            }
        }
    }

    private static void finalizeFile(File part, File dest) throws Exception {
        if (dest.exists() && !dest.delete()) throw new Exception("Failed to replace existing pack file");
        if (!part.renameTo(dest)) {
            Files.move(part.toPath(), dest.toPath(), StandardCopyOption.REPLACE_EXISTING);
        }
    }

    private void emit(Job job, long bytes, long total, String phase, boolean force) {
        long now = System.currentTimeMillis();
        if (!force && now - job.lastEmit < EMIT_INTERVAL_MS) return;
        job.lastEmit = now;
        JSObject ev = new JSObject();
        ev.put("id", job.id);
        ev.put("bytes", bytes);
        ev.put("total", total);
        ev.put("phase", phase);
        ev.put("fileIndex", job.fileIndex);
        ev.put("fileCount", job.fileCount);
        ev.put("fileName", job.fileName);
        notifyListeners("progress", ev);
    }
}
