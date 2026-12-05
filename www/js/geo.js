/* Retro India Maps — small geometry/text helpers (MIT) */
(function (G) {
  'use strict';
  const contains = (b, lat, lon) => lat >= b[0] && lat <= b[2] && lon >= b[1] && lon <= b[3];
  const norm = s => String(s).toUpperCase().replace(/[\]\/]/g, '/').replace(/[^A-Z0-9\/]/g, '');
  const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  // great-circle distance in km
  function km(lat1, lon1, lat2, lon2) {
    const r = Math.PI / 180, dLat = (lat2 - lat1) * r, dLon = (lon2 - lon1) * r;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
    return 12742 * Math.asin(Math.sqrt(a));
  }
  // Parse a free-text coordinate pair: "26.71, 88.43", "26.71N 88.43E", "26°42'N 88°26'E"
  function parseCoords(s) {
    s = String(s).trim();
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
  const fmtLL = (la, lo) => Math.abs(la).toFixed(4) + '°' + (la >= 0 ? 'N' : 'S') + ' ' + Math.abs(lo).toFixed(4) + '°' + (lo >= 0 ? 'E' : 'W');
  G.RIM_GEO = {contains, norm, fold, km, parseCoords, fmtLL};
})(typeof window !== 'undefined' ? window : globalThis);
