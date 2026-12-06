// Stage the desktop app (Linux and Windows) for electron-builder: desktop/stage/ = main + preload + policy + icons + an unchanged copy of www/.
// The staged package.json takes its version from the root package.json, so Android and desktop always ship the same version.
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stage = path.join(root, 'desktop', 'stage');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });
for (const f of ['main.cjs', 'preload.cjs', 'policy.cjs']) fs.copyFileSync(path.join(root, 'desktop', f), path.join(stage, f));
fs.cpSync(path.join(root, 'desktop', 'icons'), path.join(stage, 'icons'), { recursive: true });
fs.cpSync(path.join(root, 'www'), path.join(stage, 'www'), { recursive: true, filter: s => !/(^|\/)(sw\.js|\.DS_Store)$/.test(s) });
for (const f of ['LICENSE', 'NOTICE.md', 'PRIVACY.md']) fs.copyFileSync(path.join(root, f), path.join(stage, f));
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({
  name: 'retro-india-maps', productName: 'Retro India Maps', version: pkg.version,
  description: 'Old survey maps of India: Survey of India and US Army Map Service sheets, places and railway stations, with Wikipedia summaries.',
  main: 'main.cjs', desktopName: 'retro-india-maps.desktop', homepage: pkg.homepage, license: pkg.license,
  author: { name: 'AeroGChronos', email: '152822521+AeroGChronos@users.noreply.github.com' },
}, null, 2) + '\n');
console.log(`staged ${pkg.version} in ${path.relative(root, stage)}`);
