//! Pure validation rules for the desktop app (MIT). No Tauri types here, so everything is unit-tested.

use std::path::{Path, PathBuf};
use url::Url;

/// Hosts the app may download scans from (the catalogue only links to these two).
pub const DOWNLOAD_HOSTS: [&str; 2] = ["zenodo.org", "maps.lib.utexas.edu"];
/// Links that may be handed to the system browser. https only; anything else is dropped.
pub const EXTERNAL_HOSTS: [&str; 26] = [
    "wikipedia.org",
    "wikimedia.org",
    "github.com",
    "zenodo.org",
    "maps.lib.utexas.edu",
    "openstreetmap.org",
    "geonames.org",
    "leafletjs.com",
    "capacitorjs.com",
    "tauri.app",
    "webkitgtk.org",
    "cse.google.com",
    "duckduckgo.com",
    "fibis.org",
    "openverse.org",
    "flickr.com",
    "archive.org",
    "davidrumsey.com",
    "maps.nls.uk",
    "eap.bl.uk",
    "indianculture.gov.in",
    "irfca.org",
    "indiarailinfo.com",
    "sahapedia.org",
    "oldmapsonline.org",
    "openhistoricalmap.org",
];
/// Keyless smart-search lookup hosts (2.0.0-beta). Strictly https, no Google/ArcGIS API keys.
pub const LOOKUP_HOSTS: [&str; 7] = [
    "en.wikipedia.org",
    "www.wikidata.org",
    "nominatim.openstreetmap.org",
    "api.duckduckgo.com",
    "zenodo.org",
    "maps.lib.utexas.edu",
    "wiki.fibis.org",
];
/// Allowlisted HTTPS hosts for on-demand LLM model, OCR pack, and desktop sidecar downloads (2.0.0-beta).
pub const MODEL_HOSTS: [&str; 5] = [
    "huggingface.co",
    "hf.co",
    "github.com",
    "objects.githubusercontent.com",
    "release-assets.githubusercontent.com",
];
/// Hugging Face serves model files from regional CDN hosts under hf.co
/// (e.g. us.aws.cdn.hf.co, *.cdn.hf.co, *.xethub.hf.co). Only a real subdomain of
/// hf.co matches: the leading dot stops suffix spoofs such as "evilhf.co".
pub fn is_model_host(h: &str) -> bool {
    MODEL_HOSTS.contains(&h) || (h.len() > 6 && h.ends_with(".hf.co"))
}
/// Maximum size for a single on-demand model/sidecar pack (4 GB).
pub const MODEL_MAX_BYTES: u64 = 4 * 1024 * 1024 * 1024;
/// Response size cap for lookup and local-LLM JSON responses (2 MB).
pub const LOOKUP_MAX_BYTES: u64 = 2 * 1024 * 1024;
/// The largest catalogued scan is well under 100 MB.
pub const MAX_BYTES: u64 = 400 * 1024 * 1024;
/// Custom protocol that serves saved scans to the page.
pub const FILE_SCHEME: &str = "rimfile";
/// Windows portable build: data folder next to the .exe.
pub const PORTABLE_DATA: &str = "RetroIndiaMaps-data";
pub const REPO_URL: &str = "https://github.com/AeroGChronos/Retro-Maps";

/// Logical directory (as store.js names it) -> folder under the data root.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Dir {
    Data,
    Cache,
}
impl Dir {
    pub fn parse(s: &str) -> Option<Dir> {
        match s {
            "DATA" => Some(Dir::Data),
            "CACHE" => Some(Dir::Cache),
            _ => None,
        }
    }
    /// Folder under the data root.
    pub fn folder(self) -> &'static str {
        match self {
            Dir::Data => "sheets",
            Dir::Cache => "viewcache",
        }
    }
    /// The path prefix store.js uses for each directory, also used in rimfile URLs.
    pub fn prefix(self) -> &'static str {
        match self {
            Dir::Data => "sheets",
            Dir::Cache => "view",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    pub dir: Dir,
    pub name: String,
}
impl Target {
    pub fn file(&self, root: &Path) -> PathBuf {
        root.join(self.dir.folder()).join(&self.name)
    }
    /// File name without .jpg (names are validated, so this is plain [a-z0-9_]).
    pub fn stem(&self) -> &str {
        self.name.strip_suffix(".jpg").unwrap_or(&self.name)
    }
    /// The scan's zoom pyramid: <root>/tiles/<sheets|view>/<stem>
    pub fn tiles_dir(&self, root: &Path) -> PathBuf {
        root.join("tiles").join(self.dir.prefix()).join(self.stem())
    }
}

fn https_host(u: &str) -> Option<String> {
    let p = Url::parse(u).ok()?;
    if p.scheme() != "https" || !p.username().is_empty() || p.password().is_some() {
        return None;
    }
    // Url drops the default port, so any explicit port here is not 443.
    if p.port().is_some() {
        return None;
    }
    match p.host()? {
        url::Host::Domain(d) => Some(d.to_ascii_lowercase()),
        _ => None,
    }
}

pub fn is_download_url(u: &str) -> bool {
    https_host(u).is_some_and(|h| DOWNLOAD_HOSTS.contains(&h.as_str()))
}

pub fn is_lookup_url(u: &str) -> bool {
    https_host(u).is_some_and(|h| LOOKUP_HOSTS.contains(&h.as_str()))
}

pub fn is_model_download_url(u: &str) -> bool {
    https_host(u).is_some_and(|h| is_model_host(&h))
}

pub fn check_model_id(id: &str) -> bool {
    (1..=48).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
        && !id.contains("..")
}


pub fn is_external_url(u: &str) -> bool {
    https_host(u).is_some_and(|h| {
        EXTERNAL_HOSTS
            .iter()
            .any(|e| h == *e || h.ends_with(&format!(".{e}")))
    })
}

/// v22: pages that may load inside the separate FIBIwiki article window: https on FIBIS hosts only.
pub fn is_fibis_page_url(u: &Url) -> bool {
    u.scheme() == "https"
        && u.username().is_empty()
        && u.password().is_none()
        && u.port().is_none()
        && matches!(u.host_str(), Some("wiki.fibis.org") | Some("fibis.org") | Some("www.fibis.org"))
}

/// The app's own pages: tauri://localhost (Linux, macOS) and http(s)://tauri.localhost (Windows).
pub fn is_app_url(u: &Url) -> bool {
    let host = u.host_str().unwrap_or("");
    u.port().is_none()
        && u.username().is_empty()
        && match u.scheme() {
            "tauri" => host == "localhost",
            "http" | "https" => host == "tauri.localhost",
            _ => false,
        }
}

/// File names come from store.js fname(): s_<1-8 hex>[_<1-48 letters, digits, underscores>].jpg
pub fn is_valid_name(name: &str) -> bool {
    let Some(stem) = name.strip_prefix("s_").and_then(|s| s.strip_suffix(".jpg")) else {
        return false;
    };
    let (hash, rest) = match stem.find('_') {
        Some(i) => (&stem[..i], Some(&stem[i + 1..])),
        None => (stem, None),
    };
    let hash_ok = (1..=8).contains(&hash.len())
        && hash.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    let rest_ok = rest.is_none_or(|r| {
        (1..=48).contains(&r.len()) && r.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
    });
    hash_ok && rest_ok
}

/// Validates (directory, path) from the page and returns the target, or None.
pub fn check_target(directory: &str, path: &str) -> Option<Target> {
    let dir = Dir::parse(directory)?;
    let name = path.strip_prefix(dir.prefix())?.strip_prefix('/')?;
    is_valid_name(name).then(|| Target {
        dir,
        name: name.to_string(),
    })
}

/// The URL the page loads a saved file from.
pub fn file_url(t: &Target, windows: bool) -> String {
    if windows {
        format!(
            "http://{FILE_SCHEME}.localhost/{}/{}",
            t.dir.prefix(),
            t.name
        )
    } else {
        format!("{FILE_SCHEME}://localhost/{}/{}", t.dir.prefix(), t.name)
    }
}

/// Leaflet URL template for a scan's tiles ({z}, {x}, {y} are filled in by Leaflet).
pub fn tile_url(t: &Target, windows: bool) -> String {
    let base = if windows {
        format!("http://{FILE_SCHEME}.localhost")
    } else {
        format!("{FILE_SCHEME}://localhost")
    };
    format!(
        "{base}/tiles/{}/{}/{{z}}/{{x}}_{{y}}.jpg",
        t.dir.prefix(),
        t.stem()
    )
}

fn small_number(s: &str, max_digits: usize) -> Option<u32> {
    (!s.is_empty() && s.len() <= max_digits && s.bytes().all(|b| b.is_ascii_digit()))
        .then(|| s.parse().ok())
        .flatten()
}

/// /tiles/<sheets|view>/<stem>/<z>/<x>_<y>.jpg -> the tile file, relative to the data root.
pub fn tile_from_uri_path(path: &str) -> Option<PathBuf> {
    let mut it = path.strip_prefix("/tiles/")?.split('/');
    let (pre, stem, z, file) = (it.next()?, it.next()?, it.next()?, it.next()?);
    if it.next().is_some() {
        return None;
    }
    let dir = match pre {
        "sheets" => "DATA",
        "view" => "CACHE",
        _ => return None,
    };
    let t = check_target(dir, &format!("{pre}/{stem}.jpg"))?;
    let z = small_number(z, 2).filter(|z| *z <= 24)?;
    let (x, y) = file.strip_suffix(".jpg")?.split_once('_')?;
    let (x, y) = (small_number(x, 5)?, small_number(y, 5)?);
    Some(
        PathBuf::from("tiles")
            .join(pre)
            .join(t.stem())
            .join(z.to_string())
            .join(format!("{x}_{y}.jpg")),
    )
}

/// /<sheets|view>/<name> -> target
pub fn file_from_uri_path(path: &str) -> Option<Target> {
    let p = path.strip_prefix('/')?;
    let (pre, name) = p.split_once('/')?;
    match pre {
        "sheets" => check_target("DATA", p),
        "view" => check_target("CACHE", p),
        _ => None,
    }
    .filter(|t| t.name == name)
}

pub fn is_jpeg_head(b: &[u8]) -> bool {
    b.len() >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF
}

/// An end-of-image marker somewhere in the last bytes (some scans have trailing padding).
pub fn has_jpeg_end(tail: &[u8]) -> bool {
    tail.windows(2).any(|w| w == [0xFF, 0xD9])
}

pub fn platform_label(windows: bool) -> &'static str {
    if windows {
        "Windows"
    } else {
        "Linux"
    }
}

/// The app's own non-browser User-Agent for scan downloads (store.js builds the same string).
pub fn user_agent(version: &str, windows: bool) -> String {
    format!(
        "RetroIndiaMaps/{version} ({}; open-source historical map viewer; +{REPO_URL})",
        platform_label(windows)
    )
}

/// Windows portable build: keep everything in RetroIndiaMaps-data next to the .exe when that folder exists or
/// can be created there and can actually be written (checked with a probe file, because Windows access checks
/// don't reflect folder ACLs). Returns None to keep the default (%APPDATA%\com.aerogenin.retroindiamaps).
pub fn portable_data_dir(exe_dir: &Path) -> Option<PathBuf> {
    let dir = exe_dir.join(PORTABLE_DATA);
    let probe = dir.join(".write-test");
    std::fs::create_dir_all(&dir).ok()?;
    std::fs::write(&probe, b"ok").ok()?;
    std::fs::remove_file(&probe).ok()?;
    Some(dir)
}

/// Test builds only: map https://<scan host> to a local fixture server, from RIM_TEST_REMAP JSON.
pub fn remap(url: &str, map: &[(String, String)]) -> String {
    let Ok(u) = Url::parse(url) else {
        return url.to_string();
    };
    let origin = u.origin().ascii_serialization();
    match map.iter().find(|(from, _)| *from == origin) {
        Some((_, to)) => {
            let mut s = to.trim_end_matches('/').to_string();
            s.push_str(u.path());
            if let Some(q) = u.query() {
                s.push('?');
                s.push_str(q);
            }
            s
        }
        None => url.to_string(),
    }
}

/// The DevTools port from a WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS value: exactly `--remote-debugging-port=N`
/// (N 1024..=65535) among space-separated arguments, else None.
pub fn devtools_port(args: &str) -> Option<u16> {
    args.split_whitespace()
        .find_map(|a| a.strip_prefix("--remote-debugging-port="))
        .filter(|n| !n.is_empty() && n.len() <= 5 && n.bytes().all(|b| b.is_ascii_digit()))
        .and_then(|n| n.parse::<u16>().ok())
        .filter(|&p| p >= 1024)
}

/// Saved main-window geometry (physical pixels), kept in <data>/window.json between runs.
#[derive(serde::Serialize, serde::Deserialize, Clone, Copy, Debug, PartialEq, Eq)]
pub struct Geometry {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    #[serde(default)]
    pub max: bool,
}

/// Reads saved geometry; anything odd (wrong types, absurd sizes or positions) is ignored.
pub fn parse_geometry(s: &str) -> Option<Geometry> {
    let g: Geometry = serde_json::from_str(s).ok()?;
    let sane = (200..=16384).contains(&g.w)
        && (200..=16384).contains(&g.h)
        && g.x.abs() <= 100_000
        && g.y.abs() <= 100_000;
    sane.then_some(g)
}

/// True when the window's title bar would be on one of the monitors (x, y, width, height), so it can be grabbed.
pub fn geometry_visible(g: &Geometry, monitors: &[(i32, i32, u32, u32)]) -> bool {
    let (tx0, tx1, ty0, ty1) = (
        g.x as i64 + 40,
        g.x as i64 + g.w as i64 - 40,
        g.y as i64,
        g.y as i64 + 40,
    );
    monitors.iter().any(|&(mx, my, mw, mh)| {
        let (mx0, my0, mx1, my1) = (
            mx as i64,
            my as i64,
            mx as i64 + mw as i64,
            my as i64 + mh as i64,
        );
        tx1 > mx0 && tx0 < mx1 && ty1 > my0 && ty0 < my1
    })
}

#[cfg(test)]
/// The CSP from the meta tag in index.html (the same policy is set in tauri.conf.json; a test checks they match).
pub fn csp_from_html(html: &str) -> Option<&str> {
    let i = html.find("http-equiv=\"Content-Security-Policy\"")?;
    let rest = &html[i..];
    let c = rest.find("content=\"")? + 9;
    let end = rest[c..].find('"')?;
    Some(&rest[c..c + end])
}

/* ---------- 1.3.2: exports (KMZ for Google Earth, finds as KML/GPX/CSV) and "open in other map apps" ---------- */

/// Export file names made by the page: letters, digits, space, '_', '-', '.', '(', ')', ending in .kmz .kml .gpx or .csv.
pub fn is_export_name(name: &str) -> bool {
    let Some((stem, ext)) = name.rsplit_once('.') else {
        return false;
    };
    if !matches!(ext, "kmz" | "kml" | "gpx" | "csv") {
        return false;
    }
    // Windows device names (CON, NUL, COM1, …) are not files, even with an extension after them (1.3.3 audit)
    let base = stem
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    let device = matches!(base.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || ((base.starts_with("COM") || base.starts_with("LPT"))
            && base.len() == 4
            && base.as_bytes()[3].is_ascii_digit());
    (1..=100).contains(&stem.chars().count())
        && !device
        && !stem.starts_with('.')
        && !stem.contains("..")
        && stem
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, ' ' | '_' | '-' | '.' | '(' | ')'))
}

/// Links that open a spot in another map app: https Google Maps URLs of the search form, or geo: URIs with coordinates.
pub fn is_map_app_link(u: &str) -> bool {
    if let Some(rest) = u.strip_prefix("geo:") {
        let coords = rest.split('?').next().unwrap_or("");
        let mut it = coords.split(',');
        let ok = |s: Option<&str>| {
            s.is_some_and(|v| {
                !v.is_empty()
                    && v.len() <= 20
                    && v.bytes()
                        .all(|b| b.is_ascii_digit() || b == b'.' || b == b'-')
                    && v.parse::<f64>().is_ok()
            })
        };
        return ok(it.next())
            && ok(it.next())
            && it.next().is_none()
            && rest.len() <= 120
            && rest.bytes().all(|b| {
                b.is_ascii_alphanumeric()
                    || matches!(b, b'.' | b',' | b'-' | b'?' | b'=' | b'(' | b')' | b'+')
            });
    }
    let Ok(url) = Url::parse(u) else { return false };
    https_host(u).is_some_and(|h| h == "www.google.com")
        && url.path() == "/maps/search/"
        && url.query().is_some_and(|q| {
            q.strip_prefix("api=1&query=").is_some_and(|ll| {
                let mut it = ll.split(',');
                let num = |s: Option<&str>| {
                    s.is_some_and(|v| {
                        !v.is_empty()
                            && v.len() <= 20
                            && v.bytes()
                                .all(|b| b.is_ascii_digit() || b == b'.' || b == b'-')
                            && v.parse::<f64>().is_ok()
                    })
                };
                num(it.next()) && num(it.next()) && it.next().is_none()
            })
        })
}

/// Standard base64 (with padding) → bytes.
pub fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let val = |b: u8| -> Option<u32> {
        Some(match b {
            b'A'..=b'Z' => (b - b'A') as u32,
            b'a'..=b'z' => (b - b'a' + 26) as u32,
            b'0'..=b'9' => (b - b'0' + 52) as u32,
            b'+' => 62,
            b'/' => 63,
            _ => return None,
        })
    };
    let s = s.as_bytes();
    if !s.len().is_multiple_of(4) {
        return None;
    }
    let mut out = Vec::with_capacity(s.len() / 4 * 3);
    for (i, chunk) in s.chunks(4).enumerate() {
        let pad = chunk.iter().rev().take_while(|&&b| b == b'=').count();
        if pad > 0 && i != s.len() / 4 - 1 {
            return None;
        }
        let mut n = 0u32;
        for (k, &b) in chunk.iter().enumerate() {
            let v = if b == b'=' {
                if k < 2 {
                    return None;
                }
                0
            } else {
                val(b)?
            };
            n = (n << 6) | v;
        }
        out.push((n >> 16) as u8);
        if pad < 2 {
            out.push((n >> 8) as u8);
        }
        if pad < 1 {
            out.push(n as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn download_hosts_https_only() {
        assert!(is_download_url("https://zenodo.org/records/1/files/x.jpg"));
        assert!(is_download_url(
            "https://maps.lib.utexas.edu/maps/ams/india/nc-43-03.jpg"
        ));
        assert!(is_download_url("https://ZENODO.org:443/x.jpg"));
        assert!(!is_download_url("http://zenodo.org/x.jpg"));
        assert!(!is_download_url("https://zenodo.org:8443/x.jpg"));
        assert!(!is_download_url("https://user:pw@zenodo.org/x.jpg"));
        assert!(!is_download_url("https://sub.zenodo.org/x.jpg"));
        assert!(!is_download_url("https://zenodo.org.evil.example/x.jpg"));
        assert!(!is_download_url("https://evil.example/zenodo.org"));
        assert!(!is_download_url("file:///etc/passwd"));
        assert!(!is_download_url("not a url"));
        assert!(!is_download_url("https://93.184.216.34/x.jpg"));
    }

    #[test]
    fn external_links() {
        assert!(is_external_url("https://en.wikipedia.org/wiki/Siliguri"));
        assert!(is_external_url("https://bn.wikipedia.org/wiki/x"));
        assert!(is_external_url("https://upload.wikimedia.org/x.png"));
        assert!(is_external_url(
            "https://github.com/AeroGChronos/Retro-Maps"
        ));
        assert!(is_external_url("https://www.openstreetmap.org/copyright"));
        assert!(!is_external_url("http://en.wikipedia.org/wiki/x"));
        assert!(!is_external_url("https://evil.example/"));
        assert!(!is_external_url("https://wikipedia.org.evil.example/"));
        assert!(!is_external_url("https://evilwikipedia.org/"));
        assert!(!is_external_url("javascript:alert(1)"));
        assert!(!is_external_url("file:///etc/passwd"));
        assert!(!is_external_url("https://a:b@github.com/"));
    }

    #[test]
    fn app_urls() {
        let ok = |s: &str| is_app_url(&Url::parse(s).unwrap());
        assert!(ok("tauri://localhost/index.html#/maps"));
        assert!(ok("http://tauri.localhost/index.html"));
        assert!(ok("https://tauri.localhost/"));
        assert!(!ok("https://evil.example/"));
        assert!(!ok("http://tauri.localhost.evil.example/"));
        assert!(!ok("http://tauri.localhost:8080/"));
        assert!(!ok("file:///index.html"));
        assert!(!ok("rimfile://localhost/sheets/s_1.jpg"));
    }

    #[test]
    fn names() {
        for n in [
            "s_1.jpg",
            "s_deadbeef.jpg",
            "s_0a1b_NC_43_3.jpg",
            &format!("s_1_{}.jpg", "a".repeat(48)),
        ] {
            assert!(is_valid_name(n), "{n}");
        }
        for n in [
            "s_.jpg",
            "s_123456789.jpg",
            "s_XYZ.jpg",
            "s_1_.jpg",
            "s_1.png",
            "x_1.jpg",
            "s_1_a-b.jpg",
            "s_1_a/b.jpg",
            "s_1/../x.jpg",
            "",
            "s_1.jpg.part",
            &format!("s_1_{}.jpg", "a".repeat(49)),
            "s_1_ä.jpg",
        ] {
            assert!(!is_valid_name(n), "{n}");
        }
    }

    #[test]
    fn targets() {
        assert_eq!(
            check_target("DATA", "sheets/s_1.jpg"),
            Some(Target {
                dir: Dir::Data,
                name: "s_1.jpg".into()
            })
        );
        assert_eq!(
            check_target("CACHE", "view/s_ab_x.jpg").map(|t| t.dir.folder()),
            Some("viewcache")
        );
        assert!(check_target("DATA", "view/s_1.jpg").is_none());
        assert!(check_target("DATA", "sheets/../../../.bashrc").is_none());
        assert!(check_target("DATA", "../Preferences").is_none());
        assert!(check_target("HOME", "sheets/s_1.jpg").is_none());
        assert!(check_target("DATA", "sheetss_1.jpg").is_none());
        assert!(check_target("DATA", "sheets/sub/s_1.jpg").is_none());
        assert!(check_target("DATA", "sheets\\s_1.jpg").is_none());
    }

    #[test]
    fn file_urls_round_trip() {
        let t = check_target("DATA", "sheets/s_1f_NC_43_3.jpg").unwrap();
        assert_eq!(
            file_url(&t, false),
            "rimfile://localhost/sheets/s_1f_NC_43_3.jpg"
        );
        assert_eq!(
            file_url(&t, true),
            "http://rimfile.localhost/sheets/s_1f_NC_43_3.jpg"
        );
        assert_eq!(file_from_uri_path("/sheets/s_1f_NC_43_3.jpg"), Some(t));
        assert_eq!(
            file_from_uri_path("/view/s_2.jpg").map(|t| t.dir),
            Some(Dir::Cache)
        );
        assert!(file_from_uri_path("/sheets/../s_1.jpg").is_none());
        assert!(file_from_uri_path("/sheets/%2e%2e/s_1.jpg").is_none());
        assert!(file_from_uri_path("/etc/passwd").is_none());
        assert!(file_from_uri_path("sheets/s_1.jpg").is_none());
        assert!(file_from_uri_path("/sheets/s_1.jpg/x").is_none());
    }

    #[test]
    fn jpeg_checks() {
        assert!(is_jpeg_head(&[0xFF, 0xD8, 0xFF, 0xE0]));
        assert!(!is_jpeg_head(b"<!doctype html>"));
        assert!(!is_jpeg_head(&[0xFF, 0xD8]));
        assert!(has_jpeg_end(&[1, 2, 0xFF, 0xD9]));
        assert!(has_jpeg_end(&[0xFF, 0xD9, 0, 0, 0]));
        assert!(!has_jpeg_end(&[0xFF, 0xD8, 0xFF]));
        assert!(!has_jpeg_end(&[0xD9]));
    }

    #[test]
    fn user_agents() {
        assert_eq!(
            user_agent("1.2.0", false),
            "RetroIndiaMaps/1.2.0 (Linux; open-source historical map viewer; +https://github.com/AeroGChronos/Retro-Maps)"
        );
        assert!(user_agent("1.2.0", true).contains("(Windows;"));
    }

    #[test]
    fn portable_dir() {
        let base = std::env::temp_dir().join(format!("rim-portable-test-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let d = portable_data_dir(&base).expect("writable folder");
        assert_eq!(d, base.join(PORTABLE_DATA));
        assert!(d.is_dir() && !d.join(".write-test").exists());
        // a "folder" that is really a file cannot hold the data folder
        let f = base.join("file");
        std::fs::write(&f, b"x").unwrap();
        assert!(portable_data_dir(&f).is_none());
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn remapping() {
        let m = vec![(
            "https://zenodo.org".to_string(),
            "http://127.0.0.1:9/".to_string(),
        )];
        assert_eq!(
            remap("https://zenodo.org/a/b.jpg?download=1", &m),
            "http://127.0.0.1:9/a/b.jpg?download=1"
        );
        assert_eq!(
            remap("https://maps.lib.utexas.edu/x.jpg", &m),
            "https://maps.lib.utexas.edu/x.jpg"
        );
    }

    #[test]
    fn every_catalogue_scan_is_downloadable() {
        let cat: serde_json::Value =
            serde_json::from_str(include_str!("../../www/data/catalog.json")).unwrap();
        let sheets = cat["sheets"].as_array().unwrap();
        assert!(sheets.len() > 1000);
        for s in sheets {
            let u = s["u"].as_str().unwrap();
            assert!(is_download_url(u), "{u}");
        }
    }

    #[test]
    fn csp_matches_config() {
        let html = include_str!("../../www/index.html");
        let meta = csp_from_html(html).expect("CSP meta tag");
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["app"]["security"]["csp"].as_str(), Some(meta));
        assert!(
            // OCR was dropped: no WebAssembly allowance any more, and no JavaScript eval
            meta.contains("script-src 'self';")
                && !meta.contains("unsafe-eval")
                && !meta.contains("wasm")
                && meta.contains("object-src 'none'")
        );
    }

    #[test]
    fn devtools_port_only_from_the_exact_flag() {
        assert_eq!(devtools_port("--remote-debugging-port=9333"), Some(9333));
        assert_eq!(
            devtools_port("--foo --remote-debugging-port=50000 --bar"),
            Some(50000)
        );
        for bad in [
            "",
            "--remote-debugging-port=",
            "--remote-debugging-port=80",
            "--remote-debugging-port=70000",
            "--remote-debugging-port=9333x",
            "--remote-debugging-port=+9333",
            "--remote-debugging-address=1",
        ] {
            assert_eq!(devtools_port(bad), None, "{bad}");
        }
    }

    #[test]
    fn tile_paths_and_urls() {
        let t = check_target("DATA", "sheets/s_ab12_ng_45_1.jpg").unwrap();
        assert_eq!(t.stem(), "s_ab12_ng_45_1");
        assert_eq!(
            t.tiles_dir(Path::new("/r")),
            PathBuf::from("/r/tiles/sheets/s_ab12_ng_45_1")
        );
        assert_eq!(
            tile_url(&t, false),
            "rimfile://localhost/tiles/sheets/s_ab12_ng_45_1/{z}/{x}_{y}.jpg"
        );
        assert_eq!(
            tile_url(&t, true),
            "http://rimfile.localhost/tiles/sheets/s_ab12_ng_45_1/{z}/{x}_{y}.jpg"
        );
        let c = check_target("CACHE", "view/s_1.jpg").unwrap();
        assert_eq!(
            c.tiles_dir(Path::new("/r")),
            PathBuf::from("/r/tiles/view/s_1")
        );
        assert_eq!(
            tile_from_uri_path("/tiles/sheets/s_ab12_ng_45_1/6/12_3.jpg"),
            Some(PathBuf::from("tiles/sheets/s_ab12_ng_45_1/6/12_3.jpg"))
        );
        assert_eq!(
            tile_from_uri_path("/tiles/view/s_1/0/0_0.jpg"),
            Some(PathBuf::from("tiles/view/s_1/0/0_0.jpg"))
        );
        for bad in [
            "/tiles/sheets/s_ab12/6/12_3.png",
            "/tiles/sheets/../6/1_1.jpg",
            "/tiles/sheets/s_ab12/../../x/1_1.jpg",
            "/tiles/sheets/s_AB12/6/1_1.jpg",
            "/tiles/other/s_ab12/6/1_1.jpg",
            "/tiles/sheets/s_ab12/25/1_1.jpg",
            "/tiles/sheets/s_ab12/6/123456_1.jpg",
            "/tiles/sheets/s_ab12/6/-1_1.jpg",
            "/tiles/sheets/s_ab12/6/1_1.jpg/x",
            "/tiles/sheets/s_ab12/6/1.jpg",
            "/tiles/sheets/s_ab12/info.json",
            "/sheets/s_ab12/6/1_1.jpg",
        ] {
            assert_eq!(tile_from_uri_path(bad), None, "{bad}");
        }
    }

    #[test]
    fn window_geometry() {
        let g = parse_geometry(r#"{"x":100,"y":80,"w":1400,"h":900,"max":false}"#).unwrap();
        assert_eq!(
            g,
            Geometry {
                x: 100,
                y: 80,
                w: 1400,
                h: 900,
                max: false
            }
        );
        assert!(
            parse_geometry(r#"{"x":100,"y":80,"w":1400,"h":900}"#).is_some(),
            "max is optional"
        );
        for bad in [
            r#"{"x":0,"y":0,"w":50,"h":900}"#,
            r#"{"x":0,"y":0,"w":1400,"h":99999}"#,
            r#"{"x":-900000,"y":0,"w":800,"h":600}"#,
            "nonsense",
            r#"{"x":"a"}"#,
        ] {
            assert!(parse_geometry(bad).is_none(), "{bad}");
        }
        let mons = [(0, 0, 1920, 1080), (1920, 0, 2560, 1440)];
        assert!(geometry_visible(&g, &mons));
        assert!(
            geometry_visible(
                &Geometry {
                    x: 3000,
                    y: 100,
                    w: 800,
                    h: 600,
                    max: false
                },
                &mons
            ),
            "second monitor"
        );
        assert!(
            !geometry_visible(
                &Geometry {
                    x: 5000,
                    y: 100,
                    w: 800,
                    h: 600,
                    max: false
                },
                &mons
            ),
            "unplugged monitor"
        );
        assert!(
            !geometry_visible(
                &Geometry {
                    x: 100,
                    y: -500,
                    w: 800,
                    h: 600,
                    max: false
                },
                &mons
            ),
            "title bar above the screen"
        );
        assert!(!geometry_visible(&g, &[]));
    }

    #[test]
    fn export_names() {
        assert!(is_export_name("RetroIndiaMaps-NG 46-14-Sylhet.kmz"));
        assert!(is_export_name("RetroIndiaMaps-finds-2026-12-10.csv"));
        assert!(
            is_export_name("CONTOURS.kmz")
                && is_export_name("COM10-x.kml")
                && is_export_name("Console.gpx")
        );
        for bad in [
            "../x.kmz",
            "a/b.kml",
            "x.exe",
            ".kmz",
            "x.kmz\0",
            "a\\b.gpx",
            "",
            "noext",
            "CON.kmz",
            "nul.csv",
            "Aux.backup.kml",
            "COM1.gpx",
            "lpt9.kmz",
            "NUL .csv",
        ] {
            assert!(!is_export_name(bad), "{bad}");
        }
    }

    #[test]
    fn map_app_links() {
        assert!(is_map_app_link(
            "https://www.google.com/maps/search/?api=1&query=24.865200,92.556300"
        ));
        assert!(is_map_app_link(
            "geo:24.865200,92.556300?q=24.865200,92.556300"
        ));
        for bad in [
            "https://evil.example/maps/search/?api=1&query=1,2",
            "http://www.google.com/maps/search/?api=1&query=1,2",
            "https://www.google.com/maps/search/?api=1&query=javascript:alert(1)",
            "geo:abc,def",
            "file:///etc/passwd",
            "geo:1,2,3",
        ] {
            assert!(!is_map_app_link(bad), "{bad}");
        }
    }

    #[test]
    fn base64() {
        assert_eq!(b64_decode("aGVsbG8=").as_deref(), Some(&b"hello"[..]));
        assert!(b64_decode("a").is_none());
    }

    #[test]
    fn lookup_hosts_strict_https() {
        assert!(is_lookup_url("https://en.wikipedia.org/w/api.php?action=query"));
        assert!(is_lookup_url("https://www.wikidata.org/w/api.php?action=wbsearchentities"));
        assert!(is_lookup_url("https://nominatim.openstreetmap.org/search?format=jsonv2&q=Siliguri"));
        assert!(is_lookup_url("https://api.duckduckgo.com/?q=Sevoke&format=json"));
        assert!(is_lookup_url("https://zenodo.org/api/records/8030068"));
        assert!(is_lookup_url("https://maps.lib.utexas.edu/maps/ams/india/"));
        assert!(!is_lookup_url("https://www.google.com/search?q=Siliguri"));
        assert!(!is_lookup_url("https://maps.googleapis.com/maps/api/geocode/json"));
        assert!(!is_lookup_url("http://en.wikipedia.org/w/api.php"));
        assert!(!is_lookup_url("https://en.wikipedia.org:8443/w/api.php"));
        assert!(!is_lookup_url("https://user@en.wikipedia.org/w/api.php"));
        assert!(!is_lookup_url("https://evil.en.wikipedia.org/w/api.php"));
    }

    #[test]
    fn external_hosts_allow_cc_media_and_pse_and_block_social() {
        assert!(is_external_url("https://cse.google.com/cse?cx=abc&q=%22Mailongdisa%22"));
        assert!(is_external_url("https://commons.wikimedia.org/w/index.php?search=Siliguri"));
        assert!(is_external_url("https://openverse.org/search/image?q=Siliguri"));
        assert!(is_external_url("https://www.flickr.com/search/?text=Siliguri"));
        assert!(is_external_url("https://indiarailinfo.com/"));
        assert!(is_external_url("https://duckduckgo.com/?q=Mailongdisa%20site%3Aindiarailinfo.com%2Fstation"));
        assert!(is_external_url("https://duckduckgo.com/?q=Hatighisa%20site%3Airfca.org"));
        assert!(!is_external_url("http://duckduckgo.com/?q=x"));
        assert!(!is_external_url("https://duckduckgo.com.evil.example/?q=x"));
        assert!(!is_external_url("https://www.instagram.com/explore/tags/siliguri/"));
        assert!(!is_external_url("https://www.facebook.com/search/top/?q=siliguri"));
    }

    #[test]
    fn model_download_hosts_allow_hf_cdn_subdomains_only_over_https() {
        for u in [
            "https://huggingface.co/Qwen/x.gguf",
            "https://hf.co/x",
            "https://us.aws.cdn.hf.co/xet-bridge-us/abc",
            "https://cas-bridge.xethub.hf.co/x",
            "https://cdn-lfs-us-1.hf.co/x",
            "https://github.com/a/b",
            "https://objects.githubusercontent.com/x",
            "https://release-assets.githubusercontent.com/x",
        ] {
            assert!(is_model_download_url(u), "{u}");
        }
        for u in [
            "http://us.aws.cdn.hf.co/x",
            "https://evilhf.co/x",
            "https://hf.co.evil.com/x",
            "https://xhf.co/x",
            "https://evil.com/.hf.co",
            "https://user@us.aws.cdn.hf.co/x",
            "https://us.aws.cdn.hf.co:8443/x",
            "https://modelscope.cn/x",
        ] {
            assert!(!is_model_download_url(u), "{u}");
        }
    }
}
