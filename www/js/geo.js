/* Retro India Maps — geometry helpers (MIT) */
(function (G) {
  'use strict';
  // Solve the 3x3 projective transform taking 4 src points to 4 dst points.
  function homography(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    const h = solve(A, b); h.push(1); return h; // row-major h0..h8
  }
  function solve(A, b) { // Gaussian elimination with partial pivoting
    const n = b.length, M = A.map((r, i) => r.concat([b[i]]));
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
      [M[c], M[p]] = [M[p], M[c]];
      for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
    }
    return M.map((r, i) => r[n] / r[i]);
  }
  function applyH(h, x, y) { const w = h[6] * x + h[7] * y + h[8]; return [(h[0] * x + h[1] * y + h[2]) / w, (h[3] * x + h[4] * y + h[5]) / w]; }
  function cssMatrix3d(h) { // column-major 4x4
    return 'matrix3d(' + [h[0], h[3], 0, h[6], h[1], h[4], 0, h[7], 0, 0, 1, 0, h[2], h[5], 0, h[8]].map(v => +v.toFixed(12)).join(',') + ')';
  }
  // Default neatline position (fractions of image width/height) per series, measured on sample sheets.
  const DEFAULT_NEAT = {
    'ams':   {tl: [0.041, 0.055], tr: [0.863, 0.051], bl: [0.043, 0.855], br: [0.865, 0.851]},
    'soi-1': {tl: [0.065, 0.082], tr: [0.932, 0.082], bl: [0.063, 0.858], br: [0.931, 0.859]},
    'soi-h': {tl: [0.066, 0.090], tr: [0.920, 0.090], bl: [0.065, 0.780], br: [0.922, 0.778]},
    'soi-q': {tl: [0.067, 0.093], tr: [0.914, 0.092], bl: [0.066, 0.767], br: [0.919, 0.765]},
    'soi-m': {tl: [0.05, 0.08], tr: [0.95, 0.08], bl: [0.05, 0.85], br: [0.95, 0.85]},
    'dsal':  {tl: [0, 0], tr: [1, 0], bl: [0, 1], br: [1, 1]},
  };
  function neatline(sheet) { return sheet.c || DEFAULT_NEAT[sheet.src] || DEFAULT_NEAT.dsal; }
  const contains = (b, lat, lon) => lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3];
  const norm = s => String(s).toUpperCase().replace(/[\]\/]/g, '/').replace(/[^A-Z0-9\/]/g, '');
  // Parse a free-text coordinate pair: "26.71, 88.43", "26.71N 88.43E", "26°42'N 88°26'E"
  function parseCoords(s) {
    s = s.trim();
    const dms = /(\d+)[°\s]+(\d+)['′\s]*(?:(\d+(?:\.\d+)?)["″]?)?\s*([NS])[,\s]+(\d+)[°\s]+(\d+)['′\s]*(?:(\d+(?:\.\d+)?)["″]?)?\s*([EW])/i.exec(s);
    if (dms) {
      let la = +dms[1] + dms[2] / 60 + (dms[3] || 0) / 3600, lo = +dms[5] + dms[6] / 60 + (dms[7] || 0) / 3600;
      if (/s/i.test(dms[4])) la = -la; if (/w/i.test(dms[8])) lo = -lo; return [la, lo];
    }
    const m = /^(-?\d{1,2}(?:\.\d+)?)\s*°?\s*([NS])?[,\s]+(-?\d{1,3}(?:\.\d+)?)\s*°?\s*([EW])?$/i.exec(s);
    if (m) { let la = +m[1], lo = +m[3]; if (m[2] && /s/i.test(m[2])) la = -la; if (m[4] && /w/i.test(m[4])) lo = -lo;
      if (Math.abs(la) <= 90 && Math.abs(lo) <= 180) return [la, lo]; }
    return null;
  }
  G.RIM_GEO = {homography, applyH, cssMatrix3d, neatline, DEFAULT_NEAT, contains, norm, parseCoords};
})(window);
