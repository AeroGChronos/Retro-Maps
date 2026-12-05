// displayUrl(): big scans are shrunk, and on Android (failClosed) a scan that cannot be sized is refused, never decoded at full size.
// Run: node test/image.test.mjs
import fs from 'node:fs'; import vm from 'node:vm'; import { ok, done } from './_t.mjs';

const BIGMETA = fs.readFileSync('test/fixtures/bigmeta.jpg');   // 6000x4000, 150 KB ICC profile before the frame header
const SMALL = fs.readFileSync('test/fixtures/bigsheet.jpg');    // 7000x5200, ordinary header

function sandbox(files, { bitmapFails = false } = {}) {
  const calls = { bitmap: [], revoked: [] };
  const blobOf = bytes => ({ size: bytes.length, slice: (a, b) => ({ arrayBuffer: async () => bytes.subarray(a, b).buffer.slice(bytes.byteOffset + a, bytes.byteOffset + Math.min(b ?? bytes.length, bytes.length)) }) });
  const sb = {
    console, Error, Math, Object, Promise, Set, Uint8Array, DataView,
    fetch: async url => { const f = files[url]; if (!f) return { ok: false, status: 404 }; return { ok: true, status: 200, blob: async () => blobOf(f) }; },
    createImageBitmap: async (blob, o) => { if (bitmapFails) throw new Error('decode failed'); calls.bitmap.push(o); return { width: o.resizeWidth, height: o.resizeHeight, close() {} }; },
    document: { createElement: () => ({ getContext: () => ({ drawImage() {} }), toBlob: cb => cb({ size: 1 }) }) },
    URL: { createObjectURL: () => 'blob:shrunk', revokeObjectURL: u => calls.revoked.push(u) },
  };
  sb.window = sb; sb.globalThis = sb;
  vm.runInNewContext(fs.readFileSync('www/js/image.js', 'utf8'), sb, { filename: 'image.js' });
  return { IMG: sb.RIM_IMAGE, calls };
}
const rejects = async p => { try { await p; return null; } catch (e) { return e.message; } };

// sanity: the old 64 KiB window really could not see this file's size; the full header can
{ const { IMG } = sandbox({});
  ok('fixture: 64 KiB of the big-metadata JPEG hides its size', IMG.imageSize(new Uint8Array(BIGMETA.subarray(0, 65536))) === null);
  const z = IMG.imageSize(new Uint8Array(BIGMETA));
  ok('fixture: the whole header gives 6000x4000', z && z.width === 6000 && z.height === 4000, JSON.stringify(z));
  ok('header window is larger than the ICC block', IMG.HEAD_BYTES > 150000); }

// big metadata + failClosed: still sized and shrunk (this used to fall through to the full-size original)
{ const { IMG, calls } = sandbox({ 'local://bigmeta': new Uint8Array(BIGMETA) });
  const u = await IMG.displayUrl('local://bigmeta', { maxEdge: 4096, failClosed: true });
  ok('big-metadata JPEG is shrunk, not passed through', u === 'blob:shrunk' && calls.bitmap.length === 1, u);
  ok('shrunk to the requested long edge', calls.bitmap[0] && Math.max(calls.bitmap[0].resizeWidth, calls.bitmap[0].resizeHeight) === 4096, JSON.stringify(calls.bitmap[0]));
  IMG.release(u); ok('release() revokes the shrunk blob URL', calls.revoked.includes('blob:shrunk')); }

// ordinary big scan
{ const { IMG, calls } = sandbox({ 'local://big': new Uint8Array(SMALL) });
  const u = await IMG.displayUrl('local://big', { maxEdge: 4096, failClosed: true });
  ok('ordinary 7000x5200 scan is shrunk', u === 'blob:shrunk' && calls.bitmap.length === 1); }

// small image passes through untouched
{ const { IMG, calls } = sandbox({ 'local://big': new Uint8Array(SMALL) });
  const u = await IMG.displayUrl('local://big', { maxEdge: 9000, failClosed: true });
  ok('scan under the limit is returned as is', u === 'local://big' && calls.bitmap.length === 0); }

// unreadable size
{ const junk = new Uint8Array(300000).fill(7);
  let { IMG } = sandbox({ 'local://junk': junk });
  const e = await rejects(IMG.displayUrl('local://junk', { maxEdge: 4096, failClosed: true }));
  ok('failClosed: unknown image size is refused', /could not read the image size/.test(e || ''), e);
  ({ IMG } = sandbox({ 'local://junk': junk }));
  ok('web build (not failClosed): unknown size falls back to the original url', await IMG.displayUrl('local://junk', { maxEdge: 4096 }) === 'local://junk'); }

// decode failure
{ const { IMG } = sandbox({ 'local://big': new Uint8Array(SMALL) }, { bitmapFails: true });
  const e = await rejects(IMG.displayUrl('local://big', { maxEdge: 4096, failClosed: true }));
  ok('failClosed: a failed shrink is refused, not shown full size', /could not shrink/.test(e || ''), e);
  const w = sandbox({ 'local://big': new Uint8Array(SMALL) }, { bitmapFails: true });
  ok('web build: a failed shrink falls back to the original url', await w.IMG.displayUrl('local://big', { maxEdge: 4096 }) === 'local://big'); }

// unreadable file
{ const { IMG } = sandbox({});
  const e = await rejects(IMG.displayUrl('local://missing', { maxEdge: 4096, failClosed: true }));
  ok('failClosed: unreadable scan is refused', /could not read the scan/.test(e || ''), e); }
done();
