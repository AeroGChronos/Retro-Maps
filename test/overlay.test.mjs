// 1.3.3 audit: where a sheet goes (overlay.js place()): the second, larger look for a thin SoI neatline on both the Android
// display copy and the desktop tile pyramid, remembering a refused scan, and ignoring damaged stored corners. Run: node test/overlay.test.mjs
import { ok, done } from './_t.mjs';
import '../www/js/georef.js';
import '../www/js/overlay.js';
const GR = globalThis.RIM_GEOREF, OV = globalThis.RIM_OVERLAY;
const mkST = () => { const m = new Map(); return {get: (k, d) => m.has(k) ? JSON.parse(m.get(k)) : d, set: (k, v) => m.set(k, JSON.stringify(v)), m}; };
const sheet = {id: 'sev23', src: 'soi-1', no: '78 B/5', name: 'Sevoke', y: '1923'};
const realSoi = GR.detectSoiNeatline;
// a sampler like sampleImage: a copy at most maxW (default 2600) wide; records the widths asked for
function sampler(log, fail) { return async (src, maxW) => { maxW = maxW || 2600; log.push(maxW); if (fail) throw new Error('tile failed');
  const w = Math.min(src.width, maxW), k = w / src.width; return {data: new Uint8Array(4), width: w, height: Math.round(src.height * k), scale: src.width / w}; }; }
// detector stub: finds the border only on a copy at least minW wide; corners at 5 % / 95 % of the copy
const finder = minW => img => img.width >= minW ? {ok: true, corners: [[img.width * 0.05, img.height * 0.05], [img.width * 0.95, img.height * 0.05], [img.width * 0.95, img.height * 0.95], [img.width * 0.05, img.height * 0.95]]} : {ok: false, why: 'no top neatline'};
const near = (a, b) => Math.abs(a - b) < 0.5;

// 1. desktop tiles (full scan 9000 px): the first 2600 px look misses, the 4096 px look finds it, corners in full-scan pixels
{ GR.detectSoiNeatline = finder(3000); const ST = mkST(), log = [];
  const r = await OV.place(ST, sheet, {kind: 'tiles', width: 9000, height: 7000, maxZoom: 6, tileSize: 256, url: 'x/{z}/{x}_{y}.jpg'}, {sample: sampler(log)});
  ok('desktop tiles: thin neatline missed at 2600 px is found on the second look at 4096 px', r.found && log.join() === '2600,4096', log.join());
  ok('desktop tiles: corners scaled back to full-scan pixels', near(r.corners[0][0], 450) && near(r.corners[2][0], 8550) && near(r.corners[2][1], 6650), JSON.stringify(r.corners));
  const log2 = []; const r2 = await OV.place(ST, sheet, {kind: 'tiles', width: 9000, height: 7000}, {sample: sampler(log2)});
  ok('found border is reused on the next open without looking again', r2.found && log2.length === 0); }
// 2. Android display copy (4096 px): same second look
{ GR.detectSoiNeatline = finder(3000); const ST = mkST(), log = [];
  const r = await OV.place(ST, sheet, {kind: 'image', width: 4096, height: 3200, dispW: 4096, dispH: 3200}, {sample: sampler(log)});
  ok('Android display copy: second look at its own width', r.found && log.join() === '2600,4096' && near(r.corners[1][0], 4096 * 0.95), log.join()); }
// 3. small scan: no pointless second look
{ GR.detectSoiNeatline = finder(99999); const ST = mkST(), log = [];
  const r = await OV.place(ST, sheet, {kind: 'image', width: 2650, height: 2000, dispW: 2650, dispH: 2000}, {sample: sampler(log)});
  ok('scan barely wider than the first copy: no second look; refused → whole scan, approximate', !r.found && log.join() === '2600' && r.corners[2][0] === 2650 && r.why === 'no top neatline', log.join() + ' ' + r.why); }
// 4. a refused scan is remembered (per width and finder version); Reset clears it; a read error is not remembered
{ GR.detectSoiNeatline = finder(99999); const ST = mkST(), src = {kind: 'tiles', width: 9000, height: 7000};
  const l1 = []; await OV.place(ST, sheet, src, {sample: sampler(l1)});
  const l2 = []; const r2 = await OV.place(ST, sheet, src, {sample: sampler(l2)});
  ok('refused scan: not searched again on the next open, same reason shown', l1.length === 2 && l2.length === 0 && !r2.found && r2.why === 'no top neatline', l1.join() + ' / ' + l2.join());
  const l3 = []; await OV.place(ST, sheet, {kind: 'image', width: 4096, height: 3200}, {sample: sampler(l3)});
  ok('another copy of the scan (other width) is searched', l3.length === 2);
  OV.clearCorners(ST, sheet.id); const l4 = []; await OV.place(ST, sheet, src, {sample: sampler(l4)});
  ok('Reset (clearCorners) forgets the refusal', l4.length === 2);
  const v = OV.load(ST, sheet.id); v.nf = 'soi' + (OV.DET - 1) + ':9000'; OV.save(ST, sheet.id, v); const l5 = []; await OV.place(ST, sheet, src, {sample: sampler(l5)});
  ok('a refusal by an older finder version is looked at again', l5.length === 2);
  const ST2 = mkST(); await OV.place(ST2, sheet, src, {sample: sampler([], true)}); const l6 = []; const r6 = await OV.place(ST2, sheet, src, {sample: sampler(l6)});
  ok('scan that could not be read is tried again next time', l6.length === 2 && r6.why === 'no top neatline'); }
// 5. damaged stored corners are ignored; manual corners scale to any copy
{ GR.detectSoiNeatline = finder(0); const ST = mkST();
  OV.save(ST, sheet.id, {c: [[0, 0], [null, 0], [10, 10], [0, 10]], w: 9000}); const l = [];
  const r = await OV.place(ST, sheet, {kind: 'tiles', width: 9000, height: 7000}, {sample: sampler(l)});
  ok('damaged saved corners are ignored and the border is found again', r.found && l.length === 1 && r.corners.every(p => p.every(Number.isFinite)));
  OV.saveCorners(ST, sheet.id, [[100, 100], [8900, 100], [8900, 6900], [100, 6900]], 9000);
  const rm = await OV.place(ST, sheet, {kind: 'image', width: 4500, height: 3500}, {sample: sampler([])});
  ok('hand-marked corners scale to another copy of the scan', rm.manual && near(rm.corners[2][0], 4450));
  ok('goodCorners rejects crossed or flat outlines', !OV.goodCorners([[0, 0], [10, 10], [10, 0], [0, 10]]) && !OV.goodCorners([[0, 0], [1, 0], [2, 0], [3, 0]]) && OV.goodCorners([[0, 0], [10, 0], [10, 10], [0, 10]])); }
// 6. Georef skips damaged pins instead of turning every position into NaN
{ const g = GR.Georef(GR.soiBounds('78 B/6'), [[100, 100], [2100, 100], [2100, 2322], [100, 2322]], [{px: [NaN, 1], ll: [26.6, 88.3]}, {px: [500, 500]}, null], {datum: 'wgs84'});
  const ll = g.toLatLng(100, 100); ok('Georef ignores damaged pins', Number.isFinite(ll[0]) && Math.abs(ll[0] - 26.75) < 1e-9 && g.pins.length === 0); }
GR.detectSoiNeatline = realSoi;
done();
