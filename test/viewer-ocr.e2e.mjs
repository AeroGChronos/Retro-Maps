// Browser e2e verification of auto-OCR Find bar in BOTH vView (sheet viewer) and vOverlay (satellite viewer).
// Run: node test/viewer-ocr.e2e.mjs [screens-dir]
import { chromium } from 'playwright';
import fs from 'node:fs';
import { spawn } from 'node:child_process';

const OUT = process.argv[2] || 'test/screens-ocr';
fs.mkdirSync(OUT, { recursive: true });
const PORT = 8779;
const BASE = `http://127.0.0.1:${PORT}/index.html`;
const srv = spawn('python3', ['tools/serve.py', String(PORT)], { stdio: 'ignore' });
await new Promise(r => setTimeout(r, 800));

const results = [];
const ok = (name, cond, info = '') => {
  results.push({ name, pass: !!cond });
  console.log((cond ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : ''));
};

const BIG = fs.readFileSync('test/fixtures/bigsheet.jpg');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const CORS = { 'access-control-allow-origin': '*' };

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });

try {
  const ctx = await browser.newContext({
    viewport: { width: 412, height: 860 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });

  await ctx.route(/(zenodo\.org|maps\.lib\.utexas\.edu)\/.*\.jpg|zenodo\.org\/records\/.*\/files\//, r =>
    r.fulfill({ status: 200, body: BIG, contentType: 'image/jpeg', headers: CORS })
  );
  await ctx.route(/tiles\.maps\.eox\.at|tiles\.openfreemap\.org/, r =>
    r.fulfill({ status: 200, body: PNG, contentType: 'image/png', headers: CORS })
  );

  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error' && !/Failed to load resource|net::ERR|MapLibre|WebGL/i.test(m.text())) errs.push(m.text()); });

  // Inject mock native Capacitor OcrWorker + pre-recorded downloaded sheet so auto-OCR runs end-to-end in browser
  await page.addInitScript(() => {
    window.__ocrCalls = { scans: [], searches: [] };
    window.__ocrScanned = {};
    const mockHits = [
      { id: 1, sheet_id: 'soi:58 O/7 + O/8', text: 'DHANUSHKODI', normalized_text: 'dhanushkodi', bbox_px: [1200, 900, 1650, 980], confidence: 0.94, full_w: 4000, full_h: 3000 },
      { id: 2, sheet_id: 'soi:58 O/7 + O/8', text: 'DHANUSHKODI PIER', normalized_text: 'dhanushkodi pier', bbox_px: [2200, 1500, 2750, 1580], confidence: 0.91, full_w: 4000, full_h: 3000 },
      { id: 3, sheet_id: 'soi:58 O/7 + O/8', text: 'DHANUSHKODI R.S.', normalized_text: 'dhanushkodi r s', bbox_px: [600, 2100, 1100, 2180], confidence: 0.88, full_w: 4000, full_h: 3000 },
    ];
    window.__mockOcrWorker = {
          getStatus: async () => ({ running: false, tiles_done: 4, tiles_total: 4 }),
          cancel: async () => ({ cancelled: true }),
          scanSheet: async (args) => {
            window.__ocrCalls.scans.push(args);
            window.__ocrScanned[args.sheetId] = true;
            return { running: false, tiles_done: 4, tiles_total: 4, last_error: '' };
          },
          search: async (args) => {
            window.__ocrCalls.searches.push(args);
            if (!window.__ocrScanned[args.sheetId]) return { hits: [] };
            const q = String(args.query || '').toLowerCase();
            return { hits: mockHits.filter(h => h.text.toLowerCase().includes(q)).map(h => Object.assign({}, h, { sheet_id: args.sheetId })) };
          },
    };
  });

  // Pick a georeferenceable SoI sheet from catalog.json
  const catalog = JSON.parse(fs.readFileSync('www/data/catalog.json', 'utf8'));
  const sheet = catalog.sheets.find(s => s.src === 'soi-1' && /58 O\/7/i.test(s.no)) || catalog.sheets.find(s => s.src === 'soi-1');
  if (!sheet) throw new Error('No soi-1 sheet found in catalog');

  // Install mock OcrWorker on window.Capacitor.Plugins after capacitor.js has initialized
  await page.goto(BASE + '#/maps', { waitUntil: 'domcontentloaded' });
  await page.evaluate((s) => {
    const dl = {};
    dl[s.id] = { f: window.RIM_STORE.fname(s.id), bytes: 123456, at: new Date().toISOString(), no: s.no, name: s.name, y: s.y, src: s.src };
    localStorage.setItem('rim.downloads', JSON.stringify(dl));
    window.Capacitor = window.Capacitor || {};
    window.Capacitor.Plugins = window.Capacitor.Plugins || {};
    window.Capacitor.Plugins.OcrWorker = window.__mockOcrWorker;
  }, sheet);

  // ---------- 1. Plain Sheet Viewer (vView) ----------
  await page.evaluate(id => { location.hash = '#/view/' + encodeURIComponent(id); }, sheet.id);
  await page.waitForSelector('body[data-viewer]', { timeout: 10000 });
  const vFindVis = await page.isVisible('#vFind');
  ok('vView: Find button (#vFind) is visible', vFindVis);

  await page.click('#vFind');
  await page.waitForSelector('#ocrQ', { state: 'visible' });
  await page.fill('#ocrQ', 'Dhanushkodi');
  await page.click('#ocrGo');
  await page.waitForSelector('#ocrNav:not(.hidden)', { timeout: 5000 });

  const vViewState = await page.evaluate(() => ({
    scans: window.__ocrCalls.scans.length,
    count: document.querySelector('#ocrCount')?.textContent?.trim(),
    label: document.querySelector('#ocrLabel')?.textContent?.trim(),
    hasMark: !!document.querySelector('.ocrMark'),
    prevDisabled: document.querySelector('#ocrPrev')?.disabled,
    nextDisabled: document.querySelector('#ocrNext')?.disabled,
  }));
  ok('vView: searching automatically triggers OCR scan without separate scan button', vViewState.scans === 1, JSON.stringify(vViewState));
  ok('vView: displays 1 / 3 with arrows enabled and highlights match on map', vViewState.count === '1 / 3' && vViewState.hasMark && !vViewState.prevDisabled && !vViewState.nextDisabled, JSON.stringify(vViewState));

  await page.click('#ocrNext');
  const count2 = await page.textContent('#ocrCount');
  ok('vView: next arrow swaps to 2 / 3', count2?.trim() === '2 / 3', count2);

  await page.click('#ocrPrev');
  const count1 = await page.textContent('#ocrCount');
  ok('vView: prev arrow swaps back to 1 / 3', count1?.trim() === '1 / 3', count1);

  await page.click('#ocrMark');
  const vPinAdded = await page.evaluate(() => !!document.querySelector('.ocrPin') && JSON.parse(localStorage.getItem('rim.finds') || '[]').length >= 1);
  ok('vView: Mark button drops persistent pin and saves find', vPinAdded);

  await page.screenshot({ path: `${OUT}/vview-ocr.png` });

  // ---------- 2. Satellite / Street Overlay Viewer (vOverlay) ----------
  await page.evaluate(id => { location.hash = '#/overlay/' + encodeURIComponent(id); }, sheet.id);
  await page.waitForSelector('#toolBar:not(.hidden)', { timeout: 10000 });
  const ovFindVis = await page.isVisible('#vFind');
  ok('vOverlay: Find button (#vFind) is visible', ovFindVis);

  await page.click('#vFind');
  await page.waitForSelector('#ocrQ', { state: 'visible' });
  await page.fill('#ocrQ', 'Dhanushkodi');
  await page.click('#ocrGo');
  await page.waitForSelector('#ocrNav:not(.hidden)', { timeout: 5000 });

  const ovState = await page.evaluate(() => ({
    scans: window.__ocrCalls.scans.length,
    count: document.querySelector('#ocrCount')?.textContent?.trim(),
    label: document.querySelector('#ocrLabel')?.textContent?.trim(),
    hasMark: !!document.querySelector('.ocrMark'),
    coordTxt: document.querySelector('#coordTxt')?.textContent?.trim(),
  }));
  ok('vOverlay: reuses already-scanned sheet OCR index (no redundant re-scan)', ovState.scans === 1, JSON.stringify(ovState));
  ok('vOverlay: displays 1 / 3, highlights match, and updates coordinates', ovState.count === '1 / 3' && ovState.hasMark && !!ovState.coordTxt, JSON.stringify(ovState));

  await page.click('#ocrNext');
  await page.click('#ocrNext');
  const ovCount3 = await page.textContent('#ocrCount');
  ok('vOverlay: next arrow steps to 3 / 3', ovCount3?.trim() === '3 / 3', ovCount3);

  await page.click('#ocrNext');
  const ovCountWrap = await page.textContent('#ocrCount');
  ok('vOverlay: next arrow wraps around from 3 / 3 to 1 / 3', ovCountWrap?.trim() === '1 / 3', ovCountWrap);

  await page.screenshot({ path: `${OUT}/voverlay-ocr.png` });

  await page.click('#ocrMark');
  const findNameVal = await page.inputValue('#findName');
  ok('vOverlay: Mark opens Save Find dialog pre-filled with matched place name', /DHANUSHKODI/i.test(findNameVal), findNameVal);

  ok('no uncaught page errors', errs.length === 0, errs.join('; '));
} finally {
  await browser.close();
  srv.kill();
}

const failed = results.filter(r => !r.pass).length;
console.log(failed ? `${failed} FAILED of ${results.length}` : `ALL ${results.length} PASSED`);
process.exit(failed ? 1 : 0);
