//! Scan downloads (what @capacitor/filesystem downloadFile does on Android), MIT.
//! The app's own User-Agent, https-only redirects to the two scan hosts, size limit, JPEG checks, .part then rename.

use crate::policy::{self, Target};
use futures_util::StreamExt;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub url: String,
    pub bytes: u64,
    pub content_length: u64,
}

pub fn client(ua: &str) -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .user_agent(ua)
        .https_only(false) // remapped test URLs are http://127.0.0.1; real URLs are checked by is_download_url first
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() > 5 {
                attempt.error("too many redirects")
            } else if policy::is_download_url(attempt.url().as_str()) {
                attempt.follow()
            } else {
                let host = attempt.url().host_str().unwrap_or("?").to_string();
                attempt.error(format!("refused a redirect to {host}"))
            }
        }))
        .connect_timeout(Duration::from_secs(120))
        .read_timeout(Duration::from_secs(300))
        .build()
}

fn describe(e: &reqwest::Error) -> String {
    use std::error::Error;
    if e.is_redirect() {
        let mut src = e.source();
        while let Some(s) = src {
            let m = s.to_string();
            if m.contains("redirect") {
                return m;
            }
            src = s.source();
        }
        return "refused a redirect".into();
    }
    if e.is_timeout() {
        return "the server did not answer in time".into();
    }
    if e.is_connect() {
        return "could not connect to the server".into();
    }
    "network error".into()
}

async fn read_ends(file: &Path, size: u64) -> std::io::Result<(Vec<u8>, Vec<u8>)> {
    let mut f = tokio::fs::File::open(file).await?;
    let mut head = vec![0u8; 3];
    f.read_exact(&mut head).await?;
    let n = size.min(1024);
    f.seek(std::io::SeekFrom::Start(size - n)).await?;
    let mut tail = vec![0u8; n as usize];
    f.read_exact(&mut tail).await?;
    Ok((head, tail))
}

pub async fn run(
    client: &reqwest::Client,
    wire_url: &str,
    shown_url: &str,
    root: &Path,
    t: &Target,
    progress: impl Fn(Progress),
) -> Result<u64, String> {
    let res = client
        .get(wire_url)
        .header(reqwest::header::ACCEPT, "image/jpeg,image/*")
        .send()
        .await
        .map_err(|e| describe(&e))?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status().as_u16()));
    }
    let total = res.content_length().unwrap_or(0);
    if total > policy::MAX_BYTES {
        return Err("file too large".into());
    }
    let dir = root.join(t.dir.folder());
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("could not create the folder: {e}"))?;
    let final_path = t.file(root);
    let tmp: PathBuf = dir.join(format!("{}.part", t.name));
    let r = async {
        let mut out = tokio::fs::File::create(&tmp)
            .await
            .map_err(|e| format!("could not write the file: {e}"))?;
        let mut stream = res.bytes_stream();
        let (mut bytes, mut last) = (0u64, Instant::now() - Duration::from_secs(1));
        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|e| {
                if e.is_timeout() {
                    "download stalled".to_string()
                } else {
                    describe(&e)
                }
            })?;
            bytes += chunk.len() as u64;
            if bytes > policy::MAX_BYTES {
                return Err("file too large".to_string());
            }
            out.write_all(&chunk)
                .await
                .map_err(|e| format!("could not write the file: {e}"))?;
            if last.elapsed() > Duration::from_millis(150) {
                last = Instant::now();
                progress(Progress {
                    url: shown_url.into(),
                    bytes,
                    content_length: total,
                });
            }
        }
        out.flush()
            .await
            .map_err(|e| format!("could not write the file: {e}"))?;
        out.sync_all().await.ok();
        drop(out);
        progress(Progress {
            url: shown_url.into(),
            bytes,
            content_length: if total > 0 { total } else { bytes },
        });
        if bytes >= 3 {
            // reject block pages and truncated files here too; store.js repeats the check through rimfile:
            let (head, tail) = read_ends(&tmp, bytes)
                .await
                .map_err(|e| format!("could not read the file: {e}"))?;
            if !policy::is_jpeg_head(&head) {
                return Err(
                    "it is not a JPEG image (the server may have sent an error or bot-check page)"
                        .into(),
                );
            }
            if !policy::has_jpeg_end(&tail) {
                return Err("the JPEG is incomplete (download cut short)".into());
            }
        }
        tokio::fs::rename(&tmp, &final_path)
            .await
            .map_err(|e| format!("could not save the file: {e}"))?;
        Ok(bytes)
    }
    .await;
    if r.is_err() {
        let _ = tokio::fs::remove_file(&tmp).await;
    }
    r
}
