package com.aerogenin.retroindiamaps;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * SQLite + FTS5 OCR index on Android ARM64 mirroring desktop/src/ocr_index.rs (MIT).
 * Atomic per-tile commits, cross-sheet FTS5 search, and .rimocr portable bundle export/import
 * (with path-traversal guard, size caps, and ignoring imported lat/lon).
 */
public class OcrDatabase extends SQLiteOpenHelper {

    private static final String DB_NAME = "rim_ocr_index.db";
    private static final int DB_VERSION = 1;
    private static final int MAX_BUNDLE_ENTRIES = 500;
    private static final long MAX_UNCOMPRESSED_BYTES = 64L * 1024L * 1024L;

    public OcrDatabase(Context ctx) {
        super(ctx, new File(new File(ctx.getFilesDir(), "ocr"), DB_NAME).getAbsolutePath(), null, DB_VERSION);
        File dir = new File(ctx.getFilesDir(), "ocr");
        if (!dir.exists()) dir.mkdirs();
    }

    @Override
    public void onCreate(SQLiteDatabase db) {
        db.execSQL("CREATE TABLE IF NOT EXISTS sheets (" +
                "sheet_id TEXT PRIMARY KEY, scan_sha256 TEXT NOT NULL, full_w INTEGER NOT NULL, full_h INTEGER NOT NULL," +
                "engine_version TEXT NOT NULL, state TEXT NOT NULL, tiles_total INTEGER NOT NULL, tiles_done INTEGER NOT NULL," +
                "placement_tag TEXT NOT NULL DEFAULT 'auto', updated_at INTEGER NOT NULL)");
        db.execSQL("CREATE TABLE IF NOT EXISTS tiles (" +
                "sheet_id TEXT NOT NULL, tile_no INTEGER NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL," +
                "state TEXT NOT NULL, error TEXT, PRIMARY KEY (sheet_id, tile_no))");
        db.execSQL("CREATE TABLE IF NOT EXISTS lines (" +
                "id INTEGER PRIMARY KEY AUTOINCREMENT, sheet_id TEXT NOT NULL, tile_no INTEGER NOT NULL," +
                "text TEXT NOT NULL, normalized_text TEXT NOT NULL, variant_key TEXT NOT NULL, phonetic_key TEXT NOT NULL," +
                "x0 REAL NOT NULL, y0 REAL NOT NULL, x1 REAL NOT NULL, y1 REAL NOT NULL," +
                "angle REAL NOT NULL, confidence REAL NOT NULL, engine_version TEXT NOT NULL, kind TEXT NOT NULL)");
        db.execSQL("CREATE VIRTUAL TABLE IF NOT EXISTS lines_fts USING fts5(" +
                "text, normalized_text, variant_key, phonetic_key, content='lines', content_rowid='id')");
        db.execSQL("CREATE TRIGGER IF NOT EXISTS lines_ai AFTER INSERT ON lines BEGIN " +
                "INSERT INTO lines_fts(rowid, text, normalized_text, variant_key, phonetic_key) " +
                "VALUES (new.id, new.text, new.normalized_text, new.variant_key, new.phonetic_key); END;");
        db.execSQL("CREATE TRIGGER IF NOT EXISTS lines_ad AFTER DELETE ON lines BEGIN " +
                "INSERT INTO lines_fts(lines_fts, rowid, text, normalized_text, variant_key, phonetic_key) " +
                "VALUES ('delete', old.id, old.text, old.normalized_text, old.variant_key, old.phonetic_key); END;");
    }

    @Override
    public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {}

    public void upsertSheet(String sheetId, String sha, int fullW, int fullH, String engineVer, String state, int tilesTotal) {
        SQLiteDatabase db = getWritableDatabase();
        ContentValues cv = new ContentValues();
        cv.put("sheet_id", sheetId);
        cv.put("scan_sha256", sha);
        cv.put("full_w", fullW);
        cv.put("full_h", fullH);
        cv.put("engine_version", engineVer);
        cv.put("state", state);
        cv.put("tiles_total", tilesTotal);
        cv.put("tiles_done", 0);
        cv.put("placement_tag", "auto");
        cv.put("updated_at", System.currentTimeMillis() / 1000L);
        db.insertWithOnConflict("sheets", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
    }

    public void commitTile(String sheetId, int tileNo, int x, int y, int w, int h, List<JSONObject> lines) {
        SQLiteDatabase db = getWritableDatabase();
        db.beginTransaction();
        try {
            db.delete("lines", "sheet_id=? AND tile_no=?", new String[]{sheetId, String.valueOf(tileNo)});
            for (JSONObject l : lines) {
                JSONArray b = l.optJSONArray("bbox_px");
                if (b == null || b.length() != 4) continue;
                ContentValues cv = new ContentValues();
                cv.put("sheet_id", sheetId);
                cv.put("tile_no", tileNo);
                cv.put("text", l.optString("text", ""));
                cv.put("normalized_text", l.optString("normalized_text", ""));
                cv.put("variant_key", l.optString("variant_key", ""));
                cv.put("phonetic_key", l.optString("phonetic_key", ""));
                cv.put("x0", b.optDouble(0));
                cv.put("y0", b.optDouble(1));
                cv.put("x1", b.optDouble(2));
                cv.put("y1", b.optDouble(3));
                cv.put("angle", l.optDouble("angle", 0.0));
                cv.put("confidence", l.optDouble("confidence", 0.0));
                cv.put("engine_version", l.optString("engine_version", "ppocrv5-onnx-1"));
                cv.put("kind", l.optString("kind", "map"));
                db.insert("lines", null, cv);
            }
            ContentValues tv = new ContentValues();
            tv.put("sheet_id", sheetId);
            tv.put("tile_no", tileNo);
            tv.put("x", x); tv.put("y", y); tv.put("w", w); tv.put("h", h);
            tv.put("state", "done");
            db.insertWithOnConflict("tiles", null, tv, SQLiteDatabase.CONFLICT_REPLACE);
            db.execSQL("UPDATE sheets SET tiles_done=(SELECT COUNT(*) FROM tiles WHERE sheet_id=? AND state='done'), updated_at=? WHERE sheet_id=?",
                    new Object[]{sheetId, System.currentTimeMillis() / 1000L, sheetId});
            db.setTransactionSuccessful();
        } finally {
            db.endTransaction();
        }
    }

    public JSONArray searchFts(String query, String sheetId, int limit) {
        JSONArray out = new JSONArray();
        if (query == null || query.trim().isEmpty()) return out;
        String clean = query.replaceAll("[^a-zA-Z0-9\s]", " ").trim();
        if (clean.isEmpty()) return out;
        StringBuilder match = new StringBuilder();
        for (String tok : clean.split("\s+")) {
            if (!tok.isEmpty()) {
                if (match.length() > 0) match.append(" ");
                match.append(tok).append("*");
            }
        }
        SQLiteDatabase db = getReadableDatabase();
        String sql = "SELECT l.id, l.sheet_id, l.tile_no, l.text, l.normalized_text, l.x0, l.y0, l.x1, l.y1, l.confidence, l.engine_version, l.kind, s.full_w, s.full_h " +
                "FROM lines_fts f JOIN lines l ON l.id = f.rowid LEFT JOIN sheets s ON s.sheet_id = l.sheet_id " +
                "WHERE lines_fts MATCH ? " +
                (sheetId != null && !sheetId.isEmpty() ? "AND l.sheet_id = ? " : "") +
                "LIMIT ?";
        String[] args = (sheetId != null && !sheetId.isEmpty())
                ? new String[]{match.toString(), sheetId, String.valueOf(Math.max(1, Math.min(limit, 200)))}
                : new String[]{match.toString(), String.valueOf(Math.max(1, Math.min(limit, 200)))};
        try (Cursor c = db.rawQuery(sql, args)) {
            while (c.moveToNext()) {
                JSONObject o = new JSONObject();
                o.put("id", c.getLong(0));
                o.put("sheet_id", c.getString(1));
                o.put("tile_no", c.getInt(2));
                o.put("text", c.getString(3));
                o.put("normalized_text", c.getString(4));
                JSONArray box = new JSONArray();
                box.put(c.getDouble(5)); box.put(c.getDouble(6)); box.put(c.getDouble(7)); box.put(c.getDouble(8));
                o.put("bbox_px", box);
                o.put("confidence", c.getDouble(9));
                o.put("engine_version", c.getString(10));
                o.put("kind", c.getString(11));
                o.put("full_w", c.getInt(12));
                o.put("full_h", c.getInt(13));
                out.put(o);
            }
        } catch (Exception ignored) {}
        return out;
    }

    public long exportRimocr(List<String> sheetIds, File outFile) throws Exception {
        SQLiteDatabase db = getReadableDatabase();
        if (outFile.getParentFile() != null) outFile.getParentFile().mkdirs();
        JSONObject manifest = new JSONObject();
        manifest.put("format", "rim-ocr-index");
        manifest.put("format_version", 1);
        manifest.put("app_version", "2.0.0-beta.1");
        manifest.put("platform", "android-arm64");
        JSONArray sheetsArr = new JSONArray();

        try (ZipOutputStream zos = new ZipOutputStream(new FileOutputStream(outFile))) {
            for (String sid : sheetIds) {
                try (Cursor sc = db.rawQuery("SELECT scan_sha256, full_w, full_h, engine_version, state, tiles_total, tiles_done FROM sheets WHERE sheet_id=?", new String[]{sid})) {
                    if (!sc.moveToFirst()) continue;
                    StringBuilder ndjson = new StringBuilder();
                    int count = 0;
                    try (Cursor lc = db.rawQuery("SELECT tile_no, text, normalized_text, variant_key, phonetic_key, x0, y0, x1, y1, angle, confidence, engine_version, kind FROM lines WHERE sheet_id=?", new String[]{sid})) {
                        while (lc.moveToNext()) {
                            JSONObject line = new JSONObject();
                            line.put("tile_no", lc.getInt(0));
                            line.put("text", lc.getString(1));
                            line.put("normalized_text", lc.getString(2));
                            line.put("variant_key", lc.getString(3));
                            line.put("phonetic_key", lc.getString(4));
                            JSONArray box = new JSONArray();
                            box.put(lc.getDouble(5)); box.put(lc.getDouble(6)); box.put(lc.getDouble(7)); box.put(lc.getDouble(8));
                            line.put("bbox_px", box);
                            line.put("angle", lc.getDouble(9));
                            line.put("confidence", lc.getDouble(10));
                            line.put("engine_version", lc.getString(11));
                            line.put("kind", lc.getString(12));
                            ndjson.append(line.toString()).append("\n");
                            count++;
                        }
                    }
                    String entryName = "sheets/" + sid.replaceAll("[^a-zA-Z0-9._-]", "_") + ".ndjson";
                    zos.putNextEntry(new ZipEntry(entryName));
                    zos.write(ndjson.toString().getBytes(StandardCharsets.UTF_8));
                    zos.closeEntry();

                    JSONObject sm = new JSONObject();
                    sm.put("sheet_id", sid);
                    sm.put("scan_sha256", sc.getString(0));
                    sm.put("full_w", sc.getInt(1));
                    sm.put("full_h", sc.getInt(2));
                    sm.put("engine_version", sc.getString(3));
                    sm.put("state", sc.getString(4));
                    sm.put("tiles_total", sc.getInt(5));
                    sm.put("tiles_done", sc.getInt(6));
                    sm.put("line_count", count);
                    sm.put("file", entryName);
                    sheetsArr.put(sm);
                }
            }
            manifest.put("sheets", sheetsArr);
            zos.putNextEntry(new ZipEntry("manifest.json"));
            zos.write(manifest.toString(2).getBytes(StandardCharsets.UTF_8));
            zos.closeEntry();
        }
        return outFile.length();
    }

    public JSONObject importRimocr(File bundleFile, Set<String> catalogIds) throws Exception {
        int entries = 0;
        long totalUncompressed = 0;
        JSONObject manifest = null;
        java.util.Map<String, String> files = new java.util.HashMap<>();

        try (ZipInputStream zis = new ZipInputStream(new FileInputStream(bundleFile))) {
            ZipEntry ze;
            byte[] buf = new byte[16384];
            while ((ze = zis.getNextEntry()) != null) {
                if (++entries > MAX_BUNDLE_ENTRIES) throw new SecurityException("Too many entries in .rimocr");
                String name = ze.getName();
                if (name.contains("..") || name.startsWith("/") || name.contains("\\")) {
                    throw new SecurityException("Unsafe zip entry: " + name);
                }
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                int n;
                while ((n = zis.read(buf)) > 0) {
                    totalUncompressed += n;
                    if (totalUncompressed > MAX_UNCOMPRESSED_BYTES) throw new SecurityException("Bundle exceeds size cap");
                    baos.write(buf, 0, n);
                }
                String txt = baos.toString("UTF-8");
                if ("manifest.json".equals(name)) manifest = new JSONObject(txt);
                else if (name.startsWith("sheets/") && name.endsWith(".ndjson")) files.put(name, txt);
            }
        }
        if (manifest == null || !"rim-ocr-index".equals(manifest.optString("format"))) {
            throw new IllegalArgumentException("Invalid .rimocr manifest");
        }
        JSONArray imported = new JSONArray();
        JSONArray skipped = new JSONArray();
        JSONArray sheets = manifest.optJSONArray("sheets");
        if (sheets != null) {
            for (int i = 0; i < sheets.length(); i++) {
                JSONObject sm = sheets.getJSONObject(i);
                String sid = sm.optString("sheet_id", "");
                if (!catalogIds.isEmpty() && !catalogIds.contains(sid)) {
                    skipped.put(sid);
                    continue;
                }
                String data = files.get(sm.optString("file", ""));
                if (data == null) continue;
                upsertSheet(sid, sm.optString("scan_sha256", ""), sm.optInt("full_w", 4000), sm.optInt("full_h", 4000),
                        sm.optString("engine_version", "ppocrv5-onnx-1"), "imported", Math.max(1, sm.optInt("tiles_total", 1)));
                List<JSONObject> parsed = new ArrayList<>();
                for (String row : data.split("\n")) {
                    String trimmed = row.trim();
                    if (trimmed.isEmpty()) continue;
                    JSONObject obj = new JSONObject(trimmed);
                    // Unconditionally ignore any imported lat/lon; coordinates are recomputed from bbox_px.
                    obj.remove("lat");
                    obj.remove("lon");
                    parsed.add(obj);
                }
                commitTile(sid, 0, 0, 0, sm.optInt("full_w", 4000), sm.optInt("full_h", 4000), parsed);
                imported.put(sid);
            }
        }
        JSONObject rep = new JSONObject();
        rep.put("imported", imported);
        rep.put("skippedUnknownSheet", skipped);
        return rep;
    }
}
