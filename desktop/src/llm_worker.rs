//! Desktop LLM sidecar supervisor (2.0.0-beta, MIT).
//! Manages on-demand downloaded `llama-server` bound strictly to 127.0.0.1 on an ephemeral port,
//! with health checks, tier switching (1.5b / 3b), clean shutdown, and graceful fallback to
//! Mode B (user's localhost Ollama / LM Studio) or No-LLM rule mode. Zero unsafe code.

use crate::models;
use serde::{Deserialize, Serialize};
use std::net::TcpListener;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tokio::process::Child;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlmStatus {
    pub running: bool,
    pub mode: String, // "sidecar" | "fallback-localhost" | "no-llm"
    pub active_tier: Option<String>,
    pub endpoint: Option<String>,
    pub sidecar_installed: bool,
    pub installed_tiers: Vec<String>,
    pub message: String,
}

struct RunningSidecar {
    child: Child,
    port: u16,
    tier: String,
}

pub struct LlmSupervisor {
    root: PathBuf,
    state: Mutex<Option<RunningSidecar>>,
    client: reqwest::Client,
}

impl LlmSupervisor {
    pub fn new(root: PathBuf) -> Self {
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .connect_timeout(Duration::from_secs(3))
            .timeout(Duration::from_secs(60))
            .build()
            .expect("loopback http client");
        Self {
            root,
            state: Mutex::new(None),
            client,
        }
    }

    pub fn sidecar_binary(&self) -> PathBuf {
        let bin = if cfg!(windows) {
            "llama-server.exe"
        } else {
            "llama-server"
        };
        self.root.join("models").join("bin").join(bin)
    }

    pub fn model_file_for_tier(&self, tier: &str) -> Option<PathBuf> {
        let pack_id = match tier {
            "1.5b" => "llm-1.5b",
            "3b" => "llm-3b",
            _ => return None,
        };
        let pack = models::find_pack(pack_id)?;
        let p = self.root.join("models").join(pack.filename);
        p.is_file().then_some(p)
    }

    pub fn installed_tiers(&self) -> Vec<String> {
        ["1.5b", "3b"]
            .into_iter()
            .filter(|t| self.model_file_for_tier(t).is_some())
            .map(String::from)
            .collect()
    }

    pub fn status(&self) -> LlmStatus {
        let sidecar_installed = self.sidecar_binary().is_file();
        let installed_tiers = self.installed_tiers();
        if let Ok(mut guard) = self.state.lock() {
            if let Some(ref mut proc) = *guard {
                match proc.child.try_wait() {
                    Ok(None) => {
                        return LlmStatus {
                            running: true,
                            mode: "sidecar".into(),
                            active_tier: Some(proc.tier.clone()),
                            endpoint: Some(format!("http://127.0.0.1:{}", proc.port)),
                            sidecar_installed,
                            installed_tiers,
                            message: format!("Local llama-server running ({}) on 127.0.0.1:{}", proc.tier, proc.port),
                        };
                    }
                    _ => {
                        *guard = None;
                    }
                }
            }
        }
        let msg = if !sidecar_installed {
            "Built-in LLM sidecar not downloaded; using No-LLM rule mode or localhost Ollama/LM Studio.".into()
        } else if installed_tiers.is_empty() {
            "No LLM model downloaded yet (download 1.5B mid-range or 3B flagship pack in Settings).".into()
        } else {
            "Local LLM ready (stopped until needed).".into()
        };
        LlmStatus {
            running: false,
            mode: "no-llm".into(),
            active_tier: None,
            endpoint: None,
            sidecar_installed,
            installed_tiers,
            message: msg,
        }
    }

    pub fn stop(&self) {
        if let Ok(mut guard) = self.state.lock() {
            if let Some(mut proc) = guard.take() {
                let _ = proc.child.start_kill();
            }
        }
    }

    pub async fn start(&self, tier: &str) -> Result<LlmStatus, String> {
        let bin = self.sidecar_binary();
        if !bin.is_file() {
            return Err("llama-server sidecar is not installed. Download it in Settings or use localhost Ollama/LM Studio.".into());
        }
        let model = self
            .model_file_for_tier(tier)
            .ok_or_else(|| format!("LLM tier '{tier}' is not downloaded yet."))?;

        self.stop();
        let port = pick_loopback_port()?;
        let threads = std::thread::available_parallelism()
            .map(|n| (n.get() / 2).clamp(2, 8))
            .unwrap_or(4);

        let mut cmd = tokio::process::Command::new(&bin);
        if let Some(bin_dir) = bin.parent() {
            cmd.current_dir(bin_dir);
            #[cfg(unix)]
            {
                let mut ld = bin_dir.as_os_str().to_os_string();
                if let Some(prev) = std::env::var_os("LD_LIBRARY_PATH") {
                    if !prev.is_empty() {
                        ld.push(":");
                        ld.push(prev);
                    }
                }
                cmd.env("LD_LIBRARY_PATH", ld);
            }
        }
        let child = cmd
            .arg("--model")
            .arg(&model)
            .arg("--host")
            .arg("127.0.0.1")
            .arg("--port")
            .arg(port.to_string())
            .arg("--ctx-size")
            .arg("4096")
            .arg("--threads")
            .arg(threads.to_string())
            .kill_on_drop(true)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn()
            .map_err(|e| format!("failed to launch llama-server: {e}"))?;

        {
            let mut guard = self.state.lock().map_err(|_| "lock poisoned")?;
            *guard = Some(RunningSidecar {
                child,
                port,
                tier: tier.to_string(),
            });
        }

        // Wait up to 25 seconds for /health on loopback (4B models take several seconds on CPU).
        let health_url = format!("http://127.0.0.1:{port}/health");
        for _ in 0..100 {
            if let Ok(mut guard) = self.state.lock() {
                if let Some(ref mut proc) = *guard {
                    if let Ok(Some(_)) = proc.child.try_wait() {
                        *guard = None;
                        return Err("llama-server exited before becoming ready".into());
                    }
                }
            }
            if let Ok(r) = self.client.get(&health_url).send().await {
                if r.status().is_success() {
                    return Ok(self.status());
                }
            }
            tokio::time::sleep(Duration::from_millis(250)).await;
        }
        Ok(self.status())
    }

    pub async fn chat(&self, body_json: &str) -> Result<String, String> {
        let endpoint = {
            let guard = self.state.lock().map_err(|_| "lock poisoned")?;
            guard
                .as_ref()
                .map(|p| format!("http://127.0.0.1:{}/v1/chat/completions", p.port))
                .ok_or_else(|| "local LLM sidecar is not running".to_string())?
        };
        let resp = self
            .client
            .post(&endpoint)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .body(body_json.to_string())
            .send()
            .await
            .map_err(|e| format!("sidecar request failed: {e}"))?;
        if !resp.status().is_success() {
            return Err(format!("sidecar HTTP {}", resp.status().as_u16()));
        }
        resp.text().await.map_err(|e| e.to_string())
    }
}

impl Drop for LlmSupervisor {
    fn drop(&mut self) {
        self.stop();
    }
}

pub fn pick_loopback_port() -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    drop(listener);
    Ok(port)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn picks_ephemeral_loopback_port() {
        let port = pick_loopback_port().unwrap();
        assert!(port > 1024);
    }

    #[test]
    fn status_degrades_gracefully_when_sidecar_not_installed() {
        let dir = std::env::temp_dir().join(format!("rim-llm-test-{}", std::process::id()));
        let sup = LlmSupervisor::new(dir.clone());
        let st = sup.status();
        assert!(!st.running);
        assert!(!st.sidecar_installed);
        assert_eq!(st.mode, "no-llm");
        assert!(st.installed_tiers.is_empty());
    }

    #[test]
    fn start_fails_cleanly_without_binary() {
        let dir = std::env::temp_dir().join(format!("rim-llm-nobin-{}", std::process::id()));
        let sup = LlmSupervisor::new(dir);
        let err = tauri::async_runtime::block_on(sup.start("1.5b")).unwrap_err();
        assert!(err.contains("not installed"));
    }
}
