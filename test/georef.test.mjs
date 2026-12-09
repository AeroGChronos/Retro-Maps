// Placing AMS sheets on the map: sheet-number grid, neatline detection, polyconic + datum, pins. Run: node test/georef.test.mjs
import fs from 'node:fs'; import { ok, done } from './_t.mjs';
import '../www/js/georef.js';
const GR = globalThis.RIM_GEOREF;
const near = (a, b, e) => Math.abs(a - b) <= e;
const cat = JSON.parse(fs.readFileSync('www/data/catalog.json', 'utf8'));

// 1. the IMW grid gives every AMS sheet's block; it must agree with the catalogue's footprints
const ams = cat.sheets.filter(s => s.src === 'ams'), faces = ams.filter(s => !/verso/i.test(s.no));
const bad = faces.filter(s => { const b = GR.amsBounds(s.no); return !b || b.some((v, i) => !near(v, s.b[i], 1e-9)); });
ok(`amsBounds matches the catalogue for all ${faces.length} AMS map faces`, faces.length > 250 && bad.length === 0, bad.slice(0, 3).map(s => s.no).join(', '));
ok('amsBounds: NG 45-7 is 26–27°N, 87–88.5°E', JSON.stringify(GR.amsBounds('NG 45-7')) === '[26,87,27,88.5]');
ok('amsBounds: NC 43-3 and NG 46-14', JSON.stringify(GR.amsBounds('NC 43-3')) === '[11,75,12,76.5]' && JSON.stringify(GR.amsBounds('NG 46-14')) === '[24,91.5,25,93]');
ok('amsBounds: rejects other numbers', [null, '', '78 B/6', 'NG 45-17', 'NG 45-0', 'NH 43-16 (verso)', 'NX 45'].every(n => GR.amsBounds(n) === null));

// 2. datum and projection
const [la, lo] = GR.molodensky(25.75, 93.17, 1), [la2, lo2] = GR.molodensky(la, lo, -1);
const dN = (la - 25.75) * 111320, dE = (lo - 93.17) * 111320 * Math.cos(25.75 * Math.PI / 180);
ok('Indian datum → WGS84 at Lumding is a few hundred metres (NIMA parameters)', near(dN, 68, 25) && near(dE, -343, 25), `N ${dN.toFixed(0)} m, E ${dE.toFixed(0)} m`);
ok('datum shift round trip < 1 mm', near(la2, 25.75, 1e-9) && near(lo2, 93.17, 1e-9));
const p0 = GR.polyconic(26, 87.75, 87.75), pE = GR.polyconic(26, 88.5, 87.75), pW = GR.polyconic(26, 87, 87.75);
ok('polyconic: central meridian at x = 0, symmetric east/west', near(p0[0], 0, 1e-6) && near(pE[0], -pW[0], 1e-6) && near(pE[1], pW[1], 1e-6));
ok('polyconic: 0.75° of longitude at 26°N ≈ 75 km', near(pE[0], 75060, 300), pE[0].toFixed(0));
ok('blockRatio: about 1.5·cos φ', near(GR.blockRatio([26, 87, 27, 88.5]), 1.5 * Math.cos(26.5 * Math.PI / 180), 0.01));

// 3. homography, pins
const src = [[0, 0], [100, 0], [100, 80], [0, 80]], dst = [[10, 5], [215, 12], [208, 170], [3, 160]], H = GR.homography(src, dst);
ok('homography maps the four corners', src.every((p, i) => { const q = GR.hApply(H, p[0], p[1]); return near(q[0], dst[i][0], 1e-6) && near(q[1], dst[i][1], 1e-6); }));
const Hi = GR.hInvert(H), back = GR.hApply(Hi, ...GR.hApply(H, 37, 61));
ok('homography inverse', near(back[0], 37, 1e-6) && near(back[1], 61, 1e-6));
const t2 = GR.fitPins([[0, 0], [10, 0]], [[5, 5], [5, 15]]);
ok('2 pins: similarity (rotate 90°, shift)', [GR.aApply(t2, 0, 0), GR.aApply(t2, 10, 0), GR.aApply(t2, 0, 10)].map(p => p.map(v => +v.toFixed(9))).join('|') === '5,5|5,15|-5,5');
const t3 = GR.fitPins([[0, 0], [10, 0], [0, 10]], [[1, 1], [21, 1], [1, 6]]);
ok('3 pins: affine (exact)', near(GR.aApply(t3, 10, 10)[0], 21, 1e-9) && near(GR.aApply(t3, 10, 10)[1], 6, 1e-9));
const t4 = GR.fitPins([[0, 0], [10, 0], [0, 10], [10, 10]], [[0, 0], [10, 0], [0, 10], [10.2, 10]]);
ok('4+ pins: least squares', near(GR.aApply(t4, 10, 10)[0], 10.15, 1e-6));

// 4. the georeference: pixel ⇄ WGS84, corners on the graticule, pins pulled exactly into place
const b = GR.amsBounds('NG 46-11'), C = [[211.2, 201.6], [4322.2, 208.5], [4356.9, 3241.8], [211.3, 3236.4]], g = GR.Georef(b, C);
const tl = g.toLatLng(C[0][0], C[0][1]), tlw = GR.molodensky(26, 93, 1);
ok('neatline corner = sheet corner (in WGS84)', near(tl[0], tlw[0], 1e-7) && near(tl[1], tlw[1], 1e-7));
const pts = [[1000, 1000], [2500, 1900], [4000, 3000], [300, 3100]];
ok('pixel → lat/lon → pixel round trip < 0.01 px', pts.every(([x, y]) => { const ll = g.toLatLng(x, y), q = g.toPx(ll[0], ll[1]); return near(q[0], x, 0.01) && near(q[1], y, 0.01); }));
const mid = g.toLatLng((C[0][0] + C[1][0]) / 2, (C[0][1] + C[1][1]) / 2);
ok('the north edge of a polyconic sheet bulges: top-middle is north of the corners', mid[0] > 26 + 0.0005 + (tlw[0] - 26) * 0.5, (mid[0] - 26).toFixed(5));
const pins = [{px: [1000, 1000], ll: [25.70, 93.30]}, {px: [3500, 2600], ll: [25.20, 94.20]}], gp = GR.Georef(b, C, pins);
ok('2 pins land exactly where they were put', pins.every(p => { const ll = gp.toLatLng(p.px[0], p.px[1]); return near(ll[0], p.ll[0], 1e-7) && near(ll[1], p.ll[1], 1e-7); }));
ok('with pins: round trip still exact', pts.every(([x, y]) => { const ll = gp.toLatLng(x, y), q = gp.toPx(ll[0], ll[1]); return near(q[0], x, 0.01) && near(q[1], y, 0.01); }));
const g1 = GR.Georef(b, C, [{px: [1000, 1000], ll: g.toLatLng(1000, 1000).map((v, i) => v + (i ? 0.001 : 0.002))}]);
const d1 = g1.toLatLng(3000, 3000), d0 = g.toLatLng(3000, 3000);
ok('1 pin: a plain shift', near(d1[0] - d0[0], 0.002, 2e-5) && near(d1[1] - d0[1], 0.001, 2e-5));

// 5. CSS matrix3d for a tile
const m = GR.cssQuad(256, 256, [[10, 20], [260, 30], [250, 300], [0, 280]]).match(/[-\d.e]+/g).slice(1).map(Number);   // first match is the "3" of matrix3d
const ap = (x, y) => { const X = m[0] * x + m[4] * y + m[12], Y = m[1] * x + m[5] * y + m[13], Wd = m[3] * x + m[7] * y + m[15]; return [X / Wd, Y / Wd]; };
ok('cssQuad: the tile corners land on the quad', near(ap(256, 0)[0], 260, 1e-4) && near(ap(256, 256)[1], 300, 1e-4) && near(ap(0, 256)[0], 0, 1e-4));

// 6. neatline detection on a synthetic scan: collar with frame, labels and legend boxes; blue grid and black detail inside; rotated 0.25°
function synth(w, h, nl, rot) {
  const d = new Uint8ClampedArray(w * h * 4).fill(240); const cx = w / 2, cy = h / 2, c = Math.cos(rot), s = Math.sin(rot);
  const R = (x, y) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c];
  const put = (x, y, r, g2, b2) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= w || y >= h) return; const i = (y * w + x) * 4; d[i] = r; d[i + 1] = g2; d[i + 2] = b2; };
  const line = (x0, y0, x1, y1, wd, col) => { const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0)); for (let i = 0; i <= n; i++) for (let k = -wd / 2 + 0.5; k < wd / 2; k++) {
    const t = i / n, x = x0 + (x1 - x0) * t, y = y0 + (y1 - y0) * t, hz = Math.abs(y1 - y0) < Math.abs(x1 - x0); const [X, Y] = R(hz ? x : x + k, hz ? y + k : y); put(X, Y, ...col); } };
  let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let y = nl[1]; y < nl[3]; y += 1) for (let x = nl[0]; x < nl[2]; x += 1) { const [X, Y] = R(x, y); put(X, Y, 205, 225, 190); }
  for (let gx = nl[0] + 90; gx < nl[2]; gx += 140) line(gx, nl[1], gx, nl[3], 2, [110, 150, 215]);
  for (let gy = nl[1] + 70; gy < nl[3]; gy += 140) line(nl[0], gy, nl[2], gy, 2, [110, 150, 215]);
  for (let i = 0; i < 250; i++) { const x = nl[0] + rnd() * (nl[2] - nl[0] - 40), y = nl[1] + rnd() * (nl[3] - nl[1] - 8); line(x, y, x + 10 + rnd() * 30, y, 4, [30, 30, 30]); }
  line(nl[0], nl[1], nl[2], nl[1], 2, [25, 25, 25]); line(nl[0], nl[3], nl[2], nl[3], 2, [25, 25, 25]); line(nl[0], nl[1], nl[0], nl[3], 2, [25, 25, 25]); line(nl[2], nl[1], nl[2], nl[3], 2, [25, 25, 25]);
  const of = [nl[0] - 40, nl[1] - 40, w - 30, h - 120];
  line(of[0], of[1], of[2], of[1], 6, [20, 20, 20]); line(of[0], of[3], of[2], of[3], 6, [20, 20, 20]); line(of[0], of[1], of[0], of[3], 6, [20, 20, 20]); line(of[2], of[1], of[2], of[3], 6, [20, 20, 20]);
  for (let i = 0; i < 30; i++) { const x = nl[0] + rnd() * (nl[2] - nl[0]); line(x, nl[1] - 22, x + 30, nl[1] - 22, 8, [40, 40, 40]); }
  for (let k = 0; k < 3; k++) { const y0 = nl[1] + 60 + k * 300; line(nl[2] + 40, y0, nl[2] + 160, y0, 2, [30, 30, 30]); line(nl[2] + 40, y0 + 200, nl[2] + 160, y0 + 200, 2, [30, 30, 30]); line(nl[2] + 40, y0, nl[2] + 40, y0 + 200, 2, [30, 30, 30]); line(nl[2] + 160, y0, nl[2] + 160, y0 + 200, 2, [30, 30, 30]); }
  return {img: {data: d, width: w, height: h}, R};
}
const ratio = GR.blockRatio(GR.amsBounds('NG 46-11')), nl = [120, 110, 120 + 1600, 110 + Math.round(1600 / ratio)];
const {img, R} = synth(2000, nl[3] + 260, nl, 0.25 * Math.PI / 180), r = GR.detectNeatline(img, {ratio});
const truth = [R(nl[0], nl[1]), R(nl[2], nl[1]), R(nl[2], nl[3]), R(nl[0], nl[3])].map(([x, y]) => [x + 0.5, y + 0.5]);
const err = r.corners ? Math.max(...r.corners.map((c, i) => Math.hypot(c[0] - truth[i][0], c[1] - truth[i][1]))) : Infinity;
ok('neatline found on a synthetic scan (frame, labels, legend, grid, rotation)', r.ok && err < 2, `max corner error ${err.toFixed(2)} px`);
const blank = {data: new Uint8ClampedArray(800 * 600 * 4).fill(235), width: 800, height: 600};
ok('a scan with no neatline is reported, not guessed', GR.detectNeatline(blank, {ratio}).ok === false);
done();
