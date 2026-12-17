// 1.3.2: coordinate formatting/parsing, "open in" links, and KML/KMZ/GPX/CSV export. Run: node test/coords-export.test.mjs
import fs from 'node:fs'; import vm from 'node:vm'; import { execFileSync } from 'node:child_process'; import os from 'node:os'; import path from 'node:path';
import { ok, done } from './_t.mjs';
const ctx = { window: {}, TextEncoder, TextDecoder, Blob, URL, console }; ctx.globalThis = ctx; vm.createContext(ctx);
for (const f of ['www/js/coords.js', 'www/js/export.js']) vm.runInContext(fs.readFileSync(f, 'utf8'), ctx);
const C = ctx.window.RIM_COORDS, X = ctx.window.RIM_EXPORT;
ok('decimal: WGS84 "lat, lon" to 6 dp', C.decimal(24.8652, 92.5563) === '24.865200, 92.556300', C.decimal(24.8652, 92.5563));
const dms = C.dms(24.8652, 92.5563);
ok('DMS format has hemispheres', /N/.test(dms) && /E/.test(dms), dms);
const near = (a, b) => Math.abs(a - b) < 2e-5;
let p = C.parse('24.865200, 92.556300'); ok('parse decimal', p && near(p[0], 24.8652) && near(p[1], 92.5563), JSON.stringify(p));
p = C.parse('N24.87 E92.58'); ok('parse hemisphere-first', p && near(p[0], 24.87) && near(p[1], 92.58), JSON.stringify(p));
p = C.parse(dms); ok('parse its own DMS output', p && near(p[0], 24.8652) && near(p[1], 92.5563), JSON.stringify(p));
p = C.parse(`24°52'08"S 92°34'41"W`); ok('parse DMS south/west', p && p[0] < 0 && p[1] < 0, JSON.stringify(p));
ok('parse rejects nonsense', !C.parse('hello') && !C.parse('123, 456'));
ok('geo: URI for Android', /^geo:24\.8652\d*,92\.5563\d*/.test(C.geoUri(24.8652, 92.5563)), C.geoUri(24.8652, 92.5563));
ok('Google Maps search URL for desktop', C.gmapsUrl(24.8652, 92.5563) === 'https://www.google.com/maps/search/?api=1&query=24.865200,92.556300', C.gmapsUrl(24.8652, 92.5563));
const finds = [{name: 'Old bridge <site>', note: 'stone piers & abutment', lat: 24.87, lon: 92.58, acc: 120, sheet: 'NG 46-14 · Sylhet'}];
const kml = X.findsKml(finds);
ok('finds KML: placemark, coordinates lon,lat, escaped text', /<Placemark>/.test(kml) && /<coordinates>92\.58\d*,24\.87\d*/.test(kml) && /Old bridge &lt;site&gt;/.test(kml) && /&amp;/.test(kml));
const gpx = X.findsGpx(finds), csv = X.findsCsv(finds);
ok('finds GPX waypoint', /<wpt lat="24\.87\d*" lon="92\.58\d*"/.test(gpx));
ok('finds CSV header and row', /lat/i.test(csv.split('\n')[0]) && /24\.87/.test(csv));
// 1.3.3 audit: CSV formula injection and XML-invalid control characters
{ const evil = [{name: '=HYPERLINK("http://x","y")', note: '+cmd|calc', lat: -12.5, lon: 92.58, sheet: '@SUM(A1)', at: '-1'}, {name: 'Plain - name', note: 'a\u0007b', lat: 24, lon: 92}];
  const c2 = X.findsCsv(evil), row = c2.split('\r\n')[1];
  ok('CSV: text cells starting with = + - @ are prefixed with an apostrophe (no formula runs in a spreadsheet)', /^"'=HYPERLINK/.test(row) && row.includes(",'+cmd|calc,") && row.includes(",'@SUM(A1),") && row.endsWith(",'-1"), row);
  ok('CSV: negative coordinates stay numbers, ordinary text unchanged', row.includes(',-12.500000,') && c2.split('\r\n')[2].startsWith('Plain - name,'), c2);
  const k2 = X.findsKml(evil) + X.findsGpx(evil);
  ok('KML/GPX: control characters dropped so the file stays valid XML', !/[\u0000-\u0008]/.test(k2) && /ab/.test(k2)); }
const kmz = await X.findsKmz(finds);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rimx-'));
const buf = Buffer.from(kmz instanceof Uint8Array ? kmz : await kmz.arrayBuffer());
fs.writeFileSync(path.join(dir, 'f.kmz'), buf);
// read the zip ourselves (Info-ZIP's unzip is not on the Windows CI runner), checking names, sizes and CRC-32 of every entry
const zipEntries = b => { let e = b.length - 22; while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--; if (e < 0) throw new Error('no end of central directory');
  const n = b.readUInt16LE(e + 10); let p = b.readUInt32LE(e + 16); const out = [];
  for (let i = 0; i < n; i++) { if (b.readUInt32LE(p) !== 0x02014b50) throw new Error('bad central directory');
    const crc = b.readUInt32LE(p + 16), size = b.readUInt32LE(p + 24), nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), off = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nl), method = b.readUInt16LE(p + 10);
    const lnl = b.readUInt16LE(off + 26), lxl = b.readUInt16LE(off + 28), data = b.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + size);
    let c = 0xffffffff; for (const x of data) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; } c = (c ^ 0xffffffff) >>> 0;
    out.push({name, method, ok: b.readUInt32LE(off) === 0x04034b50 && data.length === size && c === crc, text: data.toString('utf8')});
    p += 46 + nl + xl + cl; }
  return out; };
const ents = zipEntries(buf);
ok('finds KMZ is a valid zip with doc.kml (entries stored, sizes and CRC-32 match)', ents.length === 1 && ents[0].name === 'doc.kml' && ents[0].method === 0 && ents[0].ok && /<Placemark>/.test(ents[0].text), JSON.stringify(ents.map(e => [e.name, e.ok])));
let hasUnzip = true; try { execFileSync('unzip', ['-v'], {stdio: 'ignore'}); } catch (_) { hasUnzip = false; }
if (hasUnzip) ok('finds KMZ passes unzip -t', /No errors/.test(execFileSync('unzip', ['-t', path.join(dir, 'f.kmz')]).toString()));
const go = X.groundOverlayKml({name: 'NG 46-14', image: 'sheet.jpg', quad: [[91.5, 24], [93, 24], [93, 25], [91.5, 25]]});
ok('sheet GroundOverlay uses gx:LatLonQuad, lower-left first', /<GroundOverlay>/.test(go) && /<gx:LatLonQuad>/.test(go) && /91\.5\d*,24\.0+\s+93\.0+\d*,24\.0+\s+93\.0+\d*,25\.0+\s+91\.5\d*,25\.0+/.test(go.replace(/\s+/g, ' ')), go.slice(0, 600));
done();
