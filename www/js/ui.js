/* Retro India Maps — adapts the layout to the window and to the way it is used (MIT).
   - mouse / trackpad (fine pointer that can hover): denser lists, tooltips, right-click menus, keyboard shortcuts
   - touch / pen: 44 px targets, gestures; switches live, per input event (Pointer Events), so a touchscreen laptop works both ways
   - wide windows: three panes (list | map or details | Wikipedia) with draggable dividers; narrow windows keep the phone layout */
(function (G) {
  'use strict';
  const doc = G.document, body = doc.body, $ = s => doc.querySelector(s);
  const LS = {get: (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }};
  const RIM = () => G.RIM || null;

  /* ---------- input kind ---------- */
  const mqFine = G.matchMedia('(pointer: fine) and (hover: hover)'), mqWide = G.matchMedia('(min-width: 1100px)');
  const setInput = kind => { if (body.dataset.input !== kind) body.dataset.input = kind; };
  setInput(mqFine.matches ? 'mouse' : 'touch');
  const onMq = (mq, fn) => (mq.addEventListener ? mq.addEventListener('change', fn) : mq.addListener(fn));
  onMq(mqFine, () => setInput(mqFine.matches ? 'mouse' : 'touch'));
  // the last pointer used wins: a touch on a touchscreen laptop gives touch targets until the mouse moves again
  doc.addEventListener('pointerdown', e => setInput(e.pointerType === 'mouse' ? 'mouse' : e.pointerType === 'pen' ? 'pen' : 'touch'), true);
  doc.addEventListener('pointermove', e => { if (e.pointerType === 'mouse' && body.dataset.input !== 'mouse' && (Math.abs(e.movementX) + Math.abs(e.movementY)) > 2) setInput('mouse'); }, true);

  /* ---------- wide layout ---------- */
  const W = {side: LS.get('rim.paneL', 380), wiki: LS.get('rim.paneR', 380)};
  const applyW = () => { const vw = G.innerWidth; W.side = Math.max(260, Math.min(W.side, vw * 0.45)); W.wiki = Math.max(260, Math.min(W.wiki, vw * 0.4));
    body.style.setProperty('--sideW', W.side + 'px'); body.style.setProperty('--wikiW', W.wiki + 'px'); };
  const setWide = () => { const on = mqWide.matches; applyW(); if (body.classList.contains('wide') === on) return; body.classList.toggle('wide', on); const r = RIM(); if (r) (r.layoutChanged || r.route)(); };
  body.classList.toggle('wide', mqWide.matches); applyW();
  onMq(mqWide, setWide);
  G.addEventListener('resize', applyW);
  let rz = 0; const nudge = () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => G.dispatchEvent(new Event('resize'))); };
  function splitter(el, key, sign) {
    if (!el) return;
    el.addEventListener('pointerdown', e => {
      e.preventDefault(); el.setPointerCapture(e.pointerId); el.classList.add('drag');
      const x0 = e.clientX, w0 = W[key];
      const mv = ev => { W[key] = w0 + sign * (ev.clientX - x0); applyW(); nudge(); };
      const up = () => { el.classList.remove('drag'); el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); LS.set(key === 'side' ? 'rim.paneL' : 'rim.paneR', Math.round(W[key])); nudge(); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    });
    el.addEventListener('keydown', e => { const d = e.key === 'ArrowLeft' ? -24 : e.key === 'ArrowRight' ? 24 : 0; if (!d) return; e.preventDefault(); W[key] += sign * d; applyW(); LS.set(key === 'side' ? 'rim.paneL' : 'rim.paneR', Math.round(W[key])); nudge(); });
    el.addEventListener('dblclick', () => { W[key] = 380; applyW(); LS.set(key === 'side' ? 'rim.paneL' : 'rim.paneR', 380); nudge(); });
  }
  splitter($('#splitL'), 'side', 1); splitter($('#splitR'), 'wiki', -1);

  /* ---------- right-click menu ---------- */
  const ctx = $('#ctx');
  const hideCtx = () => { if (!ctx.classList.contains('hidden')) { ctx.classList.add('hidden'); ctx.innerHTML = ''; return true; } return false; };
  function menuFor(el) {
    const r = RIM(); if (!r) return null; const href = el.dataset.href || '', items = [['Open', () => r.go(href)]];
    const m = /^#\/(sheet|view|overlay)\/(.+)$/.exec(href), p = /^#\/place\/(\d+)$/.exec(href);
    if (m) { const id = decodeURIComponent(m[2]), s = r.D.byId[id];
      if (s) { items.push(['View map', () => r.go('#/view/' + encodeURIComponent(id))]); if (r.canOverlay(s)) items.push(['On satellite', () => r.go('#/overlay/' + encodeURIComponent(id))]);
        items.push([r.ST.isDownloaded(id) ? 'Delete saved copy…' : 'Save offline', () => r.toggleSave(s)]); items.push(['Copy sheet number', () => copy(s.no)]); } }
    else if (p) { const q = r.D.places[+p[1]]; if (q) { items.push(['Copy coordinates', () => copy(q.lat.toFixed(5) + ', ' + q.lon.toFixed(5))]); items.push(['Copy name', () => copy(q.name)]); } }
    return items;
  }
  const copy = t => { const r = RIM(); (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => r && r.toast('Copied ' + t), () => r && r.toast(t)); };
  doc.addEventListener('contextmenu', e => {
    if (e.defaultPrevented || (e.target.closest && e.target.closest('#vMap'))) return;
    const el = e.target.closest && e.target.closest('[data-href]'); if (!el || e.target.closest('input,textarea')) { hideCtx(); return; }
    const items = menuFor(el); if (!items) return; e.preventDefault();
    ctx.innerHTML = items.map((it, i) => `<button role="menuitem" data-i="${i}">${it[0].replace(/[&<>]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[c]))}</button>`).join('');
    ctx._items = items; ctx.classList.remove('hidden');
    const w = ctx.offsetWidth, h = ctx.offsetHeight; ctx.style.left = Math.min(e.clientX, G.innerWidth - w - 4) + 'px'; ctx.style.top = Math.min(e.clientY, G.innerHeight - h - 4) + 'px';
    const b = ctx.querySelector('button'); if (b) b.focus();
  });
  ctx.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (!b) return; const it = ctx._items[+b.dataset.i]; hideCtx(); if (it) it[1](); });
  ctx.addEventListener('keydown', e => { if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return; e.preventDefault(); const bs = [...ctx.querySelectorAll('button')], i = bs.indexOf(doc.activeElement); bs[(i + (e.key === 'ArrowDown' ? 1 : bs.length - 1)) % bs.length].focus(); });
  doc.addEventListener('pointerdown', e => { if (!ctx.contains(e.target)) hideCtx(); });
  G.addEventListener('blur', hideCtx);

  /* ---------- keyboard ---------- */
  const typing = el => el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable);
  const viewerOpen = () => !$('#viewer').classList.contains('hidden');
  const rowsIn = () => { const pane = viewerOpen() ? null : (doc.activeElement && doc.activeElement.closest && doc.activeElement.closest('#side,#screen,#wikiPane')) || (body.dataset.pane === 'side' ? $('#side') : $('#screen'));
    return pane ? [...pane.querySelectorAll('.row[data-href], .shr[data-href], .row[data-place-idx]')].filter(r => r.offsetParent) : []; };
  const menuOpen = () => { const c = $('#ctx'); if (c && !c.classList.contains('hidden')) return true; return !!doc.querySelector('.ovmenu:not(.hidden)'); };
  const inArrowWidget = el => !!(el && el.closest && el.closest('.split,[role="separator"],[role="slider"],[role="menu"],#ctx,.ovmenu'));
  const inTabTrap = el => !!(el && el.closest && el.closest('#side,#wikiPane,#top,#tabs,.split,.panel:not(.hidden),.ovmenu:not(.hidden),#helpPanel:not(.hidden),#ctx:not(.hidden),[role="dialog"],[role="menu"]'));

  let ctrlAlone = false;
  const setCtrlHint = on => { const vm = $('#vMap'); if (vm) vm.classList.toggle('ctrl-select', !!on); };

  doc.addEventListener('keydown', e => {
    const t = e.target, r = RIM();
    if (e.key === 'Control' && !e.repeat) {
      if (viewerOpen() && !typing(t)) { ctrlAlone = true; setCtrlHint(true); }
      return;
    }
    if (e.ctrlKey || e.metaKey) {
      ctrlAlone = false; setCtrlHint(false);
      // Preserve Ctrl+F / Ctrl+K for app search, and leave all other Ctrl shortcuts (Ctrl+C/V/A/X/Z/R) untouched.
      if (!e.altKey && (e.key === 'f' || e.key === 'F' || e.key === 'k' || e.key === 'K')) {
        e.preventDefault(); const q = $('#q'); q.focus(); q.select();
      }
      return;
    }
    if (e.altKey) return;

    if (e.key === 'Escape') {
      const hp = $('#helpPanel');
      if (hp && !hp.classList.contains('hidden')) { hp.classList.add('hidden'); return; }
      if (hideCtx()) return;
      if (typing(t)) { t.blur(); return; }
      const ins = r && r.inspect && r.inspect();
      if (ins && ins.isActive && ins.isActive()) { ins.close(); return; }
      const meas = r && r.measure && r.measure();
      if (meas && meas.isActive && meas.isActive()) { meas.close(); return; }
      const ov = r && r.overlay();
      if (ov && ov.cancel && ov.cancel()) return;
      if (ov && ov.tools && ov.tools.closeTransient && ov.tools.closeTransient()) return;
      if (viewerOpen()) { e.preventDefault(); $('#vBack').click(); return; }
      if (!['maps', 'places', 'stations', 'saved', 'about', 'search'].includes(body.dataset.route)) {
        e.preventDefault(); history.length > 1 ? history.back() : r && r.go('#/maps');
      }
      return;
    }
    if (e.defaultPrevented || typing(t) || !r) return;

    if (e.key === '/') { e.preventDefault(); const q = $('#q'); q.focus(); q.select(); return; }

    const open = viewerOpen();
    const map = open ? r.map() : null;
    const ov = r.overlay();

    // Tab opens/closes the sheet/edition menu in the satellite viewer when focus is on the viewer (not Shift+Tab or inside a panel/menu/sidebar)
    if (e.key === 'Tab' && !e.shiftKey && open && ov && ov.toggleSheetMenu && !inTabTrap(t)) {
      e.preventDefault(); ov.toggleSheetMenu(); return;
    }

    // ? toggles keyboard shortcuts help
    if (e.key === '?' && open && r.toggleHelp) {
      e.preventDefault(); r.toggleHelp(); return;
    }

    if (map) {
      // Zoom: + / - (top row and numpad)
      if (e.key === '+' || e.key === '=' || e.code === 'NumpadAdd') { e.preventDefault(); map.zoomIn(); return; }
      if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') { e.preventDefault(); map.zoomOut(); return; }

      // Home: fit whole sheet in view
      if (e.key === 'Home' && r.fitSheet) { e.preventDefault(); r.fitSheet(); return; }

      // Neighboring sheets: 8 (up/N), 2 (down/S), 4 (left/W), 6 (right/E) — top row and numpad
      const dirKey =
        (e.key === '8' || e.code === 'Numpad8') ? 'n' :
        (e.key === '2' || e.code === 'Numpad2') ? 's' :
        (e.key === '4' || e.code === 'Numpad4') ? 'w' :
        (e.key === '6' || e.code === 'Numpad6') ? 'e' : null;
      if (dirKey && r.switchNeighbor) { e.preventDefault(); r.switchNeighbor(dirKey); return; }

      // Pan within sheet: Arrow keys (unless in a menu/slider/splitter) and WASD
      const step = 100;
      const allowArrows = !menuOpen() && !inArrowWidget(t);
      if ((allowArrows && e.key === 'ArrowUp') || e.key === 'w' || e.key === 'W') { e.preventDefault(); map.panBy([0, -step]); return; }
      if ((allowArrows && e.key === 'ArrowDown') || e.key === 's' || e.key === 'S') { e.preventDefault(); map.panBy([0, step]); return; }
      if ((allowArrows && e.key === 'ArrowLeft') || e.key === 'a' || e.key === 'A') { e.preventDefault(); map.panBy([-step, 0]); return; }
      if ((allowArrows && e.key === 'ArrowRight') || e.key === 'd' || e.key === 'D') { e.preventDefault(); map.panBy([step, 0]); return; }

      // M: distance calculator pencil tool
      if (e.key === 'm' || e.key === 'M') {
        const meas = r.measure && r.measure();
        if (meas) { e.preventDefault(); meas.toggle(); }
        return;
      }

      // Overlay-specific shortcuts: C (focus), B (base map), P (drop pin at crosshair), F (flicker), [ / ] (opacity)
      if (ov && ov.tools) {
        if (e.key === 'c' || e.key === 'C') { e.preventDefault(); ov.tools.cycleFocus(); return; }
        if (e.key === 'b' || e.key === 'B') { e.preventDefault(); ov.tools.toggleBase(); return; }
        if (e.key === 'p' || e.key === 'P') { e.preventDefault(); ov.tools.dropPinAtCrosshair(); return; }
        if (e.key === 'f' || e.key === 'F') { e.preventDefault(); ov.tools.flicker(); return; }
      }
      if (ov && e.key === '[') { ov.opacity(-0.1); return; }
      if (ov && e.key === ']') { ov.opacity(0.1); return; }
    }

    if (e.key === 'o' || e.key === 'O') {
      if (ov) { ov.toggle(); return; }
      const s = r.current() || (/^#\/sheet\/(.+)$/.exec(location.hash) && r.D.byId[decodeURIComponent(location.hash.slice(8))]);
      if (s && r.canOverlay(s)) r.go('#/overlay/' + encodeURIComponent(s.id)); return;
    }
    if ((e.key === 'v' || e.key === 'V') && /^#\/sheet\//.test(location.hash)) { r.go('#/view/' + location.hash.slice(8)); return; }
    if (open) return;

    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const rows = rowsIn(); if (!rows.length) return; e.preventDefault();
      const i = rows.indexOf(doc.activeElement), n = e.key === 'ArrowDown' ? (i < 0 ? 0 : Math.min(rows.length - 1, i + 1)) : (i < 0 ? 0 : Math.max(0, i - 1));
      rows[n].focus(); rows[n].scrollIntoView({block: 'nearest'}); return;
    }
    if (e.key === 'Enter' && t && t.matches && t.matches('[data-href]')) { e.preventDefault(); t.click(); }
  });

  doc.addEventListener('keyup', e => {
    if (e.key === 'Control') {
      setCtrlHint(false);
      if (ctrlAlone && viewerOpen() && !typing(doc.activeElement)) {
        ctrlAlone = false;
        const r = RIM(), ins = r && r.inspect && r.inspect();
        if (ins) { if (ins.isActive && ins.isActive()) ins.close(); else ins.open(); }
      } else {
        ctrlAlone = false;
      }
    }
  });
  doc.addEventListener('mousedown', () => { ctrlAlone = false; }, true);
  G.addEventListener('blur', () => { ctrlAlone = false; setCtrlHint(false); });

  // the search box: ↓ moves into the results
  $('#q').addEventListener('keydown', e => { if (e.key === 'ArrowDown') { const rows = rowsIn(); if (rows.length) { e.preventDefault(); rows[0].focus(); } } });

  G.RIM_UI = {setInput, isWide: () => body.classList.contains('wide')};
})(window);
