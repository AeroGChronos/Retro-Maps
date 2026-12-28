// Theme system (2.0.0-beta Section 11): Frutiger Aero Bright default, legacy "default" migration,
// switching, persistence, Material You Monet injection & Frutiger Aero fallback, no stray old-palette chrome.
// Run: node test/theme.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { ok, done } from './_t.mjs';
const eq = (m, a, b) => ok(m, a === b, a === b ? '' : a + ' !== ' + b);
const THEME_IDS = ['aero-bright', 'aero-dark', 'hc-bright', 'hc-dark', 'material-you'];
const DESKTOP_IDS = ['aero-bright', 'aero-dark', 'hc-bright', 'hc-dark', 'system'];

function makeEnv(opts = {}) {
  const store = new Map(Object.entries(opts.storage || {}));
  const props = new Map();
  let metaColor = '#0b6fb8';
  const root = {
    dataset: {},
    style: {
      setProperty(k, v) { props.set(k, v); },
      removeProperty(k) { props.delete(k); },
      getPropertyValue(k) { return props.get(k) || ''; },
    },
  };
  const ctx = {
    localStorage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
    },
    document: {
      documentElement: root,
      querySelector: sel => sel === 'meta[name="theme-color"]'
        ? { setAttribute: (k, v) => { if (k === 'content') metaColor = v; }, getAttribute: () => metaColor }
        : null,
    },
    matchMedia: q => ({
      matches: !!opts.prefersDark && q.includes('dark'),
      addEventListener() {},
    }),
    console,
    navigator: { userAgent: opts.android ? 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36' : 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36' },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('www/js/theme.js', 'utf8'), ctx);
  return { T: ctx.RIM_THEME, root, props, store, getMeta: () => metaColor };
}

// 1. Exactly the 5 themes; the old "default" is gone
{
  const { T } = makeEnv({ android: true });
  const ids = T.THEMES.map(t => t.id);
  eq('Android exposes the 5 themes incl. Material You (old default removed)', ids.join(','), THEME_IDS.join(','));
  const dt = makeEnv().T;
  eq('desktop exposes the 5 themes with System instead of Material You', dt.THEMES.map(t => t.id).join(','), DESKTOP_IDS.join(','));
  ok('desktop picker labels System, not Material You', dt.THEMES.some(t => t.label === 'System') && !dt.THEMES.some(t => /Material You/.test(t.label)));
  eq('default theme is Frutiger Aero Bright', T.DEFAULT_THEME, 'aero-bright');
  ok('isValid accepts known themes and rejects removed/unknown', T.isValid('aero-dark') && !T.isValid('default') && !T.isValid('neon-pink') && !T.isValid(null));
  ok('theme.js loads in <head> and applies the theme itself', T.get() === 'aero-bright');
}

// 2. First launch / unset preference -> Frutiger Aero Bright; switching and persistence
{
  const { T, root, store, getMeta } = makeEnv();
  eq('unset preference defaults to aero-bright', T.init(), 'aero-bright');
  eq('root dataset.theme set to aero-bright', root.dataset.theme, 'aero-bright');
  eq('meta theme-color is aero blue', getMeta(), '#0b6fb8');

  await T.apply('aero-dark');
  eq('switch to aero-dark sets dataset.theme', root.dataset.theme, 'aero-dark');
  eq('aero-dark sets dark colorScheme', root.dataset.colorScheme, 'dark');
  eq('persists aero-dark in localStorage', store.get('rim.theme'), 'aero-dark');
  eq('updates meta theme-color', getMeta(), '#0a2238');

  await T.apply('hc-bright');
  eq('switch to hc-bright sets light colorScheme', root.dataset.colorScheme, 'light');
  eq('persists hc-bright in localStorage', store.get('rim.theme'), 'hc-bright');

  await T.apply('unknown-theme');
  eq('invalid theme falls back to aero-bright', root.dataset.theme, 'aero-bright');
  await T.apply('default');
  eq('requesting removed "default" gives aero-bright', root.dataset.theme, 'aero-bright');
  eq('removed "default" is never persisted', store.get('rim.theme'), 'aero-bright');
}

// 3. Restores persisted theme on init; migrates legacy "default" saved by the Phase 1 test APK
{
  const { T, root } = makeEnv({ storage: { 'rim.theme': 'aero-dark' } });
  eq('init restores aero-dark from storage', T.init(), 'aero-dark');
  eq('root dataset.theme restored', root.dataset.theme, 'aero-dark');
}
{
  const { T, root, store } = makeEnv({ storage: { 'rim.theme': 'default' } });
  eq('saved legacy "default" migrates to aero-bright', T.getSaved(), 'aero-bright');
  eq('migrated value rewritten in localStorage', store.get('rim.theme'), 'aero-bright');
  eq('root dataset.theme is aero-bright after migration', root.dataset.theme, 'aero-bright');
}
{
  const { T, store } = makeEnv({ storage: { 'rim.theme': 'hc-dark' } });
  T.getSaved();
  eq('other saved themes are left untouched', store.get('rim.theme'), 'hc-dark');
}
{
  const { T } = makeEnv({ storage: { 'rim.theme': 'garbage' } });
  eq('unknown saved value falls back to aero-bright', T.getSaved(), 'aero-bright');
}

// 4. Material You Android 12+ Monet token injection & cleanup
{
  const { T, root, props } = makeEnv({ android: true });
  const fakePlugin = {
    async getColors() {
      return {
        supported: true,
        isDark: true,
        tokens: {
          neutral1_900: '#121316',
          neutral1_800: '#1f2126',
          neutral1_50: '#f5f6fa',
          accent1_700: '#354b8c',
          accent1_300: '#a8c7fa',
          accent2_300: '#9ad6a8',
          accent3_300: '#f2b8b5',
          neutral2_700: '#44474e',
          neutral2_300: '#c4c6d0',
          accent1_100: '#d3e3fd',
        },
      };
    },
  };
  const res = await T.apply('material-you', { plugin: fakePlugin });
  ok('Material You reports Monet supported & applied', res.monet.supported && res.monet.applied && res.monet.isDark);
  eq('Monet keeps data-theme material-you', root.dataset.theme, 'material-you');
  eq('Monet injects --paper from neutral1_900', props.get('--paper'), '#121316');
  eq('Monet injects --brass from accent1_300', props.get('--brass'), '#a8c7fa');
  eq('Monet injects chrome --bar-bg from neutral1_800', props.get('--bar-bg'), '#1f2126');
  eq('Monet sets dark colorScheme', root.dataset.colorScheme, 'dark');

  // Switching away clears inline Monet properties
  await T.apply('aero-bright');
  eq('switching away clears inline --paper', props.has('--paper'), false);
  eq('switching away clears inline --bar-bg', props.has('--bar-bg'), false);
}

// 5. Material You fallback on Android < 12 / desktop -> Frutiger Aero Bright/Dark by system setting
{
  const { T, root, props, store, getMeta } = makeEnv({ prefersDark: true, android: true });
  const unsupportedPlugin = { async getColors() { return { supported: false, isDark: true }; } };
  const res = await T.apply('material-you', { plugin: unsupportedPlugin });
  ok('Material You fallback reports supported=false cleanly', !res.monet.supported && !res.monet.applied);
  eq('choice stays material-you', res.theme, 'material-you');
  eq('material-you persisted as the choice', store.get('rim.theme'), 'material-you');
  eq('fallback renders Frutiger Aero Dark on a dark system', root.dataset.theme, 'aero-dark');
  eq('Material You fallback uses prefers-color-scheme dark', root.dataset.colorScheme, 'dark');
  eq('fallback meta theme-color is aero dark', getMeta(), '#0a2238');
  eq('no inline Monet vars injected on fallback', props.size, 0);
}
{
  const { T, root, getMeta } = makeEnv({ prefersDark: false, android: true });
  await T.apply('material-you'); // no plugin at all (Android < 12)
  eq('fallback renders Frutiger Aero Bright on a light system', root.dataset.theme, 'aero-bright');
  eq('fallback meta theme-color is aero bright', getMeta(), '#0b6fb8');
}
{
  const { T, root } = makeEnv({ prefersDark: true, android: true });
  const failing = { async getColors() { throw new Error('boom'); } };
  await T.apply('material-you', { plugin: failing });
  eq('plugin error falls back to Frutiger Aero Dark', root.dataset.theme, 'aero-dark');
}

// 6. Static checks: index.html first paint, CSS palettes, no stray old-palette chrome, Android plugin
{
  const css = fs.readFileSync('www/css/app.css', 'utf8');
  for (const id of THEME_IDS.concat(['system'])) ok('app.css defines [data-theme=' + id + ']', css.includes('[data-theme="' + id + '"]'));
  ok('app.css has no [data-theme="default"] rule', !css.includes('[data-theme="default"]'));
  const cssNoSystem = css.replace(/@media \(prefers-color-scheme: dark\)\{\s*:root\[data-theme="system"\]\{[\s\S]*?\}\s*\}/, '');
  ok('app.css no longer follows the system dark mode for an old default palette (only the desktop System theme does)', !/prefers-color-scheme:\s*dark/.test(cssNoSystem) && cssNoSystem.length < css.length);
  ok('app.css System theme uses the OS accent color where supported', /@supports \(color: AccentColor\)\{\s*:root\[data-theme="system"\]/.test(css));

  const html = fs.readFileSync('www/index.html', 'utf8');
  ok('index.html starts with data-theme="aero-bright"', /<html[^>]*\sdata-theme="aero-bright"/.test(html));
  ok('index.html meta theme-color is aero blue', html.includes('<meta name="theme-color" content="#0b6fb8">'));
  const head = html.slice(0, html.indexOf('</head>'));
  ok('theme.js is loaded in <head> (before first paint)', head.includes('<script src="js/theme.js"><\/script>') && html.split('js/theme.js').length === 2);

  // Old parchment/sepia palette colors (1.3.x and the Phase 1 "brightened default") must not appear anywhere in app chrome.
  const OLD = ['#f3e7c9', '#e9d8ae', '#fbf4e0', '#e8dcbc', '#d3bf90', '#5b3a1e', '#4a2f17', '#3b2a1a', '#2b2015', '#33251a',
    '#faf2df', '#f0e2c2', '#fffcf5', '#d8c49a', '#6b4626', '#744d2b', '#5c3b1e', '#684323', '#825831', '#efe0bf', '#fff9ec',
    '#2d2217', '#3d2f20', '#35281c', '#33271a', '#241b12', '#eadcbc', '#f7efdc', '#5b4b3a', '#6e4a28', '#d9c79c'];
  const files = ['www/css/app.css', 'www/index.html', ...fs.readdirSync('www/js').filter(f => f.endsWith('.js')).map(f => 'www/js/' + f)];
  const hits = [];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8').toLowerCase();
    for (const c of OLD) if (src.includes(c)) hits.push(f + ': ' + c);
  }
  ok('no old brown/sepia palette colors left in www CSS, HTML or JS', hits.length === 0, hits.join('; '));

  // Search bar and primary chrome take their colors from theme tokens.
  const rule = sel => {
    const re = new RegExp('(?:^|\\n)\\s*' + sel.replace(/[.*+?^\${}()|[\]\\#]/g, '\\$&') + '\\{([^}]*)\\}');
    const m = re.exec(css);
    return m ? m[1] : '';
  };
  ok('#q (search bar) background uses var(--input-bg)', /background:var\(--input-bg\)/.test(rule('#q')));
  ok('.filter background uses var(--input-bg)', /background:var\(--input-bg\)/.test(rule('.filter')));
  for (const [sel, v] of [['#toast', '--toast-bg'], ['.ovbar', '--bar-bg'], ['.ovbar.tools', '--bar-bg'], ['.coordbox', '--card-bg'],
    ['#viewer', '--viewer-bg'], ['#vMap', '--viewer-bg'], ['.leaflet-container', '--map-bg'], ['#loc', '--map-bg'], ['.vHead', '--top-bg']]) {
    ok(sel + ' background uses var(' + v + ')', rule(sel).includes('background:var(' + v + ')'), rule(sel));
  }
  for (const id of THEME_IDS.concat(['system'])) {
    const block = new RegExp(':root\\[data-theme="' + id + '"\\]\\{([^}]*)\\}').exec(css);
    ok(id + ' defines --input-bg and chrome tokens', !!block && ['--input-bg', '--map-bg', '--viewer-bg', '--toast-bg', '--bar-bg'].every(v => block[1].includes(v + ':')));
  }

  const mainAct = fs.readFileSync('android/app/src/main/java/com/aerogenin/retroindiamaps/MainActivity.java', 'utf8');
  ok('MainActivity registers MaterialYouPlugin', mainAct.includes('registerPlugin(MaterialYouPlugin.class)'));
  const pluginJava = fs.readFileSync('android/app/src/main/java/com/aerogenin/retroindiamaps/MaterialYouPlugin.java', 'utf8');
  ok('MaterialYouPlugin checks Build.VERSION_CODES.S and reads system_accent1', pluginJava.includes('Build.VERSION_CODES.S') && pluginJava.includes('system_accent1_500'));
}

// Regression guard: every var(--x) used in www/ must be a defined custom property (the search dropdown used
// undefined --card/--muted/--accent/--top-h, leaving it transparent and overlapping the search bar).
{
  const files = [];
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const q = d + '/' + f.name; if (f.isDirectory()) { if (!/^(vendor|lib)$/.test(f.name)) walk(q); } else if (/\.(css|html|js)$/.test(f.name)) files.push(q); } };
  walk('www');
  const texts = files.map(f => [f, fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')]);
  const defs = new Set();
  for (const [, t] of texts) {
    for (const m of t.matchAll(/(--[\w-]+)\s*:/g)) defs.add(m[1]);
    for (const m of t.matchAll(/setProperty\(\s*['"`](--[\w-]+)/g)) defs.add(m[1]);
  }
  const bad = [];
  for (const [f, t] of texts) for (const m of t.matchAll(/var\(\s*(--[\w-]+)/g)) if (!defs.has(m[1])) bad.push(f + ' ' + m[1]);
  ok('www defines at least the core palette tokens', ['--paper', '--paper2', '--paper3', '--ink', '--sepia', '--mute', '--line', '--safe-top'].every(v => defs.has(v)));
  ok('no undefined CSS custom properties in www/ (' + files.length + ' files scanned)', bad.length === 0, bad.join(', '));
  const cssAll = fs.readFileSync('www/css/app.css', 'utf8');
  const htmlAll = fs.readFileSync('www/index.html', 'utf8');
  const appJs = fs.readFileSync('www/js/app.js', 'utf8');
  ok('floating suggestion dropdown (#qDrop) is removed: places are listed in the search body',
    !htmlAll.includes('qDrop') && !cssAll.includes('.q-drop') && !cssAll.includes('.q-sug') && !appJs.includes('qDrop') && !appJs.includes('sSug'));
  ok('search body keeps the confirmation card and badge pill styling', cssAll.includes('.confirm-card{') && cssAll.includes('.badge{'));
}


// 7. Desktop "System" theme: follows prefers-color-scheme; saved Material You on desktop maps to System; Android keeps Material You
{
  const { T, root, store, getMeta } = makeEnv({ prefersDark: true });
  const res = await T.apply('system');
  eq('desktop System choice is system', res.theme, 'system');
  eq('desktop System sets data-theme system (CSS follows prefers-color-scheme)', root.dataset.theme, 'system');
  eq('desktop System reports dark color scheme on a dark OS', root.dataset.colorScheme, 'dark');
  eq('desktop System persists system', store.get('rim.theme'), 'system');
  eq('desktop System meta color follows dark OS', getMeta(), '#0a2238');
}
{
  const { T, root } = makeEnv({ prefersDark: false });
  await T.apply('system');
  eq('desktop System reports light color scheme on a light OS', root.dataset.colorScheme, 'light');
}
{
  const { T, store } = makeEnv({ storage: { 'rim.theme': 'material-you' } });
  eq('desktop: saved material-you is read back as system', T.getSaved(), 'system');
  eq('desktop: saved material-you is initialised as system', T.init(), 'system');
  eq('desktop: reading does not need to rewrite storage', store.get('rim.theme'), 'material-you');
  const a = await T.apply('material-you');
  eq('desktop: applying material-you yields system', a.theme, 'system');
}
{
  const { T } = makeEnv({ android: true, storage: { 'rim.theme': 'material-you' } });
  eq('Android: saved material-you stays material-you', T.getSaved(), 'material-you');
  eq('Android: system maps to material-you', T.normalize('system'), 'material-you');
}
{
  const { T } = makeEnv();
  eq('desktop default is still Frutiger Aero Bright', T.init(), 'aero-bright');
}

done();
