//! Retro India Maps desktop (Tauri 2), MIT.
//! The web app in www/ runs unchanged in the system webview (WebKitGTK on Linux, WebView2 on Windows).
//! This process does what Capacitor's native plugins do on Android: it downloads scans with the app's own
//! non-browser User-Agent, keeps saved sheets under <data>/sheets, serves them back through rimfile:, and
//! cuts saved scans into zoom tiles (tiles.rs) so the page never decodes a whole scan, and
//! hands allow-listed https links to the system browser. The page can call only the five commands below.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
#![deny(unsafe_code)]

mod download;
mod lookup;
mod models;
mod ocr_engine;
mod ocr_worker;
mod policy;
mod tiles;
mod trim;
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
    models: models::ModelManager,
    ocr: ocr_worker::OcrSupervisor,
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
    /// One job per file at a time (downloads and tiling); a second caller waits for the first.
    fn file_lock(&self, key: &str) -> Result<Arc<tokio::sync::Mutex<()>>, String> {
        Ok(self
            .running
            .lock()
            .map_err(|_| "busy")?
            .entry(key.to_string())
            .or_default()
            .clone())
    }
    fn release(&self, key: &str, lock: &Arc<tokio::sync::Mutex<()>>) {
        if let Ok(mut m) = self.running.lock() {
            if Arc::strong_count(lock) <= 2 {
                m.remove(key);
            }
        }
    }
    /// Links the user follows out of the FIBIwiki article window: any http(s) page goes to the system browser
    /// (reference links point at many different sites), other schemes are dropped.
    fn open_external_from_fibis(&self, url: &str) {
        let ok = Url::parse(url).map(|u| matches!(u.scheme(), "https" | "http") && u.host_str().is_some() && u.username().is_empty()).unwrap_or(false);
        if !ok {
            self.record("test-blocked.log", url);
        } else if self.test {
            self.record("test-opened.log", url);
        } else {
            let _ = open::that_detached(url);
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
    let lock = rim.file_lock(&key)?;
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
    rim.release(&key, &lock);
    // Cut the new scan into tiles in the background, so the viewer opens it without decoding it in the page.
    if r.is_ok() {
        let app = webview.app_handle().clone();
        tauri::async_runtime::spawn(async move {
            let _ = ensure_tiles(&app.state::<Rim>(), &t).await;
        });
    }
    r.map(|size| Size { size })
}

/// Makes the zoom pyramid for a saved or cached scan if it is missing or out of date (off the async runtime).
async fn ensure_tiles(rim: &Rim, t: &policy::Target) -> Result<tiles::Info, String> {
    let key = format!("tiles/{}/{}", t.dir.prefix(), t.name);
    let lock = rim.file_lock(&key)?;
    let held = lock.lock().await;
    let (src, dir) = (t.file(&rim.root), t.tiles_dir(&rim.root));
    let r = tauri::async_runtime::spawn_blocking(move || {
        let r = tiles::ensure(&src, &dir);
        trim::release_free_memory();
        r
    })
    .await
    .unwrap_or_else(|_| Err("tiling failed".into()));
    drop(held);
    rim.release(&key, &lock);
    r
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TileSet {
    width: usize,
    height: usize,
    tile_size: usize,
    max_zoom: u32,
    url: String,
}

/// The viewer asks for a scan's tiles; saved sheets from earlier versions are tiled on first open.
#[tauri::command]
async fn tiles(
    webview: Webview,
    rim: State<'_, Rim>,
    directory: String,
    path: String,
) -> Result<TileSet, String> {
    let t = guard(&webview, &directory, &path)?;
    let info = ensure_tiles(&rim, &t).await?;
    Ok(TileSet {
        width: info.width,
        height: info.height,
        tile_size: info.tile_size,
        max_zoom: info.max_zoom,
        url: policy::tile_url(&t, WINDOWS),
    })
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
    let dir = t.tiles_dir(&rim.root);
    let _ = tauri::async_runtime::spawn_blocking(move || tiles::remove(&dir)).await;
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

/// Only calls from the app's own page in the main window.
fn guard_app(webview: &Webview) -> Result<(), String> {
    let from_app = webview.label() == "main"
        && webview
            .url()
            .map(|u| policy::is_app_url(&u))
            .unwrap_or(false);
    if from_app {
        Ok(())
    } else {
        Err("refused".into())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportResult {
    path: String,
    opened: bool,
}

/// Saves an export (KMZ for Google Earth, finds as KML/KMZ/GPX/CSV) into <data>/exports and, if asked, opens it with the
/// system's default app for that file type (Google Earth Pro for .kmz if installed). The file never leaves the computer.
#[tauri::command]
async fn save_export(
    webview: Webview,
    rim: State<'_, Rim>,
    name: String,
    data: String,
    open: bool,
) -> Result<ExportResult, String> {
    guard_app(&webview)?;
    if !policy::is_export_name(&name) {
        return Err("bad file name".into());
    }
    let bytes = policy::b64_decode(&data).ok_or_else(|| "bad data".to_string())?;
    if bytes.is_empty() || bytes.len() > 150 * 1024 * 1024 {
        return Err("bad size".into());
    }
    let dir = rim.root.join("exports");
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("could not create the exports folder: {e}"))?;
    let file = dir.join(&name);
    tokio::fs::write(&file, &bytes)
        .await
        .map_err(|e| format!("could not save the file: {e}"))?;
    let mut opened = false;
    if open {
        if rim.test {
            rim.record("test-opened.log", &format!("file:{}", file.display()));
        } else {
            opened = open::that_detached(&file).is_ok();
        }
    }
    Ok(ExportResult {
        path: file.display().to_string(),
        opened,
    })
}

/// Opens the exports folder in the file manager (fallback when no app opens KMZ files).
#[tauri::command]
async fn show_exports(webview: Webview, rim: State<'_, Rim>) -> Result<String, String> {
    guard_app(&webview)?;
    let dir = rim.root.join("exports");
    tokio::fs::create_dir_all(&dir)
        .await
        .map_err(|e| format!("could not create the exports folder: {e}"))?;
    if rim.test {
        rim.record("test-opened.log", &format!("folder:{}", dir.display()));
    } else {
        let _ = open::that_detached(&dir);
    }
    Ok(dir.display().to_string())
}

/// "Open in…": hands a coordinate link (Google Maps URL on desktop, geo: URI) to the system. Only those forms are allowed.
#[tauri::command]
fn open_map_link(webview: Webview, rim: State<'_, Rim>, url: String) -> Result<bool, String> {
    guard_app(&webview)?;
    if !policy::is_map_app_link(&url) {
        rim.record("test-blocked.log", &url);
        return Err("refused".into());
    }
    if rim.test {
        rim.record("test-opened.log", &url);
    } else {
        let _ = open::that_detached(&url);
    }
    Ok(true)
}

/// Keyless smart-search lookup (Wikipedia, Wikidata, Nominatim, DuckDuckGo Instant Answer, Zenodo).
#[tauri::command]
async fn lookup(webview: Webview, rim: State<'_, Rim>, source: String, query: String) -> Result<String, String> {
    guard_app(&webview)?;
    let _ = rim;
    let ua = policy::user_agent(env!("CARGO_PKG_VERSION"), cfg!(windows));
    lookup::fetch_lookup(&source, &query, &ua).await
}


/// v22: opens an original FIBIwiki article in a separate window with its own webview. That window gets no
/// capabilities (capabilities/main.json names only "main"), so the remote page cannot call any app command.
/// Only FIBIS https pages load there; every other link goes to the system browser.
#[tauri::command]
async fn open_fibis_article(app: tauri::AppHandle, webview: Webview, rim: State<'_, Rim>, url: String, title: Option<String>) -> Result<bool, String> {
    guard_app(&webview)?;
    let parsed = Url::parse(&url).map_err(|_| "refused".to_string())?;
    if url.len() > 2000 || !policy::is_fibis_page_url(&parsed) {
        rim.record("test-blocked.log", &url);
        return Err("refused".into());
    }
    if let Some(w) = app.get_webview_window("fibis") {
        w.navigate(parsed).map_err(|e| e.to_string())?;
        let _ = w.show();
        let _ = w.set_focus();
        return Ok(true);
    }
    let h1 = app.clone();
    let h2 = app.clone();
    let root = rim.root.clone();
    let label = title
        .map(|t| t.chars().filter(|c| !c.is_control()).take(120).collect::<String>())
        .filter(|t| !t.trim().is_empty())
        .unwrap_or_else(|| "FIBIwiki".into());
    WebviewWindowBuilder::new(&app, "fibis", WebviewUrl::External(parsed))
        .title(format!("{label} - FIBIwiki"))
        .inner_size(980.0, 820.0)
        .min_inner_size(320.0, 400.0)
        .data_directory(root.join("webview-fibis"))
        .zoom_hotkeys_enabled(true)
        .on_navigation(move |u: &Url| {
            if policy::is_fibis_page_url(u) || u.as_str() == "about:blank" {
                return true;
            }
            if matches!(u.scheme(), "https" | "http") {
                h1.state::<Rim>().open_external_from_fibis(u.as_str());
            } else {
                h1.state::<Rim>().record("test-blocked.log", u.as_str());
            }
            false
        })
        .on_new_window(move |u, _features| {
            if policy::is_fibis_page_url(&u) {
                if let Some(w) = h2.get_webview_window("fibis") {
                    let _ = w.navigate(u);
                }
            } else if matches!(u.scheme(), "https" | "http") {
                h2.state::<Rim>().open_external_from_fibis(u.as_str());
            }
            NewWindowResponse::Deny
        })
        .on_download(|_webview, _event| false)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
async fn model_list(webview: Webview, rim: State<'_, Rim>) -> Result<models::ModelInventory, String> {
    guard_app(&webview)?;
    Ok(rim.models.list())
}

#[tauri::command]
async fn model_download(
    webview: Webview,
    rim: State<'_, Rim>,
    id: String,
    expected_sha256: Option<String>,
    on_progress: Channel<models::ModelProgress>,
) -> Result<models::ModelStatus, String> {
    guard_app(&webview)?;
    rim.models
        .download(&id, None, expected_sha256.as_deref(), |p| {
            let _ = on_progress.send(p);
        })
        .await
}

#[tauri::command]
async fn model_verify(
    webview: Webview,
    rim: State<'_, Rim>,
    id: String,
    on_progress: Channel<models::ModelProgress>,
) -> Result<models::VerifyResult, String> {
    guard_app(&webview)?;
    rim.models
        .verify(&id, |p| {
            let _ = on_progress.send(p);
        })
        .await
}

#[tauri::command]
async fn model_cancel(webview: Webview, rim: State<'_, Rim>, id: String) -> Result<bool, String> {
    guard_app(&webview)?;
    Ok(rim.models.cancel(&id))
}

#[tauri::command]
async fn model_delete(webview: Webview, rim: State<'_, Rim>, id: String) -> Result<bool, String> {
    guard_app(&webview)?;
    rim.models.delete(&id)
}

#[tauri::command]
async fn ocr_recognize_image(
    webview: Webview,
    rim: State<'_, Rim>,
    image: String,
) -> Result<ocr_worker::CropOcrResult, String> {
    guard_app(&webview)?;
    let bytes = policy::b64_decode(&image).ok_or_else(|| "bad base64 image".to_string())?;
    rim.ocr.recognize_crop_jpeg(&bytes).await
}

/// rimfile://localhost/<sheets|view>/<name> and /tiles/<sheets|view>/<stem>/<z>/<x>_<y>.jpg
/// (Windows: http://rimfile.localhost/...): saved scans and their tiles, for the main window only.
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
    let path = req.uri().path();
    let file = match (
        policy::tile_from_uri_path(path),
        policy::file_from_uri_path(path),
    ) {
        (Some(rel), _) => root.join(rel),
        (None, Some(t)) => t.file(&root),
        _ => return plain(StatusCode::NOT_FOUND, "Not found"),
    };
    let Ok(body) = tokio::fs::read(file).await else {
        return plain(StatusCode::NOT_FOUND, "Not found");
    };
    let mut b = Response::builder()
        .header(header::CONTENT_TYPE, "image/jpeg")
        .header("X-Content-Type-Options", "nosniff")
        .header(header::CACHE_CONTROL, "no-cache");
    // store.js and canvas snapshots read tiles/scans cross-origin from the app's own page (and only from main).
    // On Linux (WebKitGTK) custom-scheme <img crossorigin="anonymous"> may send Origin: tauri://localhost,
    // Origin: null, or no Origin header; on Windows (WebView2) it sends Origin: http(s)://tauri.localhost.
    match req.headers().get(header::ORIGIN).and_then(|o| o.to_str().ok()) {
        Some(origin) if Url::parse(origin).map(|u| policy::is_app_url(&u)).unwrap_or(false) => {
            b = b
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, origin)
                .header(header::VARY, "Origin");
        }
        Some("null") | None => {
            b = b
                .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
                .header(header::VARY, "Origin");
        }
        Some(_) => {}
    }
    let body = if req.method() == tauri::http::Method::HEAD {
        Vec::new()
    } else {
        body
    };
    b.body(body).unwrap_or_default()
}

/// Linux: the page is a local document viewer, so tell WebKitGTK to keep its memory caches small
/// (CacheModel::DocumentViewer: no in-memory page cache, minimal decoded-image cache; scan tiles come from
/// local files and are cheap to read again) and to draw without accelerated compositing.
#[cfg(target_os = "linux")]
fn linux_webview_memory(w: &tauri::WebviewWindow) {
    let _ = w.with_webview(|wv| {
        use webkit2gtk::{CacheModel, SettingsExt, WebContextExt, WebViewExt};
        let view = wv.inner();
        if let Some(ctx) = view.context() {
            ctx.set_cache_model(CacheModel::DocumentViewer);
        }
        if let Some(settings) = WebViewExt::settings(&view) {
            settings.set_enable_page_cache(false);
            // Accelerated compositing keeps large graphics buffers per layer (in RAM when the GL driver is software,
            // as under Xvfb or on many VMs) and saves nothing for a page of flat tiles and lists: measured 316 MiB
            // instead of 460 MiB with 3 scans open. RETRO_INDIA_MAPS_GPU=1 leaves WebKitGTK's default on.
            if std::env::var_os("RETRO_INDIA_MAPS_GPU").is_none() {
                settings.set_hardware_acceleration_policy(
                    webkit2gtk::HardwareAccelerationPolicy::Never,
                );
            }
        }
    });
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

/// Puts the window back where it was last time (if that is still on a screen) and remembers it on close.
fn restore_geometry(w: &tauri::WebviewWindow, saved: Option<policy::Geometry>, file: PathBuf) {
    if let Some(g) = saved {
        let mons: Vec<(i32, i32, u32, u32)> = w
            .available_monitors()
            .unwrap_or_default()
            .iter()
            .map(|m| {
                (
                    m.position().x,
                    m.position().y,
                    m.size().width,
                    m.size().height,
                )
            })
            .collect();
        let _ = w.set_size(tauri::PhysicalSize::new(g.w, g.h));
        if policy::geometry_visible(&g, &mons) {
            let _ = w.set_position(tauri::PhysicalPosition::new(g.x, g.y));
        }
        if g.max {
            let _ = w.maximize();
        }
        let _ = w.show();
    }
    let last = Arc::new(Mutex::new(saved));
    let win = w.clone();
    w.on_window_event(move |ev| {
        let normal =
            || !win.is_maximized().unwrap_or(false) && !win.is_minimized().unwrap_or(false);
        match ev {
            tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) if normal() => {
                if let (Ok(p), Ok(s)) = (win.outer_position(), win.inner_size()) {
                    if let Ok(mut l) = last.lock() {
                        *l = Some(policy::Geometry {
                            x: p.x,
                            y: p.y,
                            w: s.width,
                            h: s.height,
                            max: false,
                        });
                    }
                }
            }
            tauri::WindowEvent::CloseRequested { .. } => {
                let max = win.is_maximized().unwrap_or(false);
                let g = last
                    .lock()
                    .ok()
                    .and_then(|l| *l)
                    .map(|g| policy::Geometry { max, ..g });
                if let Some(json) = g.and_then(|g| serde_json::to_string(&g).ok()) {
                    let _ = std::fs::write(&file, json);
                }
            }
            _ => {}
        }
    });
}

fn main() {
    // Linux: WebKitGTK's DMABUF renderer crashes at startup on some GPU/driver setups (e.g. NVIDIA).
    // Disable it unless the user set the variable themselves. Must run before GTK/WebKit initialise;
    // edition 2021 keeps set_var safe, and nothing else runs in this process yet.
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }
    if let Some(models_dir) = std::env::var_os("RIM_OCR_WORKER_MODELS_DIR") {
        ocr_engine::run_worker_loop(&PathBuf::from(models_dir));
        return;
    }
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
        .invoke_handler(tauri::generate_handler![download, stat, remove, file_url, tiles, save_export, show_exports, open_map_link, lookup, model_list, model_download, model_cancel, model_delete, model_verify, ocr_recognize_image, open_fibis_article])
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
            let ua = policy::user_agent(env!("CARGO_PKG_VERSION"), WINDOWS);
            let models = models::ModelManager::new(root.clone(), &ua).expect("model manager");
            let ocr = ocr_worker::OcrSupervisor::new(root.clone());
            app.manage(Rim { root: root.clone(), client, test, remap, running: Mutex::new(HashMap::new()), models, ocr });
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
            let saved = std::fs::read_to_string(root.join("window.json")).ok().and_then(|s| policy::parse_geometry(&s));
            let main_window = win
                .title("Retro India Maps")
                .visible(saved.is_none())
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
            restore_geometry(&main_window, saved, root.join("window.json"));
            #[cfg(target_os = "linux")]
            linux_webview_memory(&main_window);
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Retro India Maps");
}
