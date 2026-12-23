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
        },
        ModelPack {
            id: "ocr-ppocrv5".into(),
            kind: "ocr".into(),
            label: "PaddleOCR PP-OCRv5 Latin ONNX Pack".into(),
            licence: "Apache-2.0".into(),
            tier: None,
            url: "https://github.com/AeroGChronos/Retro-Maps/releases/download/v2.0.0-models/ppocrv5-latin-onnx.zip".into(),
            filename: "ppocrv5-latin-onnx.zip".into(),
            approx_bytes: 13_600_000,
            sha256: String::new(),
            warning: "Native ONNX Runtime pack (~13 MB) for crash-safe full-resolution tiled text reading on SoI & AMS sheets.".into(),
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
        },
    ]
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

    pub fn pack_path(&self, pack: &ModelPack) -> PathBuf {
        self.models_dir().join(&pack.filename)
    }

    pub fn part_path(&self, pack: &ModelPack) -> PathBuf {
        self.models_dir().join(format!("{}.part", pack.filename))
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
                let p = self.pack_path(&pack);
                let part = self.part_path(&pack);
                let bytes_on_disk = std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0);
                let partial_bytes = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
                let installed = p.is_file() && bytes_on_disk > 0;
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
        for p in [self.pack_path(&pack), self.part_path(&pack)] {
            if p.exists() {
                std::fs::remove_file(&p).map_err(|e| e.to_string())?;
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
        let part = self.part_path(pack);
        let final_path = self.pack_path(pack);

        let existing_len = tokio::fs::metadata(&part).await.map(|m| m.len()).unwrap_or(0);
        let mut req = self.client.get(url);
        if existing_len > 0 {
            req = req.header(reqwest::header::RANGE, format!("bytes={existing_len}-"));
        }
        let resp = req.send().await.map_err(|e| format!("download failed: {e}"))?;
        let status = resp.status();
        let resumed = status == reqwest::StatusCode::PARTIAL_CONTENT && existing_len > 0;
        if !status.is_success() && !resumed {
            return Err(format!("HTTP {}", status.as_u16()));
        }

        let content_len = resp.content_length().unwrap_or(0);
        let total = if resumed {
            existing_len.saturating_add(content_len)
        } else {
            content_len
        };
        if total > policy::MODEL_MAX_BYTES {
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
                    bytes: written,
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
                bytes: written,
                total,
                phase: "downloading".into(),
            });
        }
        file.flush().await.map_err(|e| e.to_string())?;
        drop(file);

        on_progress(ModelProgress {
            id: pack.id.clone(),
            bytes: written,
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

        let mut meta = self.load_meta();
        meta.verified.insert(pack.id.clone(), actual_sha.clone());
        let _ = self.save_meta(&meta);

        on_progress(ModelProgress {
            id: pack.id.clone(),
            bytes: written,
            total: written,
            phase: "done".into(),
        });

        Ok(ModelStatus {
            pack: pack.clone(),
            installed: true,
            bytes_on_disk: written,
            partial_bytes: 0,
            verified_sha256: Some(actual_sha),
            downloading: false,
        })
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
        }
    }

    #[test]
    fn sha256_verification_and_delete_accounting() {
        tauri::async_runtime::block_on(async {
        let dir = std::env::temp_dir().join(format!("rim-models-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let mgr = ModelManager::new(dir.clone(), "RetroIndiaMaps-Test/2.0").unwrap();
        let pack = find_pack("ocr-ppocrv5").unwrap();
        std::fs::create_dir_all(mgr.models_dir()).unwrap();
        let p = mgr.pack_path(&pack);
        std::fs::write(&p, b"hello-onnx-pack").unwrap();

        let digest = sha256_file(&p).await.unwrap();
        assert_eq!(digest.len(), 64);

        let inv = mgr.list();
        assert_eq!(inv.total_bytes, 15);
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
