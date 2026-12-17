/* Retro India Maps — exports: saved finds as KML/KMZ, GPX and CSV; the placed sheet as a KMZ GroundOverlay for Google Earth (MIT).
   Everything is built on the device. Nothing is uploaded. */
(function (G) {
  'use strict';
  // 1.3.3 audit: control characters other than tab/newline are not allowed in XML 1.0 at all (a pasted note could carry one and make
  // the whole KML/GPX unreadable), so they are dropped before escaping.
  const xml = s => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'}[c]));
  const f6 = v => (+v).toFixed(6);

  /* ---------- ZIP (stored, no compression: JPEG and KML gain little, and this keeps it dependency-free) ---------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
  function zip(files) {   // files: [{name, data: Uint8Array}]
    const enc = new TextEncoder(), parts = [], central = []; let offset = 0;
    const dos = new Date(), time = (dos.getHours() << 11) | (dos.getMinutes() << 5) | (dos.getSeconds() >> 1), date = ((dos.getFullYear() - 1980) << 9) | ((dos.getMonth() + 1) << 5) | dos.getDate();
    for (const f of files) {
      const name = enc.encode(f.name), data = f.data, crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30));
      lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(8, 0, true);
      lh.setUint16(10, time, true); lh.setUint16(12, date, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true);
      lh.setUint16(26, name.length, true); lh.setUint16(28, 0, true);
      parts.push(new Uint8Array(lh.buffer), name, data);
      const ch = new DataView(new ArrayBuffer(46));
      ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(10, 0, true);
      ch.setUint16(12, time, true); ch.setUint16(14, date, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true);
      ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(new Uint8Array(ch.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const cdSize = central.reduce((a, p) => a + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, new Uint8Array(end.buffer)], {type: 'application/zip'});
  }

  /* ---------- finds ---------- */
  // find: {id, name, note, lat, lon, acc (metres, optional), sheet (optional label), at (ISO time)}
  function findsKml(finds, title) {
    const pm = f => `  <Placemark>
    <name>${xml(f.name || 'Find')}</name>
    <description>${xml([f.note, `${f6(f.lat)}, ${f6(f.lon)}` + (f.acc ? ` (±${Math.round(f.acc)} m)` : ''), f.sheet ? 'Sheet: ' + f.sheet : ''].filter(Boolean).join('\n'))}</description>
    <Point><coordinates>${f6(f.lon)},${f6(f.lat)},0</coordinates></Point>
  </Placemark>`;
    return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <name>${xml(title || 'Retro India Maps finds')}</name>
${finds.map(pm).join('\n')}
</Document>
</kml>
`;
  }
  function findsGpx(finds, title) {
    const w = f => `  <wpt lat="${f6(f.lat)}" lon="${f6(f.lon)}">
    <name>${xml(f.name || 'Find')}</name>${f.note ? `\n    <desc>${xml(f.note)}</desc>` : ''}${f.at ? `\n    <time>${xml(f.at)}</time>` : ''}
  </wpt>`;
    return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Retro India Maps" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${xml(title || 'Retro India Maps finds')}</name></metadata>
${finds.map(w).join('\n')}
</gpx>
`;
  }
  const csvCell = v => { const s = String(v ?? ''); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  // 1.3.3 audit (CSV/formula injection): a text cell that starts with = + - @ (or tab / CR) is run as a formula by Excel, LibreOffice and
  // Google Sheets, and the desktop app can open the CSV in the default spreadsheet app. Such text gets a leading apostrophe, the usual
  // spreadsheet "this is text" marker. Numbers (latitude, longitude, accuracy) are written as they are, so "-12.5" stays a number.
  const csvText = v => { const s = String(v ?? ''); return /^[=+\-@\t\r]/.test(s) ? "'" + s : s; };
  function findsCsv(finds) {
    const rows = [['name', 'latitude', 'longitude', 'accuracy_m', 'note', 'sheet', 'saved_at']];
    for (const f of finds) rows.push([csvText(f.name || ''), f6(f.lat), f6(f.lon), f.acc ? Math.round(f.acc) : '', csvText(f.note || ''), csvText(f.sheet || ''), csvText(f.at || '')]);
    return rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
  }
  const findsKmz = finds => zip([{name: 'doc.kml', data: new TextEncoder().encode(findsKml(finds))}]);

  /* ---------- the placed sheet as a GroundOverlay ---------- */
  // quad: the image's corners as [lon, lat], in KML order: lower-left, lower-right, upper-right, upper-left (counter-clockwise).
  // gx:LatLonQuad (Google's extension) lets Google Earth place a rotated or skewed sheet exactly where the app placed it.
  function groundOverlayKml(o) {
    const q = o.quad.map(([lon, lat]) => `${f6(lon)},${f6(lat)}`).join(' ');
    return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:gx="http://www.google.com/kml/ext/2.2">
<Document>
  <name>${xml(o.name)}</name>
  <GroundOverlay>
    <name>${xml(o.name)}</name>
    <description>${xml(o.description || '')}</description>
    <Icon><href>${xml(o.image)}</href></Icon>
    <gx:LatLonQuad><coordinates>${q}</coordinates></gx:LatLonQuad>
  </GroundOverlay>
</Document>
</kml>
`;
  }
  async function sheetKmz(o) {
    const img = o.imageData instanceof Uint8Array ? o.imageData : new Uint8Array(await o.imageData.arrayBuffer());
    const image = 'sheet.jpg';
    return zip([{name: 'doc.kml', data: new TextEncoder().encode(groundOverlayKml(Object.assign({}, o, {image})))}, {name: image, data: img}]);
  }

  G.RIM_EXPORT = {zip, crc32, csvText, findsKml, findsKmz, findsGpx, findsCsv, groundOverlayKml, sheetKmz};
})(typeof window !== 'undefined' ? window : globalThis);
