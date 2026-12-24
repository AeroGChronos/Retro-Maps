// Desktop build (Tauri): the JS bridge (www/js/desktop.js), the store.js desktop adapter, and static checks on the
// Tauri configuration, capabilities and Rust sources. No webview or Rust toolchain needed. Run: node test/desktop-policy.test.mjs
// The validation rules themselves (allowlists, file names, JPEG checks, portable folder) are Rust unit tests in desktop/src/policy.rs.
import fs from 'node:fs'; import vm from 'node:vm';
import { ok, done } from './_t.mjs';
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const read = f => fs.readFileSync(f, 'utf8');
const conf = JSON.parse(read('desktop/tauri.conf.json'));
const cap = JSON.parse(read('desktop/capabilities/main.json'));
const cargo = read('desktop/Cargo.toml');
const main = read('desktop/src/main.rs'), policy = read('desktop/src/policy.rs'), dl = read('desktop/src/download.rs'), build = read('desktop/build.rs');
const html = read('www/index.html');
const NAME_RE = /^s_[0-9a-f]{1,8}(?:_[A-Za-z0-9_]{1,48})?\.jpg$/;   // the rule policy.rs is_valid_name implements

/* ---------- names store.js gives files, and the rule the Rust side enforces ---------- */
const fname = (() => { const ctx = {localStorage: {getItem: () => null, setItem() {}}, fetch: async () => ({}), console}; ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(read('www/js/store.js'), ctx); return ctx.RIM_STORE.fname; })();
const ids = ['ams:nc-43-03', 'soi:10 A Ahwaz (1941)', 'soi:78 B/5 ]:(x) ..\\..//etc', '../../.bashrc', 'a'.repeat(300), 'soi:বাংলা हिंदी'];
ok('every store.js file name matches the Rust file-name rule', ids.every(id => NAME_RE.test(fname(id))), ids.map(fname).join(' '));
ok('every catalogue sheet id gives a valid file name', JSON.parse(read('www/data/catalog.json')).sheets.every(s => NAME_RE.test(fname(s.id))));
ok('Rust rule and this test agree on the documented pattern', /s_<1-8 hex>\[_<1-48 letters, digits, underscores>\]\.jpg/.test(policy) && /\(1\.\.=8\)/.test(policy) && /\(1\.\.=48\)/.test(policy));

/* ---------- www/js/desktop.js: the bridge over Tauri's invoke ---------- */
function loadBridge(ua = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15') {
  const calls = [];
  class Channel { constructor() { this.onmessage = null; } }
  const core = { Channel, invoke: async (cmd, args) => { calls.push([cmd, args]); if (args && args.path === 'sheets/bad') throw 'bad file name';
    if (cmd === 'download') { args.onProgress.onmessage({url: args.url, bytes: 5, contentLength: 10}); return {size: 10}; } return cmd === 'file_url' ? 'rimfile://localhost/' + args.path : {size: 1}; } };
  const ctx = {navigator: {userAgent: ua}, __TAURI__: {core}, console}; ctx.window = ctx;
  vm.createContext(ctx); vm.runInContext(read('www/js/desktop.js'), ctx);
  return {B: ctx.RIM_DESKTOP, calls, ctx};
}
{ const {B, calls, ctx} = loadBridge();
  ok('bridge: a small frozen API, not writable', Object.isFrozen(B) && Object.keys(B).sort().join() === 'download,fileUrl,llmChat,llmLocal,llmStart,llmStatus,llmStop,lookup,modelCancel,modelDelete,modelDownload,modelList,modelVerify,ocrCancel,ocrExportBundle,ocrImportBundle,ocrScanArea,ocrScanSheet,ocrSearch,ocrStatus,onProgress,openMapLink,platform,remove,saveExport,showExports,stat,tiles' && !Object.getOwnPropertyDescriptor(ctx, 'RIM_DESKTOP').writable);
  const seen = []; const off = B.onProgress(p => seen.push(p));
  const r = await B.download('https://zenodo.org/x.jpg', 'DATA', 'sheets/s_1.jpg');
  ok('bridge: download calls the download command with a progress channel', calls[0][0] === 'download' && calls[0][1].directory === 'DATA' && calls[0][1].path === 'sheets/s_1.jpg' && r.size === 10);
  ok('bridge: progress reaches listeners, and stops after unsubscribing', seen.length === 1 && seen[0].bytes === 5 && seen[0].contentLength === 10 && (off(), true) && (B.onProgress('x')(), true));
  await B.stat('DATA', 'sheets/s_1.jpg'); await B.remove('CACHE', 'view/s_1.jpg'); const u = await B.fileUrl('DATA', 'sheets/s_1.jpg');
  ok('bridge: stat, remove and file_url map to their commands', calls.map(c => c[0]).join() === 'download,stat,remove,file_url' && u === 'rimfile://localhost/sheets/s_1.jpg');
  await B.tiles('CACHE', 'view/s_1.jpg');
  ok('bridge: tiles maps to the tiles command with just the target', JSON.stringify(calls.at(-1)) === JSON.stringify(['tiles', {directory: 'CACHE', path: 'view/s_1.jpg'}]));
  let err; try { await B.stat('DATA', 'sheets/bad'); } catch (e) { err = e; }
  ok('bridge: command errors become Error objects with just the reason', !!err && typeof err === 'object' && err.message === 'bad file name');
  ok('bridge: Linux platform from the webview', B.platform === 'linux'); }
ok('bridge: Windows platform from WebView2', loadBridge('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/131').B.platform === 'win32');
{ const ctx = {navigator: {userAgent: ''}, console}; ctx.window = ctx; vm.createContext(ctx); vm.runInContext(read('www/js/desktop.js'), ctx);
  ok('bridge: does nothing on Android and the web (no __TAURI__)', ctx.RIM_DESKTOP === undefined); }
ok('index.html loads desktop.js right before store.js', /<script src="js\/desktop\.js"><\/script>\s*<script src="js\/store\.js"><\/script>/.test(html));

/* ---------- store.js with the desktop bridge ---------- */
function loadStore(bridge, onFetch) {
  const m = new Map();
  const ctx = {localStorage: {getItem: k => m.has(k) ? m.get(k) : null, setItem: (k, v) => m.set(k, String(v)), removeItem: k => m.delete(k)}, console, Blob, Uint8Array, URL, Promise, setTimeout, clearTimeout};
  ctx.window = ctx; ctx.RIM_DESKTOP = bridge;
  ctx.fetch = async u => { if (onFetch) onFetch(u); const f = bridge.files.get(String(u).replace(/^(rimfile:\/\/localhost|http:\/\/rimfile\.localhost)\//, '')); if (!f) return {ok: false, status: 404}; return {ok: true, blob: async () => new Blob([f])}; };
  ctx.navigator = {geolocation: {getCurrentPosition: (res, rej) => rej({code: 2})}};
  vm.createContext(ctx); vm.runInContext(read('www/js/store.js'), ctx); return ctx.RIM_STORE;
}
const okTarget = (d, p) => ({DATA: 'sheets/', CACHE: 'view/'})[d] && p.startsWith(({DATA: 'sheets/', CACHE: 'view/'})[d]) && NAME_RE.test(p.split('/')[1]);
function bridge(kind = 'jpeg', platform = 'linux') {
  const files = new Map(), calls = []; let prog = new Set();
  const body = () => { const b = new Uint8Array(250000); if (kind === 'html') b.set(Buffer.from('<!doctype html>bot check')); else { b.set([0xFF, 0xD8, 0xFF]); if (kind === 'jpeg') b.set([0xFF, 0xD9], b.length - 2); } return b; };
  return { files, calls, platform,
    async download(url, d, p) { calls.push(['download', url, d, p]); if (!okTarget(d, p)) throw new Error('bad file name'); for (const f of prog) f({url, bytes: 125000, contentLength: 250000}); files.set(p, body()); return {size: 250000}; },
    async stat(d, p) { calls.push(['stat', d, p]); const f = files.get(p); if (!f) throw new Error('File does not exist'); return {size: f.length}; },
    async remove(d, p) { calls.push(['remove', d, p]); files.delete(p); return true; },
    async tiles(d, p) { calls.push(['tiles', d, p]); if (!okTarget(d, p) || !files.has(p)) throw new Error('File does not exist'); return {width: 5000, height: 4000, tileSize: 256, maxZoom: 5, url: 'rimfile://localhost/tiles/' + p.replace(/\.jpg$/, '') + '/{z}/{x}_{y}.jpg'}; },
    async fileUrl(d, p) { return (platform === 'win32' ? 'http://rimfile.localhost/' : 'rimfile://localhost/') + p; },
    onProgress(cb) { prog.add(cb); return () => prog.delete(cb); } };
}
const sheet = {id: 'ams:nc-43-03', u: 'https://maps.lib.utexas.edu/maps/ams/india/nc-43-03.jpg', no: 'NC 43-3', name: 'Calicut', y: 1955, src: 'ams'};
{ const b = bridge(), S = loadStore(b);
  ok('desktop: store reports native + desktop, Linux User-Agent, version ' + pkg.version, S.native && S.desktop && S.platform === 'Linux' && S.APP_UA === `RetroIndiaMaps/${pkg.version} (Linux; open-source historical map viewer; +https://github.com/AeroGChronos/Retro-Maps)`);
  const seen = []; const rec = await S.download(sheet, (got, tot) => seen.push([got, tot]));
  const name = S.fname(sheet.id);
  ok('desktop: save goes through the bridge into sheets/', b.calls.some(c => c[0] === 'download' && c[2] === 'DATA' && c[3] === 'sheets/' + name) && rec.bytes === 250000);
  ok('desktop: progress events reach the page', seen.length === 1 && seen[0][0] === 125000 && seen[0][1] === 250000);
  ok('desktop: saved sheet loads from rimfile:', (await S.localUrl(sheet.id)) === 'rimfile://localhost/sheets/' + name);
  const v = await S.fetchTemp(Object.assign({}, sheet, {id: 'ams:x'}));
  ok('desktop: viewing without saving uses the view cache', /^rimfile:\/\/localhost\/view\/s_[0-9a-f]+_ams_x\.jpg$/.test(v));
  const t1 = await S.tiles(sheet);
  ok('desktop: the viewer gets tiles of the saved file', S.tilesAvailable && b.calls.at(-1).join() === ['tiles', 'DATA', 'sheets/' + name].join() && t1.maxZoom === 5 && t1.url === `rimfile://localhost/tiles/sheets/${name.slice(0, -4)}/{z}/{x}_{y}.jpg`);
  const nd = b.calls.filter(c => c[0] === 'download').length, t2 = await S.tiles(Object.assign({}, sheet, {id: 'ams:y'}));
  ok('desktop: an unsaved sheet is fetched into the view cache, then tiled from there', b.calls.filter(c => c[0] === 'download').length === nd + 1 && b.calls.at(-1)[0] === 'tiles' && b.calls.at(-1)[1] === 'CACHE' && /^view\/s_[0-9a-f]+_ams_y\.jpg$/.test(b.calls.at(-1)[2]) && t2.width === 5000);
  await S.remove(sheet.id);
  ok('desktop: delete removes the file and the record', !S.isDownloaded(sheet.id) && !b.files.has('sheets/' + name));
  let geo = ''; try { await S.plugin('Geolocation').getCurrentPosition({timeout: 20000}); } catch (e) { geo = e.message; }
  ok('desktop: geolocation failure is reported as unavailable (app.js then suggests typing a place)', geo === 'position unavailable');
  ok('desktop: no Capacitor-only plugins', S.plugin('App') === null && S.plugin('CapacitorHttp') === null); }
{ const b = bridge('jpeg', 'win32'), S = loadStore(b);
  ok('desktop on Windows: Windows User-Agent and http://rimfile.localhost/ file URLs', S.platform === 'Windows' && S.APP_UA.includes('(Windows;') && /^http:\/\/rimfile\.localhost\/sheets\//.test(await S.download(sheet).then(() => S.localUrl(sheet.id)))); }
{ const b = bridge(), S = loadStore(b);   b.download = async () => { throw new Error('Download failed: it is not a JPEG image (the server may have sent an error or bot-check page)'); };
  let err = ''; try { await S.download(sheet); } catch (e) { err = e.message; }
  ok('desktop: a bot-check page refused by the Rust side is reported and not recorded', /not a JPEG/.test(err) && !S.isDownloaded(sheet.id), err); }
{ const b = bridge(), reads = []; const S = loadStore(b, u => reads.push(u));
  await S.download(sheet);
  ok('desktop: a saved scan is not read back into the page (the Rust side checks the JPEG start and end before keeping it)', reads.length === 0 && S.isDownloaded(sheet.id) &&
    /is_jpeg_head/.test(read('desktop/src/download.rs')) && /has_jpeg_end/.test(read('desktop/src/download.rs'))); }

/* ---------- Tauri configuration and capabilities ---------- */
const meta = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(html)[1];
ok('CSP: tauri.conf.json sets the same policy as the meta tag', conf.app.security.csp === meta);
ok('CSP: scripts only from the app, no WebAssembly allowance (OCR dropped), no JS eval, no plugins/objects, no base or form targets', /script-src 'self';/.test(meta) && !/wasm/.test(meta) && !/unsafe-eval|\*\s*;|script-src[^;]*https?:/.test(meta) && /object-src 'none'/.test(meta) && /base-uri 'none'/.test(meta) && /form-action 'none'/.test(meta));
ok('CSP: network only to https Wikipedia/Wikimedia, the two scan hosts, OpenFreeMap (street map) and EOxCloudless tiles, never tile.openstreetmap.org, plus the app\'s own ipc: and rimfile:', (() => {
  const srcs = meta.split(';').filter(d => /^(img|connect)-src/.test(d.trim())).flatMap(d => d.trim().split(/\s+/).slice(1));
  return srcs.includes('https://tiles.maps.eox.at') && srcs.includes('https://tiles.openfreemap.org') && !/tile\.openstreetmap\.org/.test(meta) && srcs.every(s => ["'self'", 'data:', 'blob:', 'ipc:', 'http://ipc.localhost', 'rimfile:', 'http://rimfile.localhost', 'https://tiles.openfreemap.org', 'https://tiles.maps.eox.at', 'https://*.wikimedia.org', 'https://*.wikipedia.org', 'https://zenodo.org', 'https://maps.lib.utexas.edu'].includes(s)); })());
ok('CSP modification and prototype freezing: Tauri adds script hashes, Object.prototype is frozen', !conf.app.security.dangerousDisableAssetCspModification && conf.app.security.freezePrototype === true);
ok('no remote content: the app loads only bundled www/ files; no devUrl, no remote capability URLs', conf.build.frontendDist === '../www' && !conf.build.devUrl && !cap.remote && cap.local === true);
ok('capabilities: one capability, main window only, exactly the 26 app commands', JSON.stringify(conf.app.security.capabilities) === '["main"]' && JSON.stringify(cap.windows) === '["main"]' &&
  JSON.stringify(cap.permissions.slice().sort()) === JSON.stringify(["allow-download","allow-file-url","allow-llm-chat","allow-llm-local","allow-llm-start","allow-llm-status","allow-llm-stop","allow-lookup","allow-model-cancel","allow-model-delete","allow-model-download","allow-model-list","allow-model-verify","allow-ocr-cancel","allow-ocr-export-bundle","allow-ocr-import-bundle","allow-ocr-scan-area","allow-ocr-scan-sheet","allow-ocr-search","allow-ocr-status","allow-open-map-link","allow-remove","allow-save-export","allow-show-exports","allow-stat","allow-tiles"]) && fs.readdirSync('desktop/capabilities').length === 1);
ok('capabilities: no core:default, no plugin, shell, fs, http or opener permissions', !cap.permissions.some(p => /^(core|shell|fs|http|opener|dialog|process|updater)[:-]/.test(p)));
ok('build.rs lists the same 26 commands in the app manifest', (() => { const sq = t => t.replace(/\s+/g, ' ').replace(/\[ /g, '[').replace(/,? \]/g, ']'); return sq(build).includes('commands(&["download", "stat", "remove", "file_url", "tiles", "save_export", "show_exports", "open_map_link", "lookup", "llm_local", "model_list", "model_download", "model_cancel", "model_delete", "model_verify", "llm_status", "llm_start", "llm_stop", "llm_chat", "ocr_status", "ocr_cancel", "ocr_scan_sheet", "ocr_scan_area", "ocr_search", "ocr_export_bundle", "ocr_import_bundle"])') && sq(main).includes('generate_handler![download, stat, remove, file_url, tiles, save_export, show_exports, open_map_link, lookup, llm_local, model_list, model_download, model_cancel, model_delete, model_verify, llm_status, llm_start, llm_stop, llm_chat, ocr_status, ocr_cancel, ocr_scan_sheet, ocr_scan_area, ocr_search, ocr_export_bundle, ocr_import_bundle]'); })());
ok('no Tauri plugins and no shell/process crates in the dependencies', !/tauri-plugin-|^\s*(tauri-plugin-shell|command-group|duct)\b/m.test(cargo) && !/std::process::Command|Command::new/.test(main + policy + dl));
ok('Tauri without default features: no devtools, no shell-open, no asset protocol', /tauri = \{ version = "2", default-features = false, features = \["wry", "common-controls-v6", "compression"\] \}/.test(cargo) && !/devtools|protocol-asset|shell-open/.test(cargo));
ok('withGlobalTauri for the bridge; no windows from the config (main.rs builds the one window)', conf.app.withGlobalTauri === true && Array.isArray(conf.app.windows) && conf.app.windows.length === 0);
ok('identifier, product name and version from package.json', conf.identifier === 'com.aerogenin.retroindiamaps' && conf.productName === 'Retro India Maps' && conf.version === '../package.json' && new RegExp(`^version = "${pkg.version.replace(/\./g, '\\.')}"$`, 'm').test(cargo));
ok('bundle: AppImage + deb for Linux, Education category, MIT, icons present', JSON.stringify(conf.bundle.targets) === '["appimage","deb"]' && conf.bundle.category === 'Education' && conf.bundle.license === 'MIT' && conf.bundle.icon.every(f => fs.existsSync('desktop/' + f)));
ok('deb carries a machine-readable copyright file', fs.existsSync('desktop/deb/copyright') && /Format: https:\/\/www\.debian\.org\/doc\/packaging-manuals\/copyright-format/.test(read('desktop/deb/copyright')));
ok('deb copyright describes the Tauri program (no Electron) and carries the IJG notice', !/Electron|Chromium|app\.asar/.test(read('desktop/deb/copyright')) && /Independent JPEG Group/.test(read('desktop/deb/copyright')) && /Independent JPEG Group/.test(read('NOTICE.md')) && /Independent JPEG Group/.test(read('www/js/app.js')));

/* ---------- Rust sources (static checks; behaviour is covered by cargo test and test/desktop.e2e.mjs) ---------- */
ok('every command checks the caller (main window, app origin) and the arguments', (main.match(/#\[tauri::command\]/g) || []).length === 26 && (main.match(/let t = guard\(&webview, &directory, &path\)\?;/g) || []).length === 6 && (main.match(/guard_app\(&webview\)\?;/g) || []).length === 20 && /policy::is_export_name\(&name\)/.test(main) && /policy::is_map_app_link\(&url\)/.test(main) && /policy::is_download_url\(&url\)/.test(main));
ok('navigation stays in the app; new windows and webview downloads are refused', /\.on_navigation\(/.test(main) && /NewWindowResponse::Deny/.test(main) && /\.on_download\(\|_webview, _event\| false\)/.test(main));
ok('external links only through the https allowlist; exports and map links open only after their own checks', /fn open_external[^]*is_external_url[^]*open::that_detached/.test(main) && (main.match(/open::that/g) || []).length === 4);
ok('permissions: geolocation for the app page only, everything else denied', /PermissionKind::Geolocation if app_page => PermissionResponse::Allow/.test(main) && /_ => PermissionResponse::Deny/.test(main));
ok('test hooks exist only in debug builds with RIM_TEST=1', /let test = cfg!\(debug_assertions\) && std::env::var\("RIM_TEST"\)\.as_deref\(\) == Ok\("1"\)/.test(main) && /if dev \{\s*std::env::var_os\("RIM_TEST_PORTABLE_DIR"\)/.test(main) && !/RIM_TEST/.test(dl));
ok('portable data: next to the .exe on Windows when writable, else the app data folder; webview data goes there too', /portable_data_dir/.test(main) && /current_exe\(\)/.test(main) && /app_data_dir\(\)/.test(main) && /\.data_directory\(root\.join\("webview"\)\)/.test(main) && /\.write-test/.test(policy));
ok('downloads: own User-Agent, redirects only to the scan hosts, size limit, JPEG checks, .part then rename', /user_agent\(ua\)/.test(dl) && /Policy::custom/.test(dl) && /is_download_url\(attempt\.url\(\)/.test(dl) && /MAX_BYTES/.test(dl) && /is_jpeg_head/.test(dl) && /has_jpeg_end/.test(dl) && /\.part/.test(dl) && /rename\(&tmp, &final_path\)/.test(dl));
ok('TLS: Schannel on Windows, rustls with the system CA store elsewhere; no OpenSSL', /cfg\(windows\)[^]*native-tls/.test(cargo) && /rustls-tls-native-roots/.test(cargo) && !/openssl/.test(cargo));
ok('unsafe code is denied except the WebView2 message box and the glibc malloc_trim call', /#!\[deny\(unsafe_code\)\]/.test(main) && (read('desktop/src/webview2.rs').match(/unsafe \{/g) || []).length === 1 &&
  (read('desktop/src/trim.rs').match(/unsafe \{/g) || []).length === 1 && /fn malloc_trim\(pad: usize\) -> i32;/.test(read('desktop/src/trim.rs')) &&
  fs.readdirSync('desktop/src').filter(f => /unsafe \{/.test(read('desktop/src/' + f))).sort().join() === 'trim.rs,webview2.rs');
ok('tiles: served only from validated /tiles/<sheets|view>/<name>/<z>/<x>_<y>.jpg paths, and deleted with their scan', /tile_from_uri_path\(path\)/.test(main) && /fn tile_from_uri_path/.test(policy) && /tiles::remove\(&dir\)/.test(main) && /tiles::ensure\(&src, &dir\)/.test(main));
ok('Linux web view: small memory caches and no accelerated compositing (RETRO_INDIA_MAPS_GPU=1 opts back in)', /CacheModel::DocumentViewer/.test(main) && /HardwareAccelerationPolicy::Never/.test(main) && /RETRO_INDIA_MAPS_GPU/.test(main));
ok('Windows: a missing WebView2 runtime gets a message and a download link instead of a silent failure', /webview_version\(\)/.test(read('desktop/src/webview2.rs')) && /if !webview2::available\(\)/.test(main));
ok('release builds: GUI subsystem on Windows, LTO, stripped, panic=abort', /windows_subsystem = "windows"/.test(main) && /lto = true/.test(cargo) && /strip = true/.test(cargo) && /panic = "abort"/.test(cargo));
ok('no Electron left in the project', !pkg.devDependencies.electron && !pkg.devDependencies['electron-builder'] && !pkg.main && !fs.existsSync('desktop/main.cjs') && !fs.existsSync('desktop/preload.cjs'));
ok('Tauri CLI pinned to the crate line', /^2\.\d+\.\d+$/.test(pkg.devDependencies['@tauri-apps/cli']));
done();
