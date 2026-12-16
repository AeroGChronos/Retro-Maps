// Survey of India sheets on the modern map (1.3.3): sheet-number math, catalogue cross-check, the SoI neatline finder.
// Run: node test/soi.test.mjs
import fs from 'node:fs'; import { ok, done } from './_t.mjs';
import '../www/js/georef.js';
const GR = globalThis.RIM_GEOREF;
const near = (a, b, e) => Math.abs(a - b) <= e;
const eq = (a, b) => !!a && !!b && a.length === b.length && a.every((v, i) => near(v, b[i], 1e-9));

// 1. sheet numbers
ok('78 B/6 = 26.5–26.75°N, 88.25–88.5°E (Siliguri)', eq(GR.soiBounds('78 B/6'), [26.5, 88.25, 26.75, 88.5]));
ok('83 D/9 = 24.75–25°N, 92.5–92.75°E, and holds Badarpur (24.87°N, 92.60°E)', eq(GR.soiBounds('83 D/9'), [24.75, 92.5, 25, 92.75]));
ok('degree sheets: 53 H Delhi, 72 G Patna, 79 B Calcutta', eq(GR.soiBounds('53 H'), [28, 77, 29, 78]) && eq(GR.soiBounds('72 G'), [25, 85, 26, 86]) && eq(GR.soiBounds('79 B'), [22, 88, 23, 89]));
ok('half-inch quarters: 78 B/NE, 78 B/SW', eq(GR.soiBounds('78 B/NE'), [26.5, 88.5, 27, 89]) && eq(GR.soiBounds('78 B/SW'), [26, 88, 26.5, 88.5]));
ok('4° index: 1 Tabriz (36–40°N, 44–48°E), 78, 83, 106', eq(GR.soiBounds('1'), [36, 44, 40, 48]) && eq(GR.soiBounds('78'), [24, 88, 28, 92]) && eq(GR.soiBounds('83'), [24, 92, 28, 96]) && eq(GR.soiBounds('106'), [4, 100, 8, 104]));
ok('numbering runs down the columns: /1 NW, /4 SW, /13 NE, /16 SE', eq(GR.soiBounds('78 B/1'), [26.75, 88, 27, 88.25]) && eq(GR.soiBounds('78 B/4'), [26, 88, 26.25, 88.25]) && eq(GR.soiBounds('78 B/13'), [26.75, 88.75, 27, 89]) && eq(GR.soiBounds('78 B/16'), [26, 88.75, 26.25, 89]));
ok('letters run down the columns: A NW, D SW, M NE, P SE of the 4° sheet', eq(GR.soiBounds('78 A'), [27, 88, 28, 89]) && eq(GR.soiBounds('78 D'), [24, 88, 25, 89]) && eq(GR.soiBounds('78 M'), [27, 91, 28, 92]) && eq(GR.soiBounds('78 P'), [24, 91, 25, 92]));
ok('rejects other numbers', [null, '', 'NG 45-7', '78 Q', '78 B/17', '78 B/0', '0', '200', '78 B/NN'].every(n => GR.soiBounds(n) === null));

// 2. every single Survey of India / Pakistan sheet in the catalogue agrees with its number
const cat = JSON.parse(fs.readFileSync('www/data/catalog.json', 'utf8'));
const soi = cat.sheets.filter(s => GR.isSoi(s)), single = soi.filter(s => !/\+/.test(s.no));
const bad = single.filter(s => !eq(GR.soiBounds(s.no), s.b));
ok(`catalogue footprints match the sheet numbers for all ${single.length} single SoI sheets`, single.length > 18000 && bad.length === 0, bad.slice(0, 5).map(s => s.no + ' ' + JSON.stringify(s.b)).join('; '));
const placeable = soi.filter(s => GR.sheetBounds(s)), refused = soi.filter(s => !GR.sheetBounds(s));
ok(`every SoI sheet can be placed except joined sheets whose catalogue footprint spans the map (${refused.length})`, placeable.length >= soi.length - 10 && refused.every(s => /\+/.test(s.no)), refused.map(s => s.no).join('; '));
const sop = soi.filter(s => s.pub === 'Survey of Pakistan');
ok(`Survey of Pakistan editions (${sop.length}) are placed like the SoI sheets they reprint`, sop.length > 800 && sop.every(s => GR.sheetBounds(s)));
ok('2012 Open Series Maps are on WGS84, older editions on the Indian datum', soi.filter(s => /OSM/.test(s.name)).every(s => GR.sheetDatum(s) === 'wgs84') && GR.sheetDatum({src: 'soi-1', name: 'Darjeeling District'}) === 'indian' && GR.sheetDatum({src: 'ams', name: 'OSM'}) === 'indian');
ok('AMS sheets still placed from their IMW number', eq(GR.sheetBounds({src: 'ams', no: 'NG 45-7'}), [26, 87, 27, 88.5]));

// 3. WGS84 sheets: no datum shift; Indian-datum sheets: the usual few hundred metres
const C = [[100, 100], [2100, 100], [2100, 2322], [100, 2322]], b = GR.soiBounds('78 B/6');
const gw = GR.Georef(b, C, [], {datum: 'wgs84'}), gi = GR.Georef(b, C, [], {datum: 'indian'});
const tw = gw.toLatLng(100, 100), ti = gi.toLatLng(100, 100);
ok('WGS84 sheet: neatline corner is exactly the graticule corner', near(tw[0], 26.75, 1e-9) && near(tw[1], 88.25, 1e-9));
const dm = Math.hypot((ti[0] - 26.75) * 111320, (ti[1] - 88.25) * 111320 * Math.cos(26.75 * Math.PI / 180));
ok('Indian-datum sheet: corner moved 200–500 m by the datum shift', dm > 200 && dm < 500, dm.toFixed(0) + ' m');

// 4. the SoI neatline finder on synthetic sheets: thin neatline, figures outside it, a thick double frame further out, a
//    deep legend below; optionally a scan stretched one way, inner graticule lines (quarter-inch), no border at all
function synth(o) {
  const w = o.w, h = o.h, d = new Uint8ClampedArray(w * h * 4).fill(238);
  for (let i = 3; i < d.length; i += 4) d[i] = 255;
  const put = (x, y, c) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; };
  const rect = (x0, y0, x1, y1, c) => { for (let y = Math.round(y0); y < y1; y++) for (let x = Math.round(x0); x < x1; x++) put(x, y, c); };
  const hl = (x0, x1, y, t, c) => rect(x0, y, x1, y + t, c), vl = (y0, y1, x, t, c) => rect(x, y0, x + t, y1, c);
  const [L, T, R, B] = o.nl; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  if (o.map !== false) {
    rect(L, T, R, B, [222, 214, 170]);
    for (let i = 0; i < 400; i++) { const x = L + rnd() * (R - L - 40), y = T + rnd() * (B - T - 6); hl(x, x + 8 + rnd() * 30, y, 3, [40, 30, 30]); }
    for (let i = 0; i < 40; i++) { const x = L + rnd() * (R - L - 400), y = T + rnd() * (B - T); hl(x, x + 300, y, 2, [150, 90, 60]); }
    if (o.grid) for (let k = 1; k < 4; k++) { hl(L, R, T + (B - T) * k / 4, 2, [30, 30, 30]); vl(T, B, L + (R - L) * k / 4, 2, [30, 30, 30]); }
  }
  if (o.neat !== false) { hl(L, R, T, 2, [25, 25, 25]); hl(L, R, B, 2, [25, 25, 25]); vl(T, B, L, 2, [25, 25, 25]); vl(T, B + 2, R, 2, [25, 25, 25]); }
  const gx = o.gap * (o.sx || 1), gy = o.gap * (o.sy || 1);
  if (o.frame !== false) {   // thick band + thin line, the SoI double border
    const F = [L - gx, T - gy, R + gx, B + gy];
    hl(F[0] - 12, F[2] + 12, F[1] - 12, 7, [20, 20, 20]); hl(F[0] - 12, F[2] + 12, F[3] + 5, 7, [20, 20, 20]); vl(F[1] - 12, F[3] + 12, F[0] - 12, 7, [20, 20, 20]); vl(F[1] - 12, F[3] + 12, F[2] + 5, 7, [20, 20, 20]);
    hl(F[0], F[2], F[1], 2, [20, 20, 20]); hl(F[0], F[2], F[3], 2, [20, 20, 20]); vl(F[1], F[3], F[0], 2, [20, 20, 20]); vl(F[1], F[3], F[2], 2, [20, 20, 20]);
    for (let i = 0; i < 12; i++) { const x = L + (R - L) * i / 11; rect(x - 10, T - gy * 0.7, x + 10, T - gy * 0.3, [30, 30, 30]); rect(x - 10, B + gy * 0.3, x + 10, B + gy * 0.7, [30, 30, 30]); }
    // the legend: boxes and text lines below the frame
    for (let k = 0; k < 3; k++) { const x0 = L + k * (R - L) / 3 + 20, x1 = x0 + (R - L) / 3 - 40, y0 = F[3] + 40, y1 = Math.min(h - 20, y0 + 380);
      hl(x0, x1, y0, 2, [30, 30, 30]); hl(x0, x1, y1, 2, [30, 30, 30]); vl(y0, y1, x0, 2, [30, 30, 30]); vl(y0, y1, x1, 2, [30, 30, 30]);
      for (let y = y0 + 20; y < y1 - 10; y += 24) for (let x = x0 + 10; x < x1 - 40; x += 34) hl(x, x + 22 + rnd() * 8, y, 5, [50, 50, 50]); }
  }
  return {data: d, width: w, height: h};
}
const err = (r, t) => r.corners ? Math.max(...r.corners.map((c, i) => Math.hypot(c[0] - t[i][0], c[1] - t[i][1]))) : Infinity;
const truth = nl => [[nl[0], nl[1]], [nl[2], nl[1]], [nl[2], nl[3]], [nl[0], nl[3]]].map(([x, y]) => [x + 0.5, y + 0.5]);
const ratio = GR.blockRatio(b);   // ≈ 0.899
{ const nl = [170, 160, 170 + 1900, 160 + Math.round(1900 / ratio)], im = synth({w: 2240, h: nl[3] + 640, nl, gap: 60}), r = GR.detectSoiNeatline(im, {ratio});
  ok('one-inch style sheet: neatline found (not the frame, not the legend)', r.ok && err(r, truth(nl)) < 1.5, 'max corner error ' + err(r, truth(nl)).toFixed(2) + ' px'); }
{ const s = 1.1, nl = [170, 160, 170 + 1900, 160 + Math.round(1900 / ratio * s)], im = synth({w: 2240, h: nl[3] + 640, nl, gap: 60, sy: s}), r = GR.detectSoiNeatline(im, {ratio});
  ok('scan stretched 10% one way: accepted because the frame gap is stretched alike', r.ok && err(r, truth(nl)) < 1.5 && r.framed, 'max corner error ' + err(r, truth(nl)).toFixed(2) + ' px'); }
{ const s = 1.1, nl = [170, 160, 170 + 1900, 160 + Math.round(1900 / ratio * s)], im = synth({w: 2240, h: nl[3] + 640, nl, gap: 60}), r = GR.detectSoiNeatline(im, {ratio});
  ok('wrong shape with an unstretched frame: refused (falls back to marking the corners)', !r.ok); }
{ const rq = GR.blockRatio(GR.soiBounds('78 B')), nl = [170, 160, 170 + 1900, 160 + Math.round(1900 / rq)], im = synth({w: 2240, h: nl[3] + 640, nl, gap: 60, grid: true}), r = GR.detectSoiNeatline(im, {ratio: rq});
  ok('quarter-inch sheet with the 15′ graticule ruled inside: the outer neatline, not an inner block', r.ok && err(r, truth(nl)) < 1.5, 'max corner error ' + err(r, truth(nl)).toFixed(2) + ' px'); }
{ const nl = [170, 160, 170 + 1900, 160 + Math.round(1900 / ratio)], im = synth({w: 2240, h: nl[3] + 640, nl, gap: 60, neat: false, frame: false}), r = GR.detectSoiNeatline(im, {ratio});
  ok('a scan with no border is reported, not guessed', !r.ok); }
{ const nl = [170, 160, 170 + 1900, 160 + Math.round(1900 / ratio)], im = synth({w: 2240, h: nl[3] + 640, nl, gap: 60}), r = GR.detectNeatline(im, {ratio});
  ok('(the AMS finder is unchanged and separate)', typeof r.ok === 'boolean'); }
done();
