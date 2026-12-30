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
// 7. Linux canvas warp (satellite block fix): only the Linux desktop paints the sheet into a canvas; triangle affine maps
// corners exactly; subdivision grows with the perspective of the tile quad and keeps the error under 0.2 px
{ ok('canvas warp is off outside the Linux desktop app (Android, web, Windows keep CSS matrix3d)', OV.CANVAS_WARP === false);
  const T = OV.triAffine([[0, 0], [10, 0], [0, 10]], [[5, 5], [25, 9], [3, 27]]);
  const ap = (x, y) => [T[0] * x + T[2] * y + T[4], T[1] * x + T[3] * y + T[5]];
  ok('triAffine maps the three source corners onto the three destination corners', [[0, 0, 5, 5], [10, 0, 25, 9], [0, 10, 3, 27]].every(([x, y, u, v]) => { const p = ap(x, y); return Math.abs(p[0] - u) < 1e-9 && Math.abs(p[1] - v) < 1e-9; }), JSON.stringify(T));
  const S = [[0, 0], [256, 0], [256, 256], [0, 256]];
  const nAff = OV.warpSteps(GR.homography(S, [[10, 20], [266, 20], [266, 276], [10, 276]]), 256, 256);
  const nMid = OV.warpSteps(GR.homography(S, [[0, 0], [300, 4], [296, 290], [2, 280]]), 256, 256);
  const nBig = OV.warpSteps(GR.homography(S, [[0, 0], [1000, 10], [990, 1010], [5, 990]]), 256, 256);
  ok('warpSteps: 1 for an affine (parallelogram) tile, more pieces as perspective grows', nAff === 1 && nMid > 1 && nBig >= nMid, [nAff, nMid, nBig].join());
  const q = [[0, 0], [300, 4], [296, 290], [2, 280]], H = GR.homography(S, q), n = OV.warpSteps(H, 256, 256); let err = 0;
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const s = 256 / n, x = i * s, y = j * s;
    for (const [tri, mids] of [[[[x, y], [x + s, y], [x + s, y + s]], [[x + s / 2, y], [x + s, y + s / 2], [x + s / 2, y + s / 2]]], [[[x, y], [x + s, y + s], [x, y + s]], [[x + s / 2, y + s], [x, y + s / 2]]]]) {
      const A = OV.triAffine(tri, tri.map(p => GR.hApply(H, p[0], p[1])));
      for (const [px, py] of mids) { const t = GR.hApply(H, px, py); err = Math.max(err, Math.hypot(A[0] * px + A[2] * py + A[4] - t[0], A[1] * px + A[3] * py + A[5] - t[1])); } } }
  ok('warpSteps subdivision approximates the projective warp within 0.2 px', err < 0.2, 'n=' + n + ' err=' + err.toFixed(3)); }
GR.detectSoiNeatline = realSoi;
done();
