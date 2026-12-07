//! Retro India Maps desktop (Tauri 2), MIT.
//! The web app in www/ runs unchanged in the system webview (WebKitGTK on Linux, WebView2 on Windows).
//! This process does what Capacitor's native plugins do on Android: it downloads scans with the app's own
//! non-browser User-Agent, keeps saved sheets under <data>/sheets, serves them back through rimfile:, and
//! hands allow-listed https links to the system browser. The page can call only the four commands below.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![deny(unsafe_code)]

mod download;
mod policy;
#[cfg(windows)]
mod webview2;

use download::Progress;
use serde::Serialize;
use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::http::{header, Request, Response, StatusCode};
use tauri::ipc::Channel;
use tauri::webview::{NewWindowResponse, PermissionKind, PermissionResponse};
use tauri::{Manager, State, Url, Webview, WebviewUrl, WebviewWindowBuilder};

const WINDOWS: bool = cfg!(windows);

/// Shared state: the data root, the download client, and test hooks (debug builds only).
struct Rim {
    root: PathBuf,
    client: reqwest::Client,
    test: bool,
    remap: Vec<(String, String)>,
    running: Mutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>,
}

impl Rim {
    /// Test builds record what would have gone to the system browser instead of opening it.
    fn record(&self, file: &str, url: &str) {
        if self.test {
            if let Ok(mut f) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(self.root.join(file))
            {
                let _ = writeln!(f, "{url}");
            }
        }
    }
    fn open_external(&self, url: &str) {
        if !policy::is_external_url(url) {
            self.record("test-blocked.log", url);
        } else if self.test {
            self.record("test-opened.log", url);
        } else {
            let _ = open::that_detached(url);
        }
    }
}

#[derive(Serialize)]
struct Size {
    size: u64,
}
#[derive(Serialize)]
struct Stat {
    size: u64,
    mtime: u128,
}

/// Every command first checks that the call comes from the app's own page in the main window.
fn guard(webview: &Webview, directory: &str, path: &str) -> Result<policy::Target, String> {
    let from_app = webview.label() == "main"
        && webview
            .url()
            .map(|u| policy::is_app_url(&u))
            .unwrap_or(false);
    if !from_app {
        return Err("refused".into());
    }
    policy::check_target(directory, path).ok_or_else(|| "bad file name".into())
}

#[tauri::command]
async fn download(
    webview: Webview,
    rim: State<'_, Rim>,
    url: String,
    directory: String,
    path: String,
    on_progress: Channel<Progress>,
) -> Result<Size, String> {
    let t = guard(&webview, &directory, &path)?;
    if !policy::is_download_url(&url) {
        return Err(
            "downloads are only allowed from zenodo.org and maps.lib.utexas.edu over https".into(),
        );
    }
    // One download per file at a time; a second request for the same file waits and then finds it saved.
    let key = format!("{}/{}", t.dir.folder(), t.name);
    let lock = rim
        .running
        .lock()
        .map_err(|_| "busy")?
        .entry(key.clone())
        .or_default()
        .clone();
    let _held = lock.lock().await;
    let file = t.file(&rim.root);
    let r = match tokio::fs::metadata(&file).await {
        Ok(m) if m.is_file() => Ok(m.len()),
        _ => {
            let wire = if rim.test {
                policy::remap(&url, &rim.remap)
            } else {
                url.clone()
            };
            download::run(&rim.client, &wire, &url, &rim.root, &t, |p| {
                let _ = on_progress.send(p);
            })
            .await
        }
    };
    drop(_held);
    if let Ok(mut m) = rim.running.lock() {
        if Arc::strong_count(&lock) <= 2 {
            m.remove(&key);
        }
    }
    r.map(|size| Size { size })
}

#[tauri::command]
async fn stat(
    webview: Webview,
    rim: State<'_, Rim>,
    directory: String,
    path: String,
) -> Result<Stat, String> {
    let t = guard(&webview, &directory, &path)?;
    let m = tokio::fs::metadata(t.file(&rim.root))
        .await
        .map_err(|_| "File does not exist")?;
    if !m.is_file() {
        return Err("File does not exist".into());
    }
    let mtime = m
        .modified()
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0);
    Ok(Stat {
        size: m.len(),
        mtime,
    })
}

#[tauri::command]
async fn remove(
    webview: Webview,
    rim: State<'_, Rim>,
    directory: String,
    path: String,
) -> Result<bool, String> {
    let t = guard(&webview, &directory, &path)?;
    match tokio::fs::remove_file(t.file(&rim.root)).await {
        Ok(()) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(true),
        Err(e) => Err(format!("could not delete the file: {e}")),
    }
}

#[tauri::command]
fn file_url(webview: Webview, directory: String, path: String) -> Result<String, String> {
    let t = guard(&webview, &directory, &path)?;
    Ok(policy::file_url(&t, WINDOWS))
}

/// rimfile://localhost/<sheets|view>/<name> (Windows: http://rimfile.localhost/...): saved scans, for the main window only.
async fn serve_file(root: PathBuf, from_main: bool, req: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let plain = |status: StatusCode, msg: &str| {
        Response::builder()
            .status(status)
            .header(header::CONTENT_TYPE, "text/plain")
            .body(msg.as_bytes().to_vec())
            .unwrap_or_default()
    };
    if !from_main {
        return plain(StatusCode::FORBIDDEN, "Forbidden");
    }
    if req.method() != tauri::http::Method::GET && req.method() != tauri::http::Method::HEAD {
        return plain(StatusCode::METHOD_NOT_ALLOWED, "Method not allowed");
    }
    let Some(t) = policy::file_from_uri_path(req.uri().path()) else {
        return plain(StatusCode::NOT_FOUND, "Not found");
    };
    let Ok(body) = tokio::fs::read(t.file(&root)).await else {
        return plain(StatusCode::NOT_FOUND, "Not found");
    };
    let mut b = Response::builder()
        .header(header::CONTENT_TYPE, "image/jpeg")
        .header("X-Content-Type-Options", "nosniff")
        .header(header::CACHE_CONTROL, "no-cache");
    // store.js reads the file back with fetch() to check it, so the app's own origin (and only it) may read it.
    if let Some(origin) = req
        .headers()
        .get(header::ORIGIN)
        .and_then(|o| o.to_str().ok())
    {
        if Url::parse(origin)
            .map(|u| policy::is_app_url(&u))
            .unwrap_or(false)
        {
            b = b
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
                .header(header::VARY, "Origin");
        }
    }
    let body = if req.method() == tauri::http::Method::HEAD {
        Vec::new()
    } else {
        body
    };
    b.body(body).unwrap_or_default()
}

fn data_root(app: &tauri::App) -> Result<(PathBuf, bool), Box<dyn std::error::Error>> {
    let dev = cfg!(debug_assertions);
    // Windows: the single .exe is portable. Keep data next to it when that folder can be written.
    let exe_dir = if dev {
        std::env::var_os("RIM_TEST_PORTABLE_DIR").map(PathBuf::from)
    } else {
        None
    }
    .or_else(|| {
        if WINDOWS {
            std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(PathBuf::from))
        } else {
            None
        }
    });
    if let Some(d) = exe_dir.as_deref().and_then(policy::portable_data_dir) {
        return Ok((d, true));
    }
    let d = app.path().app_data_dir()?;
    std::fs::create_dir_all(&d)?;
    Ok((d, false))
}

fn main() {
    #[cfg(windows)]
    if !webview2::available() {
        return;
    }
    let version = env!("CARGO_PKG_VERSION");
    let client = download::client(&policy::user_agent(version, WINDOWS)).expect("HTTP client");
    let test = cfg!(debug_assertions) && std::env::var("RIM_TEST").as_deref() == Ok("1");
    let remap: Vec<(String, String)> = if test {
        std::env::var("RIM_TEST_REMAP")
            .ok()
            .and_then(|s| serde_json::from_str::<HashMap<String, String>>(&s).ok())
            .map(|m| m.into_iter().collect())
            .unwrap_or_default()
    } else {
        Vec::new()
    };

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![download, stat, remove, file_url])
        .register_asynchronous_uri_scheme_protocol(policy::FILE_SCHEME, |ctx, req, responder| {
            let app = ctx.app_handle().clone();
            let from_main = ctx.webview_label() == "main";
            tauri::async_runtime::spawn(async move {
                let root = app.state::<Rim>().root.clone();
                responder.respond(serve_file(root, from_main, req).await);
            });
        })
        // Only approximate geolocation ("near me"), only for the app's own page; everything else is refused.
        .on_permission_request(|webview, kind| {
            let app_page = webview.url().map(|u| policy::is_app_url(&u)).unwrap_or(false);
            match kind {
                PermissionKind::Geolocation if app_page => PermissionResponse::Allow,
                _ => PermissionResponse::Deny,
            }
        })
        .setup(move |app| {
            let (root, _portable) = data_root(app)?;
            app.manage(Rim { root: root.clone(), client, test, remap, running: Mutex::new(HashMap::new()) });
            let h1 = app.handle().clone();
            let h2 = app.handle().clone();
            let mut win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()));
            // Test builds only: a script that stands in for Wikipedia in the page (RIM_TEST_INIT), like Playwright's routes.
            if test {
                if let Ok(js) = std::env::var("RIM_TEST_INIT") {
                    win = win.initialization_script(js);
                }
            }
            // Windows: wry always passes its own browser arguments, which hides WebView2's standard
            // WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS variable. Keep honouring just its DevTools port (used by the
            // test drivers, as with any WebView2 app); every other argument in it is ignored.
            if cfg!(windows) {
                if let Some(port) = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").ok().and_then(|a| policy::devtools_port(&a)) {
                    win = win.additional_browser_args(&format!(
                        "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --remote-debugging-port={port}"
                    ));
                }
            }
            win
                .title("Retro India Maps")
                .inner_size(1100.0, 800.0)
                .min_inner_size(360.0, 520.0)
                .background_color(tauri::window::Color(0xf4, 0xec, 0xd8, 0xff))
                .data_directory(root.join("webview"))
                .zoom_hotkeys_enabled(true)
                .on_navigation(move |url: &Url| {
                    if policy::is_app_url(url) {
                        return true;
                    }
                    h1.state::<Rim>().open_external(url.as_str());
                    false
                })
                .on_new_window(move |url, _features| {
                    h2.state::<Rim>().open_external(url.as_str());
                    NewWindowResponse::Deny
                })
                // the page never needs the webview's own download manager
                .on_download(|_webview, _event| false)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Retro India Maps");
}
