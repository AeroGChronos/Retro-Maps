// Drives the Tauri desktop app for tests, screenshots and measurements (MIT).
// Linux: tauri-driver + WebKitWebDriver (W3C WebDriver).  Windows: WebView2's DevTools port through Playwright (CDP).
// Both expose the same small API: eval(fn, ...args), waitFor(fn, arg, ms), click(sel), fill(sel, v), shot(file), pids(), close().
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs'; import path from 'node:path'; import net from 'node:net';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
const WIN = process.platform === 'win32';

function killTree(proc) {
  if (!proc || proc.exitCode !== null) return;
  try { if (WIN) execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' }); else process.kill(-proc.pid, 'SIGTERM'); } catch (e) { /* already gone */ }
}

/* ---------- WebDriver (Linux) ---------- */
async function webdriver(bin, env, args) {
  const port = await freePort(), native = await freePort();
  const drv = spawn(process.env.TAURI_DRIVER || 'tauri-driver', ['--port', String(port), '--native-port', String(native)],
    { env, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  let log = ''; drv.stderr.on('data', d => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const req = async (method, p, body) => {
    const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error((j.value && (j.value.message || j.value.error)) || ('HTTP ' + r.status)); e.wd = j.value; throw e; }
    return j.value;
  };
  let sid = null;
  for (let i = 0; i < 60 && !sid; i++) {
    await sleep(500);
    try { sid = (await req('POST', '/session', { capabilities: { alwaysMatch: { 'tauri:options': { application: bin, args: args || [] } } } })).sessionId; }
    catch (e) { if (i === 59) { killTree(drv); throw new Error('could not start a WebDriver session: ' + e.message + '\n' + log.slice(-1500)); } }
  }
  await req('POST', `/session/${sid}/timeouts`, { script: 300000 });
  const S = p => `/session/${sid}${p}`;
  return {
    kind: 'webdriver', driverPid: drv.pid,
    eval: (fn, ...a) => req('POST', S('/execute/sync'), { script: `return (${fn}).apply(null, arguments)`, args: a }),
    shot: async file => fs.writeFileSync(file, Buffer.from(await req('GET', S('/screenshot')), 'base64')),
    title: () => req('GET', S('/title')),
    windows: async () => (await req('GET', S('/window/handles'))).length,
    async close() { await req('DELETE', S('')).catch(() => {}); await sleep(500); killTree(drv); await sleep(300); },
    log: () => log,
  };
}

/* ---------- CDP (Windows WebView2) ---------- */
async function cdp(bin, env, args) {
  const { chromium } = await import('playwright');
  const port = await freePort();
  env = { ...env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}` };
  const proc = spawn(bin, args || [], { env, stdio: ['ignore', 'ignore', 'pipe'], detached: !WIN });
  let log = ''; proc.stderr.on('data', d => { log += d; });
  let browser = null, page = null;
  for (let i = 0; i < 120 && !browser; i++) { await sleep(500); browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null); }
  if (!browser) { killTree(proc); throw new Error(`could not connect to the app over CDP (app ${proc.exitCode === null ? 'still running' : 'exited with ' + proc.exitCode})\n` + log.slice(-1500)); }
  for (let i = 0; i < 60 && !page; i++) { page = browser.contexts().flatMap(c => c.pages()).find(p => /^(https?:\/\/tauri\.localhost|tauri:)/.test(p.url())); if (!page) await sleep(500); }
  if (!page) { killTree(proc); throw new Error('no app page'); }
  return {
    kind: 'cdp', appPid: proc.pid, page,
    eval: (fn, ...a) => page.evaluate(`(${fn}).apply(null, ${JSON.stringify(a)})`),   // Runtime.evaluate: not subject to the page CSP
    shot: file => page.screenshot({ path: file }),
    title: () => page.title(),
    windows: async () => browser.contexts().flatMap(c => c.pages()).length,
    // Windows: ask the app to close normally first (taskkill without /F), so WebView2 writes localStorage (saved sheets list,
    // finds, settings) to disk; a forced kill can lose it. Then make sure nothing is left running.
    async close() { await browser.close().catch(() => {}); if (WIN) { try { execFileSync('taskkill', ['/PID', String(proc.pid)]); } catch (e) {} for (let i = 0; i < 60 && proc.exitCode === null; i++) await sleep(250); } killTree(proc); await sleep(1000); },
    log: () => log,
  };
}

export async function launch(bin, { env = process.env, args } = {}) {
  const d = WIN ? await cdp(bin, env, args) : await webdriver(bin, env, args);
  d.waitFor = async (fn, arg, ms = 15000) => {
    const end = Date.now() + ms;
    for (;;) {
      const v = await d.eval(fn, arg).catch(() => false);
      if (v) return v;
      if (Date.now() > end) throw new Error('timed out waiting for ' + String(fn).slice(0, 120));
      await sleep(150);
    }
  };
  d.click = sel => d.eval(s => { const e = document.querySelector(s); if (!e) throw new Error('no ' + s); e.click(); return true; }, sel);
  d.fill = (sel, v) => d.eval((s, x) => { const e = document.querySelector(s); e.focus(); e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); return true; }, sel, v);
  // default: everything the app shows (wide windows split it over the list, middle and Wikipedia panes)
  d.text = (sel = '#side, #screen, #wikiPane') => d.eval(s => [...document.querySelectorAll(s)].map(e => e.innerText || '').join('\n'), sel);
  d.url = () => d.eval(() => location.href);
  d.go = async h => {   // set the hash, wait until that route has rendered
    await d.eval(x => { location.hash = x; }, h);
    await d.waitFor(x => document.body.dataset.at === location.hash && location.hash.startsWith(x), h.split('/').slice(0, 2).join('/'), 20000);
  };
  // page errors: collected from the moment this runs (the app has no inline handlers to catch earlier ones)
  d.watchErrors = () => d.eval(() => { if (window.__rimErrs) return true; window.__rimErrs = [];
    addEventListener('error', e => { if (e.message) window.__rimErrs.push(e.message); });
    addEventListener('unhandledrejection', e => window.__rimErrs.push('unhandled: ' + (e.reason && e.reason.message || e.reason)));
    return true; });
  d.errors = () => d.eval(() => window.__rimErrs || []);
  await d.waitFor(() => !!document.body && document.body.hasAttribute('data-ready'), null, 60000);
  await d.watchErrors();
  return d;
}

/** The app's process tree (for memory measurements): the app process and its descendants, Linux only. */
export function processTree(rootPid) {
  const kids = new Map();
  for (const p of fs.readdirSync('/proc').filter(x => /^\d+$/.test(x))) {
    try { const st = fs.readFileSync(`/proc/${p}/stat`, 'utf8'); const ppid = +st.slice(st.lastIndexOf(')') + 2).split(' ')[1]; (kids.get(ppid) || kids.set(ppid, []).get(ppid)).push(+p); } catch (e) {}
  }
  const out = [], todo = [rootPid];
  while (todo.length) { const p = todo.pop(); out.push(p); todo.push(...(kids.get(p) || [])); }
  return out;
}
// Chromium helpers rewrite their argv into one space-separated string, so look at the first word only.
const cmd = p => { try { return fs.readFileSync(`/proc/${p}/cmdline`, 'utf8'); } catch (e) { return ''; } };
const exeName = p => cmd(p).split('\0')[0].split(' ')[0];
export function findPids(re) {
  return fs.readdirSync('/proc').filter(x => /^\d+$/.test(x)).filter(p => re.test(exeName(p))).map(Number);
}
export function memory(pids) {
  let pss = 0, rss = 0; const procs = [];
  for (const p of pids) {
    try {
      const t = fs.readFileSync(`/proc/${p}/smaps_rollup`, 'utf8');
      const g = k => +((new RegExp('^' + k + ':\\s+(\\d+)', 'm').exec(t) || [])[1] || 0);
      pss += g('Pss'); rss += g('Rss');
      const type = (/--type=([\w-]+)/.exec(cmd(p)) || [])[1];
      procs.push(path.basename(exeName(p)) + (type ? `(${type})` : '') + ':' + Math.round(g('Pss') / 1024));
    } catch (e) { /* process ended */ }
  }
  return { pssMB: pss / 1024, rssMB: rss / 1024, procs };
}
export { sleep, killTree };
