// Model download UX (2.0.0-beta): progress/speed/ETA formatting, active-download state tracking,
// Android Capacitor "progress" listener wiring, cancel/verify wrappers. Run: node test/modeldl.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { ok, done } from './_t.mjs';

function load(extra = {}) {
  const store = new Map();
  const ctx = Object.assign({
    localStorage: { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) },
    URL, console,
  }, extra);
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const f of ['geo.js', 'georef.js', 'data.js', 'smartsearch.js', 'desktop.js']) vm.runInContext(fs.readFileSync('www/js/' + f, 'utf8'), ctx);
  return ctx;
}
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms));

// ---- formatting ----
{
  const SM = load().RIM_SMART;
  ok('formatDlBytes: 1.12 GB / MB / KB', SM.formatDlBytes(1117320736) === '1.12 GB' && SM.formatDlBytes(142.8e6) === '142.8 MB' && SM.formatDlBytes(1416) === '1.4 KB' && SM.formatDlBytes(12) === '12 B');
  ok('formatEta: seconds, minutes, hours', SM.formatEta(42) === '~42s left' && SM.formatEta(230) === '~3m 50s left' && SM.formatEta(3720) === '~1h 02m left' && SM.formatEta(null) === '');
  ok('shortSha shows 8 hex chars', SM.shortSha('6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e') === '6a1a2eb6…');
  const line = SM.formatProgressLine({ phase: 'downloading', bytes: 142.8e6, total: 1.117e9, speedBps: 4.2e6, etaSec: 230, fileCount: 1, fileIndex: 1 });
  ok('progress line: bytes / total (pct) • speed • ETA', line === 'Downloading 142.8 MB / 1.12 GB (12%) • 4.2 MB/s • ~3m 50s left', line);
  const ocr = SM.formatProgressLine({ phase: 'downloading', bytes: 6.1e6, total: 12.7e6, fileCount: 3, fileIndex: 2, fileName: 'en_PP-OCRv5_rec_mobile.onnx' });
  ok('progress line for multi-file OCR pack names the file', ocr.startsWith('File 2/3 (rec) • Downloading 6.1 MB / 12.7 MB (48%)'), ocr);
  ok('connecting / verifying lines', /Connecting/.test(SM.formatProgressLine({ phase: 'connecting' })) && /verifying SHA-256 checksum/.test(SM.formatProgressLine({ phase: 'verifying', kind: 'download' })));
  ok('indeterminate during connecting and verifying only', SM.isIndeterminate({ phase: 'connecting', total: 10 }) && SM.isIndeterminate({ phase: 'verifying', total: 10 }) && !SM.isIndeterminate({ phase: 'downloading', total: 10 }));
  ok('progressPercent clamps to 0..100', SM.progressPercent({ bytes: 50, total: 200 }) === 25 && SM.progressPercent({ bytes: 5, total: 0 }) === 0 && SM.progressPercent({ bytes: 300, total: 200 }) === 100);
}

// ---- Android: listener wired once, events multiplexed by id, state survives navigation ----
{
  const listeners = [];
  let resolveDl;
  const calls = [];
  const MM = {
    addListener: (ev, cb) => { listeners.push([ev, cb]); return Promise.resolve({ remove() {} }); },
    list: async () => ({ packs: [] }),
    download: ({ id }) => { calls.push(['download', id]); return new Promise((res, rej) => { resolveDl = { res, rej }; }); },
    cancel: async ({ id }) => { calls.push(['cancel', id]); return { cancelled: true }; },
    delete: async ({ id }) => ({ removed: true }),
    verify: async ({ id }) => { calls.push(['verify', id]); return { id, ok: true, sha256: 'abc', bytes: 1, verified: true }; },
  };
  const ctx = load({ Capacitor: { Plugins: { ModelManager: MM } } });
  const SM = ctx.RIM_SMART;
  const api = SM.nativeApi();
  SM.nativeApi(); SM.nativeApi();
  ok('android: ModelManager progress listener registered exactly once', listeners.length === 1 && listeners[0][0] === 'progress', String(listeners.length));
  const emit = ev => listeners[0][1](ev);
  const seen = [];
  api.onModelProgress((id, a) => seen.push([id, a && a.phase]));

  const p = api.modelDownload('llm-1.5b', '');
  const act = api.activeDownloads();
  ok('android: download is tracked as connecting immediately', act['llm-1.5b'] && act['llm-1.5b'].phase === 'connecting');
  emit({ id: 'llm-1.5b', bytes: 0, total: 1117320736, phase: 'connecting' });
  await tick(200);
  emit({ id: 'llm-1.5b', bytes: 10e6, total: 1117320736, phase: 'downloading', fileIndex: 1, fileCount: 1 });
  await tick(500);
  emit({ id: 'llm-1.5b', bytes: 30e6, total: 1117320736, phase: 'downloading' });
  emit({ id: 'ocr-ppocrv5', bytes: 100, total: 12.7e6, phase: 'downloading', fileIndex: 2, fileCount: 3, fileName: 'en_PP-OCRv5_rec_mobile.onnx' });
  const a = api.activeDownloads()['llm-1.5b'];
  ok('android: progress events update bytes/total/phase', a.bytes === 30e6 && a.total === 1117320736 && a.phase === 'downloading');
  ok('android: speed and ETA are computed from progress', a.speedBps > 0 && a.etaSec > 0, a.speedBps + ' ' + a.etaSec);
  ok('android: events are multiplexed by id', api.activeDownloads()['ocr-ppocrv5'].fileIndex === 2 && api.activeDownloads()['ocr-ppocrv5'].fileCount === 3);
  // "Navigate away and back": a fresh nativeApi() sees the same module-level state.
  ok('android: active download state survives leaving and returning to About', SM.nativeApi().activeDownloads()['llm-1.5b'].bytes === 30e6);
  let dup = null;
  await api.modelDownload('llm-1.5b', '').catch(e => { dup = e.message; });
  ok('android: duplicate download of the same pack is refused in JS', dup === 'Download already in progress');

  await api.modelCancel('llm-1.5b');
  ok('android: cancel calls native cancel and marks cancelling', calls.some(c => c[0] === 'cancel' && c[1] === 'llm-1.5b') && api.activeDownloads()['llm-1.5b'].phase === 'cancelling');
  resolveDl.rej(new Error('cancelled'));
  await p.catch(() => {});
  ok('android: cancelled download clears active state without an error box', !api.activeDownloads()['llm-1.5b'] && !api.modelErrors()['llm-1.5b']);

  const p2 = api.modelDownload('llm-3b', '');
  resolveDl.rej(new Error('HTTP 503 from download server. Tap Retry to resume.'));
  await p2.catch(() => {});
  ok('android: failure keeps a readable inline error', /HTTP 503/.test(api.modelErrors()['llm-3b'] || '') && !api.activeDownloads()['llm-3b']);

  const p3 = api.modelDownload('llm-1.5b', '');
  emit({ id: 'llm-1.5b', bytes: 1117320736, total: 1117320736, phase: 'verifying' });
  ok('android: verifying phase tracked', api.activeDownloads()['llm-1.5b'].phase === 'verifying');
  resolveDl.res({ id: 'llm-1.5b', verified: true });
  await p3;
  ok('android: finished download clears active state and previous error', !api.activeDownloads()['llm-1.5b'] && !api.modelErrors()['llm-1.5b']);

  const v = await api.modelVerify('llm-1.5b');
  ok('android: modelVerify calls native verify and stores the result notice', v.ok === true && calls.some(c => c[0] === 'verify') && api.modelNotices()['llm-1.5b'].ok === true && !api.activeDownloads()['llm-1.5b']);
  ok('android: subscribers were notified of progress', seen.length > 3);
}

// ---- Desktop: channel progress feeds the same tracker; modelVerify command ----
{
  const invokes = [];
  class Channel { constructor() { this.onmessage = null; } }
  let finish;
  const core = { Channel, invoke: (cmd, args) => { invokes.push([cmd, args]);
    if (cmd === 'model_download') { args.onProgress.onmessage({ id: args.id, bytes: 5e6, total: 10e6, phase: 'downloading' }); return new Promise(r => { finish = r; }); }
    if (cmd === 'model_verify') { args.onProgress.onmessage({ id: args.id, bytes: 1, total: 1, phase: 'verifying' }); return Promise.resolve({ id: args.id, ok: false, sha256: 'x', bytes: 1, verified: false, error: 'SHA-256 mismatch' }); }
    return Promise.resolve(true); } };
  const ctx = load({ navigator: { userAgent: 'Linux' }, __TAURI__: { core } });
  const api = ctx.RIM_SMART.nativeApi();
  ok('desktop: platform detected', api.platform === 'desktop');
  const p = api.modelDownload('llm-1.5b', '');
  await tick();
  const a = api.activeDownloads()['llm-1.5b'];
  ok('desktop: channel progress updates active state', a && a.bytes === 5e6 && a.phase === 'downloading');
  finish({ id: 'llm-1.5b', verified: true });
  await p;
  ok('desktop: finished download clears active state', !api.activeDownloads()['llm-1.5b']);
  const v = await api.modelVerify('llm-3b');
  ok('desktop: modelVerify invokes model_verify with a progress channel', invokes.some(([c, ar]) => c === 'model_verify' && ar.id === 'llm-3b' && ar.onProgress));
  ok('desktop: failed verification stored as a notice', v.ok === false && api.modelNotices()['llm-3b'].ok === false && /mismatch/.test(api.modelNotices()['llm-3b'].text));
  await api.modelCancel('llm-1.5b');
  ok('desktop: modelCancel invokes model_cancel', invokes.some(([c]) => c === 'model_cancel'));
}

// ---- Static checks: UI and native pinned hashes ----
{
  const app = fs.readFileSync('www/js/app.js', 'utf8'), css = fs.readFileSync('www/css/app.css', 'utf8');
  const java = fs.readFileSync('android/app/src/main/java/com/aerogenin/retroindiamaps/ModelManagerPlugin.java', 'utf8');
  const rs = fs.readFileSync('desktop/src/models.rs', 'utf8');
  ok('ui: progress bar, cancel, verify, retry and status badges are rendered', /class="dl-track"/.test(app) && /class="dl-fill"/.test(app) && /data-model-cancel/.test(app) && /data-model-verify/.test(app) && /data-model-retry/.test(app) && /Installed & Verified/.test(app) && /Installed \(unverified\)/.test(app) && /Resume Download/.test(app));
  ok('ui: rows are refreshed from modelList()', /api\.modelList\(\)/.test(app));
  const dl = css.slice(css.indexOf('Model Manager download status'));
  ok('css: download styles use theme variables only (no hardcoded colours)', dl.length > 100 && !/#[0-9a-f]{3,8}\b/i.test(dl) && /var\(--green\)/.test(dl) && /\.dl-fill\.indeterminate/.test(dl));
  for (const h of ['4d97c44a20d30a81aad087d6a396b08f786c4635742afc391f6621f5c6ae78ae', 'c3461add59bb4323ecba96a492ab75e06dda42467c9e3d0c18db5d1d21924be8'])
    ok('native: pinned OCR pack SHA-256 ' + h.slice(0, 8) + ' in Android and desktop', java.includes(h) && rs.includes(h));
  ok('native: no LLM packs remain in Android or desktop', !java.includes('llm-1.5b') && !rs.includes('llm-1.5b') && !java.includes('Qwen') && !rs.includes('Qwen'));
  ok('android: verify plugin method and persisted metadata', /public void verify\(PluginCall call\)/.test(java) && /\.meta\.json/.test(java) && /code == 416/.test(java));
}

done();
