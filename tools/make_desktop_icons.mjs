// Render www/img/icon.svg at 1024 px and let the Tauri CLI make the desktop icon set (PNG sizes and a Windows .ico)
// in desktop/icons/. Usage: node tools/make_desktop_icons.mjs   (set CHROME=/path/to/chrome-headless-shell if needed)
import { chromium } from 'playwright'; import { execFileSync } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const svg = fs.readFileSync('www/img/icon.svg', 'utf8');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rim-icons-')), src = path.join(tmp, 'icon-1024.png');
const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1024, height: 1024 } });
await p.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', '<svg width="1024" height="1024" ')}</body></html>`);
await p.screenshot({ path: src, omitBackground: true }); await b.close();
execFileSync(process.execPath, ['node_modules/@tauri-apps/cli/tauri.js', 'icon', src, '-o', path.join(tmp, 'out')], { stdio: 'inherit' });
fs.rmSync('desktop/icons', { recursive: true, force: true }); fs.mkdirSync('desktop/icons', { recursive: true });
for (const f of ['32x32.png', '64x64.png', '128x128.png', '128x128@2x.png', 'icon.png', 'icon.ico']) fs.copyFileSync(path.join(tmp, 'out', f), path.join('desktop/icons', f));
fs.rmSync(tmp, { recursive: true, force: true });
