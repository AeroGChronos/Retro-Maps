//! Crash-safe OCR index (SQLite + FTS5), tiled scan planner, and .rimocr bundle validator (MIT).
//! Implements Sections 6.3, 6.5, and 6.8 of DESIGN-2.0.md. Zero unsafe code.

#![allow(dead_code)]

use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Read, Write};
use std::path::Path;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

pub const BUNDLE_FORMAT: &str = "rim-ocr-index";
pub const BUNDLE_FORMAT_VERSION: u32 = 1;
pub const MAX_BUNDLE_ENTRIES: usize = 500;
pub const MAX_BUNDLE_UNCOMPRESSED_BYTES: u64 = 64 * 1024 * 1024;
pub const MAX_LINE_TEXT_LEN: usize = 512;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TileSpec {
    pub tile_no: u32,
    pub x: u32,
    pub y: u32,
    pub w: u32,
    pub h: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OcrLineInput {
    pub text: String,
    pub normalized_text: String,
    pub variant_key: String,
    pub phonetic_key: String,
    pub bbox_px: [f64; 4], // [x0, y0, x1, y1] in full-scan pixels
    pub angle: f64,
    pub confidence: f64,
    pub engine_version: String,
    pub kind: String, // "map" | "margin"
    #[serde(default)]
    pub tile_no: u32,
    // Present in bundles for info only; ALWAYS ignored on import.
    #[serde(default)]
    pub lat: Option<f64>,
    #[serde(default)]
    pub lon: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OcrHit {
    pub id: i64,
    pub sheet_id: String,
    pub tile_no: u32,
    pub text: String,
    pub normalized_text: String,
    pub bbox_px: [f64; 4],
    pub lat: Option<f64>,
    pub lon: Option<f64>,
    pub confidence: f64,
    pub engine_version: String,
    pub kind: String,
    #[serde(default)]
    pub full_w: u32,
    #[serde(default)]
    pub full_h: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SheetMeta {
    pub sheet_id: String,
    pub scan_sha256: String,
    pub full_w: u32,
    pub full_h: u32,
    pub engine_version: String,
    pub state: String,
    pub tiles_total: u32,
    pub tiles_done: u32,
    pub placement_tag: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BundleSheetManifest {
    pub sheet_id: String,
    pub scan_sha256: String,
    pub full_w: u32,
    pub full_h: u32,
    pub engine_version: String,
    pub state: String,
    pub tiles_total: u32,
    pub tiles_done: u32,
    pub line_count: usize,
    pub data_file: String,
    pub data_sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BundleManifest {
    pub format: String,
    pub format_version: u32,
    pub app_version: String,
    pub created_at: i64,
    pub created_on: String,
    pub sheets: Vec<BundleSheetManifest>,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ImportReport {
    pub imported: Vec<String>,
    pub imported_needs_scan: Vec<String>,
    pub skipped_unknown_sheet: Vec<String>,
    pub refused_scan_mismatch: Vec<String>,
    pub refused_unknown_engine: Vec<String>,
}

/// Pure tiled scan grid planner with overlap (Section 6.3).
pub fn plan_tile_grid(full_w: u32, full_h: u32, tile_px: u32, overlap_px: u32) -> Vec<TileSpec> {
    if full_w == 0 || full_h == 0 || tile_px == 0 {
        return Vec::new();
    }
    let ov = overlap_px.min(tile_px.saturating_sub(1));
    let step = (tile_px - ov).max(1);
    let mut tiles = Vec::new();
    let mut tile_no = 0u32;
    let mut y = 0u32;
    loop {
        let h = tile_px.min(full_h.saturating_sub(y));
        let mut x = 0u32;
        loop {
            let w = tile_px.min(full_w.saturating_sub(x));
            tiles.push(TileSpec { tile_no, x, y, w, h });
            tile_no += 1;
            if x + w >= full_w {
                break;
            }
            x = x.saturating_add(step);
        }
        if y + h >= full_h {
            break;
        }
        y = y.saturating_add(step);
    }
    tiles
}

fn sha256_hex(bytes: &[u8]) -> String {
    let mut h = Sha256::new();
    h.update(bytes);
    format!("{:x}", h.finalize())
}

fn is_safe_zip_entry(name: &str) -> bool {
    if name.is_empty() || name.starts_with('/') || name.contains('\\') || name.contains("..") {
        return false;
    }
    if name == "manifest.json" {
        return true;
    }
    if let Some(rest) = name.strip_prefix("sheets/") {
        return rest.ends_with(".jsonl")
            && rest.len() > 6
            && rest.len() <= 80
            && rest.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-' || b == b'.');
    }
    false
}

pub struct OcrIndex {
    conn: Connection,
}

impl OcrIndex {
    pub fn open(path: &Path) -> Result<Self, String> {
        let conn = Connection::open(path).map_err(|e| format!("sqlite open failed: {e}"))?;
        let idx = Self { conn };
        idx.init_schema()?;
        Ok(idx)
    }

    pub fn open_in_memory() -> Result<Self, String> {
        let conn = Connection::open_in_memory().map_err(|e| format!("sqlite memory open failed: {e}"))?;
        let idx = Self { conn };
        idx.init_schema()?;
        Ok(idx)
    }

    fn init_schema(&self) -> Result<(), String> {
        self.conn
            .execute_batch(
                "
                PRAGMA journal_mode = WAL;
                PRAGMA foreign_keys = ON;

                CREATE TABLE IF NOT EXISTS sheets (
                    sheet_id TEXT PRIMARY KEY,
                    scan_sha256 TEXT NOT NULL,
                    full_w INTEGER NOT NULL,
                    full_h INTEGER NOT NULL,
                    engine_version TEXT NOT NULL,
                    state TEXT NOT NULL,
                    tiles_total INTEGER NOT NULL,
                    tiles_done INTEGER NOT NULL,
                    placement_tag TEXT NOT NULL DEFAULT '',
                    updated_at INTEGER NOT NULL
                );

                CREATE TABLE IF NOT EXISTS tiles (
                    sheet_id TEXT NOT NULL,
                    tile_no INTEGER NOT NULL,
                    x INTEGER NOT NULL,
                    y INTEGER NOT NULL,
                    w INTEGER NOT NULL,
                    h INTEGER NOT NULL,
                    state TEXT NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    error TEXT NOT NULL DEFAULT '',
                    PRIMARY KEY (sheet_id, tile_no),
                    FOREIGN KEY (sheet_id) REFERENCES sheets(sheet_id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS lines (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    sheet_id TEXT NOT NULL,
                    tile_no INTEGER NOT NULL,
                    text TEXT NOT NULL,
                    normalized_text TEXT NOT NULL,
                    variant_key TEXT NOT NULL,
                    phonetic_key TEXT NOT NULL,
                    x0 REAL NOT NULL,
                    y0 REAL NOT NULL,
                    x1 REAL NOT NULL,
                    y1 REAL NOT NULL,
                    angle REAL NOT NULL DEFAULT 0.0,
                    lat REAL,
                    lon REAL,
                    confidence REAL NOT NULL,
                    engine_version TEXT NOT NULL,
                    kind TEXT NOT NULL DEFAULT 'map',
                    FOREIGN KEY (sheet_id) REFERENCES sheets(sheet_id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_lines_sheet ON lines(sheet_id);
                CREATE INDEX IF NOT EXISTS idx_lines_phonetic ON lines(phonetic_key);

                CREATE VIRTUAL TABLE IF NOT EXISTS lines_fts USING fts5(
                    text,
                    normalized_text,
                    variant_key,
                    content='lines',
                    content_rowid='id',
                    tokenize='unicode61'
                );

                CREATE TRIGGER IF NOT EXISTS lines_ai AFTER INSERT ON lines BEGIN
                    INSERT INTO lines_fts(rowid, text, normalized_text, variant_key)
                    VALUES (new.id, new.text, new.normalized_text, new.variant_key);
                END;
                CREATE TRIGGER IF NOT EXISTS lines_ad AFTER DELETE ON lines BEGIN
                    INSERT INTO lines_fts(lines_fts, rowid, text, normalized_text, variant_key)
                    VALUES ('delete', old.id, old.text, old.normalized_text, old.variant_key);
                END;

                CREATE TABLE IF NOT EXISTS jobs (
                    position INTEGER PRIMARY KEY AUTOINCREMENT,
                    sheet_id TEXT NOT NULL UNIQUE,
                    requested_by TEXT NOT NULL
                );
                ",
            )
            .map_err(|e| format!("schema init failed: {e}"))
    }

    pub fn upsert_sheet(&mut self, meta: &SheetMeta, tiles: &[TileSpec]) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO sheets(sheet_id, scan_sha256, full_w, full_h, engine_version, state, tiles_total, tiles_done, placement_tag, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, strftime('%s','now'))
             ON CONFLICT(sheet_id) DO UPDATE SET
               scan_sha256=excluded.scan_sha256, full_w=excluded.full_w, full_h=excluded.full_h,
               engine_version=excluded.engine_version, state=excluded.state,
               tiles_total=excluded.tiles_total, tiles_done=excluded.tiles_done,
               placement_tag=excluded.placement_tag, updated_at=excluded.updated_at",
            params![
                meta.sheet_id,
                meta.scan_sha256,
                meta.full_w,
                meta.full_h,
                meta.engine_version,
                meta.state,
                meta.tiles_total,
                meta.tiles_done,
                meta.placement_tag,
            ],
        )
        .map_err(|e| e.to_string())?;

        for t in tiles {
            tx.execute(
                "INSERT OR IGNORE INTO tiles(sheet_id, tile_no, x, y, w, h, state, attempts, error)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'queued', 0, '')",
                params![meta.sheet_id, t.tile_no, t.x, t.y, t.w, t.h],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())
    }

    /// Commit one completed tile's OCR lines in a single atomic transaction (Section 6.5).
    pub fn commit_tile(&mut self, sheet_id: &str, tile_no: u32, lines: &[OcrLineInput]) -> Result<(), String> {
        let tx = self.conn.transaction().map_err(|e| e.to_string())?;
        tx.execute(
            "DELETE FROM lines WHERE sheet_id = ?1 AND tile_no = ?2",
            params![sheet_id, tile_no],
        )
        .map_err(|e| e.to_string())?;

        for ln in lines {
            tx.execute(
                "INSERT INTO lines(sheet_id, tile_no, text, normalized_text, variant_key, phonetic_key, x0, y0, x1, y1, angle, lat, lon, confidence, engine_version, kind)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)",
                params![
                    sheet_id,
                    tile_no,
                    ln.text,
                    ln.normalized_text,
                    ln.variant_key,
                    ln.phonetic_key,
                    ln.bbox_px[0],
                    ln.bbox_px[1],
                    ln.bbox_px[2],
                    ln.bbox_px[3],
                    ln.angle,
                    ln.lat,
                    ln.lon,
                    ln.confidence,
                    ln.engine_version,
                    ln.kind,
                ],
            )
            .map_err(|e| e.to_string())?;
        }

        tx.execute(
            "UPDATE tiles SET state = 'done', error = '' WHERE sheet_id = ?1 AND tile_no = ?2",
            params![sheet_id, tile_no],
        )
        .map_err(|e| e.to_string())?;

        tx.execute(
            "UPDATE sheets SET
                tiles_done = (SELECT COUNT(*) FROM tiles WHERE sheet_id = ?1 AND state = 'done'),
                state = CASE
                    WHEN (SELECT COUNT(*) FROM tiles WHERE sheet_id = ?1 AND state = 'done') >= tiles_total THEN 'done'
                    ELSE 'partial'
                END,
                updated_at = strftime('%s','now')
             WHERE sheet_id = ?1",
            params![sheet_id],
        )
        .map_err(|e| e.to_string())?;

        tx.commit().map_err(|e| e.to_string())
    }

    /// Safe FTS5 prefix search across text, normalized_text, and variant_key.
    pub fn search_fts(&self, query: &str, limit: usize) -> Result<Vec<OcrHit>, String> {
        self.search_fts_in_sheet(query, None, limit)
    }

    /// Safe FTS5 prefix search optionally scoped to one sheet_id before LIMIT,
    /// with a parameterized LIKE fallback when FTS5 yields no rows.
    pub fn search_fts_in_sheet(
        &self,
        query: &str,
        sheet_id: Option<&str>,
        limit: usize,
    ) -> Result<Vec<OcrHit>, String> {
        let raw_tokens: Vec<String> = query
            .split(|c: char| !c.is_alphanumeric())
            .filter(|t| !t.is_empty())
            .take(6)
            .map(|t| t.to_lowercase())
            .collect();
        if raw_tokens.is_empty() {
            return Ok(Vec::new());
        }
        let fts_q = raw_tokens
            .iter()
            .map(|t| format!("{t}*"))
            .collect::<Vec<_>>()
            .join(" ");
        let map_row = |r: &rusqlite::Row<'_>| -> rusqlite::Result<OcrHit> {
            Ok(OcrHit {
                id: r.get(0)?,
                sheet_id: r.get(1)?,
                tile_no: r.get(2)?,
                text: r.get(3)?,
                normalized_text: r.get(4)?,
                bbox_px: [r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?],
                lat: r.get(9)?,
                lon: r.get(10)?,
                confidence: r.get(11)?,
                engine_version: r.get(12)?,
                kind: r.get(13)?,
                full_w: r.get::<_, Option<u32>>(14)?.unwrap_or(0),
                full_h: r.get::<_, Option<u32>>(15)?.unwrap_or(0),
            })
        };

        let mut out = Vec::new();
        if let Some(sid) = sheet_id.filter(|s| !s.is_empty()) {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT l.id, l.sheet_id, l.tile_no, l.text, l.normalized_text,
                            l.x0, l.y0, l.x1, l.y1, l.lat, l.lon, l.confidence, l.engine_version, l.kind,
                            s.full_w, s.full_h
                     FROM lines_fts f
                     JOIN lines l ON l.id = f.rowid
                     LEFT JOIN sheets s ON s.sheet_id = l.sheet_id
                     WHERE lines_fts MATCH ?1 AND l.sheet_id = ?2
                     ORDER BY bm25(lines_fts), l.confidence DESC
                     LIMIT ?3",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![fts_q, sid, limit as i64], map_row)
                .map_err(|e| e.to_string())?;
            for row in rows {
                out.push(row.map_err(|e| e.to_string())?);
            }
        } else {
            let mut stmt = self
                .conn
                .prepare(
                    "SELECT l.id, l.sheet_id, l.tile_no, l.text, l.normalized_text,
                            l.x0, l.y0, l.x1, l.y1, l.lat, l.lon, l.confidence, l.engine_version, l.kind,
                            s.full_w, s.full_h
                     FROM lines_fts f
                     JOIN lines l ON l.id = f.rowid
                     LEFT JOIN sheets s ON s.sheet_id = l.sheet_id
                     WHERE lines_fts MATCH ?1
                     ORDER BY bm25(lines_fts), l.confidence DESC
                     LIMIT ?2",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![fts_q, limit as i64], map_row)
                .map_err(|e| e.to_string())?;
            for row in rows {
                out.push(row.map_err(|e| e.to_string())?);
            }
        }

        // Substring fallback (e.g. partial word in the middle of a hyphenated/split map label).
        if out.is_empty() {
            let pat = format!("%{}%", raw_tokens.join("%"));
            if let Some(sid) = sheet_id.filter(|s| !s.is_empty()) {
                let mut stmt = self
                    .conn
                    .prepare(
                        "SELECT l.id, l.sheet_id, l.tile_no, l.text, l.normalized_text,
                                l.x0, l.y0, l.x1, l.y1, l.lat, l.lon, l.confidence, l.engine_version, l.kind,
                                s.full_w, s.full_h
                         FROM lines l
                         LEFT JOIN sheets s ON s.sheet_id = l.sheet_id
                         WHERE l.sheet_id = ?1 AND (l.normalized_text LIKE ?2 OR l.variant_key LIKE ?2 OR l.text LIKE ?2)
                         ORDER BY l.confidence DESC
                         LIMIT ?3",
                    )
                    .map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map(params![sid, pat, limit as i64], map_row)
                    .map_err(|e| e.to_string())?;
                for row in rows {
                    out.push(row.map_err(|e| e.to_string())?);
                }
            } else {
                let mut stmt = self
                    .conn
                    .prepare(
                        "SELECT l.id, l.sheet_id, l.tile_no, l.text, l.normalized_text,
                                l.x0, l.y0, l.x1, l.y1, l.lat, l.lon, l.confidence, l.engine_version, l.kind,
                                s.full_w, s.full_h
                         FROM lines l
                         LEFT JOIN sheets s ON s.sheet_id = l.sheet_id
                         WHERE l.normalized_text LIKE ?1 OR l.variant_key LIKE ?1 OR l.text LIKE ?1
                         ORDER BY l.confidence DESC
                         LIMIT ?2",
                    )
                    .map_err(|e| e.to_string())?;
                let rows = stmt
                    .query_map(params![pat, limit as i64], map_row)
                    .map_err(|e| e.to_string())?;
                for row in rows {
                    out.push(row.map_err(|e| e.to_string())?);
                }
            }
        }
        Ok(out)
    }

    pub fn sheet_lines(&self, sheet_id: &str) -> Result<Vec<OcrLineInput>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT tile_no, text, normalized_text, variant_key, phonetic_key,
                        x0, y0, x1, y1, angle, lat, lon, confidence, engine_version, kind
                 FROM lines WHERE sheet_id = ?1 ORDER BY tile_no, id",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![sheet_id], |r| {
                Ok(OcrLineInput {
                    tile_no: r.get(0)?,
                    text: r.get(1)?,
                    normalized_text: r.get(2)?,
                    variant_key: r.get(3)?,
                    phonetic_key: r.get(4)?,
                    bbox_px: [r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?],
                    angle: r.get(9)?,
                    lat: r.get(10)?,
                    lon: r.get(11)?,
                    confidence: r.get(12)?,
                    engine_version: r.get(13)?,
                    kind: r.get(14)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r.map_err(|e| e.to_string())?);
        }
        Ok(out)
    }

    /// Export selected sheets into a portable .rimocr zip bundle (Section 6.8).
    pub fn export_bundle(&self, sheet_ids: &[&str], app_version: &str, platform: &str) -> Result<Vec<u8>, String> {
        let mut buf = Cursor::new(Vec::new());
        let mut zip = ZipWriter::new(&mut buf);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

        let mut manifest_sheets = Vec::new();
        for sid in sheet_ids {
            let meta: SheetMeta = self
                .conn
                .query_row(
                    "SELECT sheet_id, scan_sha256, full_w, full_h, engine_version, state, tiles_total, tiles_done, placement_tag
                     FROM sheets WHERE sheet_id = ?1",
                    params![sid],
                    |r| {
                        Ok(SheetMeta {
                            sheet_id: r.get(0)?,
                            scan_sha256: r.get(1)?,
                            full_w: r.get(2)?,
                            full_h: r.get(3)?,
                            engine_version: r.get(4)?,
                            state: r.get(5)?,
                            tiles_total: r.get(6)?,
                            tiles_done: r.get(7)?,
                            placement_tag: r.get(8)?,
                        })
                    },
                )
                .map_err(|e| format!("sheet {sid} not found: {e}"))?;

            let lines = self.sheet_lines(sid)?;
            let mut jsonl = String::new();
            for ln in &lines {
                jsonl.push_str(&serde_json::to_string(ln).map_err(|e| e.to_string())?);
                jsonl.push('\n');
            }
            let data_bytes = jsonl.as_bytes();
            let file_hash = sha256_hex(data_bytes);
            let data_file = format!("sheets/{}.jsonl", &sha256_hex(sid.as_bytes())[..16]);

            zip.start_file(&data_file, opts).map_err(|e| e.to_string())?;
            zip.write_all(data_bytes).map_err(|e| e.to_string())?;

            manifest_sheets.push(BundleSheetManifest {
                sheet_id: meta.sheet_id,
                scan_sha256: meta.scan_sha256,
                full_w: meta.full_w,
                full_h: meta.full_h,
                engine_version: meta.engine_version,
                state: meta.state,
                tiles_total: meta.tiles_total,
                tiles_done: meta.tiles_done,
                line_count: lines.len(),
                data_file,
                data_sha256: file_hash,
            });
        }

        let manifest = BundleManifest {
            format: BUNDLE_FORMAT.to_string(),
            format_version: BUNDLE_FORMAT_VERSION,
            app_version: app_version.to_string(),
            created_at: 0,
            created_on: platform.to_string(),
            sheets: manifest_sheets,
        };
        let manifest_bytes = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
        zip.start_file("manifest.json", opts).map_err(|e| e.to_string())?;
        zip.write_all(&manifest_bytes).map_err(|e| e.to_string())?;
        zip.finish().map_err(|e| e.to_string())?;
        Ok(buf.into_inner())
    }

    /// Strictly validate and import an untrusted .rimocr bundle (Section 6.8).
    /// Always ignores imported lat/lon so coordinates are recomputed from bbox_px on this device.
    pub fn validate_and_import_bundle(
        &mut self,
        zip_bytes: &[u8],
        catalog_ids: &HashSet<String>,
        local_scans: &HashMap<String, (String, u32, u32)>, // sheet_id -> (scan_sha256, full_w, full_h)
        known_engines: &HashSet<String>,
    ) -> Result<ImportReport, String> {
        let mut archive = ZipArchive::new(Cursor::new(zip_bytes))
            .map_err(|e| format!("invalid .rimocr zip: {e}"))?;

        if archive.len() > MAX_BUNDLE_ENTRIES {
            return Err("bundle has too many zip entries".into());
        }

        let mut total_uncompressed: u64 = 0;
        let mut entries: HashMap<String, Vec<u8>> = HashMap::new();
        for i in 0..archive.len() {
            let f = archive.by_index(i).map_err(|e| e.to_string())?;
            let name = f.name().map_err(|e| e.to_string())?.to_string();
            if !is_safe_zip_entry(&name) {
                return Err(format!("unsafe or unexpected zip entry: {name}"));
            }
            let declared = f.size();
            total_uncompressed = total_uncompressed.saturating_add(declared);
            if total_uncompressed > MAX_BUNDLE_UNCOMPRESSED_BYTES {
                return Err("bundle exceeds uncompressed size limit".into());
            }
            let mut data = Vec::new();
            f.take(MAX_BUNDLE_UNCOMPRESSED_BYTES + 1)
                .read_to_end(&mut data)
                .map_err(|e| e.to_string())?;
            if data.len() as u64 > MAX_BUNDLE_UNCOMPRESSED_BYTES {
                return Err("bundle entry exceeded size limit".into());
            }
            entries.insert(name, data);
        }

        let manifest_bytes = entries
            .get("manifest.json")
            .ok_or_else(|| "bundle missing manifest.json".to_string())?;
        let manifest: BundleManifest = serde_json::from_slice(manifest_bytes)
            .map_err(|e| format!("invalid manifest.json: {e}"))?;

        if manifest.format != BUNDLE_FORMAT || manifest.format_version != BUNDLE_FORMAT_VERSION {
            return Err(format!(
                "unsupported bundle format/version: {} v{}",
                manifest.format, manifest.format_version
            ));
        }

        let mut report = ImportReport::default();

        for sm in &manifest.sheets {
            if !catalog_ids.contains(&sm.sheet_id) {
                report.skipped_unknown_sheet.push(sm.sheet_id.clone());
                continue;
            }
            if !known_engines.contains(&sm.engine_version) {
                report.refused_unknown_engine.push(sm.sheet_id.clone());
                continue;
            }
            let needs_scan = match local_scans.get(&sm.sheet_id) {
                Some((sha, w, h)) => {
                    if *sha != sm.scan_sha256 || *w != sm.full_w || *h != sm.full_h {
                        report.refused_scan_mismatch.push(sm.sheet_id.clone());
                        continue;
                    }
                    false
                }
                None => true,
            };

            let data = entries
                .get(&sm.data_file)
                .ok_or_else(|| format!("missing data file {}", sm.data_file))?;
            if sha256_hex(data) != sm.data_sha256 {
                return Err(format!("SHA-256 mismatch for {}", sm.data_file));
            }

            let text = std::str::from_utf8(data).map_err(|_| "sheet data is not UTF-8".to_string())?;
            let mut parsed_lines = Vec::new();
            for raw in text.lines() {
                if raw.trim().is_empty() {
                    continue;
                }
                let mut ln: OcrLineInput = serde_json::from_str(raw)
                    .map_err(|e| format!("bad line JSON in {}: {e}", sm.data_file))?;
                if ln.text.len() > MAX_LINE_TEXT_LEN
                    || !ln.confidence.is_finite()
                    || !(0.0..=1.0).contains(&ln.confidence)
                {
                    return Err("line failed text length or confidence validation".into());
                }
                let [x0, y0, x1, y1] = ln.bbox_px;
                let fw = sm.full_w as f64;
                let fh = sm.full_h as f64;
                if ![x0, y0, x1, y1].iter().all(|v| v.is_finite())
                    || x0 < 0.0 || y0 < 0.0 || x1 > fw || y1 > fh || x1 < x0 || y1 < y0
                {
                    return Err("line bbox_px outside sheet bounds".into());
                }
                // SECURITY: Never trust imported lat/lon; recompute locally from bbox_px!
                ln.lat = None;
                ln.lon = None;
                parsed_lines.push(ln);
            }
            if parsed_lines.len() != sm.line_count {
                return Err("line count does not match manifest".into());
            }

            let meta = SheetMeta {
                sheet_id: sm.sheet_id.clone(),
                scan_sha256: sm.scan_sha256.clone(),
                full_w: sm.full_w,
                full_h: sm.full_h,
                engine_version: sm.engine_version.clone(),
                state: if needs_scan { "needs_scan".into() } else { sm.state.clone() },
                tiles_total: sm.tiles_total,
                tiles_done: sm.tiles_done,
                placement_tag: String::new(),
            };
            self.upsert_sheet(&meta, &[])?;
            let tx = self.conn.transaction().map_err(|e| e.to_string())?;
            tx.execute("DELETE FROM lines WHERE sheet_id = ?1", params![sm.sheet_id])
                .map_err(|e| e.to_string())?;
            for ln in &parsed_lines {
                tx.execute(
                    "INSERT INTO lines(sheet_id, tile_no, text, normalized_text, variant_key, phonetic_key, x0, y0, x1, y1, angle, lat, lon, confidence, engine_version, kind)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, NULL, NULL, ?12, ?13, ?14)",
                    params![
                        sm.sheet_id,
                        ln.tile_no,
                        ln.text,
                        ln.normalized_text,
                        ln.variant_key,
                        ln.phonetic_key,
                        ln.bbox_px[0],
                        ln.bbox_px[1],
                        ln.bbox_px[2],
                        ln.bbox_px[3],
                        ln.angle,
                        ln.confidence,
                        ln.engine_version,
                        ln.kind,
                    ],
                )
                .map_err(|e| e.to_string())?;
            }
            tx.commit().map_err(|e| e.to_string())?;

            if needs_scan {
                report.imported_needs_scan.push(sm.sheet_id.clone());
            } else {
                report.imported.push(sm.sheet_id.clone());
            }
        }

        Ok(report)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_line(text: &str, lat: Option<f64>, lon: Option<f64>) -> OcrLineInput {
        OcrLineInput {
            text: text.into(),
            normalized_text: text.to_lowercase(),
            variant_key: text.to_lowercase().replace(' ', ""),
            phonetic_key: text.to_lowercase().replace("ee", "i"),
            bbox_px: [120.0, 240.0, 320.0, 275.0],
            angle: 0.0,
            confidence: 0.94,
            engine_version: "ppocr-v5-mobile-1".into(),
            kind: "map".into(),
            tile_no: 0,
            lat,
            lon,
        }
    }

    #[test]
    fn tiled_grid_covers_full_scan_with_overlap() {
        let tiles = plan_tile_grid(4924, 6777, 1536, 200);
        assert_eq!(tiles.len(), 20);
        assert_eq!(tiles[0].x, 0);
        assert_eq!(tiles[0].y, 0);
        assert_eq!(tiles[1].x, 1336);
        let max_x = tiles.iter().map(|t| t.x + t.w).max().unwrap();
        let max_y = tiles.iter().map(|t| t.y + t.h).max().unwrap();
        assert_eq!(max_x, 4924);
        assert_eq!(max_y, 6777);
    }

    #[test]
    fn sqlite_fts5_incremental_tile_commit_and_search() {
        let mut idx = OcrIndex::open_in_memory().unwrap();
        let tiles = plan_tile_grid(2000, 2000, 1536, 200);
        let meta = SheetMeta {
            sheet_id: "soi-1:78A8".into(),
            scan_sha256: "abc123".into(),
            full_w: 2000,
            full_h: 2000,
            engine_version: "ppocr-v5-mobile-1".into(),
            state: "queued".into(),
            tiles_total: tiles.len() as u32,
            tiles_done: 0,
            placement_tag: "p1".into(),
        };
        idx.upsert_sheet(&meta, &tiles).unwrap();
        idx.commit_tile(
            "soi-1:78A8",
            0,
            &[
                sample_line("Geilekhola", Some(27.01), Some(88.43)),
                sample_line("Teesta Bazaar", Some(27.058), Some(88.427)),
            ],
        )
        .unwrap();

        let hits = idx.search_fts("Geile", 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].text, "Geilekhola");
        assert_eq!(hits[0].bbox_px, [120.0, 240.0, 320.0, 275.0]);
    }

    #[test]
    fn rimocr_bundle_roundtrip_ignores_imported_coords_and_validates() {
        let mut src = OcrIndex::open_in_memory().unwrap();
        let meta = SheetMeta {
            sheet_id: "soi-1:78B6".into(),
            scan_sha256: "deadbeef".into(),
            full_w: 4924,
            full_h: 6777,
            engine_version: "ppocr-v5-mobile-1".into(),
            state: "done".into(),
            tiles_total: 1,
            tiles_done: 1,
            placement_tag: "p1".into(),
        };
        src.upsert_sheet(&meta, &[TileSpec { tile_no: 0, x: 0, y: 0, w: 4924, h: 6777 }]).unwrap();
        // Source device cached forged/stale lat/lon
        src.commit_tile("soi-1:78B6", 0, &[sample_line("Siliguri Road", Some(99.0), Some(99.0))]).unwrap();

        let bundle = src.export_bundle(&["soi-1:78B6"], "2.0.0-beta.1", "linux").unwrap();

        let mut dst = OcrIndex::open_in_memory().unwrap();
        let catalog: HashSet<String> = ["soi-1:78B6".to_string()].into_iter().collect();
        let mut local_scans = HashMap::new();
        local_scans.insert("soi-1:78B6".to_string(), ("deadbeef".to_string(), 4924, 6777));
        let engines: HashSet<String> = ["ppocr-v5-mobile-1".to_string()].into_iter().collect();

        let rep = dst.validate_and_import_bundle(&bundle, &catalog, &local_scans, &engines).unwrap();
        assert_eq!(rep.imported, vec!["soi-1:78B6"]);

        let hits = dst.search_fts("Siliguri", 5).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].lat, None, "imported lat must be ignored");
        assert_eq!(hits[0].lon, None, "imported lon must be ignored");

        // Mismatched scan_sha256 is refused
        let mut bad_scans = HashMap::new();
        bad_scans.insert("soi-1:78B6".to_string(), ("wronghash".to_string(), 4924, 6777));
        let rep2 = dst.validate_and_import_bundle(&bundle, &catalog, &bad_scans, &engines).unwrap();
        assert_eq!(rep2.refused_scan_mismatch, vec!["soi-1:78B6"]);
    }

    #[test]
    fn rimocr_rejects_zip_path_traversal() {
        let mut buf = Cursor::new(Vec::new());
        {
            let mut z = ZipWriter::new(&mut buf);
            let opts = SimpleFileOptions::default();
            z.start_file("../evil.txt", opts).unwrap();
            z.write_all(b"boom").unwrap();
            z.finish().unwrap();
        }
        let mut dst = OcrIndex::open_in_memory().unwrap();
        let err = dst
            .validate_and_import_bundle(&buf.into_inner(), &HashSet::new(), &HashMap::new(), &HashSet::new())
            .unwrap_err();
        assert!(err.contains("unsafe or unexpected zip entry"), "got: {err}");
    }
}
