// Theme system (2.0.0-beta Section 11): switching, persistence, Material You Monet injection & fallback.
// Run: node test/theme.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { ok, done } from './_t.mjs';
const eq = (m, a, b) => ok(m, a === b, `${a} !== ${b}`);

function makeEnv(opts = {}) {
  const store = new Map(Object.entries(opts.storage || {}));
  const props = new Map();
  let metaColor = '#6b4626';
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
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync('www/js/theme.js', 'utf8'), ctx);
  return { T: ctx.RIM_THEME, root, props, store, getMeta: () => metaColor };
}

// 1. All 6 themes exist
{
  const { T } = makeEnv();
  const ids = T.THEMES.map(t => t.id);
  eq('exposes all 6 required themes', ids.join(','), 'default,aero-bright,aero-dark,hc-bright,hc-dark,material-you');
  ok('isValid accepts known themes and rejects unknown', T.isValid('aero-dark') && !T.isValid('neon-pink') && !T.isValid(null));
}

// 2. Switching and persistence
{
  const { T, root, store, getMeta } = makeEnv();
  eq('initial saved theme defaults to default', T.init(), 'default');
  eq('root dataset.theme set to default', root.dataset.theme, 'default');

  await T.apply('aero-dark');
  eq('switch to aero-dark sets dataset.theme', root.dataset.theme, 'aero-dark');
  eq('aero-dark sets dark colorScheme', root.dataset.colorScheme, 'dark');
  eq('persists aero-dark in localStorage', store.get('rim.theme'), 'aero-dark');
  eq('updates meta theme-color', getMeta(), '#0a2238');

  await T.apply('hc-bright');
  eq('switch to hc-bright sets light colorScheme', root.dataset.colorScheme, 'light');
  eq('persists hc-bright in localStorage', store.get('rim.theme'), 'hc-bright');

  await T.apply('unknown-theme');
  eq('invalid theme falls back to default', root.dataset.theme, 'default');
}

// 3. Restores persisted theme on init
{
  const { T, root } = makeEnv({ storage: { 'rim.theme': 'aero-bright' } });
  eq('init restores aero-bright from storage', T.init(), 'aero-bright');
  eq('root dataset.theme restored', root.dataset.theme, 'aero-bright');
}

// 4. Material You Android 12+ Monet token injection & cleanup
{
  const { T, root, props } = makeEnv();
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
  eq('Monet injects --paper from neutral1_900', props.get('--paper'), '#121316');
  eq('Monet injects --brass from accent1_300', props.get('--brass'), '#a8c7fa');
  eq('Monet sets dark colorScheme', root.dataset.colorScheme, 'dark');

  // Switching away clears inline Monet properties
  await T.apply('default');
  eq('switching away clears inline --paper', props.has('--paper'), false);
}

// 5. Material You fallback on Android < 12 / desktop
{
  const { T, root, props } = makeEnv({ prefersDark: true });
  const unsupportedPlugin = { async getColors() { return { supported: false, isDark: true }; } };
  const res = await T.apply('material-you', { plugin: unsupportedPlugin });
  ok('Material You fallback reports supported=false cleanly', !res.monet.supported && !res.monet.applied);
  eq('Material You fallback uses prefers-color-scheme dark', root.dataset.colorScheme, 'dark');
  eq('no inline Monet vars injected on fallback', props.size, 0);
}

// 6. Static checks on CSS and Android plugin registration
{
  const css = fs.readFileSync('www/css/app.css', 'utf8');
  for (const id of ['aero-bright', 'aero-dark', 'hc-bright', 'hc-dark', 'material-you']) {
    ok(`app.css defines [data-theme="${id}"]`, css.includes(`[data-theme="${id}"]`));
  }
  const mainAct = fs.readFileSync('android/app/src/main/java/com/aerogenin/retroindiamaps/MainActivity.java', 'utf8');
  ok('MainActivity registers MaterialYouPlugin', mainAct.includes('registerPlugin(MaterialYouPlugin.class)'));
  const pluginJava = fs.readFileSync('android/app/src/main/java/com/aerogenin/retroindiamaps/MaterialYouPlugin.java', 'utf8');
  ok('MaterialYouPlugin checks Build.VERSION_CODES.S and reads system_accent1', pluginJava.includes('Build.VERSION_CODES.S') && pluginJava.includes('system_accent1_500'));
}

done();
