/* Retro India Maps — read JPEG/PNG dimensions and downsample huge scans before display (MIT) */
(function (G) {
  'use strict';
  const DEFAULT_MAX = 3072; // ~9 MP; a 15' sheet is still sharp on a phone, and stays under typical WebView memory limits
  const owned = new Set();

  function u8(buf) { return buf instanceof Uint8Array ? buf : new Uint8Array(buf); }
  function be16(b, i) { return (b[i] << 8) | b[i + 1]; }
  function be32(b, i) { return (((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0); }

  function jpegSize(b) {
    if (b.length < 4 || b[0] !== 0xFF || b[1] !== 0xD8) return null;
    let i = 2;
    while (i + 8 < b.length) {
      if (b[i] !== 0xFF) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xD8 || m === 0xD9 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { i += 2; continue; }
      const len = be16(b, i + 2);
      if (len < 2) return null;
      // SOF0–SOF3, SOF5–SOF7, SOF9–SOF11, SOF13–SOF15
      if ((m >= 0xC0 && m <= 0xC3) || (m >= 0xC5 && m <= 0xC7) || (m >= 0xC9 && m <= 0xCB) || (m >= 0xCD && m <= 0xCF)) {
        if (i + 8 >= b.length) return null;
        return {width: be16(b, i + 7), height: be16(b, i + 5), type: 'jpeg'};
      }
      i += 2 + len;
    }
    return null;
  }
  function pngSize(b) {
    if (b.length < 24) return null;
    if (!(b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47)) return null;
    return {width: be32(b, 16), height: be32(b, 20), type: 'png'};
  }
  function imageSize(buf) { const b = u8(buf); return jpegSize(b) || pngSize(b); }

  function scaleToMax(w, h, maxEdge) {
    const m = Math.max(w, h);
    if (!w || !h || m <= maxEdge) return {width: w, height: h, scale: 1};
    const scale = maxEdge / m;
    return {width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)), scale};
  }

  function release(url) {
    if (url && owned.has(url)) { try { URL.revokeObjectURL(url); } catch (e) {} owned.delete(url); }
  }

  async function displayUrl(url, opts) {
    const maxEdge = (opts && opts.maxEdge) || DEFAULT_MAX;
    if (!url) return url;
    try {
      const resp = await fetch(url);
      if (!resp.ok) return url;
      const blob = await resp.blob();
      const head = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
      const sz = imageSize(head);
      const w = sz && sz.width, h = sz && sz.height;
      if (!w || !h || Math.max(w, h) <= maxEdge) return url;
      const t = scaleToMax(w, h, maxEdge);
      // Resize during decode so the full bitmap never sits in memory at native size.
      const bmp = await createImageBitmap(blob, {resizeWidth: t.width, resizeHeight: t.height, resizeQuality: 'high'});
      const c = document.createElement('canvas');
      c.width = bmp.width; c.height = bmp.height;
      c.getContext('2d').drawImage(bmp, 0, 0);
      bmp.close();
      const out = await new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('toBlob failed')), 'image/jpeg', 0.85));
      const u = URL.createObjectURL(out);
      owned.add(u);
      return u;
    } catch (e) {
      return url;
    }
  }

  G.RIM_IMAGE = {imageSize, jpegSize, pngSize, scaleToMax, displayUrl, release, DEFAULT_MAX};
})(typeof window !== 'undefined' ? window : globalThis);
