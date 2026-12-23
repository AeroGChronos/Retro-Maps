//! Keyless smart-search lookups and strictly-local (loopback-only) LLM bridge (MIT).
//! Keeps the page CSP unchanged: external lookup hosts are contacted only from Rust through
//! an explicit allowlist with redirect re-validation, size caps, timeouts, and per-host rate limits.

use crate::policy;
use futures_util::StreamExt;
use std::collections::HashMap;
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;
use url::Url;

const LOOKUP_TIMEOUT: Duration = Duration::from_secs(12);
const LLM_TIMEOUT: Duration = Duration::from_secs(60);
const NOMINATIM_MIN_GAP: Duration = Duration::from_millis(1100);

static RATE_LIMIT: OnceLock<Mutex<HashMap<&'static str, Instant>>> = OnceLock::new();

async fn throttle(host: &'static str, min_gap: Duration) {
    let map = RATE_LIMIT.get_or_init(|| Mutex::new(HashMap::new()));
    let wait = {
        let mut g = map.lock().await;
        let now = Instant::now();
        let next = match g.get(host) {
            Some(prev) => {
                let elapsed = now.saturating_duration_since(*prev);
                if elapsed < min_gap {
                    let rem = min_gap - elapsed;
                    g.insert(host, now + rem);
                    rem
                } else {
                    g.insert(host, now);
                    Duration::ZERO
                }
            }
            None => {
                g.insert(host, now);
                Duration::ZERO
            }
        };
        next
    };
    if !wait.is_zero() {
        tokio::time::sleep(wait).await;
    }
}

/// Build an allowlisted lookup URL from a logical source name and query string.
/// Pure function so it can be unit-tested without network access.
pub fn build_lookup_url(source: &str, query: &str) -> Result<(Url, &'static str), String> {
    let q = query.trim();
    if q.is_empty() || q.len() > 300 {
        return Err("lookup query must be 1..300 characters".into());
    }
    let (mut url, host_key) = match source {
        "wikipedia_search" => {
            let mut u = Url::parse("https://en.wikipedia.org/w/api.php").unwrap();
            u.query_pairs_mut()
                .append_pair("action", "query")
                .append_pair("list", "search")
                .append_pair("srlimit", "6")
                .append_pair("format", "json")
                .append_pair("srsearch", q);
            (u, "en.wikipedia.org")
        }
        "wikipedia_coords" => {
            let mut u = Url::parse("https://en.wikipedia.org/w/api.php").unwrap();
            u.query_pairs_mut()
                .append_pair("action", "query")
                .append_pair("prop", "coordinates|extracts")
                .append_pair("exintro", "1")
                .append_pair("explaintext", "1")
                .append_pair("exsentences", "2")
                .append_pair("redirects", "1")
                .append_pair("format", "json")
                .append_pair("titles", q);
            (u, "en.wikipedia.org")
        }
        "wikidata_search" => {
            let mut u = Url::parse("https://www.wikidata.org/w/api.php").unwrap();
            u.query_pairs_mut()
                .append_pair("action", "wbsearchentities")
                .append_pair("language", "en")
                .append_pair("limit", "6")
                .append_pair("format", "json")
                .append_pair("search", q);
            (u, "www.wikidata.org")
        }
        "wikidata_entities" => {
            // Expect pipe-separated Q-IDs only, e.g. "Q123|Q456"
            if !q.split('|').all(|id| {
                id.len() >= 2
                    && id.len() <= 16
                    && id.starts_with('Q')
                    && id[1..].bytes().all(|b| b.is_ascii_digit())
            }) {
                return Err("wikidata_entities requires pipe-separated Q-IDs".into());
            }
            let mut u = Url::parse("https://www.wikidata.org/w/api.php").unwrap();
            u.query_pairs_mut()
                .append_pair("action", "wbgetentities")
                .append_pair("props", "labels|aliases|descriptions|claims")
                .append_pair("languages", "en")
                .append_pair("format", "json")
                .append_pair("ids", q);
            (u, "www.wikidata.org")
        }
        "nominatim" => {
            let mut u = Url::parse("https://nominatim.openstreetmap.org/search").unwrap();
            u.query_pairs_mut()
                .append_pair("format", "jsonv2")
                .append_pair("limit", "6")
                .append_pair("addressdetails", "1")
                .append_pair("q", q);
            (u, "nominatim.openstreetmap.org")
        }
        "duckduckgo" => {
            let mut u = Url::parse("https://api.duckduckgo.com/").unwrap();
            u.query_pairs_mut()
                .append_pair("format", "json")
                .append_pair("no_html", "1")
                .append_pair("no_redirect", "1")
                .append_pair("q", q);
            (u, "api.duckduckgo.com")
        }
        "zenodo_record" => {
            if !q.bytes().all(|b| b.is_ascii_digit()) || q.len() > 16 {
                return Err("zenodo_record requires a numeric record id".into());
            }
            let u = Url::parse(&format!("https://zenodo.org/api/records/{q}"))
                .map_err(|_| "invalid zenodo record url".to_string())?;
            (u, "zenodo.org")
        }
        _ => return Err(format!("unsupported lookup source: {source}")),
    };
    url.set_fragment(None);
    if !policy::is_lookup_url(url.as_str()) {
        return Err("lookup URL failed host allowlist check".into());
    }
    Ok((url, host_key))
}

async fn read_capped_text(resp: reqwest::Response, max_bytes: usize) -> Result<String, String> {
    if let Some(len) = resp.content_length() {
        if len > max_bytes as u64 {
            return Err(format!("response too large ({len} bytes)"));
        }
    }
    let mut stream = resp.bytes_stream();
    let mut buf = Vec::new();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("read error: {e}"))?;
        if buf.len().saturating_add(bytes.len()) > max_bytes {
            return Err("response exceeded size cap".into());
        }
        buf.extend_from_slice(&bytes);
    }
    String::from_utf8(buf).map_err(|_| "response is not valid UTF-8".into())
}

pub async fn fetch_lookup(source: &str, query: &str, ua: &str) -> Result<String, String> {
    let (url, host_key) = build_lookup_url(source, query)?;
    if host_key == "nominatim.openstreetmap.org" {
        throttle("nominatim.openstreetmap.org", NOMINATIM_MIN_GAP).await;
    }
    let client = reqwest::Client::builder()
        .user_agent(ua)
        .timeout(LOOKUP_TIMEOUT)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 3 {
                attempt.error("too many redirects")
            } else if policy::is_lookup_url(attempt.url().as_str()) {
                attempt.follow()
            } else {
                attempt.error("redirect outside lookup host allowlist")
            }
        }))
        .build()
        .map_err(|e| format!("http client error: {e}"))?;

    let resp = client
        .get(url)
        .header("Accept", "application/json")
        .send()
        .await
        .map_err(|e| format!("lookup request failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("lookup HTTP {}", resp.status().as_u16()));
    }
    read_capped_text(resp, policy::LOOKUP_MAX_BYTES as usize).await
}

/// Strictly local (loopback-only) OpenAI-compatible HTTP call for Mode B (Ollama / LM Studio).
/// Non-loopback endpoints are refused before any network request is made.
pub async fn call_local_llm(endpoint: &str, body_json: &str, ua: &str) -> Result<String, String> {
    if !policy::is_loopback_llm_url(endpoint) {
        return Err("refused: local LLM endpoint must be http://127.0.0.1, http://localhost, or http://[::1]".into());
    }
    if body_json.len() > 256 * 1024 {
        return Err("LLM request body too large".into());
    }
    let client = reqwest::Client::builder()
        .user_agent(ua)
        .timeout(LLM_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| format!("http client error: {e}"))?;

    let req = if body_json.trim().is_empty() {
        client.get(endpoint).header("Accept", "application/json")
    } else {
        client
            .post(endpoint)
            .header("Content-Type", "application/json")
            .header("Accept", "application/json")
            .body(body_json.to_string())
    };
    let resp = req
        .send()
        .await
        .map_err(|e| format!("local LLM connection failed: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("local LLM HTTP {}", resp.status().as_u16()));
    }
    read_capped_text(resp, policy::LOOKUP_MAX_BYTES as usize).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_allowlisted_lookup_urls() {
        let (u, h) = build_lookup_url("wikipedia_search", "Teesta Bazaar").unwrap();
        assert_eq!(h, "en.wikipedia.org");
        assert!(u.as_str().starts_with("https://en.wikipedia.org/w/api.php?"));
        assert!(policy::is_lookup_url(u.as_str()));

        let (u2, _) = build_lookup_url("wikidata_entities", "Q123|Q4567").unwrap();
        assert!(u2.as_str().contains("Q123"));
        assert!(build_lookup_url("wikidata_entities", "Q123&evil=1").is_err());

        let (u3, _) = build_lookup_url("nominatim", "Siliguri Road").unwrap();
        assert!(u3.as_str().starts_with("https://nominatim.openstreetmap.org/search?"));

        let (u4, _) = build_lookup_url("duckduckgo", "Darjeeling Himalayan Railway").unwrap();
        assert!(u4.as_str().starts_with("https://api.duckduckgo.com/?"));

        let (u5, _) = build_lookup_url("zenodo_record", "8030068").unwrap();
        assert_eq!(u5.as_str(), "https://zenodo.org/api/records/8030068");
        assert!(build_lookup_url("zenodo_record", "../etc").is_err());

        assert!(build_lookup_url("google", "Siliguri").is_err());
        assert!(build_lookup_url("wikipedia_search", "   ").is_err());
    }
}
