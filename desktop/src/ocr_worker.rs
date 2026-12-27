//! Crash-safe Desktop OCR worker supervisor (2.0.0-beta, MIT).
//! Runs OCR in an isolated child process over stdin/stdout JSON-lines (no network socket),
//! reading full-res scans tile-by-tile (1536 px, 200 px overlap) with atomic per-tile SQLite+FTS5
//! commits, 60 s per-tile timeout, crash-loop guard (stops sheet after 3 crashes), pause/cancel,
//! area scan queue (no hard cap, warns above 20 sheets, Wi-Fi-only default), and .rimocr export/import.
//! Zero unsafe code.

use crate::ocr_index::{self, ImportReport, OcrHit, OcrIndex, OcrLineInput, SheetMeta, TileSpec};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};

pub const TILE_SIZE_PX: u32 = 1536;
pub const TILE_OVERLAP_PX: u32 = 200;
pub const TILE_TIMEOUT_SECS: u64 = 60;
pub const MAX_SHEET_CRASHES: u32 = 3;
pub const AREA_WARN_THRESHOLD: usize = 20;
pub const MAX_WORKER_RAM_MB: u32 = 512;
pub const ENGINE_VERSION: &str = "ppocrv5-onnx-1";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkerRequest {
    pub op: String, // "ping" | "tile" | "cancel"
    #[serde(skip_serializing_if = "Option::is_none")]
    pub scan_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tile: Option<TileSpec>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_ram_mb: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkerResponse {
    pub ok: bool,
    #[serde(default)]
    pub lines: Vec<OcrLineInput>,
    #[serde(default)]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OcrStatus {
    pub running: bool,
    pub active_sheet_id: Option<String>,
    pub tiles_done: u32,
    pub tiles_total: u32,
    pub queued_sheets: usize,
    pub crashes: u32,
    pub worker_installed: bool,
    pub model_installed: bool,
    pub wifi_only_default: bool,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AreaScanPlan {
    pub sheet_ids: Vec<String>,
    pub count: usize,
    pub warn_over_limit: bool,
    pub warn_threshold: usize,
    pub wifi_only_default: bool,
}

#[derive(Debug, Default)]
struct ActiveState {
    running: bool,
    active_sheet_id: Option<String>,
    tiles_done: u32,
    tiles_total: u32,
    queued_sheets: usize,
    crashes: u32,
    last_error: Option<String>,
}

pub struct OcrSupervisor {
    root: PathBuf,
    cancel: Arc<AtomicBool>,
    state: Mutex<ActiveState>,
}

impl OcrSupervisor {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            cancel: Arc::new(AtomicBool::new(false)),
            state: Mutex::new(ActiveState::default()),
        }
    }

    pub fn db_path(&self) -> PathBuf {
        self.root.join("ocr").join("index.db")
    }

    pub fn worker_binary(&self) -> PathBuf {
        let bin = if cfg!(windows) {
            "rim-ocr-worker.exe"
        } else {
            "rim-ocr-worker"
        };
        self.root.join("models").join("bin").join(bin)
    }

    pub fn worker_runtime(&self) -> PathBuf {
        crate::ocr_engine::runtime_lib_path(&self.root.join("models"))
    }

    pub fn worker_installed(&self) -> bool {
        self.worker_runtime().is_file() || self.worker_binary().is_file()
    }

    /// models/ocr-ppocrv5/ holding ch_PP-OCRv5_det_mobile.onnx, en_PP-OCRv5_rec_mobile.onnx, ppocrv5_en_dict.txt
    #[allow(dead_code)]
    pub fn model_pack_path(&self) -> PathBuf {
        crate::models::ocr_pack_dir(&self.root)
    }

    pub fn model_pack_installed(&self) -> bool {
        crate::models::ocr_pack_installed(&self.root)
    }

    pub fn open_db(&self) -> Result<OcrIndex, String> {
        if let Some(p) = self.db_path().parent() {
            std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        OcrIndex::open(&self.db_path())
    }

    pub fn status(&self) -> OcrStatus {
        let st = self
            .state
            .lock()
            .map(|g| ActiveState {
                running: g.running,
                active_sheet_id: g.active_sheet_id.clone(),
                tiles_done: g.tiles_done,
                tiles_total: g.tiles_total,
                queued_sheets: g.queued_sheets,
                crashes: g.crashes,
                last_error: g.last_error.clone(),
            })
            .unwrap_or_default();
        OcrStatus {
            running: st.running,
            active_sheet_id: st.active_sheet_id,
            tiles_done: st.tiles_done,
            tiles_total: st.tiles_total,
            queued_sheets: st.queued_sheets,
            crashes: st.crashes,
            worker_installed: self.worker_installed(),
            model_installed: self.model_pack_installed(),
            wifi_only_default: true,
            last_error: st.last_error,
        }
    }

    pub fn cancel(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        if let Ok(mut g) = self.state.lock() {
            g.running = false;
            g.queued_sheets = 0;
        }
    }

    pub fn plan_area_scan(&self, sheet_ids: Vec<String>) -> AreaScanPlan {
        let count = sheet_ids.len();
        AreaScanPlan {
            sheet_ids,
            count,
            warn_over_limit: count > AREA_WARN_THRESHOLD,
            warn_threshold: AREA_WARN_THRESHOLD,
            wifi_only_default: true,
        }
    }

    pub fn search(&self, query: &str, sheet_id: Option<&str>, limit: usize) -> Result<Vec<OcrHit>, String> {
        let idx = self.open_db()?;
        let mut hits = idx.search_fts(query, limit.clamp(1, 200))?;
        if let Some(sid) = sheet_id {
            hits.retain(|h| h.sheet_id == sid);
        }
        Ok(hits)
    }

    pub fn export_bundle(&self, sheet_ids: &[String], out_path: &Path) -> Result<usize, String> {
        let idx = self.open_db()?;
        let refs: Vec<&str> = sheet_ids.iter().map(|s| s.as_str()).collect();
        let bytes = idx.export_bundle(
            &refs,
            env!("CARGO_PKG_VERSION"),
            if cfg!(windows) { "windows" } else { "linux" },
        )?;
        if let Some(p) = out_path.parent() {
            std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
        }
        std::fs::write(out_path, &bytes).map_err(|e| e.to_string())?;
        Ok(bytes.len())
    }

    pub fn import_bundle(
        &self,
        bundle_path: &Path,
        catalog_ids: &HashSet<String>,
        local_scans: &HashMap<String, (String, u32, u32)>,
    ) -> Result<ImportReport, String> {
        let mut idx = self.open_db()?;
        let bytes = std::fs::read(bundle_path).map_err(|e| e.to_string())?;
        let mut engines = HashSet::new();
        engines.insert(ENGINE_VERSION.to_string());
        engines.insert("ppocrv5-latin-1".to_string());
        idx.validate_and_import_bundle(&bytes, catalog_ids, local_scans, &engines)
    }

    /// Scans one saved sheet tile-by-tile using the isolated worker process.
    /// Commits every tile atomically to SQLite + FTS5; stops cleanly on cancel or after 3 crashes.
    pub async fn scan_sheet(
        &self,
        sheet_id: &str,
        scan_path: &Path,
        full_w: u32,
        full_h: u32,
    ) -> Result<OcrStatus, String> {
        if !scan_path.is_file() {
            return Err("saved scan file not found on disk".into());
        }
        let external_bin = self.worker_binary();
        let use_external = external_bin.is_file();
        if !use_external && !self.worker_runtime().is_file() {
            return Err("OCR runtime sidecar is not downloaded yet. Download it in Settings.".into());
        }
        let models_dir = self.root.join("models");
        let spawn_bin = if use_external {
            external_bin
        } else {
            std::env::current_exe().map_err(|e| format!("cannot locate app binary: {e}"))?
        };
        let tiles = ocr_index::plan_tile_grid(full_w, full_h, TILE_SIZE_PX, TILE_OVERLAP_PX);
        let scan_sha = file_sha256_sync(scan_path)?;

        self.cancel.store(false, Ordering::SeqCst);
        {
            let mut g = self.state.lock().map_err(|_| "lock poisoned")?;
            g.running = true;
            g.active_sheet_id = Some(sheet_id.to_string());
            g.tiles_done = 0;
            g.tiles_total = tiles.len() as u32;
            g.crashes = 0;
            g.last_error = None;
        }

        let mut idx = self.open_db()?;
        idx.upsert_sheet(
            &SheetMeta {
                sheet_id: sheet_id.to_string(),
                scan_sha256: scan_sha,
                full_w,
                full_h,
                engine_version: ENGINE_VERSION.into(),
                state: "running".into(),
                tiles_total: tiles.len() as u32,
                tiles_done: 0,
                placement_tag: "auto".into(),
            },
            &tiles,
        )?;

        let mut crashes: u32 = 0;
        let mut child: Option<Child> = None;

        for tile in &tiles {
            if self.cancel.load(Ordering::SeqCst) {
                if let Some(mut c) = child.take() {
                    let _ = c.start_kill();
                }
                break;
            }

            let req = WorkerRequest {
                op: "tile".into(),
                scan_path: Some(scan_path.to_string_lossy().into_owned()),
                tile: Some(tile.clone()),
                max_ram_mb: Some(MAX_WORKER_RAM_MB),
            };

            let resp = run_worker_tile(&spawn_bin, use_external, &models_dir, &mut child, &req, Duration::from_secs(TILE_TIMEOUT_SECS)).await;
            match resp {
                Ok(r) if r.ok => {
                    idx.commit_tile(sheet_id, tile.tile_no, &r.lines)?;
                    if let Ok(mut g) = self.state.lock() {
                        g.tiles_done += 1;
                    }
                }
                Ok(r) => {
                    crashes += 1;
                    if let Ok(mut g) = self.state.lock() {
                        g.crashes = crashes;
                        g.last_error = r.error.clone();
                    }
                    if crashes >= MAX_SHEET_CRASHES {
                        break;
                    }
                }
                Err(e) => {
                    crashes += 1;
                    if let Some(mut c) = child.take() {
                        let _ = c.start_kill();
                    }
                    if let Ok(mut g) = self.state.lock() {
                        g.crashes = crashes;
                        g.last_error = Some(e);
                    }
                    if crashes >= MAX_SHEET_CRASHES {
                        break;
                    }
                }
            }
        }

        if let Some(mut c) = child.take() {
            let _ = c.start_kill();
        }
        if let Ok(mut g) = self.state.lock() {
            g.running = false;
        }
        Ok(self.status())
    }
}

async fn run_worker_tile(
    bin: &Path,
    use_external: bool,
    models_dir: &Path,
    child_slot: &mut Option<Child>,
    req: &WorkerRequest,
    timeout: Duration,
) -> Result<WorkerResponse, String> {
    if child_slot.is_none() {
        let mut cmd = Command::new(bin);
        if !use_external {
            cmd.env("RIM_OCR_WORKER_MODELS_DIR", models_dir);
        }
        #[cfg(unix)]
        {
            let bin_dir = models_dir.join("bin");
            let mut ld = bin_dir.as_os_str().to_os_string();
            if let Some(prev) = std::env::var_os("LD_LIBRARY_PATH") {
                if !prev.is_empty() {
                    ld.push(":");
                    ld.push(prev);
                }
            }
            cmd.env("LD_LIBRARY_PATH", ld);
        }
        let c = cmd
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true)
            .spawn()
            .map_err(|e| format!("failed to spawn OCR worker: {e}"))?;
        *child_slot = Some(c);
    }
    let child = child_slot.as_mut().unwrap();
    let stdin = child.stdin.as_mut().ok_or("worker stdin unavailable")?;
    let stdout = child.stdout.as_mut().ok_or("worker stdout unavailable")?;

    let mut payload = serde_json::to_string(req).map_err(|e| e.to_string())?;
    payload.push('\n');

    tokio::time::timeout(timeout, async {
        stdin.write_all(payload.as_bytes()).await.map_err(|e| e.to_string())?;
        stdin.flush().await.map_err(|e| e.to_string())?;
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        let n = reader.read_line(&mut line).await.map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("worker exited unexpectedly".into());
        }
        serde_json::from_str::<WorkerResponse>(&line).map_err(|e| format!("bad worker json: {e}"))
    })
    .await
    .map_err(|_| "tile OCR timed out (60 s)".to_string())?
}

fn file_sha256_sync(path: &Path) -> Result<String, String> {
    let mut f = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 32 * 1024];
    loop {
        let n = std::io::Read::read(&mut f, &mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn area_scan_plan_warns_above_20_sheets_and_defaults_wifi_only() {
        let dir = std::env::temp_dir().join(format!("rim-ocr-plan-{}", std::process::id()));
        let sup = OcrSupervisor::new(dir);
        let p20 = sup.plan_area_scan((0..20).map(|i| format!("s{i}")).collect());
        assert!(!p20.warn_over_limit);
        assert!(p20.wifi_only_default);
        let p21 = sup.plan_area_scan((0..21).map(|i| format!("s{i}")).collect());
        assert!(p21.warn_over_limit);
        assert_eq!(p21.warn_threshold, 20);
    }

    #[test]
    fn worker_index_search_and_bundle_roundtrip() {
        let dir = std::env::temp_dir().join(format!("rim-ocr-search-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let sup = OcrSupervisor::new(dir.clone());
        let mut idx = sup.open_db().unwrap();
        let tile = TileSpec { tile_no: 0, x: 0, y: 0, w: 1536, h: 1536 };
        idx.upsert_sheet(
            &SheetMeta {
                sheet_id: "soi-78a8-1934".into(),
                scan_sha256: "abc123".into(),
                full_w: 4000,
                full_h: 4000,
                engine_version: ENGINE_VERSION.into(),
                state: "done".into(),
                tiles_total: 1,
                tiles_done: 1,
                placement_tag: "auto".into(),
            },
            &[tile],
        )
        .unwrap();
        idx.commit_tile(
            "soi-78a8-1934",
            0,
            &[OcrLineInput {
                text: "GEILEKHOLA".into(),
                normalized_text: "geilekhola".into(),
                variant_key: "geilekhola".into(),
                phonetic_key: "glkl".into(),
                bbox_px: [500.0, 600.0, 640.0, 628.0],
                angle: 0.0,
                confidence: 0.94,
                engine_version: ENGINE_VERSION.into(),
                kind: "map".into(),
                tile_no: 0,
                lat: None,
                lon: None,
            }],
        )
        .unwrap();
        drop(idx);

        let hits = sup.search("geilekhola", None, 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].sheet_id, "soi-78a8-1934");

        let bundle = dir.join("export.rimocr");
        let sz = sup.export_bundle(&["soi-78a8-1934".into()], &bundle).unwrap();
        assert!(sz > 0);
        let mut cat = HashSet::new();
        cat.insert("soi-78a8-1934".into());
        let mut scans = HashMap::new();
        scans.insert("soi-78a8-1934".into(), ("abc123".into(), 4000, 4000));
        let report = sup.import_bundle(&bundle, &cat, &scans).unwrap();
        assert_eq!(report.imported.len(), 1);
        assert_eq!(report.imported[0], "soi-78a8-1934");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
