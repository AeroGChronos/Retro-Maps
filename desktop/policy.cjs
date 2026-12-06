/* Retro India Maps desktop: pure validation rules shared by the main process and the tests (MIT). No Electron imports. */
'use strict';

const SCHEME = 'rim';
const HOST = 'app';
const ORIGIN = `${SCHEME}://${HOST}`;
// Hosts the main process may download scans from (the catalogue only links to these two).
const DOWNLOAD_HOSTS = new Set(['zenodo.org', 'maps.lib.utexas.edu']);
// Links that may be handed to the system browser. https only; anything else is dropped.
const EXTERNAL_HOSTS = ['wikipedia.org', 'wikimedia.org', 'github.com', 'zenodo.org', 'maps.lib.utexas.edu', 'openstreetmap.org',
  'geonames.org', 'leafletjs.com', 'capacitorjs.com', 'electronjs.org', 'chromium.org'];
const DIRS = {DATA: 'sheets', CACHE: 'viewcache'};       // logical directory -> folder under userData
const SUBDIR = {DATA: 'sheets/', CACHE: 'view/'};      // the path prefix store.js uses for each directory
// File names come from store.js fname(): s_<hex hash>[_<letters, digits, underscores>].jpg
const NAME_RE = /^s_[0-9a-f]{1,8}(?:_[A-Za-z0-9_]{1,48})?\.jpg$/;
const MAX_BYTES = 400 * 1024 * 1024;   // the largest catalogued scan is well under 100 MB

function parseUrl(u) { try { return new URL(String(u)); } catch (e) { return null; } }
function hostMatches(host, list) { host = String(host || '').toLowerCase(); return list.some(h => host === h || host.endsWith('.' + h)); }

function isDownloadUrl(u) {
  const p = parseUrl(u);
  return !!p && p.protocol === 'https:' && !p.username && !p.password && (p.port === '' || p.port === '443') && DOWNLOAD_HOSTS.has(p.hostname.toLowerCase());
}
function isExternalUrl(u) {
  const p = parseUrl(u);
  return !!p && p.protocol === 'https:' && !p.username && !p.password && (p.port === '' || p.port === '443') && hostMatches(p.hostname, EXTERNAL_HOSTS);
}
function isAppUrl(u) { const p = parseUrl(u); return !!p && p.protocol === SCHEME + ':' && p.host === HOST; }

// Validates (directory, path) from the renderer and returns {dir, name} or null.
function checkTarget(directory, path) {
  if (!Object.prototype.hasOwnProperty.call(DIRS, directory) || typeof path !== 'string') return null;
  const pre = SUBDIR[directory];
  if (!path.startsWith(pre)) return null;
  const name = path.slice(pre.length);
  return NAME_RE.test(name) ? {dir: DIRS[directory], name} : null;
}
// rim://app/_files/<sheets|view>/<name>  <->  (directory, path)
function fileUrl(directory, path) { const t = checkTarget(directory, path); return t ? `${ORIGIN}/_files/${path}` : null; }
function fileFromUrlPath(pathname) {
  const m = /^\/_files\/(sheets|view)\/([^/]+)$/.exec(pathname);
  if (!m) return null;
  return checkTarget(m[1] === 'sheets' ? 'DATA' : 'CACHE', `${m[1]}/${m[2]}`);
}
// Static app files: plain relative paths inside www/, no traversal, no dot files.
function staticPath(pathname) {
  let p;
  try { p = decodeURIComponent(pathname); } catch (e) { return null; }
  if (p === '/' || p === '') p = '/index.html';
  if (p.includes('\0') || p.includes('\\') || /(^|\/)\.\.?(\/|$)/.test(p) || /(^|\/)\./.test(p)) return null;
  return p.replace(/^\/+/, '');
}
function isJpegHead(b) { return b && b.length >= 3 && b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF; }
function hasJpegEnd(b) { for (let i = b.length - 2; i >= 0; i--) if (b[i] === 0xFF && b[i + 1] === 0xD9) return true; return false; }
const PLATFORM_LABEL = {linux: 'Linux', win32: 'Windows', darwin: 'macOS'};
function platformLabel(p) { return PLATFORM_LABEL[p] || 'Linux'; }
function userAgent(version, platform = 'linux') { return `RetroIndiaMaps/${version} (${platformLabel(platform)}; open-source historical map viewer; +https://github.com/AeroGChronos/Retro-Maps)`; }

// Windows portable build: keep everything in a 'RetroIndiaMaps-data' folder next to the .exe when that folder
// exists or can be created there, and can actually be written (checked with a probe file, because Windows access
// checks don't reflect folder ACLs). Returns the folder, or null to keep the default (%APPDATA%\Retro India Maps).
const PORTABLE_DATA = 'RetroIndiaMaps-data';
function portableDataDir(exeDir, fs, path) {
  if (!exeDir || typeof exeDir !== 'string') return null;
  const dir = path.join(exeDir, PORTABLE_DATA), probe = path.join(dir, '.write-test');
  try {
    fs.mkdirSync(dir, {recursive: true});
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return dir;
  } catch (e) {
    return null;
  }
}

module.exports = {SCHEME, HOST, ORIGIN, DOWNLOAD_HOSTS, EXTERNAL_HOSTS, DIRS, NAME_RE, MAX_BYTES,
  isDownloadUrl, isExternalUrl, isAppUrl, checkTarget, fileUrl, fileFromUrlPath, staticPath, isJpegHead, hasJpegEnd, userAgent, platformLabel,
  PORTABLE_DATA, portableDataDir};
