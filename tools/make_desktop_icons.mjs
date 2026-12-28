// Generate the Tauri desktop icon set (PNG sizes and Windows .ico) in desktop/icons/ from tools/icon-1024.png.
// Usage: node tools/make_desktop_icons.mjs
import { execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const src = path.resolve('tools/icon-1024.png');
if (!fs.existsSync(src)) throw new Error('Missing master icon: ' + src);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rim-icons-'));
execFileSync(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'icon', src, '-o', path.join(tmp, 'out')], { stdio: 'inherit' });
fs.rmSync('desktop/icons', { recursive: true, force: true }); fs.mkdirSync('desktop/icons', { recursive: true });
for (const f of ['32x32.png', '64x64.png', '128x128.png', '128x128@2x.png', 'icon.png', 'icon.ico']) fs.copyFileSync(path.join(tmp, 'out', f), path.join('desktop/icons', f));
fs.rmSync(tmp, { recursive: true, force: true });
console.log('desktop icons written');
