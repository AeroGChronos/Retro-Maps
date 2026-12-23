// Unit tests for native download paths, mocked Capacitor Filesystem / CapacitorHttp.
// Simulates @capacitor/filesystem 6.0.x: downloadFile does NOT create parent directories
// (recursive is ignored), which is what caused the ENOENT toast on device.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const results = [];
const ok = (name, cond, info = '') => {
  results.push({name, pass: !!cond, info});
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
};

function mockLocalStorage() {
  const m = new Map();
  return {
    getItem: k => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: k => m.delete(k),
    clear: () => m.clear(),
  };
}

// Bytes of a file as it would sit on the phone after a download.
function contentBytes(kind) {
  const b = new Uint8Array(300000);
  if (kind === 'html') { b.set(Buffer.from('<!doctype html><html><body>Making sure you are not a bot!</body></html>')); return b; }
  b.set([0xFF, 0xD8, 0xFF, 0xE0]);
  if (kind === 'jpeg') b.set([0xFF, 0xD9], b.length - 2);   // 'truncated' leaves the end marker off
  return b;
}
// Valid JPEG as base64, for the CapacitorHttp fallback (which hands the data over as a string).
const jpegB64 = () => Buffer.from(contentBytes('jpeg')).toString('base64');

// Capacitor Filesystem 6.0.x on Android: FileOutputStream(file) throws if the parent is missing,
// even when the JS caller passed recursive: true.
class MockFS {
  constructor(opts = {}) {
    this.dirs = new Set(['']); // directory roots already exist (CACHE / DATA)
    this.files = new Map();
    this.log = [];
    this.failDownload = !!opts.failDownload;
    this.failWrite = !!opts.failWrite;
    this.content = opts.content || 'jpeg';   // what downloadFile saves: a whole JPEG, an HTML page or a truncated JPEG
  }
  key(directory, path) { return directory + ':' + path; }
  parent(path) {
    const n = String(path).replace(/\\/g, '/').replace(/\/+$/, '');
    const i = n.lastIndexOf('/');
    return i <= 0 ? '' : n.slice(0, i);
  }
  async mkdir({path, directory, recursive}) {
    this.log.push(['mkdir', path, directory, !!recursive]);
    if (!path) throw new Error('path required');
    const parts = path.split('/').filter(Boolean);
    const parent = parts.slice(0, -1).join('/');
    if (!recursive && parent && !this.dirs.has(parent)) throw new Error('Parent does not exist');
    if (this.dirs.has(parts.join('/'))) throw new Error('Directory exists');
    if (recursive) {
      let acc = '';
      for (const p of parts) { acc = acc ? acc + '/' + p : p; this.dirs.add(acc); }
    } else this.dirs.add(parts.join('/'));
  }
  async downloadFile({url, path, directory, recursive}) {
    this.log.push(['downloadFile', path, directory, !!recursive, url]);
    const parent = this.parent(path);
    // Deliberately ignore `recursive` — this is the 6.0.x Android bug.
    if (parent && !this.dirs.has(parent)) {
      throw new Error(`Error downloading file: /data/user/0/com.aerogenin.retroindiamaps/cache/${path} open failed: ENOENT (No such file or directory)`);
    }
    if (this.failDownload) throw new Error('Error downloading file: Software caused connection abort');
    this.files.set(this.key(directory, path), {size: 250000, bytes: contentBytes(this.content), url});
    return {path: `/data/user/0/com.aerogenin.retroindiamaps/${directory.toLowerCase()}/${path}`};
  }
  async writeFile({path, directory, data, recursive}) {
    this.log.push(['writeFile', path, directory, !!recursive, (data || '').length]);
    if (this.failWrite) throw new Error('writeFile failed');
    const parent = this.parent(path);
    if (parent && !this.dirs.has(parent)) {
      if (recursive) this.dirs.add(parent);
      else throw new Error('ENOENT');
    }
    const bytes = Math.floor((data || '').length * 0.75);
    this.files.set(this.key(directory, path), {size: Math.max(bytes, 200000), bytes: Uint8Array.from(Buffer.from(data || '', 'base64'))});
  }
  async stat({path, directory}) {
    const f = this.files.get(this.key(directory, path));
    if (!f) throw new Error('File does not exist');
    return {size: f.size, type: 'file'};
  }
  async deleteFile({path, directory}) {
    this.log.push(['deleteFile', path, directory]);
    this.files.delete(this.key(directory, path));
  }
  async getUri({path, directory}) {
    return {uri: `file:///data/user/0/com.aerogenin.retroindiamaps/${directory.toLowerCase()}/${path}`};
  }
  async addListener() { return {remove() {}}; }
}

function loadStore(fs, http) {
  const plugins = {Filesystem: fs};
  if (http) plugins.CapacitorHttp = http;
  const sandbox = {
    Capacitor: {
      isNativePlatform: () => true,
      Plugins: plugins,
      registerPlugin: name => plugins[name] || (plugins[name] = {}),
      convertFileSrc: uri => 'https://localhost/_capacitor_file_' + uri.replace(/^file:\/\//, ''),
    },
    localStorage: mockLocalStorage(),
    console, Error, JSON, Math, Object, Array, String, Map, Set, Promise, Uint8Array,
    Blob: class Blob { constructor(p) { this._p = p; } },
    URL: class extends URL { static createObjectURL() { return 'blob:test'; } static revokeObjectURL() {} },
    indexedDB: {},
    // Only the local file server may be fetched on native (to check a saved file's first and last bytes).
    fetch: async url => {
      const m = /^https:\/\/localhost\/_capacitor_file_\/data\/user\/0\/com\.aerogenin\.retroindiamaps\/(\w+)\/(.+)$/.exec(url);
      if (!m) throw new Error('fetch should not be used on native: ' + url);
      const f = fs.files.get(fs.key(m[1].toUpperCase(), m[2]));
      if (!f) return {ok: false, status: 404};
      const bytes = f.bytes;
      return {ok: true, status: 200, blob: async () => ({size: bytes.length, slice: (a, b) => ({arrayBuffer: async () => bytes.slice(a, b).buffer})})};
    },
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(readFileSync(new URL('../www/js/store.js', import.meta.url), 'utf8'), sandbox, {filename: 'store.js'});
  return {store: sandbox.RIM_STORE, plugins, ls: sandbox.localStorage};
}

const SHEET = {
  id: 'soi-1:8030068:78 B]06 Darjeeling District (1931).jpg',
  u: 'https://zenodo.org/records/8030068/files/78%20B%5D06%20Darjeeling%20District%20%281931%29.jpg?download=1',
  no: '78 B/6', name: 'Darjeeling District', y: 1931, src: 'soi-1',
};
const ZENODO_ID = 'soi-1:8388147:72 N]16 Purnea District (1938).jpg';

// ---- fname sanitisation
{
  const {store} = loadStore(new MockFS());
  const name = store.fname(ZENODO_ID);
  ok('fname has no slash', !name.includes('/') && !name.includes('\\'), name);
  ok('fname has no space', !name.includes(' '), name);
  ok('fname has no brackets or colon', !/[\]\[():]/.test(name), name);
  ok('fname is a jpg basename', /^s_[0-9a-f]+_[A-Za-z0-9_]+\.jpg$/.test(name), name);
  ok('fname is deterministic', store.fname(ZENODO_ID) === name);
  ok('fname differs across ids', store.fname(SHEET.id) !== name);
  ok('parentDir of view/file is view', store.parentDir('view/' + name) === 'view');
  ok('parentDir of a basename is empty', store.parentDir(name) === '');
}

// ---- 1.3.3 audit: downloads only over https from the two archives
{
  const fs = new MockFS();
  const {store} = loadStore(fs);
  ok('download hosts: zenodo.org and maps.lib.utexas.edu over https', store.isDownloadUrl(SHEET.u) && store.isDownloadUrl('https://maps.lib.utexas.edu/maps/ams/india/txu-pclmaps-oclc-6559597-ng-46-14.jpg'));
  ok('download hosts: refuses http, other hosts, look-alikes, ports and user info', ['http://zenodo.org/x.jpg', 'https://evil.example/x.jpg', 'https://zenodo.org.evil.example/x.jpg', 'https://zenodo.org:8443/x.jpg', 'https://a@zenodo.org/x.jpg', 'file:///etc/passwd', 'javascript:alert(1)', '', null].every(u => !store.isDownloadUrl(u)));
  let err = null; try { await store.fetchTemp(Object.assign({}, SHEET, {u: 'https://evil.example/x.jpg'})); } catch (e) { err = e; }
  ok('a catalogue entry with another host is refused before any download', err && /Refused/.test(err.message) && !fs.log.some(x => x[0] === 'downloadFile'), err && err.message);
}

// ---- fetchTemp creates cache/view before downloadFile
{
  const fs = new MockFS();
  const {store} = loadStore(fs);
  const url = await store.fetchTemp(SHEET);
  const mk = fs.log.filter(x => x[0] === 'mkdir');
  const dl = fs.log.filter(x => x[0] === 'downloadFile');
  ok('fetchTemp mkdirs view/ in CACHE, recursive', mk.some(x => x[1] === 'view' && x[2] === 'CACHE' && x[3] === true), JSON.stringify(mk));
  ok('fetchTemp then downloadFile under view/ in CACHE', dl.length === 1 && dl[0][1].startsWith('view/') && dl[0][2] === 'CACHE', JSON.stringify(dl));
  ok('download path has a safe name', !/[\]\[(): ]/.test(dl[0][1].split('/').pop()) && !dl[0][1].includes('..'), dl[0][1]);
  ok('fetchTemp returns a converted file url', /_capacitor_file_/.test(url), url);
  ok('view/ directory now exists so a raw downloadFile would succeed', fs.dirs.has('view'));
}

// ---- without ensureDir, downloadFile would throw the device ENOENT
{
  const fs = new MockFS();
  let threw = '';
  try { await fs.downloadFile({url: SHEET.u, path: 'view/x.jpg', directory: 'CACHE', recursive: true}); }
  catch (e) { threw = e.message; }
  ok('raw downloadFile without mkdir reproduces the device ENOENT', /ENOENT/.test(threw), threw);
}

// ---- existing view/ dir (mkdir "Directory exists") is ignored and download still works
{
  const fs = new MockFS();
  await fs.mkdir({path: 'view', directory: 'CACHE', recursive: true});
  const {store} = loadStore(fs);
  const url = await store.fetchTemp(SHEET);
  ok('existing cache/view is tolerated', /_capacitor_file_/.test(url), url);
}

// ---- download() uses DATA/sheets/ and records the file in the downloaded list
{
  const fs = new MockFS();
  const {store} = loadStore(fs);
  const rec = await store.download(SHEET);
  const mk = fs.log.filter(x => x[0] === 'mkdir');
  const dl = fs.log.filter(x => x[0] === 'downloadFile');
  ok('download mkdirs sheets/ in DATA, recursive', mk.some(x => x[1] === 'sheets' && x[2] === 'DATA' && x[3] === true), JSON.stringify(mk));
  ok('download writes under sheets/ in DATA', dl.length === 1 && dl[0][1].startsWith('sheets/') && dl[0][2] === 'DATA');
  ok('download is listed', store.isDownloaded(SHEET.id) && rec.f && rec.bytes >= 100000);
  const local = await store.localUrl(SHEET.id);
  ok('localUrl uses the DATA file', /sheets\//.test(local), local);
  await store.remove(SHEET.id);
  ok('remove drops the listing', !store.isDownloaded(SHEET.id));
  ok('remove deletes the file', [...fs.files.keys()].every(k => !k.includes(rec.f)), [...fs.files.keys()].join(','));
}

// ---- downloadFile failure falls back to CapacitorHttp + writeFile
{
  const fs = new MockFS({failDownload: true});
  let httpCalls = 0;
  const http = {
    request: async (opts) => {
      httpCalls++;
      assert.equal(opts.method, 'GET');
      assert.equal(opts.responseType, 'arraybuffer');
      assert.match(opts.headers['User-Agent'], /RetroIndiaMaps/);
      return {status: 200, data: jpegB64()};
    },
  };
  const {store} = loadStore(fs, http);
  await store.fetchTemp(SHEET);
  ok('HTTP fallback is used when downloadFile fails', httpCalls === 1 && fs.log.some(x => x[0] === 'writeFile'));
  ok('fallback file is in CACHE/view', [...fs.files.keys()].some(k => k.startsWith('CACHE:view/')));
}

// ---- both downloadFile and HTTP fallback fail: toast sees both errors
{
  const fs = new MockFS({failDownload: true, failWrite: true});
  const http = {request: async () => ({status: 200, data: jpegB64()})};
  const {store} = loadStore(fs, http);
  let err = '';
  try { await store.fetchTemp(SHEET); } catch (e) { err = store.errText(e); }
  ok('combined error mentions downloadFile and fallback', /connection abort/.test(err) && /HTTP fallback/.test(err) && /writeFile failed/.test(err), err);
}

// ---- HTTP 403 is surfaced
{
  const fs = new MockFS({failDownload: true});
  const http = {request: async () => ({status: 403, data: 'PGh0bWw+'})};
  const {store} = loadStore(fs, http);
  let err = '';
  try { await store.download(SHEET); } catch (e) { err = store.errText(e); }
  ok('HTTP 403 appears in the fallback error', /HTTP 403/.test(err), err);
}

// ---- a saved file must be a complete JPEG: HTML block pages and truncated files are rejected and removed
{
  const fs = new MockFS({content: 'html'});
  const {store} = loadStore(fs);
  let err = '';
  try { await store.download(SHEET); } catch (e) { err = store.errText(e); }
  ok('an HTML page saved as .jpg is rejected', /not a JPEG/.test(err), err);
  ok('the rejected file is deleted and not listed', !store.isDownloaded(SHEET.id) && fs.files.size === 0, [...fs.files.keys()].join(','));
}
{
  const fs = new MockFS({content: 'truncated'});
  const {store} = loadStore(fs);
  let err = '';
  try { await store.fetchTemp(SHEET); } catch (e) { err = store.errText(e); }
  ok('a truncated JPEG is rejected (view cache too)', /incomplete/.test(err) && fs.files.size === 0, err);
}
{
  const fs = new MockFS();
  const {store} = loadStore(fs);
  await store.download(SHEET);
  ok('a complete JPEG passes the check', store.isDownloaded(SHEET.id));
}

// ---- storage full while recording a download: no orphan file is left
{
  const fs = new MockFS();
  const {store, ls} = loadStore(fs);
  const real = ls.setItem; ls.setItem = (k, v) => { if (k === 'rim.downloads') throw new Error('QuotaExceededError'); return real(k, v); };
  let err = '';
  try { await store.download(SHEET); } catch (e) { err = store.errText(e); }
  ok('quota error is reported and the file is removed', /storage is full/.test(err) && fs.files.size === 0 && !store.isDownloaded(SHEET.id), err);
}

// ---- two taps on one sheet share a single download
{
  const fs = new MockFS();
  const {store} = loadStore(fs);
  await Promise.all([store.fetchTemp(SHEET), store.fetchTemp(SHEET)]);
  ok('concurrent fetchTemp for one sheet downloads once', fs.log.filter(x => x[0] === 'downloadFile').length === 1);
}

// ---- User-Agent names the app, its version and the repository
{
  const {store} = loadStore(new MockFS());
  ok('APP_UA has app, version and contact URL', /^RetroIndiaMaps\/\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)? \(.*\+https:\/\/github\.com\/AeroGChronos\/Retro-Maps\)$/.test(store.APP_UA), store.APP_UA);
}

// ---- thumbnails: dropThumbs frees them
{
  const {store, ls} = loadStore(new MockFS());
  ls.setItem('rim.thumbs', JSON.stringify({a: 'data:image/png;base64,AA', b: 'data:image/png;base64,BB'}));
  store.dropThumbs(['a']);
  const t = JSON.parse(ls.getItem('rim.thumbs'));
  ok('dropThumbs removes only the named pictures', !('a' in t) && ('b' in t));
}

// ---- image size helpers
{
  const sandbox = {console, Error, JSON, Math, Object, Array, String, Map, Set, Promise, Uint8Array, URL: globalThis.URL, document: {}, fetch: async () => ({ok: false})};
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  vm.runInNewContext(readFileSync(new URL('../www/js/image.js', import.meta.url), 'utf8'), sandbox, {filename: 'image.js'});
  const IMG = sandbox.RIM_IMAGE;
  // minimal 2×3 PNG (IHDR only — parser does not check CRC)
  const png = Uint8Array.from([
    0x89,0x50,0x4E,0x47,0x0D,0x0A,0x1A,0x0A,
    0,0,0,13, 0x49,0x48,0x44,0x52,
    0,0,0,2, 0,0,0,3, 8,2,0,0,0, 0,0,0,0,
  ]);
  const pz = IMG.imageSize(png);
  ok('PNG parser reads 2×3', pz && pz.width === 2 && pz.height === 3 && pz.type === 'png', JSON.stringify(pz));
  // JPEG with SOI + APP0 skip + SOF0 (1×2, 8-bit, 1 component) + EOI
  const jpg = Uint8Array.from([
    0xFF,0xD8,
    0xFF,0xE0, 0x00,0x10, 0x4A,0x46,0x49,0x46,0x00,1,1,0,0,1,0,1,0,0, // APP0, length 16
    0xFF,0xC0, 0x00,0x0B, 8, 0x00,0x02, 0x00,0x01, 1, 0x11,0x00,
    0xFF,0xD9,
  ]);
  const jz = IMG.imageSize(jpg);
  ok('JPEG parser reads 1×2', jz && jz.width === 1 && jz.height === 2 && jz.type === 'jpeg', JSON.stringify(jz));
  ok('scaleToMax leaves small images alone', IMG.scaleToMax(2000, 1000, 3072).scale === 1);
  const sc = IMG.scaleToMax(7397, 8360, 3072);
  ok('scaleToMax shrinks a 8k SoI sheet to 3072 on the long edge', sc.height === 3072 && sc.width === Math.round(7397 * 3072 / 8360), JSON.stringify(sc));
}

const failed = results.filter(r => !r.pass);
console.log(failed.length ? `SOME FAILED (${failed.length})` : `ALL ${results.length} PASSED`);
if (failed.length) process.exit(1);
