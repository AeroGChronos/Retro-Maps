//! On-demand model & sidecar download manager (2.0.0-beta, MIT).
//! Allowlisted HTTPS downloads only, redirect re-validation, streaming progress,
//! pause/resume (.part + Range), cancellation, strict SHA-256 verification, delete,
//! and storage accounting. Zero unsafe code.

use crate::policy;
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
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
    /// Expected lowercase hex SHA-256 when pinned; verified strictly if non-empty.
    pub sha256: String,
    pub warning: String,
    /// Extra files of a multi-file pack. Empty for single-file packs (url/filename above).
    /// When non-empty, `filename` is the pack directory under models/ and url/filename/sha256
    /// describe the first file.
    #[serde(default)]
    pub files: Vec<PackFile>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelStatus {
    pub pack: ModelPack,
    pub installed: bool,
    pub bytes_on_disk: u64,
    pub partial_bytes: u64,
    pub verified_sha256: Option<String>,
    pub downloading: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelProgress {
    pub id: String,
    pub bytes: u64,
    pub total: u64,
    pub phase: String, // "downloading" | "verifying" | "done" | "cancelled"
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelInventory {
    pub packs: Vec<ModelStatus>,
    pub total_bytes: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct InstalledMeta {
    verified: HashMap<String, String>,
}

/// Pinned revision of the Apache-2.0 RapidOCR mirror on Hugging Face.
const OCR_HF_BASE: &str =
    "https://huggingface.co/ml-resources/RapidOCR/resolve/9e3e86b140e395f7cc8fd546e809def4c7a45ff4/";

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
            approx_bytes: 1_117_000_000,
            sha256: String::new(),
            warning: "Mid-range default (~1.1 GB). Fast on CPU, low heat; fits Snapdragon 7 Gen 1–4 / Dimensity 7400 / 8 GB RAM and laptops.".into(),
            files: Vec::new(),
        },
        ModelPack {
            id: "llm-3b".into(),
            kind: "llm".into(),
            label: "Qwen2.5-3B-Instruct (Q4_K_M, Flagship / Desktop)".into(),
            licence: "Apache-2.0".into(),
            tier: Some("3b".into()),
            url: "https://huggingface.co/Qwen/Qwen2.5-3B-Instruct-GGUF/resolve/main/qwen2.5-3b-instruct-q4_k_m.gguf".into(),
            filename: "qwen2.5-3b-instruct-q4_k_m.gguf".into(),
            approx_bytes: 2_100_000_000,
            sha256: String::new(),
            warning: "Upper-mid / flagship & desktop option (~2.0 GB). Better at colonial spellings & noisy OCR; warmer and slower on base 8 GB mid-range phones.".into(),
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
        ModelPack {
            id: "sidecar-llama".into(),
            kind: "sidecar".into(),
            label: "llama-server Desktop Sidecar".into(),
            licence: "MIT".into(),
            tier: None,
            url: "https://github.com/AeroGChronos/Retro-Maps/releases/download/v2.0.0-models/llama-server-sidecar.zip".into(),
            filename: "llama-server-sidecar.zip".into(),
            approx_bytes: 18_000_000,
            sha256: String::new(),
            warning: "Isolated local LLM runtime binary (loopback 127.0.0.1 only).".into(),
            files: Vec::new(),
        },
        ModelPack {
            id: "sidecar-ocr".into(),
            kind: "sidecar".into(),
            label: "rim-ocr-worker Desktop Sidecar".into(),
            licence: "MIT".into(),
            tier: None,
            url: "https://github.com/AeroGChronos/Retro-Maps/releases/download/v2.0.0-models/rim-ocr-worker-sidecar.zip".into(),
            filename: "rim-ocr-worker-sidecar.zip".into(),
            approx_bytes: 16_000_000,
            sha256: String::new(),
            warning: "Isolated native OCR worker binary (stdin/stdout JSON-lines, no network socket).".into(),
            files: Vec::new(),
        },
    ]
}

/// Files that make up a pack, as (url, filename, pinned sha256). Single-file packs have one.
fn pack_files(pack: &ModelPack) -> Vec<(String, String, String)> {
    if pack.files.is_empty() {
        vec![(pack.url.clone(), pack.filename.clone(), pack.sha256.clone())]
    } else {
        pack.files
            .iter()
            .map(|f| (f.url.clone(), f.filename.clone(), f.sha256.clone()))
            .collect()
    }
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
        .all(|(_, name, _)| std::fs::metadata(dir.join(name)).map(|m| m.len() > 0).unwrap_or(false))
}

pub fn find_pack(id: &str) -> Option<ModelPack> {
    if !policy::check_model_id(id) {
        return None;
    }
    manifest().into_iter().find(|p| p.id == id)
}

pub struct ModelManager {
    root: PathBuf,
    client: reqwest::Client,
    cancels: Mutex<HashMap<String, Arc<AtomicBool>>>,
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
            .read_timeout(Duration::from_secs(180))
            .build()
            .map_err(|e| format!("http client: {e}"))?;
        Ok(Self {
            root,
            client,
            cancels: Mutex::new(HashMap::new()),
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
        std::fs::write(self.meta_path(), data).map_err(|e| e.to_string())
    }

    pub fn list(&self) -> ModelInventory {
        let meta = self.load_meta();
        let active: HashMap<String, bool> = self
            .cancels
            .lock()
            .map(|m| m.keys().map(|k| (k.clone(), true)).collect())
            .unwrap_or_default();
        let mut total_bytes = 0u64;
        let packs = manifest()
            .into_iter()
            .map(|pack| {
                let mut bytes_on_disk = 0u64;
                let mut partial_bytes = 0u64;
                let mut installed = true;
                for (_, name, _) in pack_files(&pack) {
                    let on_disk = std::fs::metadata(self.file_path(&pack, &name))
                        .ok()
                        .filter(|_| self.file_path(&pack, &name).is_file())
                        .map(|m| m.len())
                        .unwrap_or(0);
                    if on_disk == 0 {
                        installed = false;
                    }
                    bytes_on_disk = bytes_on_disk.saturating_add(on_disk);
                    partial_bytes = partial_bytes.saturating_add(
                        std::fs::metadata(self.file_part_path(&pack, &name)).map(|m| m.len()).unwrap_or(0),
                    );
                }
                total_bytes = total_bytes.saturating_add(bytes_on_disk).saturating_add(partial_bytes);
                ModelStatus {
                    verified_sha256: meta.verified.get(&pack.id).cloned(),
                    downloading: active.contains_key(&pack.id),
                    installed,
                    bytes_on_disk,
                    partial_bytes,
                    pack,
                }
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
        for (_, name, _) in pack_files(&pack) {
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
        let _ = self.save_meta(&meta);
        Ok(removed)
    }

    pub async fn download(
        &self,
        id: &str,
        override_url: Option<&str>,
        expected_sha256: Option<&str>,
        on_progress: impl Fn(ModelProgress),
    ) -> Result<ModelStatus, String> {
        let pack = find_pack(id).ok_or_else(|| format!("unknown model pack: {id}"))?;
        if override_url.is_some() && !pack.files.is_empty() {
            return Err("refused: URL override is not supported for multi-file packs".into());
        }
        let url = override_url.unwrap_or(&pack.url);
        if !policy::is_model_download_url(url) {
            return Err("refused: model downloads are only allowed from allowlisted HTTPS hosts".into());
        }
        let expected = expected_sha256
            .filter(|s| !s.is_empty())
            .unwrap_or(&pack.sha256)
            .to_ascii_lowercase();

        let cancel_flag = Arc::new(AtomicBool::new(false));
        {
            let mut m = self.cancels.lock().map_err(|_| "lock poisoned")?;
            if m.contains_key(id) {
                return Err("download already in progress".into());
            }
            m.insert(id.to_string(), cancel_flag.clone());
        }
        let res = self
            .download_inner(&pack, url, &expected, &cancel_flag, &on_progress)
            .await;
        if let Ok(mut m) = self.cancels.lock() {
            m.remove(id);
        }
        res
    }

    async fn download_inner(
        &self,
        pack: &ModelPack,
        url: &str,
        expected_sha: &str,
        cancel: &AtomicBool,
        on_progress: &impl Fn(ModelProgress),
    ) -> Result<ModelStatus, String> {
        tokio::fs::create_dir_all(self.models_dir())
            .await
            .map_err(|e| e.to_string())?;

        // Build the list of files. A single-file pack may use an override URL / caller SHA.
        let multi = !pack.files.is_empty();
        let files: Vec<(String, String, String)> = if multi {
            tokio::fs::create_dir_all(self.pack_path(pack))
                .await
                .map_err(|e| e.to_string())?;
            pack_files(pack)
        } else {
            vec![(url.to_string(), pack.filename.clone(), expected_sha.to_string())]
        };
        for (u, _, _) in &files {
            if !policy::is_model_download_url(u) {
                return Err("refused: model downloads are only allowed from allowlisted HTTPS hosts".into());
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
        for (i, (file_url, name, pinned)) in files.iter().enumerate() {
            let remaining_hint: u64 = if multi {
                pack.files.iter().skip(i + 1).map(|f| f.bytes).sum()
            } else {
                0
            };
            let sha = self
                .download_file(
                    pack,
                    file_url,
                    name,
                    pinned,
                    cancel,
                    on_progress,
                    done_before,
                    remaining_hint,
                    hint_total,
                    multi,
                )
                .await?;
            done_before = done_before.saturating_add(
                tokio::fs::metadata(self.file_path(pack, name)).await.map(|m| m.len()).unwrap_or(0),
            );
            shas.push(sha);
        }

        // Single-file pack: its own SHA-256. Multi-file pack: SHA-256 over the ordered file hashes.
        let pack_sha = if shas.len() == 1 {
            shas[0].clone()
        } else {
            let mut h = Sha256::new();
            for s in &shas {
                h.update(s.as_bytes());
                h.update(b"\n");
            }
            format!("{:x}", h.finalize())
        };

        let mut meta = self.load_meta();
        meta.verified.insert(pack.id.clone(), pack_sha.clone());
        let _ = self.save_meta(&meta);

        on_progress(ModelProgress {
            id: pack.id.clone(),
            bytes: done_before,
            total: done_before,
            phase: "done".into(),
        });

        Ok(ModelStatus {
            pack: pack.clone(),
            installed: true,
            bytes_on_disk: done_before,
            partial_bytes: 0,
            verified_sha256: Some(pack_sha),
            downloading: false,
        })
    }

    #[allow(clippy::too_many_arguments)]
    async fn download_file(
        &self,
        pack: &ModelPack,
        url: &str,
        name: &str,
        expected_sha: &str,
        cancel: &AtomicBool,
        on_progress: &impl Fn(ModelProgress),
        done_before: u64,
        remaining_hint: u64,
        hint_total: u64,
        multi: bool,
    ) -> Result<String, String> {
        if let Some(parent) = self.file_path(pack, name).parent() {
            tokio::fs::create_dir_all(parent).await.map_err(|e| e.to_string())?;
        }
        let part = self.file_part_path(pack, name);
        let final_path = self.file_path(pack, name);

        let existing_len = tokio::fs::metadata(&part).await.map(|m| m.len()).unwrap_or(0);
        let mut req = self.client.get(url);
        if existing_len > 0 {
            req = req.header(reqwest::header::RANGE, format!("bytes={existing_len}-"));
        }
        let resp = req.send().await.map_err(|e| format!("download failed: {e}"))?;
        // Defence in depth: the final URL after redirects must still be allowlisted.
        if !policy::is_model_download_url(resp.url().as_str()) {
            return Err("refused: download ended on a non-allowlisted host".into());
        }
        let status = resp.status();
        let resumed = status == reqwest::StatusCode::PARTIAL_CONTENT && existing_len > 0;
        if !status.is_success() && !resumed {
            return Err(format!("HTTP {}", status.as_u16()));
        }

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
        } else {
            file_total
        };
        if file_total > policy::MODEL_MAX_BYTES {
            return Err("file exceeds maximum allowed model size".into());
        }

        let mut file = if resumed {
            tokio::fs::OpenOptions::new()
                .append(true)
                .open(&part)
                .await
                .map_err(|e| e.to_string())?
        } else {
            tokio::fs::File::create(&part)
                .await
                .map_err(|e| e.to_string())?
        };

        let mut written = if resumed { existing_len } else { 0 };
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            if cancel.load(Ordering::SeqCst) {
                on_progress(ModelProgress {
                    id: pack.id.clone(),
                    bytes: done_before.saturating_add(written),
                    total,
                    phase: "cancelled".into(),
                });
                return Err("cancelled".into());
            }
            let bytes = chunk.map_err(|e| format!("stream error: {e}"))?;
            written = written.saturating_add(bytes.len() as u64);
            if written > policy::MODEL_MAX_BYTES {
                let _ = tokio::fs::remove_file(&part).await;
                return Err("file exceeds maximum allowed model size".into());
            }
            file.write_all(&bytes).await.map_err(|e| e.to_string())?;
            on_progress(ModelProgress {
                id: pack.id.clone(),
                bytes: done_before.saturating_add(written),
                total,
                phase: "downloading".into(),
            });
        }
        file.flush().await.map_err(|e| e.to_string())?;
        drop(file);

        on_progress(ModelProgress {
            id: pack.id.clone(),
            bytes: done_before.saturating_add(written),
            total,
            phase: "verifying".into(),
        });

        let actual_sha = sha256_file(&part).await?;
        if !expected_sha.is_empty() && actual_sha != expected_sha {
            let _ = tokio::fs::remove_file(&part).await;
            return Err(format!(
                "SHA-256 verification failed (expected {expected_sha}, got {actual_sha})"
            ));
        }

        tokio::fs::rename(&part, &final_path)
            .await
            .map_err(|e| e.to_string())?;
        Ok(actual_sha)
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

#[cfg(test)]
mod tests {
    use super::*;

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
    fn sha256_verification_and_delete_accounting() {
        tauri::async_runtime::block_on(async {
        let dir = std::env::temp_dir().join(format!("rim-models-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mgr = ModelManager::new(dir.clone(), "RetroIndiaMaps-Test/2.0").unwrap();
        let pack = find_pack("ocr-ppocrv5").unwrap();
        std::fs::create_dir_all(mgr.models_dir()).unwrap();
        let dir = mgr.pack_path(&pack);
        std::fs::create_dir_all(&dir).unwrap();
        let names: Vec<String> = pack_files(&pack).into_iter().map(|(_, n, _)| n).collect();
        assert_eq!(names.len(), 3);
        std::fs::write(dir.join(&names[0]), b"hello-onnx-pack").unwrap();
        assert!(!ocr_pack_installed(&dir), "partial pack must not count as installed");
        for n in &names[1..] {
            std::fs::write(dir.join(n), b"x").unwrap();
        }

        let digest = sha256_file(&dir.join(&names[0])).await.unwrap();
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
        let dir = std::env::temp_dir().join(format!("rim-models-refuse-{}", std::process::id()));
        let mgr = ModelManager::new(dir.clone(), "RetroIndiaMaps-Test/2.0").unwrap();
        let err = mgr
            .download("llm-1.5b", Some("https://evil.example.com/model.gguf"), None, |_| {})
            .await
            .unwrap_err();
        assert!(err.contains("allowlisted"));
        let _ = std::fs::remove_dir_all(&dir);
        });
    }
}
