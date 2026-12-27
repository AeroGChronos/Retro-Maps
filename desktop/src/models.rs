//! On-demand model & sidecar download manager (2.0.0-beta, MIT).
//! Allowlisted HTTPS downloads only, redirect re-validation, streaming progress,
//! pause/resume (.part + Range), HTTP 416 recovery, transient-error retry, cancellation,
//! strict SHA-256 verification against pinned upstream hashes, on-disk re-verification,
//! delete, and storage accounting. Zero unsafe code.

use crate::policy;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

/// One file inside a multi-file pack (e.g. the OCR pack: detector, recogniser, dictionary).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PackFile {
    pub url: String,
    pub filename: String,
    pub bytes: u64,
    /// Pinned lowercase hex SHA-256; verified strictly before the file is activated.
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelPack {
    pub id: String,
    pub kind: String, // "llm" | "ocr" | "sidecar"
    pub label: String,
    pub licence: String,
    pub tier: Option<String>, // "1.5b" | "3b"
    pub url: String,
    pub filename: String,
    pub approx_bytes: u64,
    /// Pinned lowercase hex SHA-256 when known; verified strictly if non-empty.
    pub sha256: String,
    pub warning: String,
    /// Extra files of a multi-file pack. Empty for single-file packs (url/filename above).
    /// When non-empty, `filename` is the pack directory under models/ and url/filename/sha256
    /// describe the first file.
    #[serde(default)]
    pub files: Vec<PackFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub id: String,
    pub pack: ModelPack,
    pub installed: bool,
    pub bytes_on_disk: u64,
    /// Installed bytes (0 when not installed).
    pub bytes: u64,
    /// Resumable bytes: .part files, plus already finalised files of an incomplete multi-file pack.
    pub partial_bytes: u64,
    pub verified_sha256: Option<String>,
    /// Stored SHA-256 if known, otherwise the pinned hash (may be empty for unpinned sidecars).
    pub sha256: String,
    /// True only when the installed files were compared against pinned SHA-256(s) and matched.
    pub verified: bool,
    pub verified_at: u64,
    pub downloading: bool,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelProgress {
    pub id: String,
    pub bytes: u64,
    pub total: u64,
    /// "connecting" | "downloading" | "verifying" | "verified" | "done" | "cancelled" | "error"
    pub phase: String,
    pub file_index: u32,
    pub file_count: u32,
    pub file_name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VerifyResult {
    pub id: String,
    pub ok: bool,
    pub sha256: String,
    pub bytes: u64,
    pub verified: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelInventory {
    pub packs: Vec<ModelStatus>,
    pub total_bytes: u64,
}

/// Persisted verification record for one pack (models/installed.json).
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct PackMeta {
    sha256: String,
    verified: bool,
    #[serde(default)]
    verified_at: u64,
    #[serde(default)]
    bytes: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct InstalledMeta {
    /// Legacy (pre-verification-metadata) map id -> sha256. Read for migration only.
    #[serde(default)]
    verified: HashMap<String, String>,
    #[serde(default)]
    packs: HashMap<String, PackMeta>,
}

/// Pinned revision of the Apache-2.0 RapidOCR mirror on Hugging Face.
const OCR_HF_BASE: &str =
    "https://huggingface.co/ml-resources/RapidOCR/resolve/9e3e86b140e395f7cc8fd546e809def4c7a45ff4/";

/// Pinned upstream Git LFS SHA-256 values (lfs.oid from the Hugging Face API
/// /api/models/Qwen/Qwen2.5-*-Instruct-GGUF/tree/main).
pub const LLM_15B_SHA256: &str = "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e";
/// Qwen3-4B-Instruct-2507 Q4_K_M (2.0.0-beta.2): lfs.oid from /api/models/unsloth/Qwen3-4B-Instruct-2507-GGUF (Apache-2.0).
/// Qwen publishes no GGUF repo for the 2507 instruct release; unsloth's is Apache-2.0 like the base model.
pub const LLM_3B_SHA256: &str = "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597";

/// Progress events are throttled to about this interval (phase changes are always sent).
const EMIT_INTERVAL: Duration = Duration::from_millis(200);
/// Automatic resume retries after a transient network error.
const MAX_TRANSIENT_RETRIES: u32 = 2;


/// Per-platform official MIT-licensed desktop sidecar spec: (url, filename, bytes, sha256).
fn sidecar_llama_spec() -> (&'static str, &'static str, u64, &'static str) {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        (
            "https://github.com/ggml-org/llama.cpp/releases/download/b13725/llama-b13725-bin-win-cpu-x64.zip",
            "llama-b13725-bin-win-cpu-x64.zip",
            27_792_245,
            "a7a18f8c795bfb5f80893c278eef71556d50c1b29a63efbdbcc8f43a2d9b5088",
        )
    }
    #[cfg(all(target_os = "windows", target_arch = "aarch64"))]
    {
        (
            "https://github.com/ggml-org/llama.cpp/releases/download/b13725/llama-b13725-bin-win-cpu-arm64.zip",
            "llama-b13725-bin-win-cpu-arm64.zip",
            15_611_408,
            "3bd5f47a574d46ae495a5414b13bbecd09b490164c8a46ae7f24cf7854db7dbc",
        )
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        (
            "https://github.com/ggml-org/llama.cpp/releases/download/b13725/llama-b13725-bin-ubuntu-arm64.tar.gz",
            "llama-b13725-bin-ubuntu-arm64.tar.gz",
            20_266_943,
            "45ad97885683e4e97ca7d7639776d3732d5e6e1b9312b5d0233b3aec501ba5e8",
        )
    }
    #[cfg(not(any(
        all(target_os = "windows", target_arch = "x86_64"),
        all(target_os = "windows", target_arch = "aarch64"),
        all(target_os = "linux", target_arch = "aarch64"),
    )))]
    {
        (
            "https://github.com/ggml-org/llama.cpp/releases/download/b13725/llama-b13725-bin-ubuntu-x64.tar.gz",
            "llama-b13725-bin-ubuntu-x64.tar.gz",
            24_832_087,
            "951bc946345dbd7a290e7eef5ef73bb9179bc305dbcb82f520fadd76ded4915d",
        )
    }
}

fn sidecar_ocr_spec() -> (&'static str, &'static str, u64, &'static str) {
    #[cfg(all(target_os = "windows", target_arch = "x86_64"))]
    {
        (
            "https://github.com/microsoft/onnxruntime/releases/download/v1.32.0/onnxruntime-win-x64-1.32.0.zip",
            "onnxruntime-win-x64-1.32.0.zip",
            96_945_131,
            "aaa1d04fcf86bd31e84b90bc0cbde80e632bd0720dcc5d8ba05c4fe45c09d127",
        )
    }
    #[cfg(all(target_os = "windows", target_arch = "aarch64"))]
    {
        (
            "https://github.com/microsoft/onnxruntime/releases/download/v1.32.0/onnxruntime-win-arm64-1.32.0.zip",
            "onnxruntime-win-arm64-1.32.0.zip",
            97_544_700,
            "5eacf4eb3bee0cc99e280ddef563c90c561de61b1e08809fe648922326e3ce50",
        )
    }
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    {
        (
            "https://github.com/microsoft/onnxruntime/releases/download/v1.32.0/onnxruntime-linux-aarch64-1.32.0.tgz",
            "onnxruntime-linux-aarch64-1.32.0.tgz",
            11_167_120,
            "81a46251dd90da4122f4b9ceb4433f836fbc79ee1eddffca7c09033af81a1939",
        )
    }
    #[cfg(not(any(
        all(target_os = "windows", target_arch = "x86_64"),
        all(target_os = "windows", target_arch = "aarch64"),
        all(target_os = "linux", target_arch = "aarch64"),
    )))]
    {
        (
            "https://github.com/microsoft/onnxruntime/releases/download/v1.32.0/onnxruntime-linux-x64-1.32.0.tgz",
            "onnxruntime-linux-x64-1.32.0.tgz",
            13_425_244,
            "bb169b7e374731730d2ae406fb39de7be4b315f413a9132efe896261c31bb503",
        )
    }
}

/// Canonical manifest of on-demand downloadable packs (Apache-2.0 LLMs + PaddleOCR PP-OCRv5 + sidecars).
pub fn manifest() -> Vec<ModelPack> {
    vec![
        ModelPack {
            id: "llm-1.5b".into(),
            kind: "llm".into(),
            label: "Qwen2.5-1.5B-Instruct (Q4_K_M, Mid-range Default)".into(),
            licence: "Apache-2.0".into(),
            tier: Some("1.5b".into()),
            url: "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf".into(),
            filename: "qwen2.5-1.5b-instruct-q4_k_m.gguf".into(),
            approx_bytes: 1_117_320_736,
            sha256: LLM_15B_SHA256.into(),
            warning: "Mid-range default (~1.1 GB). Fast on CPU, low heat; fits Snapdragon 7 Gen 1–4 / Dimensity 7400 / 8 GB RAM and laptops.".into(),
            files: Vec::new(),
        },
        ModelPack {
            id: "llm-3b".into(),
            kind: "llm".into(),
            label: "Qwen3-4B-Instruct-2507 (Q4_K_M, Flagship / Desktop)".into(),
            licence: "Apache-2.0".into(),
            tier: Some("3b".into()),
            url: "https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/main/Qwen3-4B-Instruct-2507-Q4_K_M.gguf".into(),
            filename: "Qwen3-4B-Instruct-2507-Q4_K_M.gguf".into(),
            approx_bytes: 2_497_281_120,
            sha256: LLM_3B_SHA256.into(),
            warning: "Upper-mid / flagship & desktop option (~2.5 GB, Apache-2.0). Stronger on Indian place names, colonial spellings & noisy OCR; warmer and slower on base 8 GB mid-range phones.".into(),
            files: Vec::new(),
        },
        ModelPack {
            id: "ocr-ppocrv5".into(),
            kind: "ocr".into(),
            label: "PaddleOCR PP-OCRv5 Latin ONNX Pack".into(),
            licence: "Apache-2.0".into(),
            tier: None,
            // Exact RapidOCR PP-OCRv5 mobile models benchmarked in Phase 1 (SHA-256 identical),
            // from the Apache-2.0 Hugging Face mirror ml-resources/RapidOCR pinned to one revision.
            url: format!("{OCR_HF_BASE}onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx"),
            filename: "ocr-ppocrv5".into(),
            approx_bytes: 12_693_343,
            sha256: "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae".into(),
            warning: "Native ONNX Runtime pack (~12.7 MB: detector, English recogniser, dictionary) for crash-safe full-resolution tiled text reading on SoI & AMS sheets.".into(),
            files: vec![
                PackFile {
                    url: format!("{OCR_HF_BASE}onnx/PP-OCRv5/det/ch_PP-OCRv5_det_mobile.onnx"),
                    filename: "ch_PP-OCRv5_det_mobile.onnx".into(),
                    bytes: 4_819_576,
                    sha256: "4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae".into(),
                },
                PackFile {
                    url: format!("{OCR_HF_BASE}onnx/PP-OCRv5/rec/en_PP-OCRv5_rec_mobile.onnx"),
                    filename: "en_PP-OCRv5_rec_mobile.onnx".into(),
                    bytes: 7_872_351,
                    sha256: "c3461add59bb4323ecba96a492ab75e06dda42467c9e3d0c18db5d1d21924be8".into(),
                },
                PackFile {
                    url: format!("{OCR_HF_BASE}paddle/PP-OCRv5/rec/en_PP-OCRv5_rec_mobile/ppocrv5_en_dict.txt"),
                    filename: "ppocrv5_en_dict.txt".into(),
                    bytes: 1_416,
                    sha256: "e025a66d31f327ba0c232e03f407ae8d105e1e709e7ccb3f408aa778c24e70d6".into(),
                },
            ],
        },
        {
            let (url, filename, approx_bytes, sha256) = sidecar_llama_spec();
            ModelPack {
                id: "sidecar-llama".into(),
                kind: "sidecar".into(),
                label: "llama-server Desktop Runtime (llama.cpp b13725)".into(),
                licence: "MIT".into(),
                tier: None,
                url: url.into(),
                filename: filename.into(),
                approx_bytes,
                sha256: sha256.into(),
                warning: "Isolated local LLM runtime binary (loopback 127.0.0.1 only, official ggml-org/llama.cpp release).".into(),
                files: Vec::new(),
            }
        },
        {
            let (url, filename, approx_bytes, sha256) = sidecar_ocr_spec();
            ModelPack {
                id: "sidecar-ocr".into(),
                kind: "sidecar".into(),
                label: "ONNX Runtime OCR Engine (v1.32.0)".into(),
                licence: "MIT".into(),
                tier: None,
                url: url.into(),
                filename: filename.into(),
                approx_bytes,
                sha256: sha256.into(),
                warning: "Isolated native ONNX Runtime library for crash-safe PP-OCRv5 map text reading (stdin/stdout JSON-lines, no network socket).".into(),
                files: Vec::new(),
            }
        },
    ]
}

/// Files that make up a pack, as (url, filename, pinned sha256, expected bytes).
fn pack_files(pack: &ModelPack) -> Vec<(String, String, String, u64)> {
    if pack.files.is_empty() {
        vec![(pack.url.clone(), pack.filename.clone(), pack.sha256.clone(), pack.approx_bytes)]
    } else {
        pack.files
            .iter()
            .map(|f| (f.url.clone(), f.filename.clone(), f.sha256.clone(), f.bytes))
            .collect()
    }
}

fn is_pinned_sha(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}

/// True when every file of the pack has a pinned SHA-256.
fn pack_pinned(pack: &ModelPack) -> bool {
    pack_files(pack).iter().all(|(_, _, s, _)| is_pinned_sha(s))
}

/// Directory of the installed PP-OCRv5 ONNX pack: models/ocr-ppocrv5/.
pub fn ocr_pack_dir(root: &Path) -> PathBuf {
    root.join("models").join("ocr-ppocrv5")
}

/// True when every file of the OCR pack is present and non-empty.
pub fn ocr_pack_installed(root: &Path) -> bool {
    let Some(pack) = find_pack("ocr-ppocrv5") else {
        return false;
    };
    let dir = ocr_pack_dir(root);
    pack_files(&pack)
        .iter()
        .all(|(_, name, _, _)| std::fs::metadata(dir.join(name)).map(|m| m.len() > 0).unwrap_or(false))
}

pub fn find_pack(id: &str) -> Option<ModelPack> {
    if !policy::check_model_id(id) {
        return None;
    }
    manifest().into_iter().find(|p| p.id == id)
}

/// Pack SHA-256: the file hash for single-file packs, SHA-256 over the ordered file hashes for multi-file packs.
fn combine_shas(shas: &[String]) -> String {
    if shas.len() == 1 {
        return shas[0].clone();
    }
    let mut h = Sha256::new();
    for s in shas {
        h.update(s.as_bytes());
        h.update(b"\n");
    }
    format!("{:x}", h.finalize())
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// What to do when the server answers a (possibly Range) request.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum RangeDecision {
    /// 206 with an existing .part: append.
    Resume,
    /// 2xx otherwise: full body (restart the .part from byte 0).
    Full,
    /// 416 with an existing .part: check whether the .part is already complete (hash), else restart.
    CheckPartial,
    /// Anything else: fail with this HTTP status.
    Fail(u16),
}

pub fn range_decision(status: u16, existing_len: u64) -> RangeDecision {
    match status {
        206 if existing_len > 0 => RangeDecision::Resume,
        200..=299 => RangeDecision::Full,
        416 if existing_len > 0 => RangeDecision::CheckPartial,
        s => RangeDecision::Fail(s),
    }
}

/// Transient network failures worth an automatic resume retry.
fn is_transient_reqwest(e: &reqwest::Error) -> bool {
    if e.is_builder() || e.is_redirect() {
        return false;
    }
    e.is_timeout() || e.is_connect() || e.is_body() || e.is_request()
}

#[derive(Debug)]
enum DlError {
    Cancelled,
    Transient(String),
    Fatal(String),
}

impl DlError {
    fn message(self) -> String {
        match self {
            DlError::Cancelled => "cancelled".into(),
            DlError::Transient(m) | DlError::Fatal(m) => m,
        }
    }
}

enum Attempt {
    Done(String),
    RestartFromZero,
}

/// Progress context for one download/verify job.
struct Job<'a> {
    id: String,
    file_count: u32,
    file_index: u32,
    file_name: String,
    last_emit: Option<Instant>,
    cb: &'a (dyn Fn(ModelProgress) + Send + Sync),
}

impl Job<'_> {
    fn emit(&mut self, bytes: u64, total: u64, phase: &str, force: bool) {
        let now = Instant::now();
        if !force {
            if let Some(t) = self.last_emit {
                if now.duration_since(t) < EMIT_INTERVAL {
                    return;
                }
            }
        }
        self.last_emit = Some(now);
        (self.cb)(ModelProgress {
            id: self.id.clone(),
            bytes,
            total,
            phase: phase.into(),
            file_index: self.file_index,
            file_count: self.file_count,
            file_name: self.file_name.clone(),
        });
    }
}

pub struct ModelManager {
    root: PathBuf,
    client: reqwest::Client,
    cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
    verifying: Mutex<HashSet<String>>,
}

impl ModelManager {
    pub fn new(root: PathBuf, user_agent: &str) -> Result<Self, String> {
        let client = reqwest::Client::builder()
            .user_agent(user_agent)
            .redirect(reqwest::redirect::Policy::custom(|attempt| {
                if attempt.previous().len() >= 8 {
                    attempt.error("too many redirects")
                } else if policy::is_model_download_url(attempt.url().as_str()) {
                    attempt.follow()
                } else {
                    let host = attempt.url().host_str().unwrap_or("?").to_string();
                    attempt.error(format!("refused redirect to non-allowlisted host {host}"))
                }
            }))
            .connect_timeout(Duration::from_secs(30))
            .read_timeout(Duration::from_secs(60))
            .build()
            .map_err(|e| format!("http client: {e}"))?;
        Ok(Self {
            root,
            client,
            cancels: Mutex::new(HashMap::new()),
            verifying: Mutex::new(HashSet::new()),
        })
    }

    pub fn models_dir(&self) -> PathBuf {
        self.root.join("models")
    }

    /// Single-file packs: the file itself. Multi-file packs: the pack directory.
    pub fn pack_path(&self, pack: &ModelPack) -> PathBuf {
        self.models_dir().join(&pack.filename)
    }

    fn file_path(&self, pack: &ModelPack, name: &str) -> PathBuf {
        if pack.files.is_empty() {
            self.models_dir().join(name)
        } else {
            self.pack_path(pack).join(name)
        }
    }

    fn file_part_path(&self, pack: &ModelPack, name: &str) -> PathBuf {
        let p = self.file_path(pack, name);
        p.with_file_name(format!("{name}.part"))
    }

    fn meta_path(&self) -> PathBuf {
        self.models_dir().join("installed.json")
    }

    fn load_meta(&self) -> InstalledMeta {
        std::fs::read_to_string(self.meta_path())
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    fn save_meta(&self, meta: &InstalledMeta) -> Result<(), String> {
        std::fs::create_dir_all(self.models_dir()).map_err(|e| e.to_string())?;
        let data = serde_json::to_vec_pretty(meta).map_err(|e| e.to_string())?;
        let tmp = self.models_dir().join("installed.json.tmp");
        std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, self.meta_path()).map_err(|e| e.to_string())
    }

    fn store_meta(&self, id: &str, sha256: &str, verified: bool, bytes: u64) {
        let mut meta = self.load_meta();
        meta.verified.remove(id);
        meta.packs.insert(
            id.to_string(),
            PackMeta {
                sha256: sha256.to_string(),
                verified,
                verified_at: if verified { now_ms() } else { 0 },
                bytes,
            },
        );
        let _ = self.save_meta(&meta);
    }

    /// (installed, bytes on disk, resumable partial bytes)
    fn disk_state(&self, pack: &ModelPack) -> (bool, u64, u64) {
        let mut bytes_on_disk = 0u64;
        let mut partial_bytes = 0u64;
        let mut installed = true;
        for (_, name, _, _) in pack_files(pack) {
            let path = self.file_path(pack, &name);
            let on_disk = std::fs::metadata(&path).ok().filter(|_| path.is_file()).map(|m| m.len()).unwrap_or(0);
            if on_disk == 0 {
                installed = false;
            }
            bytes_on_disk = bytes_on_disk.saturating_add(on_disk);
            let part = self.file_part_path(pack, &name);
            partial_bytes = partial_bytes.saturating_add(
                std::fs::metadata(&part).ok().filter(|_| part.is_file()).map(|m| m.len()).unwrap_or(0),
            );
        }
        if !installed && !pack.files.is_empty() {
            partial_bytes = partial_bytes.saturating_add(bytes_on_disk);
        }
        (installed, bytes_on_disk, partial_bytes)
    }

    fn is_downloading(&self, id: &str) -> bool {
        self.cancels.lock().map(|m| m.contains_key(id)).unwrap_or(false)
    }

    fn status_of(&self, pack: ModelPack, meta: &InstalledMeta, downloading: bool) -> ModelStatus {
        let (installed, bytes_on_disk, partial_bytes) = self.disk_state(&pack);
        let rec = meta.packs.get(&pack.id);
        let verified = installed && pack_pinned(&pack) && rec.map(|r| r.verified).unwrap_or(false);
        let sha256 = rec
            .map(|r| r.sha256.clone())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| if pack.files.is_empty() { pack.sha256.clone() } else { String::new() });
        ModelStatus {
            id: pack.id.clone(),
            verified_sha256: if verified { Some(sha256.clone()) } else { None },
            downloading,
            installed,
            bytes_on_disk,
            bytes: if installed { bytes_on_disk } else { 0 },
            partial_bytes: if installed { 0 } else { partial_bytes },
            sha256,
            verified,
            verified_at: if verified { rec.map(|r| r.verified_at).unwrap_or(0) } else { 0 },
            path: self.pack_path(&pack).to_string_lossy().into_owned(),
            pack,
        }
    }

    pub fn list(&self) -> ModelInventory {
        let meta = self.load_meta();
        let active: HashSet<String> = self
            .cancels
            .lock()
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default();
        let mut total_bytes = 0u64;
        let packs: Vec<ModelStatus> = manifest()
            .into_iter()
            .map(|pack| {
                let (_, on_disk, _) = self.disk_state(&pack);
                let st = self.status_of(pack.clone(), &meta, active.contains(&pack.id));
                let raw_partial: u64 = pack_files(&pack)
                    .iter()
                    .map(|(_, name, _, _)| {
                        let p = self.file_part_path(&pack, name);
                        std::fs::metadata(&p).ok().filter(|_| p.is_file()).map(|m| m.len()).unwrap_or(0)
                    })
                    .sum();
                total_bytes = total_bytes.saturating_add(on_disk).saturating_add(raw_partial);
                st
            })
            .collect();
        ModelInventory { packs, total_bytes }
    }

    pub fn cancel(&self, id: &str) -> bool {
        if let Ok(m) = self.cancels.lock() {
            if let Some(flag) = m.get(id) {
                flag.store(true, Ordering::SeqCst);
                return true;
            }
        }
        false
    }

    pub fn delete(&self, id: &str) -> Result<bool, String> {
        let pack = find_pack(id).ok_or_else(|| format!("unknown model pack: {id}"))?;
        self.cancel(id);
        let mut removed = false;
        for (_, name, _, _) in pack_files(&pack) {
            for p in [self.file_path(&pack, &name), self.file_part_path(&pack, &name)] {
                if p.exists() {
                    std::fs::remove_file(&p).map_err(|e| e.to_string())?;
                    removed = true;
                }
            }
        }
        if !pack.files.is_empty() {
            let _ = std::fs::remove_dir(self.pack_path(&pack));
        }
        // Legacy Phase 2 zip location, if a previous build left one behind.
        if pack.id == "ocr-ppocrv5" {
            let legacy = self.models_dir().join("ppocrv5-latin-onnx.zip");
            if legacy.exists() {
                let _ = std::fs::remove_file(&legacy);
                removed = true;
            }
        }
        let mut meta = self.load_meta();
        meta.verified.remove(id);
        meta.packs.remove(id);
        let _ = self.save_meta(&meta);
        Ok(removed)
    }

    /// Re-hash the installed file(s) on disk against the pinned SHA-256(s) and update stored metadata.
    pub async fn verify(&self, id: &str, on_progress: impl Fn(ModelProgress) + Send + Sync) -> Result<VerifyResult, String> {
        let pack = find_pack(id).ok_or_else(|| format!("unknown model pack: {id}"))?;
        if self.is_downloading(id) {
            return Err("pack is downloading; wait for it to finish before verifying".into());
        }
        {
            let mut v = self.verifying.lock().map_err(|_| "lock poisoned")?;
            if !v.insert(id.to_string()) {
                return Err("verification already in progress".into());
            }
        }
        let res = self.verify_inner(&pack, &on_progress).await;
        if let Ok(mut v) = self.verifying.lock() {
            v.remove(id);
        }
        res
    }

    async fn verify_inner(&self, pack: &ModelPack, on_progress: &(dyn Fn(ModelProgress) + Send + Sync)) -> Result<VerifyResult, String> {
        let files = pack_files(pack);
        let (installed, bytes, _) = self.disk_state(pack);
        let mut job = Job {
            id: pack.id.clone(),
            file_count: files.len() as u32,
            file_index: 1,
            file_name: String::new(),
            last_emit: None,
            cb: on_progress,
        };
        job.emit(bytes, bytes, "verifying", true);
        if !installed {
            return Ok(VerifyResult {
                id: pack.id.clone(),
                ok: false,
                sha256: String::new(),
                bytes: 0,
                verified: false,
                error: Some("Pack is not installed".into()),
            });
        }
        let mut shas = Vec::new();
        let mut mismatch: Option<String> = None;
        for (i, (_, name, pinned, _)) in files.iter().enumerate() {
            job.file_index = i as u32 + 1;
            job.file_name = name.clone();
            job.emit(bytes, bytes, "verifying", true);
            let actual = sha256_file(&self.file_path(pack, name)).await?;
            if !is_pinned_sha(pinned) {
                mismatch.get_or_insert_with(|| format!("No pinned SHA-256 for {name}; cannot verify"));
            } else if !actual.eq_ignore_ascii_case(pinned) {
                mismatch.get_or_insert_with(|| {
                    format!("SHA-256 mismatch for {name} (expected {}…, got {}…)", &pinned[..12], &actual[..12])
                });
            }
            shas.push(actual);
        }
        let sha = combine_shas(&shas);
        let mut ok = mismatch.is_none();
        if ok && pack.kind == "sidecar" {
            let archive = self.file_path(pack, &pack.filename);
            let bin_dir = self.models_dir().join("bin");
            let id = pack.id.clone();
            if let Err(e) = tokio::task::spawn_blocking(move || extract_sidecar_archive(&id, &archive, &bin_dir))
                .await
                .map_err(|e| e.to_string())
                .and_then(|r| r)
            {
                ok = false;
                mismatch = Some(e);
            }
        }
        self.store_meta(&pack.id, &sha, ok, bytes);
        job.emit(bytes, bytes, if ok { "verified" } else { "error" }, true);
        Ok(VerifyResult { id: pack.id.clone(), ok, sha256: sha, bytes, verified: ok, error: mismatch })
    }

    pub async fn download(
        &self,
        id: &str,
        override_url: Option<&str>,
        expected_sha256: Option<&str>,
        on_progress: impl Fn(ModelProgress) + Send + Sync,
    ) -> Result<ModelStatus, String> {
        let pack = find_pack(id).ok_or_else(|| format!("unknown model pack: {id}"))?;
        if override_url.is_some() && !pack.files.is_empty() {
            return Err("refused: URL override is not supported for multi-file packs".into());
        }
        let url = override_url.unwrap_or(&pack.url);
        if !policy::is_model_download_url(url) {
            return Err("refused: model downloads are only allowed from allowlisted HTTPS hosts".into());
        }
        if self.verifying.lock().map(|v| v.contains(id)).unwrap_or(false) {
            return Err("pack is being verified; try again in a moment".into());
        }
        // The pinned upstream hash is authoritative; a caller hash only applies to unpinned packs.
        let caller = expected_sha256.unwrap_or("").to_ascii_lowercase();
        let expected = if !pack.sha256.is_empty() || !pack.files.is_empty() {
            pack.sha256.clone()
        } else {
            caller
        };

        let cancel_flag = Arc::new(AtomicBool::new(false));
        {
            let mut m = self.cancels.lock().map_err(|_| "lock poisoned")?;
            if m.contains_key(id) {
                return Err("download already in progress".into());
            }
            m.insert(id.to_string(), cancel_flag.clone());
        }
        let file_count = pack_files(&pack).len() as u32;
        let mut job = Job {
            id: pack.id.clone(),
            file_count,
            file_index: 1,
            file_name: String::new(),
            last_emit: None,
            cb: &on_progress,
        };
        // Instant feedback before any network activity.
        job.emit(0, pack.approx_bytes, "connecting", true);
        let res = self.download_inner(&pack, url, &expected, &cancel_flag, &mut job).await;
        if let Ok(mut m) = self.cancels.lock() {
            m.remove(id);
        }
        match res {
            Ok(s) => Ok(s),
            Err(e) => {
                let (_, _, partial) = self.disk_state(&pack);
                let cancelled = matches!(e, DlError::Cancelled);
                job.emit(partial, pack.approx_bytes, if cancelled { "cancelled" } else { "error" }, true);
                Err(e.message())
            }
        }
    }

    async fn download_inner(
        &self,
        pack: &ModelPack,
        url: &str,
        expected_sha: &str,
        cancel: &AtomicBool,
        job: &mut Job<'_>,
    ) -> Result<ModelStatus, DlError> {
        tokio::fs::create_dir_all(self.models_dir())
            .await
            .map_err(|e| DlError::Fatal(e.to_string()))?;

        // Build the list of files. A single-file pack may use an override URL / caller SHA.
        let multi = !pack.files.is_empty();
        let files: Vec<(String, String, String, u64)> = if multi {
            tokio::fs::create_dir_all(self.pack_path(pack))
                .await
                .map_err(|e| DlError::Fatal(e.to_string()))?;
            pack_files(pack)
        } else {
            vec![(url.to_string(), pack.filename.clone(), expected_sha.to_string(), pack.approx_bytes)]
        };
        for (u, _, _, _) in &files {
            if !policy::is_model_download_url(u) {
                return Err(DlError::Fatal("refused: model downloads are only allowed from allowlisted HTTPS hosts".into()));
            }
        }

        // Combined progress across all files of the pack.
        let hint_total: u64 = if multi {
            pack.files.iter().map(|f| f.bytes).sum()
        } else {
            pack.approx_bytes
        };
        let mut done_before = 0u64;
        let mut shas: Vec<String> = Vec::new();
        let mut all_pinned = true;
        for (i, (file_url, name, pinned, size)) in files.iter().enumerate() {
            job.file_index = i as u32 + 1;
            job.file_name = name.clone();
            if !is_pinned_sha(pinned) {
                all_pinned = false;
            }
            let remaining_hint: u64 = if multi {
                pack.files.iter().skip(i + 1).map(|f| f.bytes).sum()
            } else {
                0
            };
            let final_path = self.file_path(pack, name);
            // Multi-file packs: keep files already installed and matching their pinned hash.
            if multi && is_pinned_sha(pinned) {
                let present = std::fs::metadata(&final_path).map(|m| m.is_file() && m.len() > 0).unwrap_or(false);
                if present {
                    let have = sha256_file(&final_path).await.map_err(DlError::Fatal)?;
                    if have.eq_ignore_ascii_case(pinned) {
                        done_before = done_before.saturating_add(std::fs::metadata(&final_path).map(|m| m.len()).unwrap_or(0));
                        shas.push(have);
                        continue;
                    }
                }
            }
            let sha = self
                .download_file(
                    pack, file_url, name, pinned, *size, cancel, job, done_before, remaining_hint, hint_total, multi,
                )
                .await?;
            done_before = done_before.saturating_add(
                tokio::fs::metadata(&final_path).await.map(|m| m.len()).unwrap_or(0),
            );
            shas.push(sha);
        }

        if pack.kind == "sidecar" {
            let archive = self.file_path(pack, &pack.filename);
            let bin_dir = self.models_dir().join("bin");
            let id = pack.id.clone();
            tokio::task::spawn_blocking(move || extract_sidecar_archive(&id, &archive, &bin_dir))
                .await
                .map_err(|e| DlError::Fatal(e.to_string()))?
                .map_err(DlError::Fatal)?;
        }
        let pack_sha = combine_shas(&shas);
        self.store_meta(&pack.id, &pack_sha, all_pinned, done_before);

        job.emit(done_before, done_before, "done", true);

        let meta = self.load_meta();
        Ok(self.status_of(pack.clone(), &meta, false))
    }

    #[allow(clippy::too_many_arguments)]
    async fn download_file(
        &self,
        pack: &ModelPack,
        url: &str,
        name: &str,
        expected_sha: &str,
        expected_size: u64,
        cancel: &AtomicBool,
        job: &mut Job<'_>,
        done_before: u64,
        remaining_hint: u64,
        hint_total: u64,
        multi: bool,
    ) -> Result<String, DlError> {
        if let Some(parent) = self.file_path(pack, name).parent() {
            tokio::fs::create_dir_all(parent).await.map_err(|e| DlError::Fatal(e.to_string()))?;
        }
        let part = self.file_part_path(pack, name);
        let final_path = self.file_path(pack, name);
        let mut retries = 0u32;
        let mut restarted_from_zero = false;

        loop {
            if cancel.load(Ordering::SeqCst) {
                return Err(DlError::Cancelled);
            }
            match self
                .download_attempt(
                    url, name, expected_sha, expected_size, cancel, job, done_before, remaining_hint, hint_total,
                    multi, &part, &final_path, &mut restarted_from_zero,
                )
                .await
            {
                Ok(Attempt::Done(sha)) => return Ok(sha),
                Ok(Attempt::RestartFromZero) => continue,
                Err(DlError::Transient(msg)) => {
                    if cancel.load(Ordering::SeqCst) {
                        return Err(DlError::Cancelled);
                    }
                    if retries < MAX_TRANSIENT_RETRIES {
                        retries += 1;
                        tokio::time::sleep(Duration::from_millis(800 * retries as u64)).await;
                        continue; // resume from the .part file
                    }
                    return Err(DlError::Fatal(format!("{msg}. Tap Retry to resume.")));
                }
                Err(e) => return Err(e),
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn download_attempt(
        &self,
        url: &str,
        name: &str,
        expected_sha: &str,
        expected_size: u64,
        cancel: &AtomicBool,
        job: &mut Job<'_>,
        done_before: u64,
        remaining_hint: u64,
        hint_total: u64,
        multi: bool,
        part: &Path,
        final_path: &Path,
        restarted_from_zero: &mut bool,
    ) -> Result<Attempt, DlError> {
        let mut existing_len = tokio::fs::metadata(part).await.ok().filter(|m| m.is_file()).map(|m| m.len()).unwrap_or(0);
        job.emit(
            done_before + existing_len,
            if multi { hint_total } else { expected_size.max(existing_len) },
            "connecting",
            true,
        );
        let mut req = self.client.get(url);
        if existing_len > 0 {
            req = req.header(reqwest::header::RANGE, format!("bytes={existing_len}-"));
        }
        let resp = req.send().await.map_err(|e| {
            if is_transient_reqwest(&e) {
                DlError::Transient(format!("network error: {e}"))
            } else {
                DlError::Fatal(format!("download failed: {e}"))
            }
        })?;
        // Defence in depth: the final URL after redirects must still be allowlisted.
        if !policy::is_model_download_url(resp.url().as_str()) {
            return Err(DlError::Fatal("refused: download ended on a non-allowlisted host".into()));
        }
        let status = resp.status().as_u16();
        if status == 408 || status == 429 || status >= 500 {
            return Err(DlError::Transient(format!("HTTP {status} from download server")));
        }
        let resumed = match range_decision(status, existing_len) {
            RangeDecision::Resume => true,
            RangeDecision::Full => {
                existing_len = 0;
                false
            }
            RangeDecision::CheckPartial => {
                // Range Not Satisfiable: the .part may already be complete, or stale.
                job.emit(done_before + existing_len, done_before + existing_len, "verifying", true);
                let actual = sha256_file(part).await.map_err(DlError::Fatal)?;
                let size_ok = expected_size == 0 || existing_len == expected_size;
                if is_pinned_sha(expected_sha) && actual.eq_ignore_ascii_case(expected_sha) && size_ok {
                    tokio::fs::rename(part, final_path).await.map_err(|e| DlError::Fatal(e.to_string()))?;
                    return Ok(Attempt::Done(actual));
                }
                if *restarted_from_zero {
                    return Err(DlError::Fatal(
                        "server refused to resume (HTTP 416) and the partial file did not verify".into(),
                    ));
                }
                *restarted_from_zero = true;
                let _ = tokio::fs::remove_file(part).await;
                return Ok(Attempt::RestartFromZero);
            }
            RangeDecision::Fail(s) => return Err(DlError::Fatal(format!("HTTP {s}"))),
        };

        let content_len = resp.content_length().unwrap_or(0);
        let file_total = if resumed {
            existing_len.saturating_add(content_len)
        } else {
            content_len
        };
        let total = if multi {
            if content_len > 0 {
                done_before.saturating_add(file_total).saturating_add(remaining_hint)
            } else {
                hint_total.max(done_before)
            }
        } else if file_total > 0 {
            file_total
        } else {
            expected_size
        };
        if file_total > policy::MODEL_MAX_BYTES {
            return Err(DlError::Fatal("file exceeds maximum allowed model size".into()));
        }

        let mut file = if resumed {
            tokio::fs::OpenOptions::new().append(true).open(part).await.map_err(|e| DlError::Fatal(e.to_string()))?
        } else {
            tokio::fs::File::create(part).await.map_err(|e| DlError::Fatal(e.to_string()))?
        };

        let mut written = if resumed { existing_len } else { 0 };
        job.emit(done_before.saturating_add(written), total, "downloading", true);
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            if cancel.load(Ordering::SeqCst) {
                let _ = file.flush().await;
                return Err(DlError::Cancelled);
            }
            let bytes = chunk.map_err(|e| DlError::Transient(format!("connection interrupted: {e}")))?;
            written = written.saturating_add(bytes.len() as u64);
            if written > policy::MODEL_MAX_BYTES {
                drop(file);
                let _ = tokio::fs::remove_file(part).await;
                return Err(DlError::Fatal("file exceeds maximum allowed model size".into()));
            }
            file.write_all(&bytes).await.map_err(|e| DlError::Fatal(e.to_string()))?;
            job.emit(done_before.saturating_add(written), total, "downloading", false);
        }
        file.flush().await.map_err(|e| DlError::Fatal(e.to_string()))?;
        let _ = file.sync_all().await;
        drop(file);
        if cancel.load(Ordering::SeqCst) {
            return Err(DlError::Cancelled);
        }
        if content_len > 0 && written < file_total {
            return Err(DlError::Transient(format!("connection closed early ({written} of {file_total} bytes)")));
        }

        job.emit(done_before.saturating_add(written), total, "verifying", true);
        let actual_sha = sha256_file(part).await.map_err(DlError::Fatal)?;
        if !expected_sha.is_empty() && !is_pinned_sha(expected_sha) {
            let _ = tokio::fs::remove_file(part).await;
            return Err(DlError::Fatal("invalid expected SHA-256".into()));
        }
        if is_pinned_sha(expected_sha) && !actual_sha.eq_ignore_ascii_case(expected_sha) {
            let _ = tokio::fs::remove_file(part).await;
            return Err(DlError::Fatal(format!(
                "SHA-256 verification failed for {name} (expected {}…, got {}…)",
                &expected_sha[..12],
                &actual_sha[..12]
            )));
        }

        tokio::fs::rename(part, final_path).await.map_err(|e| DlError::Fatal(e.to_string()))?;
        Ok(Attempt::Done(actual_sha))
    }
}

pub async fn sha256_file(path: &Path) -> Result<String, String> {
    let mut f = tokio::fs::File::open(path)
        .await
        .map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = f.read(&mut buf).await.map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}


const MAX_SIDECAR_ENTRY_BYTES: u64 = 256 * 1024 * 1024;

fn is_allowed_sidecar_file(pack_id: &str, name: &str) -> bool {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        return false;
    }
    let lower = name.to_ascii_lowercase();
    match pack_id {
        "sidecar-llama" => {
            lower == "llama-server"
                || lower == "llama-server.exe"
                || lower.ends_with(".dll")
                || lower.ends_with(".so")
                || lower.contains(".so.")
        }
        "sidecar-ocr" => {
            lower == "onnxruntime.dll"
                || lower == "onnxruntime_providers_shared.dll"
                || lower.starts_with("libonnxruntime")
                    && (lower.ends_with(".so") || lower.contains(".so."))
        }
        _ => false,
    }
}

/// Safely extracts allowlisted runtime binaries/libraries from a verified sidecar archive into models/bin/.
pub fn extract_sidecar_archive(pack_id: &str, archive_path: &Path, bin_dir: &Path) -> Result<usize, String> {
    std::fs::create_dir_all(bin_dir).map_err(|e| e.to_string())?;
    let name_lower = archive_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();

    let mut extracted = 0usize;
    if name_lower.ends_with(".zip") {
        let f = std::fs::File::open(archive_path).map_err(|e| e.to_string())?;
        let mut zip = zip::ZipArchive::new(f).map_err(|e| format!("bad zip archive: {e}"))?;
        for i in 0..zip.len() {
            let mut entry = zip.by_index(i).map_err(|e| e.to_string())?;
            if entry.is_dir() {
                continue;
            }
            if entry.size() > MAX_SIDECAR_ENTRY_BYTES {
                return Err("sidecar archive entry exceeds safety limit".into());
            }
            let raw_name = entry.name().map_err(|e| e.to_string())?.replace('\\', "/");
            if raw_name.starts_with('/') || raw_name.split('/').any(|s| s == "..") {
                return Err(format!("refused unsafe zip path: {raw_name}"));
            }
            let base = raw_name.rsplit('/').next().unwrap_or("");
            if !is_allowed_sidecar_file(pack_id, base) {
                continue;
            }
            let dst = bin_dir.join(base);
            let mut out = std::fs::File::create(&dst).map_err(|e| e.to_string())?;
            std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
            set_exec_perm(&dst);
            extracted += 1;
        }
    } else if name_lower.ends_with(".tar.gz") || name_lower.ends_with(".tgz") {
        let f = std::fs::File::open(archive_path).map_err(|e| e.to_string())?;
        let gz = flate2::read::GzDecoder::new(f);
        let mut tar = tar::Archive::new(gz);
        let entries = tar.entries().map_err(|e| format!("bad tar.gz archive: {e}"))?;
        let mut symlinks: Vec<(String, String)> = Vec::new();
        for entry_res in entries {
            let mut entry = entry_res.map_err(|e| e.to_string())?;
            let path = entry.path().map_err(|e| e.to_string())?;
            for comp in path.components() {
                if matches!(comp, std::path::Component::ParentDir | std::path::Component::RootDir) {
                    return Err(format!("refused unsafe tar path: {}", path.display()));
                }
            }
            let base = match path.file_name().and_then(|n| n.to_str()) {
                Some(b) => b.to_string(),
                None => continue,
            };
            if !is_allowed_sidecar_file(pack_id, &base) {
                continue;
            }
            let kind = entry.header().entry_type();
            if kind.is_file() {
                if entry.size() > MAX_SIDECAR_ENTRY_BYTES {
                    return Err("sidecar archive entry exceeds safety limit".into());
                }
                let dst = bin_dir.join(&base);
                let _ = std::fs::remove_file(&dst);
                let mut out = std::fs::File::create(&dst).map_err(|e| e.to_string())?;
                std::io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
                set_exec_perm(&dst);
                extracted += 1;
            } else if kind.is_symlink() {
                if let Ok(Some(target)) = entry.link_name() {
                    if let Some(t) = target.to_str() {
                        if !t.is_empty() && !t.contains('/') && !t.contains('\\') && !t.contains("..") {
                            symlinks.push((base, t.to_string()));
                        }
                    }
                }
            }
        }
        #[cfg(unix)]
        for (link_name, target_name) in symlinks {
            let dst = bin_dir.join(&link_name);
            let _ = std::fs::remove_file(&dst);
            let _ = std::os::unix::fs::symlink(&target_name, &dst);
        }
        #[cfg(not(unix))]
        let _ = symlinks;
    } else {
        return Err(format!("unsupported sidecar archive format: {name_lower}"));
    }

    if extracted == 0 {
        return Err(format!("sidecar archive for {pack_id} contained no expected runtime files"));
    }
    Ok(extracted)
}

#[cfg(unix)]
fn set_exec_perm(path: &Path) {
    use std::os::unix::fs::PermissionsExt;
    if let Ok(meta) = std::fs::metadata(path) {
        let mut p = meta.permissions();
        p.set_mode(0o755);
        let _ = std::fs::set_permissions(path, p);
    }
}

#[cfg(not(unix))]
fn set_exec_perm(_path: &Path) {}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rim-models-{tag}-{}-{}", std::process::id(), now_ms()));
        let _ = std::fs::remove_dir_all(&dir);
        dir
    }

    #[test]
    fn manifest_has_both_apache_tiers_and_ocr_pack() {
        let m = manifest();
        let llm_15 = m.iter().find(|p| p.id == "llm-1.5b").expect("1.5b tier");
        let llm_3 = m.iter().find(|p| p.id == "llm-3b").expect("3b tier");
        let ocr = m.iter().find(|p| p.id == "ocr-ppocrv5").expect("ocr pack");
        assert_eq!(llm_15.licence, "Apache-2.0");
        assert_eq!(llm_3.licence, "Apache-2.0");
        assert_eq!(ocr.licence, "Apache-2.0");
        for p in &m {
            assert!(policy::is_model_download_url(&p.url), "bad url: {}", p.url);
            for f in &p.files {
                assert!(policy::is_model_download_url(&f.url), "bad url: {}", f.url);
                assert_eq!(f.sha256.len(), 64, "unpinned file {}", f.filename);
            }
        }
        assert_eq!(ocr.files.len(), 3);
        assert_eq!(ocr.files.iter().map(|f| f.bytes).sum::<u64>(), ocr.approx_bytes);
        assert!(!m.iter().any(|p| p.url.contains("v2.0.0-models/ppocrv5") || p.filename.ends_with(".zip") && p.kind == "ocr"));
    }

    #[test]
    fn llm_packs_have_pinned_upstream_sha256_and_exact_sizes() {
        let a = find_pack("llm-1.5b").unwrap();
        let b = find_pack("llm-3b").unwrap();
        // Git LFS oids from https://huggingface.co/api/models/Qwen/Qwen2.5-*-Instruct-GGUF/tree/main
        assert_eq!(a.sha256, "6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e");
        assert_eq!(a.approx_bytes, 1_117_320_736);
        assert_eq!(b.sha256, "3605803b982cb64aead44f6c1b2ae36e3acdb41d8e46c8a94c6533bc4c67e597");
        assert!(b.label.contains("Qwen3-4B-Instruct-2507") && b.licence == "Apache-2.0");
        assert!(b.url.starts_with("https://huggingface.co/unsloth/Qwen3-4B-Instruct-2507-GGUF/resolve/"));
        assert_eq!(b.approx_bytes, 2_497_281_120);
        assert!(pack_pinned(&a) && pack_pinned(&b) && pack_pinned(&find_pack("ocr-ppocrv5").unwrap()));
        assert!(pack_pinned(&find_pack("sidecar-llama").unwrap()), "sidecar-llama hash must be pinned");
        assert!(pack_pinned(&find_pack("sidecar-ocr").unwrap()), "sidecar-ocr hash must be pinned");
        // Android pins the same values.
        let java = std::fs::read_to_string(
            Path::new(env!("CARGO_MANIFEST_DIR")).join("../android/app/src/main/java/com/aerogenin/retroindiamaps/ModelManagerPlugin.java"),
        )
        .unwrap();
        assert!(java.contains(LLM_15B_SHA256) && java.contains(LLM_3B_SHA256));
    }

    #[test]
    fn http_416_decisions() {
        assert_eq!(range_decision(206, 10), RangeDecision::Resume);
        assert_eq!(range_decision(200, 10), RangeDecision::Full);
        assert_eq!(range_decision(200, 0), RangeDecision::Full);
        assert_eq!(range_decision(206, 0), RangeDecision::Full);
        assert_eq!(range_decision(416, 10), RangeDecision::CheckPartial);
        assert_eq!(range_decision(416, 0), RangeDecision::Fail(416));
        assert_eq!(range_decision(404, 10), RangeDecision::Fail(404));
    }

    #[test]
    fn list_reports_partial_downloading_and_unverified_state() {
        let dir = tmp("list");
        let mgr = ModelManager::new(dir.clone(), "RetroIndiaMaps-Test/2.0").unwrap();
        std::fs::create_dir_all(mgr.models_dir()).unwrap();
        let pack = find_pack("llm-1.5b").unwrap();
        std::fs::write(mgr.file_part_path(&pack, &pack.filename), vec![0u8; 1234]).unwrap();
        let inv = mgr.list();
        let s = inv.packs.iter().find(|s| s.id == "llm-1.5b").unwrap();
        assert!(!s.installed && !s.verified && !s.downloading);
        assert_eq!(s.partial_bytes, 1234);
        assert_eq!(s.bytes, 0);
        assert_eq!(s.sha256, LLM_15B_SHA256, "pinned hash is reported even before install");

        // An installed file without verification metadata is "installed (unverified)".
        std::fs::write(mgr.file_path(&pack, &pack.filename), b"not the real model").unwrap();
        let s = mgr.list().packs.into_iter().find(|s| s.id == "llm-1.5b").unwrap();
        assert!(s.installed && !s.verified);
        assert_eq!(s.partial_bytes, 0);

        // A registered cancel flag shows as downloading; cancel() sets it.
        mgr.cancels.lock().unwrap().insert("llm-1.5b".into(), Arc::new(AtomicBool::new(false)));
        assert!(mgr.list().packs.iter().find(|s| s.id == "llm-1.5b").unwrap().downloading);
        assert!(mgr.cancel("llm-1.5b"));
        assert!(!mgr.cancel("llm-3b"));
        let json = serde_json::to_value(mgr.list()).unwrap();
        let p0 = &json["packs"][0];
        for k in ["id", "installed", "bytes", "partialBytes", "downloading", "sha256", "verified"] {
            assert!(p0.get(k).is_some(), "missing {k}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn verify_rehashes_installed_files_against_pinned_sha256() {
        tauri::async_runtime::block_on(async {
            let dir = tmp("verify");
            let mgr = ModelManager::new(dir.clone(), "RetroIndiaMaps-Test/2.0").unwrap();
            let phases = Mutex::new(Vec::<String>::new());

            let r = mgr.verify("llm-1.5b", |p| phases.lock().unwrap().push(p.phase)).await.unwrap();
            assert!(!r.ok && r.error.as_deref() == Some("Pack is not installed"));

            let pack = find_pack("llm-1.5b").unwrap();
            std::fs::create_dir_all(mgr.models_dir()).unwrap();
            std::fs::write(mgr.file_path(&pack, &pack.filename), b"tampered").unwrap();
            let r = mgr.verify("llm-1.5b", |p| phases.lock().unwrap().push(p.phase)).await.unwrap();
            assert!(!r.ok && !r.verified && r.error.unwrap().contains("mismatch"));
            assert!(phases.lock().unwrap().iter().any(|p| p == "verifying"));
            assert!(!mgr.list().packs.iter().find(|s| s.id == "llm-1.5b").unwrap().verified);

            // Metadata claiming verified is honoured by list() only while installed; a failed verify clears it.
            mgr.store_meta("llm-1.5b", LLM_15B_SHA256, true, 8);
            assert!(mgr.list().packs.iter().find(|s| s.id == "llm-1.5b").unwrap().verified);
            let _ = mgr.verify("llm-1.5b", |_| {}).await.unwrap();
            assert!(!mgr.list().packs.iter().find(|s| s.id == "llm-1.5b").unwrap().verified);

            // OCR pack: garbage files must fail against the pinned hashes.
            let ocr = find_pack("ocr-ppocrv5").unwrap();
            std::fs::create_dir_all(mgr.pack_path(&ocr)).unwrap();
            for (_, n, _, _) in pack_files(&ocr) {
                std::fs::write(mgr.pack_path(&ocr).join(n), b"x").unwrap();
            }
            let r = mgr.verify("ocr-ppocrv5", |_| {}).await.unwrap();
            assert!(!r.ok);

            // Tampered pinned sidecar must fail verification.
            let sc = find_pack("sidecar-llama").unwrap();
            std::fs::write(mgr.file_path(&sc, &sc.filename), b"tampered-sidecar").unwrap();
            let r = mgr.verify("sidecar-llama", |_| {}).await.unwrap();
            assert!(!r.ok && r.error.unwrap().contains("mismatch"));
            assert!(mgr.verify("nope", |_| {}).await.is_err());

            // Delete removes verification metadata.
            mgr.store_meta("llm-1.5b", LLM_15B_SHA256, true, 8);
            mgr.delete("llm-1.5b").unwrap();
            assert!(!mgr.load_meta().packs.contains_key("llm-1.5b"));
            let _ = std::fs::remove_dir_all(&dir);
        });
    }

    #[test]
    fn sha256_verification_and_delete_accounting() {
        tauri::async_runtime::block_on(async {
        let dir = tmp("acct");
        let mgr = ModelManager::new(dir.clone(), "RetroIndiaMaps-Test/2.0").unwrap();
        let pack = find_pack("ocr-ppocrv5").unwrap();
        std::fs::create_dir_all(mgr.models_dir()).unwrap();
        let pdir = mgr.pack_path(&pack);
        std::fs::create_dir_all(&pdir).unwrap();
        let names: Vec<String> = pack_files(&pack).into_iter().map(|(_, n, _, _)| n).collect();
        assert_eq!(names.len(), 3);
        std::fs::write(pdir.join(&names[0]), b"hello-onnx-pack").unwrap();
        assert!(!ocr_pack_installed(&mgr.root), "partial pack must not count as installed");
        for n in &names[1..] {
            std::fs::write(pdir.join(n), b"x").unwrap();
        }

        let digest = sha256_file(&pdir.join(&names[0])).await.unwrap();
        assert_eq!(digest.len(), 64);

        let inv = mgr.list();
        assert_eq!(inv.total_bytes, 17);
        assert!(inv.packs.iter().find(|s| s.pack.id == "ocr-ppocrv5").unwrap().installed);

        assert!(mgr.delete("ocr-ppocrv5").unwrap());
        assert_eq!(mgr.list().total_bytes, 0);
        let _ = std::fs::remove_dir_all(&dir);
        });
    }

    #[test]
    fn refuses_non_allowlisted_override_url() {
        tauri::async_runtime::block_on(async {
        let dir = tmp("refuse");
        let mgr = ModelManager::new(dir.clone(), "RetroIndiaMaps-Test/2.0").unwrap();
        let err = mgr
            .download("llm-1.5b", Some("https://evil.example.com/model.gguf"), None, |_| {})
            .await
            .unwrap_err();
        assert!(err.contains("allowlisted"));
        let _ = std::fs::remove_dir_all(&dir);
        });
    }

    #[test]
    fn duplicate_download_of_same_pack_is_rejected() {
        tauri::async_runtime::block_on(async {
            let dir = tmp("dup");
            let mgr = ModelManager::new(dir.clone(), "RetroIndiaMaps-Test/2.0").unwrap();
            mgr.cancels.lock().unwrap().insert("llm-1.5b".into(), Arc::new(AtomicBool::new(false)));
            let err = mgr.download("llm-1.5b", None, None, |_| {}).await.unwrap_err();
            assert!(err.contains("already in progress"));
            let _ = std::fs::remove_dir_all(&dir);
        });
    }
}
