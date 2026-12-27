package com.aerogenin.retroindiamaps;

import android.graphics.Bitmap;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.nio.FloatBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

/**
 * On-device PaddleOCR PP-OCRv5 ONNX Runtime engine for Android ARM64 (MIT).
 * Mirrors desktop/src/ocr_engine.rs: DBNet text detection + SVTR/CTC recognition.
 */
final class PpOcrEngine implements Closeable {

    static final String ENGINE_VERSION = "ppocrv5-onnx-1";
    private static final int DET_MAX_SIDE = 960;
    private static final float DET_THRESH = 0.30f;
    private static final float DET_BOX_THRESH = 0.45f;
    private static final int DET_MIN_AREA = 12;
    private static final int REC_HEIGHT = 48;
    private static final int REC_MAX_WIDTH = 640;
    private static final double REC_MIN_CONF = 0.45;
    private static final int MAX_BOXES_PER_TILE = 512;

    private final OrtEnvironment env;
    private final OrtSession detSession;
    private final OrtSession recSession;
    private final String detInputName;
    private final String recInputName;
    private final List<String> dict;

    private static final class Box2d {
        final int x0, y0, x1, y1;
        Box2d(int x0, int y0, int x1, int y1) {
            this.x0 = x0; this.y0 = y0; this.x1 = x1; this.y1 = y1;
        }
    }

    PpOcrEngine(File packDir) throws Exception {
        File detFile = new File(packDir, "ch_PP-OCRv5_det_mobile.onnx");
        File recFile = new File(packDir, "en_PP-OCRv5_rec_mobile.onnx");
        File dictFile = new File(packDir, "ppocrv5_en_dict.txt");
        if (!detFile.isFile() || !recFile.isFile() || !dictFile.isFile()) {
            throw new IllegalStateException("PP-OCRv5 model files missing in " + packDir.getAbsolutePath());
        }
        this.env = OrtEnvironment.getEnvironment();
        OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
        opts.setIntraOpNumThreads(Math.max(1, Math.min(4, Runtime.getRuntime().availableProcessors() / 2)));
        opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.ALL_OPT);
        try {
            this.detSession = env.createSession(detFile.getAbsolutePath(), opts);
            this.recSession = env.createSession(recFile.getAbsolutePath(), opts);
        } finally {
            opts.close();
        }
        this.detInputName = detSession.getInputNames().iterator().next();
        this.recInputName = recSession.getInputNames().iterator().next();
        this.dict = loadDict(dictFile);
    }

    private static List<String> loadDict(File f) throws Exception {
        List<String> out = new ArrayList<>();
        try (BufferedReader br = new BufferedReader(new InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8))) {
            String line;
            while ((line = br.readLine()) != null) {
                if (line.endsWith("\r")) line = line.substring(0, line.length() - 1);
                out.add(line);
            }
        }
        return out;
    }

    private static int roundMult32(int v) {
        int r = ((v + 16) / 32) * 32;
        return Math.max(32, r);
    }

    /**
     * Runs DBNet detection + SVTR/CTC recognition on one decoded tile Bitmap,
     * returning detected lines with bbox_px in full-scan coordinates.
     */
    List<JSONObject> recognizeTile(Bitmap tileBmp, int offsetX, int offsetY) throws Exception {
        List<JSONObject> out = new ArrayList<>();
        int tw = tileBmp.getWidth();
        int th = tileBmp.getHeight();
        if (tw < 8 || th < 8) return out;

        // 1. DBNet detection
        float scale = Math.min(1.0f, (float) DET_MAX_SIDE / (float) Math.max(tw, th));
        int dw = roundMult32(Math.round(tw * scale));
        int dh = roundMult32(Math.round(th * scale));
        Bitmap detBmp = (dw == tw && dh == th) ? tileBmp : Bitmap.createScaledBitmap(tileBmp, dw, dh, true);
        List<Box2d> boxes;
        try {
            int plane = dw * dh;
            int[] px = new int[plane];
            detBmp.getPixels(px, 0, dw, 0, 0, dw, dh);
            float[] detIn = new float[3 * plane];
            final float m0 = 0.485f, m1 = 0.456f, m2 = 0.406f;
            final float s0 = 0.229f, s1 = 0.224f, s2 = 0.225f;
            for (int i = 0; i < plane; i++) {
                int c = px[i];
                float r = ((c >> 16) & 0xFF) / 255.0f;
                float g = ((c >> 8) & 0xFF) / 255.0f;
                float b = (c & 0xFF) / 255.0f;
                detIn[i] = (r - m0) / s0;
                detIn[plane + i] = (g - m1) / s1;
                detIn[2 * plane + i] = (b - m2) / s2;
            }
            try (OnnxTensor tensor = OnnxTensor.createTensor(env, FloatBuffer.wrap(detIn), new long[]{1, 3, dh, dw});
                 OrtSession.Result res = detSession.run(Collections.singletonMap(detInputName, tensor))) {
                OnnxTensor outTensor = (OnnxTensor) res.get(0);
                long[] shape = outTensor.getInfo().getShape();
                if (shape.length < 4) return out;
                int ph = (int) shape[2];
                int pw = (int) shape[3];
                FloatBuffer fb = outTensor.getFloatBuffer();
                float[] prob = new float[ph * pw];
                fb.get(prob, 0, Math.min(prob.length, fb.remaining()));
                boxes = extractBoxes(prob, pw, ph, tw, th);
            }
        } finally {
            if (detBmp != tileBmp && !detBmp.isRecycled()) detBmp.recycle();
        }

        // 2. SVTR/CTC recognition per detected box
        for (Box2d b : boxes) {
            int bw = b.x1 - b.x0;
            int bh = b.y1 - b.y0;
            if (bw < 4 || bh < 4) continue;
            int rw = Math.max(16, Math.min(REC_MAX_WIDTH, Math.round((float) bw * REC_HEIGHT / (float) bh)));
            Bitmap crop = null;
            Bitmap recBmp = null;
            try {
                crop = Bitmap.createBitmap(tileBmp, b.x0, b.y0, bw, bh);
                recBmp = Bitmap.createScaledBitmap(crop, rw, REC_HEIGHT, true);
                int rplane = rw * REC_HEIGHT;
                int[] rpx = new int[rplane];
                recBmp.getPixels(rpx, 0, rw, 0, 0, rw, REC_HEIGHT);
                float[] recIn = new float[3 * rplane];
                for (int i = 0; i < rplane; i++) {
                    int c = rpx[i];
                    recIn[i] = (((c >> 16) & 0xFF) / 255.0f - 0.5f) / 0.5f;
                    recIn[rplane + i] = (((c >> 8) & 0xFF) / 255.0f - 0.5f) / 0.5f;
                    recIn[2 * rplane + i] = ((c & 0xFF) / 255.0f - 0.5f) / 0.5f;
                }
                try (OnnxTensor rt = OnnxTensor.createTensor(env, FloatBuffer.wrap(recIn), new long[]{1, 3, REC_HEIGHT, rw});
                     OrtSession.Result rr = recSession.run(Collections.singletonMap(recInputName, rt))) {
                    OnnxTensor ro = (OnnxTensor) rr.get(0);
                    long[] rshape = ro.getInfo().getShape();
                    if (rshape.length < 3) continue;
                    int steps = (int) rshape[1];
                    int classes = (int) rshape[2];
                    FloatBuffer rfb = ro.getFloatBuffer();
                    float[] rdata = new float[steps * classes];
                    rfb.get(rdata, 0, Math.min(rdata.length, rfb.remaining()));
                    DecodeResult dec = ctcDecode(rdata, steps, classes);
                    if (dec.text.isEmpty() || dec.conf < REC_MIN_CONF) continue;
                    String norm = normalizeText(dec.text);
                    if (norm.isEmpty()) continue;

                    JSONObject line = new JSONObject();
                    line.put("text", dec.text);
                    line.put("normalized_text", norm);
                    line.put("variant_key", norm);
                    line.put("phonetic_key", phoneticKey(norm));
                    JSONArray boxArr = new JSONArray();
                    boxArr.put(offsetX + b.x0);
                    boxArr.put(offsetY + b.y0);
                    boxArr.put(offsetX + b.x1);
                    boxArr.put(offsetY + b.y1);
                    line.put("bbox_px", boxArr);
                    line.put("angle", 0.0);
                    line.put("confidence", dec.conf);
                    line.put("engine_version", ENGINE_VERSION);
                    line.put("kind", "map");
                    out.add(line);
                }
            } finally {
                if (recBmp != null && recBmp != crop && !recBmp.isRecycled()) recBmp.recycle();
                if (crop != null && !crop.isRecycled()) crop.recycle();
            }
        }
        return out;
    }

    private static List<Box2d> extractBoxes(float[] prob, int pw, int ph, int tileW, int tileH) {
        boolean[] visited = new boolean[pw * ph];
        ArrayDeque<Integer> q = new ArrayDeque<>();
        List<Box2d> boxes = new ArrayList<>();
        float sx = (float) tileW / (float) pw;
        float sy = (float) tileH / (float) ph;

        for (int y = 0; y < ph; y++) {
            for (int x = 0; x < pw; x++) {
                int idx = y * pw + x;
                if (visited[idx] || prob[idx] < DET_THRESH) continue;
                visited[idx] = true;
                q.clear();
                q.add(idx);
                int minX = x, maxX = x, minY = y, maxY = y;
                int count = 0;
                float sumP = 0f;

                while (!q.isEmpty()) {
                    int ci = q.poll();
                    int cx = ci % pw;
                    int cy = ci / pw;
                    count++;
                    sumP += prob[ci];
                    if (cx < minX) minX = cx;
                    if (cx > maxX) maxX = cx;
                    if (cy < minY) minY = cy;
                    if (cy > maxY) maxY = cy;

                    if (cx > 0) {
                        int ni = ci - 1;
                        if (!visited[ni] && prob[ni] >= DET_THRESH) { visited[ni] = true; q.add(ni); }
                    }
                    if (cx + 1 < pw) {
                        int ni = ci + 1;
                        if (!visited[ni] && prob[ni] >= DET_THRESH) { visited[ni] = true; q.add(ni); }
                    }
                    if (cy > 0) {
                        int ni = ci - pw;
                        if (!visited[ni] && prob[ni] >= DET_THRESH) { visited[ni] = true; q.add(ni); }
                    }
                    if (cy + 1 < ph) {
                        int ni = ci + pw;
                        if (!visited[ni] && prob[ni] >= DET_THRESH) { visited[ni] = true; q.add(ni); }
                    }
                }

                if (count < DET_MIN_AREA) continue;
                if ((sumP / count) < DET_BOX_THRESH) continue;

                float rawX0 = minX * sx;
                float rawY0 = minY * sy;
                float rawX1 = (maxX + 1) * sx;
                float rawY1 = (maxY + 1) * sy;
                float bh = Math.max(4.0f, rawY1 - rawY0);
                float padY = Math.max(4.0f, bh * 0.25f);
                float padX = Math.max(6.0f, bh * 0.35f);
                int bx0 = Math.max(0, (int) Math.floor(rawX0 - padX));
                int by0 = Math.max(0, (int) Math.floor(rawY0 - padY));
                int bx1 = Math.min(tileW, (int) Math.ceil(rawX1 + padX));
                int by1 = Math.min(tileH, (int) Math.ceil(rawY1 + padY));
                if (bx1 > bx0 + 4 && by1 > by0 + 4) {
                    boxes.add(new Box2d(bx0, by0, bx1, by1));
                }
            }
        }
        Collections.sort(boxes, (a, b) -> {
            int r = Integer.compare(a.y0 / 16, b.y0 / 16);
            return r != 0 ? r : Integer.compare(a.x0, b.x0);
        });
        if (boxes.size() > MAX_BOXES_PER_TILE) {
            return boxes.subList(0, MAX_BOXES_PER_TILE);
        }
        return boxes;
    }

    private static final class DecodeResult {
        final String text;
        final double conf;
        DecodeResult(String text, double conf) { this.text = text; this.conf = conf; }
    }

    private DecodeResult ctcDecode(float[] data, int steps, int classes) {
        if (steps <= 0 || classes < 2 || data.length < steps * classes) {
            return new DecodeResult("", 0.0);
        }
        StringBuilder out = new StringBuilder();
        int prevIdx = 0;
        double confSum = 0.0;
        int confCnt = 0;
        int dictLen = dict.size();
        for (int t = 0; t < steps; t++) {
            int base = t * classes;
            int bestI = 0;
            float bestV = Float.NEGATIVE_INFINITY;
            for (int i = 0; i < classes; i++) {
                float v = data[base + i];
                if (v > bestV) {
                    bestV = v;
                    bestI = i;
                }
            }
            if (bestI != 0 && bestI != prevIdx) {
                double prob;
                if (bestV >= 0.0f && bestV <= 1.0001f) {
                    prob = bestV;
                } else {
                    double sumExp = 0.0;
                    for (int i = 0; i < classes; i++) sumExp += Math.exp(data[base + i] - bestV);
                    prob = sumExp > 0.0 ? 1.0 / sumExp : 0.0;
                }
                if (bestI <= dictLen) {
                    out.append(dict.get(bestI - 1));
                    confSum += prob;
                    confCnt++;
                } else if (bestI == dictLen + 1) {
                    out.append(' ');
                    confSum += prob;
                    confCnt++;
                }
            }
            prevIdx = bestI;
        }
        double conf = confCnt > 0 ? confSum / confCnt : 0.0;
        return new DecodeResult(out.toString().trim(), conf);
    }

    static String normalizeText(String s) {
        StringBuilder out = new StringBuilder(s.length());
        boolean lastSpace = true;
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            if ((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z')) {
                out.append(Character.toLowerCase(ch));
                lastSpace = false;
            } else if (!lastSpace) {
                out.append(' ');
                lastSpace = true;
            }
        }
        return out.toString().trim();
    }

    static String phoneticKey(String norm) {
        StringBuilder out = new StringBuilder(norm.length());
        char prev = 0;
        for (int i = 0; i < norm.length(); i++) {
            char ch = norm.charAt(i);
            char mapped;
            switch (ch) {
                case 'a': case 'e': case 'i': case 'o': case 'u': case 'y': case 'h': case 'w': case ' ':
                    continue;
                case 'p': case 'f': case 'v': mapped = 'b'; break;
                case 'c': case 'k': case 'q': case 'x': mapped = 'g'; break;
                case 't': mapped = 'd'; break;
                case 'z': mapped = 's'; break;
                case 'n': mapped = 'm'; break;
                default: mapped = ch; break;
            }
            if (mapped != prev) {
                out.append(mapped);
                prev = mapped;
            }
        }
        return out.toString();
    }

    @Override
    public void close() {
        try { detSession.close(); } catch (Throwable ignored) {}
        try { recSession.close(); } catch (Throwable ignored) {}
    }
}
