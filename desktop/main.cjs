/* Retro India Maps desktop (Electron) main process (MIT).
   The web app in www/ runs unchanged in a sandboxed, context-isolated renderer served from rim://app/.
   This process does what Capacitor's native plugins do on Android: downloads scans with the app's own
   non-browser User-Agent, keeps saved sheets under userData/sheets, and hands https links to the system browser. */
'use strict';
const {app, BrowserWindow, protocol, session, shell, ipcMain, Menu, dialog} = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = fs.promises;
const {Readable} = require('node:stream');
const P = require('./policy.cjs');

const DEV = !app.isPackaged;
const TEST = DEV && process.env.RIM_TEST === '1';       // test hooks exist only when running unpackaged
const WWW = fs.existsSync(path.join(__dirname, 'www', 'index.html')) ? path.join(__dirname, 'www') : path.join(__dirname, '..', 'www');
// Where data lives. Windows portable .exe: electron-builder's launcher sets PORTABLE_EXECUTABLE_DIR to the folder holding
// the .exe; use <that folder>\RetroIndiaMaps-data when it can be written, else the normal %APPDATA%\Retro India Maps.
// Must run before anything touches userData (saved sheets, localStorage, caches).
const PORTABLE_EXE_DIR = process.env.PORTABLE_EXECUTABLE_DIR || (DEV && process.env.RIM_TEST_PORTABLE_DIR) || '';
const PORTABLE_DATA_DIR = PORTABLE_EXE_DIR ? P.portableDataDir(PORTABLE_EXE_DIR, fs, path) : null;
if (DEV && process.env.RIM_USER_DATA) app.setPath('userData', process.env.RIM_USER_DATA);
else if (PORTABLE_DATA_DIR) { app.setPath('userData', PORTABLE_DATA_DIR); app.setPath('sessionData', PORTABLE_DATA_DIR); }
const VERSION = app.getVersion();
const UA = P.userAgent(VERSION, process.platform);
const CSP = (() => {   // the same policy as the <meta> tag in index.html, also sent as a response header
  const m = /http-equiv="Content-Security-Policy"\s+content="([^"]+)"/.exec(fs.readFileSync(path.join(WWW, 'index.html'), 'utf8'));
  return m ? m[1] : "default-src 'self'";
})();
const MIME = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8'};

protocol.registerSchemesAsPrivileged([{scheme: P.SCHEME, privileges: {standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true}}]);
app.enableSandbox();
if (!app.requestSingleInstanceLock()) { app.quit(); }

const record = (key, v) => { if (TEST) (globalThis[key] = globalThis[key] || []).push(v); };
function openExternal(url) {
  if (!P.isExternalUrl(url)) { record('__rimBlocked', String(url)); return false; }
  if (TEST) { record('__rimOpened', String(url)); return true; }
  shell.openExternal(url).catch(() => {});
  return true;
}

/* ---------- files ---------- */
const dirPath = d => path.join(app.getPath('userData'), d);
const targetFile = t => path.join(dirPath(t.dir), t.name);
function notFound() { return new Response('Not found', {status: 404, headers: {'content-type': 'text/plain'}}); }
async function serveFile(file, type) {
  let st;
  try { st = await fsp.stat(file); } catch (e) { return notFound(); }
  if (!st.isFile()) return notFound();
  return new Response(Readable.toWeb(fs.createReadStream(file)), {headers: {'content-type': type, 'content-length': String(st.size),
    'content-security-policy': CSP, 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache'}});
}
async function handleApp(req) {
  const u = new URL(req.url);
  if (u.host !== P.HOST) return notFound();
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Method not allowed', {status: 405});
  const f = P.fileFromUrlPath(u.pathname);
  if (f) return serveFile(targetFile(f), 'image/jpeg');
  const rel = P.staticPath(u.pathname);
  if (!rel) return notFound();
  const file = path.join(WWW, rel);
  if (!file.startsWith(WWW + path.sep)) return notFound();
  return serveFile(file, MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
}

/* ---------- downloads (what @capacitor/filesystem downloadFile does on Android) ---------- */
// Tests point the two scan hosts at a local fixture server. Only honoured when unpackaged and RIM_TEST=1.
const REMAP = (() => { if (!TEST || !process.env.RIM_TEST_REMAP) return null; try { return JSON.parse(process.env.RIM_TEST_REMAP); } catch (e) { return null; } })();
function wireUrl(url) {
  if (!REMAP) return url;
  const u = new URL(url), to = REMAP[u.origin];
  return to ? to.replace(/\/$/, '') + u.pathname + u.search : url;
}
async function getWithRedirects(url) {
  let cur = url;
  for (let hop = 0; hop < 6; hop++) {
    const ctl = new AbortController(), t = setTimeout(() => ctl.abort(new Error('the server did not answer in time')), 120000);
    let res;
    try { res = await fetch(wireUrl(cur), {redirect: 'manual', signal: ctl.signal, headers: {'User-Agent': UA, 'Accept': 'image/jpeg,image/*'}}); }
    finally { clearTimeout(t); }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const next = new URL(res.headers.get('location') || '', cur).toString();
      if (!P.isDownloadUrl(next)) throw new Error('refused a redirect to ' + new URL(next).host);
      cur = next; continue;
    }
    return res;
  }
  throw new Error('too many redirects');
}
async function readEnds(file, size) {
  const fh = await fsp.open(file, 'r');
  try {
    const head = Buffer.alloc(3), tail = Buffer.alloc(Math.min(1024, size));
    await fh.read(head, 0, 3, 0); await fh.read(tail, 0, tail.length, size - tail.length);
    return {head, tail};
  } finally { await fh.close(); }
}
const running = new Map();
async function download(url, t, wc) {
  const res = await getWithRedirects(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const total = +res.headers.get('content-length') || 0;
  if (total > P.MAX_BYTES) throw new Error('file too large');
  await fsp.mkdir(dirPath(t.dir), {recursive: true});
  const final = targetFile(t), tmp = final + '.part';
  const out = fs.createWriteStream(tmp);
  let bytes = 0, last = 0;
  try {
    const reader = res.body.getReader();
    for (;;) {
      let idle;
      const chunk = await Promise.race([reader.read(), new Promise((_, rej) => { idle = setTimeout(() => rej(new Error('download stalled')), 300000); })]).finally(() => clearTimeout(idle));
      if (chunk.done) break;
      bytes += chunk.value.length;
      if (bytes > P.MAX_BYTES) { reader.cancel().catch(() => {}); throw new Error('file too large'); }
      if (!out.write(chunk.value)) await new Promise(r => out.once('drain', r));
      const now = Date.now();
      if (now - last > 150 && !wc.isDestroyed()) { last = now; wc.send('rim:progress', {url, bytes, contentLength: total}); }
    }
    await new Promise((res2, rej) => out.end(err => err ? rej(err) : res2()));
    if (!wc.isDestroyed()) wc.send('rim:progress', {url, bytes, contentLength: total || bytes});
    if (bytes >= 3) {   // reject block pages and truncated files here too; store.js repeats the check through rim://
      const {head, tail} = await readEnds(tmp, bytes);
      if (!P.isJpegHead(head)) throw new Error('it is not a JPEG image (the server may have sent an error or bot-check page)');
      if (!P.hasJpegEnd(tail)) throw new Error('the JPEG is incomplete (download cut short)');
    }
    await fsp.rename(tmp, final);
    return {size: bytes};
  } catch (e) {
    out.destroy(); await fsp.rm(tmp, {force: true}).catch(() => {});
    throw e;
  }
}

/* ---------- IPC: a small, validated API (see preload.cjs) ---------- */
function fromApp(e) { const f = e.senderFrame; return !!f && P.isAppUrl(f.url); }
function guard(fn) {
  return async (e, arg) => {
    if (!fromApp(e)) throw new Error('refused');
    if (!arg || typeof arg !== 'object') throw new Error('bad request');
    const t = P.checkTarget(arg.directory, arg.path);
    if (!t) throw new Error('bad file name');
    return fn(e, arg, t);
  };
}
ipcMain.handle('rim:download', guard(async (e, arg, t) => {
  if (!P.isDownloadUrl(arg.url)) throw new Error('downloads are only allowed from zenodo.org and maps.lib.utexas.edu over https');
  const key = t.dir + '/' + t.name;
  if (running.has(key)) return running.get(key);
  const p = download(arg.url, t, e.sender).finally(() => running.delete(key));
  running.set(key, p);
  return p;
}));
ipcMain.handle('rim:stat', guard(async (e, arg, t) => {
  try { const st = await fsp.stat(targetFile(t)); return {size: st.size, mtime: st.mtimeMs}; }
  catch (err) { throw new Error('File does not exist'); }
}));
ipcMain.handle('rim:remove', guard(async (e, arg, t) => { await fsp.rm(targetFile(t), {force: true}); return true; }));
ipcMain.handle('rim:fileUrl', guard(async (e, arg) => P.fileUrl(arg.directory, arg.path)));

/* ---------- windows, navigation, permissions ---------- */
app.on('web-contents-created', (_e, wc) => {
  wc.setWindowOpenHandler(({url}) => { openExternal(url); return {action: 'deny'}; });
  const stay = (ev, url) => { if (!P.isAppUrl(url)) { ev.preventDefault(); openExternal(url); } };
  wc.on('will-navigate', stay);
  wc.on('will-redirect', stay);
  wc.on('will-attach-webview', ev => ev.preventDefault());
});

function menu(win) {
  const tpl = [
    {label: 'File', submenu: [{role: 'quit'}]},
    {label: 'View', submenu: [{role: 'reload'}, ...(DEV ? [{role: 'toggleDevTools'}] : []), {type: 'separator'},
      {role: 'resetZoom'}, {role: 'zoomIn'}, {role: 'zoomOut'}, {type: 'separator'}, {role: 'togglefullscreen'}]},
    {label: 'Go', submenu: [{label: 'Back', accelerator: 'Alt+Left', click: () => { const h = win.webContents.navigationHistory; if (h.canGoBack()) h.goBack(); }},
      {label: 'Saved sheets', accelerator: 'CmdOrCtrl+S', click: () => win.webContents.executeJavaScript("location.hash='#/saved'")}]},
    {label: 'Help', submenu: [{label: 'Source code and issues', click: () => openExternal('https://github.com/AeroGChronos/Retro-Maps')},
      {label: 'About Retro India Maps', click: () => dialog.showMessageBox(win, {type: 'info', title: 'Retro India Maps', message: `Retro India Maps ${VERSION}`,
        detail: `Electron ${process.versions.electron} · Chromium ${process.versions.chrome}\nMIT licence. Saved sheets: ${dirPath('sheets')}${PORTABLE_DATA_DIR ? ' (portable)' : ''}`})}]},
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(tpl));
}

let win = null;
function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 800, minWidth: 360, minHeight: 520, title: 'Retro India Maps', backgroundColor: '#f4ecd8', show: false,
    icon: path.join(__dirname, 'icons', '512x512.png'),
    webPreferences: {preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false,
      sandbox: true, webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, navigateOnDragDrop: false, spellcheck: false, devTools: DEV},
  });
  menu(win);
  win.once('ready-to-show', () => win.show());
  win.loadURL(`${P.ORIGIN}/index.html`);
}

app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
app.whenReady().then(() => {
  const ses = session.defaultSession;
  protocol.handle(P.SCHEME, handleApp);
  // Only approximate geolocation, only for the app's own page; everything else (camera, notifications, …) is refused.
  ses.setPermissionRequestHandler((wc, perm, cb, details) => cb(perm === 'geolocation' && P.isAppUrl(details.requestingUrl || wc.getURL())));
  ses.setPermissionCheckHandler((wc, perm, origin) => perm === 'geolocation' && P.isAppUrl(origin));
  // Chromium's own requests (Wikipedia, tiles) carry the normal Electron User-Agent plus the app name, version and repository URL.
  ses.setUserAgent(ses.getUserAgent().replace(/ RetroIndiaMaps\/[\d.]+/, '') + ` RetroIndiaMaps/${VERSION} (+https://github.com/AeroGChronos/Retro-Maps)`);
  createWindow();
});
app.on('window-all-closed', () => app.quit());
