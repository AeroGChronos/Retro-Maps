// Render www/img/icon.svg to PNGs (via headless Chromium) and write Android launcher icons + splash screens.
import { chromium } from 'playwright'; import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const svg = fs.readFileSync('www/img/icon.svg', 'utf8');
const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
const p = await b.newPage({ viewport: { width: 1024, height: 1024 } });
await p.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', '<svg width="1024" height="1024" ')}</body></html>`);
await p.screenshot({ path: 'tools/icon-1024.png', omitBackground: true }); await b.close();
execFileSync('python3', ['tools/make_icons.py'], { stdio: 'inherit' });
