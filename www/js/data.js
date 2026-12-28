/* Retro India Maps — in-memory directory: sheets, places, lookups (MIT) */
(function (G) {
  'use strict';
  const GEO = G.RIM_GEO;
  const SERIES_ORDER = ['soi-1', 'soi-h', 'soi-q', 'soi-m', 'ams'];
  const GROUPS = [
    {id: 'soi', title: 'Survey of India', sub: 'Colonial and post-independence topographic sheets, scanned by John Brown (Zenodo)'},
    {id: 'ams', title: 'U.S. Army Map Service', sub: 'India and Pakistan 1:250,000, Series U502, 1955 onwards (UT Austin PCL)'},
  ];
  function init(cat, gaz) {
    const D = {cat, sheets: cat.sheets, src: {}, byId: {}, groups: GROUPS, SERIES_ORDER};
    cat.sources.forEach(s => D.src[s.id] = s);
    cat.sheets.forEach(s => D.byId[s.id] = s);
    D.places = gaz.places.map((p, i) => ({i, name: p[0], lat: p[1], lon: p[2], kind: p[3], state: p[4] || '', alts: p[5] || '', note: p[6] || '',
      pop: p[7] || 0, district: p[8] || '', wiki: p[9] || [], cc: p[10] || 'IN'}));
    D.seriesOf = id => D.src[id];
    D.seriesLabel = id => { const s = D.src[id]; return s.short ? 'Survey of India · ' + s.short : 'US Army Map Service'; };
    D.sheetsAt = (lat, lon) => cat.sheets.filter(s => GEO.contains(s.b, lat, lon));
    // places inside a sheet footprint, most useful first (historic sites, then larger towns, then stations)
    const rank = p => (p.kind === 'historic' ? 0 : p.kind === 'town' ? 1 : 2);
    D.placesIn = (b, kinds) => D.places.filter(p => GEO.contains(b, p.lat, p.lon) && (!kinds || kinds.includes(p.kind)))
      .sort((a, c) => rank(a) - rank(c) || c.pop - a.pop || a.name.localeCompare(c.name));
    D.nearby = (lat, lon, n, skipIdx, maxKm) => {
      const out = [];
      for (const p of D.places) {
        if (p.i === skipIdx) continue;
        if (Math.abs(p.lat - lat) > 1 || Math.abs(p.lon - lon) > 1.2) continue;
        const d = GEO.km(lat, lon, p.lat, p.lon); if (d <= (maxKm || 40)) out.push({p, d});
      }
      return out.sort((a, b) => a.d - b.d).slice(0, n);
    };
    D.placeKey = p => p.name + '|' + p.lat.toFixed(3) + '|' + p.lon.toFixed(3);
    D.findPlace = (name, lat, lon) => D.places.find(p => p.name === name && Math.abs(p.lat - lat) < 0.002 && Math.abs(p.lon - lon) < 0.002);
    // ---- sheet grouping
    D.blockOf = s => s.src === 'ams' ? s.no.split('-')[0] : s.no.split(' ')[0];
    D.blockLabel = (s, b) => s.src === 'ams' ? 'Zone ' + b : 'Degree sheet ' + b;
    D.seriesSheets = id => cat.sheets.filter(s => s.src === id);
    D.editions = (src, no) => cat.sheets.filter(s => s.src === src && s.no === no).sort((a, b) => (a.y || 0) - (b.y || 0));
    D.neighbors = (sheet, boundsOf) => {
      const out = { n: null, s: null, w: null, e: null };
      if (!sheet) return out;
      const bOf = x => (typeof boundsOf === 'function' ? boundsOf(x) : null) || x.b;
      const b = bOf(sheet);
      if (!Array.isArray(b) || b.length !== 4) return out;
      const [S, W, N, E] = b, h = Math.max(0.01, N - S), w = Math.max(0.01, E - W);
      const cy = (S + N) / 2, cx = (W + E) / 2, sy = Number(sheet.y) || 0;
      const best = { n: null, s: null, w: null, e: null };
      const consider = (dir, cand, gap, align) => {
        const yDiff = sy && cand.y ? Math.abs(cand.y - sy) : 500;
        const score = gap * 1000 + align * 100 + yDiff * 0.01;
        if (!best[dir] || score < best[dir].score) best[dir] = { sheet: cand, score };
      };
      for (const c of cat.sheets) {
        if (c.id === sheet.id || c.src !== sheet.src || c.no === sheet.no) continue;
        const cb = bOf(c);
        if (!Array.isArray(cb) || cb.length !== 4) continue;
        const [cS, cW, cN, cE] = cb, ch = Math.max(0.01, cN - cS), cw = Math.max(0.01, cE - cW);
        const ccy = (cS + cN) / 2, ccx = (cW + cE) / 2;
        const xOv = Math.min(E, cE) - Math.max(W, cW);
        const yOv = Math.min(N, cN) - Math.max(S, cS);
        // North (up): candidate south edge near current north edge, overlapping horizontally
        if (ccy > cy && xOv > Math.min(w, cw) * 0.2) {
          const gap = Math.abs(cS - N);
          if (gap <= Math.max(h, ch) * 0.6) consider('n', c, gap, Math.abs(ccx - cx) / Math.max(w, cw));
        }
        // South (down): candidate north edge near current south edge, overlapping horizontally
        if (ccy < cy && xOv > Math.min(w, cw) * 0.2) {
          const gap = Math.abs(cN - S);
          if (gap <= Math.max(h, ch) * 0.6) consider('s', c, gap, Math.abs(ccx - cx) / Math.max(w, cw));
        }
        // East (right): candidate west edge near current east edge, overlapping vertically
        if (ccx > cx && yOv > Math.min(h, ch) * 0.2) {
          const gap = Math.abs(cW - E);
          if (gap <= Math.max(w, cw) * 0.6) consider('e', c, gap, Math.abs(ccy - cy) / Math.max(h, ch));
        }
        // West (left): candidate east edge near current west edge, overlapping vertically
        if (ccx < cx && yOv > Math.min(h, ch) * 0.2) {
          const gap = Math.abs(cE - W);
          if (gap <= Math.max(w, cw) * 0.6) consider('w', c, gap, Math.abs(ccy - cy) / Math.max(h, ch));
        }
      }
      for (const k of ['n', 's', 'w', 'e']) out[k] = best[k] ? best[k].sheet : null;
      return out;
    };
    D.numCmp = (a, b) => String(a).localeCompare(String(b), 'en', {numeric: true});
    D.blocks = id => {
      const m = new Map();
      D.seriesSheets(id).forEach(s => { const b = D.blockOf(s); let e = m.get(b); if (!e) m.set(b, e = {block: b, nos: new Set(), n: 0, ys: [], bb: s.b.slice(), sample: s});
        e.nos.add(s.no); e.n++; if (s.y) e.ys.push(s.y); e.bb = [Math.min(e.bb[0], s.b[0]), Math.min(e.bb[1], s.b[1]), Math.max(e.bb[2], s.b[2]), Math.max(e.bb[3], s.b[3])]; });
      return [...m.values()].sort((a, b) => D.numCmp(a.block, b.block));
    };
    D.sheetNumbers = (id, block) => {
      const m = new Map();
      D.seriesSheets(id).filter(s => D.blockOf(s) === block).forEach(s => { let e = m.get(s.no); if (!e) m.set(s.no, e = {no: s.no, name: s.name, eds: [], b: s.b}); e.eds.push(s); });
      m.forEach(e => e.eds.sort((a, b) => (a.y || 0) - (b.y || 0)));
      return [...m.values()].sort((a, b) => D.numCmp(a.no, b.no));
    };
    // ---- places tree (country > state > district)
    D.countries = {IN: 'India', PK: 'Pakistan', BD: 'Bangladesh', NP: 'Nepal', BT: 'Bhutan', LK: 'Sri Lanka', MM: 'Myanmar', AF: 'Afghanistan'};
    D.placesOf = kinds => D.places.filter(p => kinds.includes(p.kind));
    // ---- search
    D.search = q => {
      q = q.trim(); const out = {coords: null, places: [], stations: [], sheets: []}; if (!q) return out;
      const c = GEO.parseCoords(q); if (c) out.coords = c;
      const fq = GEO.fold(q), nq = GEO.norm(q);
      if (/\d/.test(q) && nq.length >= 2) {
        const seen = new Map();
        for (const s of cat.sheets) {
          const k = s.src + '|' + s.no; let e = seen.get(k); if (e) { e.n++; continue; }
          const ns = GEO.norm(s.no), ns2 = GEO.norm(s.no.replace(/^N([A-J]) /, 'N$1')), nsd = GEO.norm(s.no.replace(/-0?/, '-'));
          if (ns === nq || ns.startsWith(nq) || ns2.startsWith(nq) || nsd === nq.replace(/-0/, '-')) seen.set(k, {s, n: 1, why: 'number'});
        }
        out.sheets = [...seen.values()].sort((a, b) => GEO.norm(a.s.no).length - GEO.norm(b.s.no).length).slice(0, 12);
      }
      if (fq.length >= 3 && !c) {   // sheet names ("Darjeeling District", "Kishanganj")
        const seen = new Map(out.sheets.map(e => [e.s.src + '|' + e.s.no, e]));
        for (const s of cat.sheets) { if (out.sheets.length >= 24) break;
          const k = s.src + '|' + s.no; if (seen.has(k)) { seen.get(k).n += 0; continue; }
          if (GEO.fold(s.name).includes(fq)) { const e = {s, n: 1, why: 'name'}; seen.set(k, e); out.sheets.push(e); } }
      }
      if (fq.length >= 2 && !c) {
        const pre = [], mid = [];
        for (const p of D.places) {
          const n = GEO.fold(p.name), al = p.alts;
          const hit = n.startsWith(fq) || (al && al.split('|').some(a => a.startsWith(fq)));
          if (hit) pre.push(p); else if (fq.length >= 3 && (n.includes(fq) || (al && al.includes(fq)))) mid.push(p);
        }
        const rk = p => (p.kind === 'historic' ? 0 : p.kind === 'town' ? 1 : 2);
        const all = pre.sort((a, b) => rk(a) - rk(b) || b.pop - a.pop || a.name.length - b.name.length).concat(mid.sort((a, b) => b.pop - a.pop));
        out.places = all.filter(p => p.kind === 'town').slice(0, 25);
        out.stations = all.filter(p => p.kind !== 'town').slice(0, 25);   // stations + historic railway sites
      }
      return out;
    };
    return D;
  }
  G.RIM_DATA = {init, GROUPS, SERIES_ORDER};
})(typeof window !== 'undefined' ? window : globalThis);
