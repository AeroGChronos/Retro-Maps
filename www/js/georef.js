/* Retro India Maps — placing old survey sheets on a modern map (MIT).
   Pure functions, shared by the desktop and Android builds and by the Node tests:
   - amsBounds: a sheet's latitude/longitude block from its IMW sheet number (NG 45-7 → 26–27°N, 87–88.5°E)
   - detectNeatline: finds the sheet's inner border (the neatline) in a scan, so the collar can be trimmed off
   - polyconic + Molodensky: the AMS sheets are polyconic on the Everest spheroid (Indian datum); converted to WGS84
   - Georef: scan pixel ⇄ WGS84 latitude/longitude, with optional pins (2: similarity, 3+: affine) */
(function (G) {
  'use strict';
  const D2R = Math.PI / 180;

  /* ---------- IMW sheet numbers ---------- */
  // "NG 45-7": N hemisphere, band G (24–28°), zone 45 (84–90°E); a 1:250,000 sheet is one of 16 cells (4 rows of 1°, 4 columns of 1.5°), numbered west→east, north→south.
  function amsBounds(no) {
    const m = /^\s*([NS])([A-V])\s*(\d{1,2})\s*-\s*(\d{1,2})\s*$/i.exec(String(no || ''));
    if (!m) return null;
    const band = m[2].toUpperCase().charCodeAt(0) - 65, zone = +m[3], k = +m[4];
    if (zone < 1 || zone > 60 || k < 1 || k > 16) return null;
    const row = Math.floor((k - 1) / 4), col = (k - 1) % 4, west0 = (zone - 31) * 6;
    if (m[1].toUpperCase() === 'N') { const north = band * 4 + 4 - row; return [north - 1, west0 + col * 1.5, north, west0 + col * 1.5 + 1.5]; }
    const north = -band * 4 - row; return [north - 1, west0 + col * 1.5, north, west0 + col * 1.5 + 1.5];
  }

  /* ---------- Survey of India sheet numbers ---------- */
  // The "India and Adjacent Countries" index: 4° sheets numbered down columns of 4° of longitude from 40°N; each column's first
  // number (the sheet at 36–40°N): columns 44°E … 100°E.
  const SOI_COL = {44: 1, 48: 8, 52: 15, 56: 22, 60: 28, 64: 32, 68: 37, 72: 42, 76: 51, 80: 60, 84: 69, 88: 75, 92: 80, 96: 89, 100: 98};
  const SOI_LEN = {44: 7, 48: 7, 52: 7, 56: 6, 60: 4, 64: 5, 68: 5, 72: 9, 76: 9, 80: 9, 84: 6, 88: 5, 92: 9, 96: 9, 100: 9};
  function soiIndex(n) {   // 4° sheet n → [south, west, north, east]
    for (const w of Object.keys(SOI_COL)) { const k = n - SOI_COL[w]; if (k >= 0 && k < SOI_LEN[w]) return [36 - 4 * k, +w, 40 - 4 * k, +w + 4]; }
    return null;
  }
  // "78" (1:1M, 4°), "78 B" (quarter-inch, 1°: letters A–P down the columns from the north-west), "78 B/NE" (half-inch, 30′),
  // "78 B/6" (one-inch or 1:50,000, 15′: 1–16 down the columns from the north-west). "35 P + 36 M": the joined blocks.
  // Returns [south, west, north, east] in degrees, or null.
  function soiBounds(no) {
    const parts = String(no || '').split('+').map(t => t.trim()); if (!parts[0]) return null;
    let idx = null, letter = null, out = null;
    for (const p of parts) {
      const m = /^(?:(\d{1,3})\s*)?(?:([A-P])\s*)?(?:\/\s*(\d{1,2}|NE|NW|SE|SW))?$/i.exec(p.replace(/\s*\/\s*/, '/'));
      if (!m || !(m[1] || m[2] || m[3])) return null;
      if (m[1]) { idx = +m[1]; letter = null; } if (m[2]) letter = m[2].toUpperCase();
      if (idx == null || (m[3] && !letter)) return null;
      let b = soiIndex(idx); if (!b) return null;
      if (letter) { const i = letter.charCodeAt(0) - 65, col = Math.floor(i / 4), row = i % 4; b = [b[2] - row - 1, b[1] + col, b[2] - row, b[1] + col + 1]; }
      else if (m[3]) return null;
      if (m[3]) {
        const q = m[3].toUpperCase();
        if (/^\d+$/.test(q)) { const k = +q - 1; if (k < 0 || k > 15) return null; const col = Math.floor(k / 4), row = k % 4; b = [b[2] - (row + 1) / 4, b[1] + col / 4, b[2] - row / 4, b[1] + (col + 1) / 4]; }
        else { const s = q[0] === 'S', e = q[1] === 'E'; b = [s ? b[0] : b[0] + 0.5, e ? b[1] + 0.5 : b[1], s ? b[0] + 0.5 : b[2], e ? b[3] : b[1] + 0.5]; }
      }
      out = out ? [Math.min(out[0], b[0]), Math.min(out[1], b[1]), Math.max(out[2], b[2]), Math.max(out[3], b[3])] : b;
    }
    return out;
  }

  /* ---------- which sheets can be placed, and how ---------- */
  const SOI_SRC = {'soi-1': 1, 'soi-q': 1, 'soi-h': 1, 'soi-m': 1};
  const isSoi = s => !!(s && SOI_SRC[s.src]);
  // The sheet's block [s, w, n, e] in its own graticule: from the sheet number (AMS, Survey of India), else the catalogue's
  // footprint when it is a sane size (joined sheets "78 A/4 + M/16"); null when the sheet cannot be placed automatically.
  function sheetBounds(s) {
    if (!s) return null;
    if (s.src === 'ams') return amsBounds(s.no);
    if (!isSoi(s)) return null;
    const own = /\+/.test(s.no) ? null : soiBounds(s.no), b = own || s.b;
    if (!b || b.length !== 4 || !b.every(isFinite)) return null;
    const dLat = b[2] - b[0], dLon = b[3] - b[1], max = s.src === 'soi-m' ? 4.01 : s.src === 'soi-q' ? 2.01 : 1.01;
    if (!(dLat > 0 && dLon > 0 && dLat <= max && dLon <= max)) return null;   // a joined sheet whose footprint spans the map is a catalogue slip
    return b;
  }
  // Datum of the sheet's graticule: the 2012 Open Series Maps (1:50,000 "OSM" editions) are on WGS84; everything older is on the
  // Indian datum (Everest spheroid), as are the Survey of Pakistan reprints.
  const sheetDatum = s => (isSoi(s) && /\bOSM\b/.test(s.name || '') ? 'wgs84' : 'indian');

  /* ---------- ellipsoids, polyconic, datum ---------- */
  const ELL = {
    wgs84: {a: 6378137, f: 1 / 298.257223563},
    everest1830: {a: 6377276.345, f: 1 / 300.8017},
    everest1956: {a: 6377301.243, f: 1 / 300.8017},
  };
  // NIMA TR8350.2 "Indian (India, Nepal)" datum → WGS84 (Everest 1956 spheroid), ±12/10/15 m.
  const INDIAN = {ell: ELL.everest1956, dx: 295, dy: 736, dz: 257};
  // Standard Molodensky shift (lat/lon in degrees, height ignored). sign=+1: local → WGS84, -1: WGS84 → local.
  function molodensky(lat, lon, sign, P) {
    P = P || INDIAN; const from = sign > 0 ? P.ell : ELL.wgs84, to = sign > 0 ? ELL.wgs84 : P.ell;
    const dx = sign * P.dx, dy = sign * P.dy, dz = sign * P.dz;
    const a = from.a, f = from.f, da = to.a - a, df = to.f - f, e2 = 2 * f - f * f;
    const p = lat * D2R, l = lon * D2R, sp = Math.sin(p), cp = Math.cos(p), sl = Math.sin(l), cl = Math.cos(l);
    const Rn = a / Math.sqrt(1 - e2 * sp * sp), Rm = a * (1 - e2) / Math.pow(1 - e2 * sp * sp, 1.5);
    const dp = (-dx * sp * cl - dy * sp * sl + dz * cp + da * (Rn * e2 * sp * cp) / a + df * (Rm / (1 - f) + Rn * (1 - f)) * sp * cp) / Rm;
    const dl = (-dx * sl + dy * cl) / (Rn * cp);
    const out = [lat + dp / D2R, lon + dl / D2R];
    if (sign > 0 || P.exact === false) return out;
    // WGS84 → local: refine so that the forward shift of the result gives back the input exactly
    let q = out; for (let i = 0; i < 3; i++) { const f = molodensky(q[0], q[1], 1, P); q = [q[0] + lat - f[0], q[1] + lon - f[1]]; }
    return q;
  }
  // Polyconic (American) forward, metres; lat0 = 0, central meridian lon0 (Snyder, Map Projections — A Working Manual, eq. 7-1…).
  function polyconic(lat, lon, lon0, ell) {
    ell = ell || INDIAN.ell; const a = ell.a, e2 = 2 * ell.f - ell.f * ell.f;
    const p = lat * D2R, dl = (lon - lon0) * D2R;
    const M = a * ((1 - e2 / 4 - 3 * e2 * e2 / 64 - 5 * e2 ** 3 / 256) * p - (3 * e2 / 8 + 3 * e2 * e2 / 32 + 45 * e2 ** 3 / 1024) * Math.sin(2 * p) + (15 * e2 * e2 / 256 + 45 * e2 ** 3 / 1024) * Math.sin(4 * p) - (35 * e2 ** 3 / 3072) * Math.sin(6 * p));
    if (Math.abs(p) < 1e-12) return [a * dl, 0];
    const sp = Math.sin(p), N = a / Math.sqrt(1 - e2 * sp * sp), cot = 1 / Math.tan(p), E = dl * sp;
    return [N * cot * Math.sin(E), M + N * cot * (1 - Math.cos(E))];
  }

  /* ---------- linear algebra ---------- */
  function solve(A, b) {   // Gaussian elimination with partial pivoting; A is n×n (array of rows)
    const n = b.length, M = A.map((r, i) => r.slice().concat([b[i]]));
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      if (Math.abs(M[p][c]) < 1e-14) return null; [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const k = M[r][c] / M[c][c]; for (let j = c; j <= n; j++) M[r][j] -= k * M[c][j]; }
    }
    return M.map((r, i) => r[n] / r[i]);
  }
  // 3×3 homography (row-major, h[8] = 1) mapping src[i] → dst[i] for four point pairs.
  function homography(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) { const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u); A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v); }
    const h = solve(A, b); return h ? h.concat([1]) : null;
  }
  const hApply = (h, x, y) => { const w = h[6] * x + h[7] * y + h[8]; return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w]; };
  function hInvert(h) {
    const [a, b, c, d, e, f, g, k, i] = h, A = e * i - f * k, B = -(d * i - f * g), C = d * k - e * g, det = a * A + b * B + c * C;
    const r = [A, -(b * i - c * k), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * k - b * g), a * e - b * d].map(v => v / det);
    return r.map(v => v / r[8]);
  }
  // Least-squares fit of pin pairs in a plane: 2 pins → similarity, 3+ → affine. Returns [a,b,c,d,e,f]: u = a x + b y + c, v = d x + e y + f.
  function fitPins(src, dst) {
    const n = src.length; if (!n) return [1, 0, 0, 0, 1, 0];
    if (n === 1) return [1, 0, dst[0][0] - src[0][0], 0, 1, dst[0][1] - src[0][1]];
    if (n === 2) {   // u = a x - b y + c, v = b x + a y + d (exact for two pins)
      const A = [], B = []; for (let i = 0; i < 2; i++) { const [x, y] = src[i], [u, v] = dst[i]; A.push([x, -y, 1, 0]); B.push(u); A.push([y, x, 0, 1]); B.push(v); }
      const s = solve(A, B); if (!s) return [1, 0, 0, 0, 1, 0]; return [s[0], -s[1], s[2], s[1], s[0], s[3]];
    }
    const N = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], bu = [0, 0, 0], bv = [0, 0, 0];
    for (let i = 0; i < n; i++) { const r = [src[i][0], src[i][1], 1]; for (let j = 0; j < 3; j++) { for (let k = 0; k < 3; k++) N[j][k] += r[j] * r[k]; bu[j] += r[j] * dst[i][0]; bv[j] += r[j] * dst[i][1]; } }
    const su = solve(N, bu), sv = solve(N, bv); if (!su || !sv) return fitPins(src.slice(0, 2), dst.slice(0, 2));
    return su.concat(sv);
  }
  const aApply = (t, x, y) => [t[0] * x + t[1] * y + t[2], t[3] * x + t[4] * y + t[5]];
  function aInvert(t) { const det = t[0] * t[4] - t[1] * t[3]; const a = t[4] / det, b = -t[1] / det, d = -t[3] / det, e = t[0] / det; return [a, b, -(a * t[2] + b * t[5]), d, e, -(d * t[2] + e * t[5])]; }

  /* ---------- Web Mercator (metres), for pins ---------- */
  const R = 6378137;
  const merc = (lat, lon) => [R * lon * D2R, R * Math.log(Math.tan(Math.PI / 4 + lat * D2R / 2))];
  const unmerc = (x, y) => [(2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) / D2R, x / R / D2R];

  /* ---------- neatline detection ---------- */
  // img: {data: RGBA bytes, width, height}. Looks for the innermost long, straight, dark (black, not blue/brown) line near each edge:
  // on AMS sheets that is the neatline, with the collar (frame, tick labels, legend) outside it. Returns corners TL, TR, BR, BL in image pixels.
  // Candidate straight dark lines near each edge of a scan (shared by the AMS and the Survey of India neatline finders).
  function lineCandidates(img, opts) {
    opts = opts || {}; const w = img.width, h = img.height, px = img.data, dk = new Uint8Array(w * h);
    // darkness of neutral (black/grey) ink; coloured lines (blue grid, brown contours) count for much less
    for (let i = 0, j = 0; i < dk.length; i++, j += 4) { const m = Math.max(px[j], px[j + 1], px[j + 2]), n = Math.min(px[j], px[j + 1], px[j + 2]); dk[i] = (255 - m) * (1 - (m - n) / (m + 1)); }
    const k = Math.max(2, Math.ceil(w / 1700) + 1), S = 16, PEAK = opts.peak || 30, CONTRAST = opts.contrast == null ? 3 : opts.contrast;
    const sides = opts.sides || {top: 0.2, bottom: 0.2, left: 0.2, right: 0.28};
    const lines = {};
    for (const side of Object.keys(sides)) {
      const horiz = side === 'top' || side === 'bottom', L = horiz ? w : h, A = horiz ? h : w, Dm = Math.floor(sides[side] * A);
      const at = (s, d) => { const dd = side === 'top' || side === 'left' ? d : A - 1 - d; return horiz ? dk[dd * w + s] : dk[s * w + dd]; };
      const segs = [];
      for (let g = 0; g < S; g++) {
        const s0 = Math.floor(L * (0.06 + 0.88 * g / S)), s1 = Math.floor(L * (0.06 + 0.88 * (g + 1) / S)), prof = new Float32Array(Dm);
        for (let d = 0; d < Dm; d++) { let t = 0; for (let s = s0; s < s1; s++) t += at(s, d); prof[d] = t / (s1 - s0); }
        const cands = [];
        for (let d = k + 1; d < Dm - k - 1; d++) {
          const v = prof[d]; if (v < prof[d - 1] || v < prof[d + 1]) continue;
          if (v - prof[d - k] > PEAK && v - prof[d + k] > 12) {   // sub-pixel peak by parabola fit
            const y0 = prof[d - 1], y2 = prof[d + 1], den = y0 - 2 * v + y2;
            // collar outside the neatline is mostly bare paper; the map inside is not
            let o = 0, n = 0, q = 0, m = 0; for (let e = d - 4 * k; e < d - k; e++) if (e >= 0) { o += prof[e]; n++; } for (let e = d + k + 1; e <= d + 4 * k && e < Dm; e++) { q += prof[e]; m++; }
            cands.push(d + (den < 0 ? 0.5 * (y0 - y2) / den : 0)); cands.c = cands.c || []; cands.c.push((m ? q / m : 0) - (n ? o / n : 0));
          }
        }
        segs.push({s: (s0 + s1 - 1) / 2, c: cands});
      }
      // straight lines: seed from each candidate, collect the nearest candidate of every segment, fit, then count
      // the segments that really lie on the fitted line
      const tol = Math.max(1.5, k * 0.75), slope = 0.012, found = [];
      for (let i = 0; i < S; i++) for (const d of segs[i].c) {
        const inl = [];
        for (let j = 0; j < S; j++) { let bd = null; for (const e of segs[j].c) if (Math.abs(e - d) <= tol + slope * Math.abs(segs[j].s - segs[i].s) && (bd == null || Math.abs(e - d) < Math.abs(bd - d))) bd = e; if (bd != null) inl.push([segs[j].s, bd]); }
        if (inl.length < 0.5 * S) continue;
        const l = fitLine(inl, k, A); if (Math.abs(l.b) >= 0.03) continue;
        const con = []; let n = 0;
        for (let j = 0; j < S; j++) { const at0 = l.a + l.b * segs[j].s; let bi = -1; segs[j].c.forEach((e, ei) => { if (Math.abs(e - at0) <= 1.5 && (bi < 0 || Math.abs(e - at0) < Math.abs(segs[j].c[bi] - at0))) bi = ei; }); if (bi >= 0) { n++; con.push(segs[j].c.c[bi]); } }
        if (n < 0.5 * S) continue;
        con.sort((x, y) => x - y); l.n = n; l.con = con[con.length >> 1]; l.mid = l.a + l.b * L / 2;
        const dup = found.findIndex(f => Math.abs(f.mid - l.mid) < 3);
        if (dup < 0) found.push(l); else if (n > found[dup].n) found[dup] = l;
      }
      found.sort((x, y) => y.mid - x.mid);   // innermost first
      if (opts.debug) opts.debug[side] = found.map(t => [t.mid.toFixed(1), t.n, t.con.toFixed(1)]);
      lines[side] = found.slice(0, opts.keep || 6);
    }
    // How far outside a found line the printed frame (a dark band at least bwid px thick) starts, between dmin and dmax px; null if none.
    function bandOutside(side, l, dmin, dmax, bwid) {
      const horiz = side === 'top' || side === 'bottom', A = horiz ? h : w, L = horiz ? w : h, prof = new Float32Array(dmax + bwid + 1);
      for (let t = 0; t < prof.length; t++) { let s = 0, n = 0;
        for (let q = 0; q < 40; q++) { const sp = L * (0.1 + 0.8 * q / 39), dd = Math.round(l.a + l.b * sp) - t; if (dd < 0) continue;
          const D = side === 'top' || side === 'left' ? dd : A - 1 - dd, S = Math.round(sp); s += horiz ? dk[D * w + S] : dk[S * w + D]; n++; }
        prof[t] = n ? s / n : 0; }
      let best = -1, bt = -1;
      for (let t = dmin; t <= dmax; t++) { let m = 0; for (let u = 0; u < bwid; u++) m += prof[t + u]; m /= bwid; if (m > best) { best = m; bt = t; } }
      if (best < 90) return null;
      let t0 = bt; while (t0 > dmin && prof[t0 - 1] > best / 2) t0--;   // the band's inner edge
      return t0;
    }
    return {lines, w, h, k, CONTRAST, bandOutside};
  }
  function detectNeatline(img, opts) {
    opts = opts || {}; const cl = lineCandidates(img, opts), {lines, w, h, CONTRAST} = cl;
    for (const side of ['top', 'bottom', 'left', 'right']) if (!lines[side].length) return {ok: false, why: 'no ' + side + ' line'};
    // one line per side: the shape must match the sheet (paper shrinks a little: ±1.5%); prefer lines with the map on their
    // inner side and bare collar outside, then the innermost
    const SD = ['top', 'bottom', 'left', 'right'], order = [];
    const rec = (i, pick) => { if (i === 4) { order.push(pick.slice()); return; } for (let j = 0; j < lines[SD[i]].length; j++) { pick.push(j); rec(i + 1, pick); pick.pop(); } };
    rec(0, []);
    let res = null, best = Infinity;
    for (const p of order) {
      const q = quad({top: lines.top[p[0]], bottom: lines.bottom[p[1]], left: lines.left[p[2]], right: lines.right[p[3]]}, w, h);
      const dev = opts.ratio ? Math.abs(q.ratio / opts.ratio - 1) : 0;
      const c = p.reduce((t, j, i) => t + j + (lines[SD[i]][j].con > CONTRAST ? 0 : 2), 0) + 300 * dev;
      if (!res) res = q;
      if (dev < (opts.tol || 0.015) && c < best) { best = c; res = q; q.ok = true; }
    }
    if (res.ok) return res;
    res.ok = !opts.ratio; res.why = res.ok ? '' : 'unexpected shape'; return res;
  }
  // Survey of India sheets (one-inch, half-inch, quarter-inch, 1:1M and the Survey of Pakistan reprints): the neatline is a thin
  // line with the degree/minute figures outside it, then a printed frame (a thick double border) at the same distance on every
  // side. Legends and notes below or beside the map can be deep, so the search goes further in than on AMS sheets. A line is
  // only taken as the neatline when its four sides make the sheet's shape: either directly (±2%, paper shrink), or, when the
  // frame was found on all four sides, after allowing for a scan that was stretched more one way than the other (the gap to
  // the frame stretches by the same factor, which tells us how much).
  // Two passes: the 20 innermost line candidates per side, kept only if all four sides have the printed frame at a consistent
  // distance (lettering or hatching in the collar can chain into slanted lines, and after JPEG re-encoding, as in the desktop
  // tile pyramid, a dozen of them can crowd the neatline out of a shorter list); otherwise the 12 innermost, as before (a longer
  // list lets the ruled squares of gridded sheets pass as a neatline).
  function detectSoiNeatline(img, opts) {
    opts = opts || {}; if (opts.keep) return detectSoiNeatline1(img, opts);
    const a = detectSoiNeatline1(img, Object.assign({}, opts, {keep: 20}));
    const r = a.ok && a.framed ? a : detectSoiNeatline1(img, Object.assign({}, opts, {keep: 12}));
    // 2.0.0-beta.2: combined / coastal sheets ("58 O/7 + O/8") are often printed with the empty sea cropped, so the printed
    // frame is not the shape of the catalogue's union block and both strict passes refuse it ("unexpected shape"). For a
    // combined sheet only, look again and accept a consistent printed double-border frame whatever its aspect ratio; the
    // result is flagged partialFrame (with ratioDev) because the frame may cover only part of the nominal union bounds.
    if (r.ok || !opts.combined || opts.relaxed === false) return r;
    const f = detectSoiNeatline1(img, Object.assign({}, opts, {keep: 20, relaxedFrame: true}));
    if (f.ok && f.partialFrame) return f;
    const f2 = detectSoiNeatline1(img, Object.assign({}, opts, {keep: 12, relaxedFrame: true}));
    return f2.ok && f2.partialFrame ? f2 : r;
  }
  function detectSoiNeatline1(img, opts) {
    // (peak 20: the neatline is sometimes overprinted by a coloured grid line, which counts as fainter ink)
    const cl = lineCandidates(img, Object.assign({peak: 20}, opts, {sides: opts.sides || {top: 0.3, bottom: 0.4, left: 0.4, right: 0.32}, keep: opts.keep})), {lines, w, h, k, CONTRAST, bandOutside} = cl;
    const SD = ['top', 'bottom', 'left', 'right'];
    for (const side of SD) if (!lines[side].length) return {ok: false, why: 'no ' + side + ' line'};
    const gmin = Math.max(5, 3 * k, 0.012 * Math.min(w, h)), gmax = 0.06 * Math.min(w, h), ratio = opts.ratio, tol = opts.tol || 0.02;
    // each candidate with the gap to the frame outside it (the ruled grid lines of later editions are single lines and do not count)
    const opt = {};
    // the thick printed frame ends, on its inner side, in a line with bare paper inside and the dark band outside (strongly
    // negative contrast): that line, and the lines just outside it (the band and its outer edge), are the frame, not the neatline
    const FR = 40, bw = Math.max(3, 0.008 * Math.min(w, h));
    // a frame line: the inner edge of a dark band, or one of the close pair/triple of lines a printed frame is drawn with
    // (the gap is measured to the dark band's edge when there is one, the same way on every side, else to a found frame line)
    const band = (side, f) => f.con <= -FR || lines[side].some(o => o !== f && Math.abs(o.mid - f.mid) < bw);
    for (const side of SD) opt[side] = lines[side].map((l, i) => { let g = null, lone = l.con > -FR; for (const f of lines[side]) { const d = l.mid - f.mid; if (d >= gmin && d <= gmax && band(side, f) && (g == null || d < g)) g = d; if (d < 0 && d > -gmin && f.con <= -FR) lone = false; } if (lone) { const gb = bandOutside(side, l, Math.ceil(gmin), Math.floor(gmax), Math.max(2, Math.round(0.0025 * Math.min(w, h)))); if (gb != null) g = gb; } return {l, g, i, lone}; }).filter(o => o.lone);
    for (const side of SD) if (!opt[side].length) return {ok: false, why: 'no ' + side + ' neatline'};
    let res = null, best = Infinity, first = null;
    const pick = [];
    const visit = j => {
      if (j < 4) { for (const o of opt[SD[j]]) { pick[j] = o; visit(j + 1); } return; }
      const [t, b, l, r] = pick, q = quad({top: t.l, bottom: b.l, left: l.l, right: r.l}, w, h);
      if (!(q.ratio > 0)) return;
      const area = Math.abs(q.corners.reduce((s, p, i) => { const n = q.corners[(i + 1) % 4]; return s + p[0] * n[1] - n[0] * p[1]; }, 0)) / 2 / (w * h);
      if (area < (opts.relaxedFrame ? 0.35 : 0.4)) return;   // an inner block of the 15′ graticule has the right shape too, but it is a small part of the scan
      if (!first) first = q;
      const dev = ratio ? Math.abs(q.ratio / ratio - 1) : 0;
      let fdev = Infinity, framed = false;
      if (ratio && t.g && b.g && l.g && r.g && Math.abs(t.g / b.g - 1) < 0.15 && Math.abs(l.g / r.g - 1) < 0.15) {
        framed = true; const an = (l.g + r.g) / (t.g + b.g); fdev = Math.abs(q.ratio / ratio / an - 1);
      }
      if (pick.filter(o => o.g).length < 3) return;   // the frame must be found outside at least 3 sides: a quad of lines inside the map has none
      const okShape = !ratio || dev < tol || (framed && fdev < 0.03 && dev < 0.2 && area > 0.5);
      // relaxed pass (combined sheets): all four sides carry the printed frame at a consistent distance, and the frame is a
      // large part of the scan; the aspect ratio is not compared with the catalogue block
      const relaxedOk = !!opts.relaxedFrame && framed && area > 0.35;
      if (!okShape && !relaxedOk) return;
      // prefer: the printed frame just outside (graticule lines inside the map have none), map inside and bare collar outside, the innermost
      const c = pick.reduce((s, o) => s + 0.5 * o.i + (o.l.con > CONTRAST ? 0 : 2) - (o.g ? 3 : 0), 0) + 300 * Math.min(dev, framed && fdev < 0.03 ? fdev : Infinity) + (framed && fdev < 0.03 ? 0 : 1000);   // four sides with the frame at a consistent distance beat everything else
      if (c < best) { best = c; res = q; q.ok = true; q.dev = dev; q.framed = framed; q.aniso = framed ? (l.g + r.g) / (t.g + b.g) : null; q.gaps = pick.map(o => o.g); if (!okShape && relaxedOk) { q.partialFrame = true; q.ratioDev = dev; } }
    };
    visit(0);
    if (opts.debug) opts.debug.soi = res ? {dev: res.dev, framed: res.framed, aniso: res.aniso, gaps: res.gaps} : null;
    if (res) { res.why = ''; return res; }
    if (!first) return {ok: false, why: 'no lines'};
    first.ok = false; first.why = 'unexpected shape'; return first;
  }

  function fitLine(pts, k, A) {   // least squares depth = a + b·s, dropping outliers
    let fit;
    for (let it = 0; it < 3; it++) {
      let sx = 0, sy = 0, sxx = 0, sxy = 0; for (const [s, d] of pts) { sx += s; sy += d; sxx += s * s; sxy += s * d; }
      const n = pts.length, b = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1), a = (sy - b * sx) / n; fit = [a, b];
      const kept = pts.filter(([s, d]) => Math.abs(a + b * s - d) <= Math.max(1, k * 0.5)); if (kept.length === pts.length || kept.length < 4) break; pts = kept;
    }
    return {a: fit[0], b: fit[1], n: pts.length, A};
  }
  function quad(L, w, h) {
    // each line as a point + direction in image coordinates
    const P = side => { const l = L[side], far = side === 'bottom' || side === 'right';
      const depth = s => far ? l.A - 1 - (l.a + l.b * s) : l.a + l.b * s;
      return side === 'top' || side === 'bottom' ? [[0, depth(0)], [w, depth(w)]] : [[depth(0), 0], [depth(h), h]]; };
    const X = (p, q) => { const [[x1, y1], [x2, y2]] = p, [[x3, y3], [x4, y4]] = q, d = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
      const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / d; return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)]; };
    const T = P('top'), B = P('bottom'), Lf = P('left'), Rt = P('right');
    // +0.5: pixel centres → continuous image coordinates
    const corners = [X(T, Lf), X(T, Rt), X(B, Rt), X(B, Lf)].map(([x, y]) => [x + 0.5, y + 0.5]);
    const wd = Math.hypot(corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]), ht = Math.hypot(corners[3][0] - corners[0][0], corners[3][1] - corners[0][1]);
    return {corners, ratio: wd / ht, lines: L, why: ''};
  }
  // Expected neatline width/height for a sheet block (polyconic, so about Δlon·cos φ / Δlat).
  function blockRatio(b) {
    const lon0 = (b[1] + b[3]) / 2, tl = polyconic(b[2], b[1], lon0), tr = polyconic(b[2], b[3], lon0), bl = polyconic(b[0], b[1], lon0), br = polyconic(b[0], b[3], lon0);
    return (Math.hypot(tr[0] - tl[0], tr[1] - tl[1]) + Math.hypot(br[0] - bl[0], br[1] - bl[1])) / (Math.hypot(bl[0] - tl[0], bl[1] - tl[1]) + Math.hypot(br[0] - tr[0], br[1] - tr[1]));
  }

  /* ---------- the georeference ---------- */
  // bounds [s, w, n, e] in the sheet's own (Indian datum) graticule; corners TL, TR, BR, BL in scan pixels; pins [{px:[x,y], ll:[lat,lon]}] in WGS84.
  function Georef(bounds, corners, pins, opt) {
    opt = opt || {}; const [s, wl, n, e] = bounds, lon0 = (wl + e) / 2, datum = opt.datum === false || opt.datum === 'wgs84' ? null : INDIAN;
    // datum 'wgs84': the sheet's graticule is already WGS84 (2012 Open Series Maps): no shift, WGS84 spheroid
    const proj = (lat, lon) => polyconic(lat, lon, lon0, datum ? datum.ell : opt.datum === 'wgs84' ? ELL.wgs84 : ELL.everest1830);
    const pc = [proj(n, wl), proj(n, e), proj(s, e), proj(s, wl)];
    const H = homography(pc, corners), Hi = hInvert(H);
    const toLocal = (lat, lon) => datum ? molodensky(lat, lon, -1, datum) : [lat, lon];
    const toWgs = (lat, lon) => datum ? molodensky(lat, lon, 1, datum) : [lat, lon];
    // scan pixel → local (Indian datum) lat/lon: invert the polyconic by Newton's method from a bilinear guess
    function pxToLocal(x, y) {
      const [X, Y] = hApply(Hi, x, y); let lat = s + (n - s) * 0.5, lon = lon0;
      for (let it = 0; it < 8; it++) {
        const f = proj(lat, lon), fa = proj(lat + 1e-5, lon), fo = proj(lat, lon + 1e-5);
        const j11 = (fa[0] - f[0]) / 1e-5, j21 = (fa[1] - f[1]) / 1e-5, j12 = (fo[0] - f[0]) / 1e-5, j22 = (fo[1] - f[1]) / 1e-5, det = j11 * j22 - j12 * j21;
        const ex = X - f[0], ey = Y - f[1], dlat = (j22 * ex - j12 * ey) / det, dlon = (-j21 * ex + j11 * ey) / det;
        lat += dlat; lon += dlon; if (Math.abs(dlat) + Math.abs(dlon) < 1e-11) break;
      }
      return [lat, lon];
    }
    const base = {
      toLatLng(x, y) { const [la, lo] = pxToLocal(x, y); return toWgs(la, lo); },
      toPx(lat, lon) { const [la, lo] = toLocal(lat, lon), p = proj(la, lo); return hApply(H, p[0], p[1]); },
    };
    // 1.3.3 audit: a damaged stored pin (missing or non-finite numbers) would turn every position into NaN; such pins are skipped
    pins = (pins || []).filter(p => p && Array.isArray(p.px) && Array.isArray(p.ll) && p.px.length >= 2 && p.ll.length >= 2 && [p.px[0], p.px[1], p.ll[0], p.ll[1]].every(Number.isFinite));
    let T = null, Ti = null;
    if (pins.length) {
      const src = pins.map(p => merc(...base.toLatLng(p.px[0], p.px[1]))), dst = pins.map(p => merc(p.ll[0], p.ll[1]));
      // work relative to the first pin, so the fit is well conditioned
      const o = src[0], rel = a => a.map(([x, y]) => [x - o[0], y - o[1]]), t = fitPins(rel(src), rel(dst));
      T = (x, y) => { const r = aApply(t, x - o[0], y - o[1]); return [r[0] + o[0], r[1] + o[1]]; };
      const ti = aInvert(t); Ti = (x, y) => { const r = aApply(ti, x - o[0], y - o[1]); return [r[0] + o[0], r[1] + o[1]]; };
    }
    return {
      bounds, corners, pins, lon0,
      base,
      toLatLng(x, y) { const ll = base.toLatLng(x, y); if (!T) return ll; const m = T(...merc(ll[0], ll[1])); return unmerc(m[0], m[1]); },
      toPx(lat, lon) { if (!Ti) return base.toPx(lat, lon); const m = Ti(...merc(lat, lon)), ll = unmerc(m[0], m[1]); return base.toPx(ll[0], ll[1]); },
    };
  }

  /* ---------- 2.0.0-beta.2: corner-tick coordinates (Auto-align) ---------- */
  // Reads printed degree/minute figures such as 79° 15', 9° 10', 79°15', 9° 05', 79° 15' 30", 79 15' from OCR text.
  // Returns [{deg, min, sec, value, kind: 'lat'|'lon'|null, hemi}] in reading order.
  function parseDmsTokens(text) {
    const t = String(text || '').replace(/[º˚∘]/g, '°').replace(/[′’‘`´]/g, "'").replace(/[″“”]/g, '"');
    const out = [];
    // degrees with a degree mark (or an OCR "o" between digits), optional minutes, optional seconds; or minutes-only "15'"
    const re = /(\d{1,3})\s*(?:°|(?<=\d)\s*o\s*(?=\d))\s*(?:(\d{1,2})\s*'?)?\s*(?:(\d{1,2}(?:\.\d+)?)\s*")?\s*([NSEW](?![a-z]))?|(\d{1,2})\s*'\s*([NSEW](?![a-z]))?/g;
    let m;
    while ((m = re.exec(t))) {
      let deg, mi, se, hemi;
      if (m[5] != null) { deg = +m[5]; mi = 0; se = 0; hemi = m[6] || null; }
      else { deg = +m[1]; mi = m[2] != null ? +m[2] : 0; se = m[3] != null ? +m[3] : 0; hemi = m[4] || null; }
      if (mi >= 60 || se >= 60) continue;
      const value = m[5] != null ? deg / 60 : deg + mi / 60 + se / 3600;
      let kind = hemi ? (hemi === 'N' || hemi === 'S' ? 'lat' : 'lon') : null;
      if (!kind && m[5] == null) kind = deg >= 58 && deg <= 102 ? 'lon' : deg >= 4 && deg <= 40 ? 'lat' : null;
      if (!kind) continue;   // a lone "15'" without a hemisphere cannot be placed
      out.push({deg: m[5] != null ? 0 : deg, min: m[5] != null ? deg : mi, sec: se, value, kind, hemi, raw: m[0].trim(), index: m.index});
    }
    return out;
  }
  const REGION = {minLat: 4, maxLat: 40, minLon: 58, maxLon: 102};
  // Checks a candidate [s, w, n, e] against India/South Asia and, when given, the sheet's nominal block: it must overlap the
  // nominal block grown by 0.3°, and its spans must be between 0.3× and 1.6× the nominal spans. Garbage OCR never passes.
  function saneBounds(b, nominal) {
    if (!Array.isArray(b) || b.length !== 4 || !b.every(Number.isFinite)) return false;
    const [s, w, n, e] = b;
    if (!(n > s && e > w)) return false;
    if (s < REGION.minLat || n > REGION.maxLat || w < REGION.minLon || e > REGION.maxLon) return false;
    if (n - s > 4.5 || e - w > 6.5) return false;
    if (nominal && nominal.length === 4 && nominal.every(Number.isFinite)) {
      const m = 0.3, ds = nominal[2] - nominal[0], dw = nominal[3] - nominal[1];
      if (n < nominal[0] - m || s > nominal[2] + m || e < nominal[1] - m || w > nominal[3] + m) return false;
      const rs = (n - s) / ds, rw = (e - w) / dw;
      if (!(rs >= 0.3 && rs <= 1.6 && rw >= 0.3 && rw <= 1.6)) return false;
    }
    return true;
  }
  // Corner-tick text → the sheet's true [s, w, n, e].
  // input: {tl, tr, br, bl} OCR text of the collar outside each neatline corner, or one string with all the text.
  // Corner roles: TL = north & west, TR = north & east, BR = south & east, BL = south & west.
  function parseCornerBoundsFromText(input, nominal) {
    const pick = (vals, prefer) => {
      if (!vals.length) return null;
      // most frequent value (to 1'), else the one nearest the nominal edge
      const cnt = new Map(); vals.forEach(v => { const k = Math.round(v * 60); cnt.set(k, (cnt.get(k) || 0) + 1); });
      let best = null;
      for (const [k, c] of cnt) { const v = k / 60; if (!best || c > best.c || (c === best.c && prefer != null && Math.abs(v - prefer) < Math.abs(best.v - prefer))) best = {v, c}; }
      return best.v;
    };
    const got = {n: [], s: [], w: [], e: []}, seen = [];
    if (input && typeof input === 'object') {
      const roles = {tl: ['n', 'w'], tr: ['n', 'e'], br: ['s', 'e'], bl: ['s', 'w']};
      for (const k of Object.keys(roles)) for (const tk of parseDmsTokens(input[k])) {
        seen.push(tk);
        const [latRole, lonRole] = roles[k];
        got[tk.kind === 'lat' ? latRole : lonRole].push(tk.value);
      }
    } else {
      for (const tk of parseDmsTokens(input)) { seen.push(tk); (tk.kind === 'lat' ? got.n : got.w).push(tk.value); if (tk.kind === 'lat') got.s.push(tk.value); else got.e.push(tk.value); }
    }
    const lats = seen.filter(t => t.kind === 'lat').map(t => t.value), lons = seen.filter(t => t.kind === 'lon').map(t => t.value);
    let n, s, w, e;
    if (input && typeof input === 'object') {
      n = pick(got.n, nominal && nominal[2]); s = pick(got.s, nominal && nominal[0]);
      w = pick(got.w, nominal && nominal[1]); e = pick(got.e, nominal && nominal[3]);
    } else {
      if (lats.length < 2 || lons.length < 2) return {ok: false, why: 'fewer than two latitudes or longitudes read', tokens: seen};
      n = Math.max(...lats); s = Math.min(...lats); e = Math.max(...lons); w = Math.min(...lons);
    }
    // a corner strip can miss one edge: fill it from the nominal block only if the other three edges were read
    const missing = [n, s, w, e].filter(v => v == null).length;
    if (missing) return {ok: false, why: 'not every edge (' + ['north', 'south', 'west', 'east'].filter((x, i) => [n, s, w, e][i] == null).join(', ') + ') was read', tokens: seen};
    if (!(n > s)) [n, s] = [s, n];
    if (!(e > w)) [e, w] = [w, e];
    const b = [s, w, n, e].map(v => Math.round(v * 1e6) / 1e6);
    if (!saneBounds(b, nominal)) return {ok: false, why: 'the read coordinates do not fit this sheet', bounds: b, tokens: seen};
    return {ok: true, bounds: b, tokens: seen};
  }
  // True for joined sheets such as "58 O/7 + O/8" (catalogue) or file names with "and".
  const isCombinedNo = no => /\+/.test(String(no || '')) || /\band\b/i.test(String(no || ''));

  // CSS matrix3d that maps a w×h element onto the quadrilateral q (TL, TR, BR, BL), in the parent's pixels.
  function cssQuad(w, h, q) {
    const H = homography([[0, 0], [w, 0], [w, h], [0, h]], q); if (!H) return null;
    // column-major 4×4 for matrix3d
    return 'matrix3d(' + [H[0], H[3], 0, H[6], H[1], H[4], 0, H[7], 0, 0, 1, 0, H[2], H[5], 0, H[8]].map(v => +v.toFixed(10)).join(',') + ')';
  }

  G.RIM_GEOREF = {amsBounds, soiBounds, soiIndex, isSoi, sheetBounds, sheetDatum, molodensky, polyconic, homography, hApply, hInvert, fitPins, aApply, merc, unmerc, detectNeatline, detectSoiNeatline, lineCandidates, blockRatio, parseDmsTokens, parseCornerBoundsFromText, saneBounds, isCombinedNo, Georef, cssQuad, ELL, INDIAN};
})(typeof window !== 'undefined' ? window : globalThis);
