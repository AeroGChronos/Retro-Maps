/* Retro India Maps — coordinates for use in other map apps (MIT).
   WGS84 decimal "lat, lon" with 6 decimals (about 0.1 m) is the default copy format: it pastes straight into Google Maps,
   Apple Maps, Mappls and most other apps. Degrees-minutes-seconds is offered as an option. */
(function (G) {
  'use strict';
  const pad = (n, w) => String(n).padStart(w, '0');
  function dmsPart(v, pos, neg, degW) {
    const hemi = v < 0 ? neg : pos; let a = Math.abs(v);
    let d = Math.floor(a), m = Math.floor((a - d) * 60), s = ((a - d) * 60 - m) * 60;
    s = Math.round(s * 10) / 10;
    if (s >= 59.95) { s = 0; m += 1; }
    if (m >= 60) { m = 0; d += 1; }
    return `${pad(d, degW)}°${pad(m, 2)}'${(s < 10 ? '0' : '') + s.toFixed(1)}"${hemi}`;
  }
  const decimal = (lat, lon, dp = 6) => `${(+lat).toFixed(dp)}, ${(+lon).toFixed(dp)}`;
  const dms = (lat, lon) => `${dmsPart(lat, 'N', 'S', 2)} ${dmsPart(lon, 'E', 'W', 3)}`;
  const format = (lat, lon, fmt) => fmt === 'dms' ? dms(lat, lon) : decimal(lat, lon);

  // Parse a typed pair: decimal ("24.87, 92.58", "24.87N 92.58E", "-24.87 92.58") or DMS
  // ("24°52'12\"N 92°34'48\"E", "24 52 12 N, 92 34 48 E", "24°52.2′N 92°34.8′E"). Returns [lat, lon] or null.
  function parse(s) {
    s = String(s || '').trim().replace(/[′’]/g, "'").replace(/[″“”]/g, '"').replace(/º/g, '°');
    if (!s) return null;
    // DMS: deg [min [sec]] hemi, twice. Hemisphere may also come first.
    const part = `(?:([NSWE])\\s*)?(\\d{1,3}(?:\\.\\d+)?)\\s*°?\\s*(?:(\\d{1,2}(?:\\.\\d+)?)\\s*'?\\s*(?:(\\d{1,2}(?:\\.\\d+)?)\\s*"?)?)?\\s*([NSWE])?`;
    const re = new RegExp('^\\s*' + part + '\\s*[,;/]?\\s*' + part + '\\s*$', 'i');
    const m = re.exec(s);
    if (!m) return null;
    const val = (pre, d, mi, se, post) => {
      const hemi = (pre || post || '').toUpperCase();
      if (pre && post) return null;
      let v = +d + (+mi || 0) / 60 + (+se || 0) / 3600;
      if (mi && +mi >= 60) return null; if (se && +se >= 60) return null;
      if (hemi === 'S' || hemi === 'W') v = -v;
      return {v, hemi};
    };
    // "N24.87 E92.58": the E sits in the first part's trailing slot but belongs to the second part
    let [, p1, d1, i1, s1, q1, p2, d2, i2, s2, q2] = m;
    if (!p2 && q1 && /[EW]/i.test(q1) && !(q2 && /[EW]/i.test(q2))) { p2 = q1; q1 = undefined; }
    const a = val(p1, d1, i1, s1, q1), b = val(p2, d2, i2, s2, q2);
    if (!a || !b) return null;
    let lat, lon;
    const aLon = a.hemi === 'E' || a.hemi === 'W', bLat = b.hemi === 'N' || b.hemi === 'S';
    if (aLon || bLat) { lon = a.v; lat = b.v; } else { lat = a.v; lon = b.v; }
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return [lat, lon];
  }

  // Links that open the spot in other map apps. Android: a geo: URI, so the system offers every installed map app.
  // Desktop: the Google Maps URL (no key needed). Both carry only the coordinates.
  const geoUri = (lat, lon) => `geo:${(+lat).toFixed(6)},${(+lon).toFixed(6)}?q=${(+lat).toFixed(6)},${(+lon).toFixed(6)}`;
  const gmapsUrl = (lat, lon) => `https://www.google.com/maps/search/?api=1&query=${(+lat).toFixed(6)},${(+lon).toFixed(6)}`;

  // Metres per degree
  const mPerDegLat = 110574, mPerDegLon = lat => 111320 * Math.cos(lat * Math.PI / 180);
  function distM(a, b, c, d) { const k = Math.cos((a + c) / 2 * Math.PI / 180); return Math.hypot((c - a) * mPerDegLat, (d - b) * mPerDegLon((a + c) / 2) * (k ? 1 : 1)); }
  const fmtM = m => m == null || !isFinite(m) ? '' : m < 1000 ? Math.round(m) + ' m' : (m / 1000).toFixed(m < 10000 ? 1 : 0) + ' km';

  G.RIM_COORDS = {decimal, dms, format, parse, geoUri, gmapsUrl, distM, fmtM, mPerDegLat, mPerDegLon};
})(typeof window !== 'undefined' ? window : globalThis);
