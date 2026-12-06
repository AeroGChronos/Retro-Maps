/* Retro India Maps desktop preload (MIT). Sandboxed; exposes a small API that main.cjs validates again. */
'use strict';
const {contextBridge, ipcRenderer} = require('electron');

const listeners = new Set();
ipcRenderer.on('rim:progress', (_e, p) => {
  const ev = {url: String(p && p.url || ''), bytes: Number(p && p.bytes) || 0, contentLength: Number(p && p.contentLength) || 0};
  for (const f of listeners) { try { f(ev); } catch (e) { /* ignore listener errors */ } }
});
// ipcRenderer.invoke prefixes errors with "Error invoking remote method …"; keep only the reason.
const call = async (ch, arg) => {
  try { return await ipcRenderer.invoke(ch, arg); }
  catch (e) { throw new Error(String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')); }
};
const target = (directory, path) => ({directory: String(directory), path: String(path)});

contextBridge.exposeInMainWorld('RIM_DESKTOP', Object.freeze({
  platform: process.platform,
  download: (url, directory, path) => call('rim:download', Object.assign({url: String(url)}, target(directory, path))),
  stat: (directory, path) => call('rim:stat', target(directory, path)),
  remove: (directory, path) => call('rim:remove', target(directory, path)),
  fileUrl: (directory, path) => call('rim:fileUrl', target(directory, path)),
  onProgress(cb) {
    if (typeof cb !== 'function') return () => {};
    listeners.add(cb);
    return () => { listeners.delete(cb); };
  },
}));
