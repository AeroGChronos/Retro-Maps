//! Isolated PP-OCRv5 single-crop recognition supervisor (MIT).
//! Runs ONNX Runtime in a short-lived child process (--ocr-worker via RIM_OCR_WORKER_MODELS_DIR)
//! strictly over stdin/stdout JSON-lines on one cropped spot or area. Never scans a whole sheet.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

pub const ENGINE_VERSION: &str = "ppocr-v5-onnx";
static CROP_SEQ: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CropLine {
    pub text: String,
    pub confidence: f64,
    pub bbox_px: [f64; 4],
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkerRequest {
    pub op: String, // "ping" | "crop" | "cancel"
    pub scan_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WorkerResponse {
    pub ok: bool,
    pub lines: Vec<CropLine>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CropOcrResult {
    pub lines: Vec<CropLine>,
    pub engine: String,
}

pub struct OcrSupervisor {
    root: PathBuf,
}

impl OcrSupervisor {
    pub fn new(root: PathBuf) -> Self {
        Self { root }
    }

    pub fn models_dir(&self) -> PathBuf {
        self.root.join("models")
    }

    pub fn is_ready(&self) -> bool {
        crate::models::ocr_pack_installed(&self.root)
            && crate::ocr_engine::runtime_lib_path(&self.models_dir()).is_file()
    }

    /// Runs PP-OCRv5 in an isolated worker process on a single cropped JPEG image.
    pub async fn recognize_crop_jpeg(&self, jpeg_bytes: &[u8]) -> Result<CropOcrResult, String> {
        if jpeg_bytes.is_empty() || jpeg_bytes.len() > 8 * 1024 * 1024 {
            return Err("crop image size out of bounds".into());
        }
        if !crate::models::ocr_pack_installed(&self.root) {
            return Err("OCR pack not downloaded yet. Download the PaddleOCR PP-OCRv5 pack in About > Settings.".into());
        }
        let models_dir = self.models_dir();
        if !crate::ocr_engine::runtime_lib_path(&models_dir).is_file() {
            return Err("ONNX Runtime OCR engine not downloaded yet. Download it in About > Settings.".into());
        }
        let tmp_dir = self.root.join("tmp");
        tokio::fs::create_dir_all(&tmp_dir)
            .await
            .map_err(|e| format!("failed to prepare tmp dir: {e}"))?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0);
        let seq = CROP_SEQ.fetch_add(1, Ordering::Relaxed);
        let crop_path = tmp_dir.join(format!("crop_{now}_{seq}.jpg"));
        tokio::fs::write(&crop_path, jpeg_bytes)
            .await
            .map_err(|e| format!("failed to write crop file: {e}"))?;

        let crop_path_run = crop_path.clone();
        let res = tokio::task::spawn_blocking(move || run_crop_worker(&models_dir, &crop_path_run))
            .await
            .map_err(|e| format!("OCR worker join failed: {e}"))?;
        let _ = tokio::fs::remove_file(&crop_path).await;
        res
    }
}

fn run_crop_worker(models_dir: &Path, crop_path: &Path) -> Result<CropOcrResult, String> {
    let exe = std::env::current_exe().map_err(|e| format!("cannot locate current executable: {e}"))?;
    let mut cmd = Command::new(&exe);
    cmd.env("RIM_OCR_WORKER_MODELS_DIR", models_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| format!("failed to launch OCR worker: {e}"))?;
    let req = WorkerRequest {
        op: "crop".into(),
        scan_path: Some(crop_path.display().to_string()),
    };
    let line = serde_json::to_string(&req).map_err(|e| e.to_string())?;
    if let Some(mut stdin) = child.stdin.take() {
        let _ = writeln!(stdin, "{line}");
        let _ = writeln!(stdin, "{}", r#"{"op":"cancel","scan_path":null}"#);
    }
    let output = child
        .wait_with_output()
        .map_err(|e| format!("OCR worker failed: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let first = stdout
        .lines()
        .find(|l| !l.trim().is_empty())
        .ok_or_else(|| "OCR worker exited without returning a response".to_string())?;
    let resp: WorkerResponse = serde_json::from_str(first)
        .map_err(|e| format!("invalid OCR worker response: {e}"))?;
    if !resp.ok {
        return Err(resp.error.unwrap_or_else(|| "OCR recognition failed".into()));
    }
    Ok(CropOcrResult {
        lines: resp.lines,
        engine: ENGINE_VERSION.into(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worker_request_roundtrips() {
        let req = WorkerRequest {
            op: "crop".into(),
            scan_path: Some("/tmp/crop.jpg".into()),
        };
        let s = serde_json::to_string(&req).unwrap();
        let back: WorkerRequest = serde_json::from_str(&s).unwrap();
        assert_eq!(back.op, "crop");
        assert_eq!(back.scan_path.as_deref(), Some("/tmp/crop.jpg"));
    }
}
