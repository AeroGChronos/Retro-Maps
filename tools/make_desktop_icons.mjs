// Render www/img/icon.svg to the PNG sizes the Linux desktop build uses (desktop/icons/<n>x<n>.png).
// Usage: node tools/make_desktop_icons.mjs   (set CHROME=/path/to/chrome-headless-shell if Playwright's browser is elsewhere)
import { chromium } from 'playwright'; import fs from 'node:fs';
const svg = fs.readFileSync('www/img/icon.svg', 'utf8');
const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
fs.mkdirSync('desktop/icons', { recursive: true });
for (const n of [16, 32, 48, 64, 128, 256, 512]) {
  const p = await b.newPage({ viewport: { width: n, height: n } });
  await p.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${n}" height="${n}" `)}</body></html>`);
  await p.screenshot({ path: `desktop/icons/${n}x${n}.png`, omitBackground: true }); await p.close();
}
await b.close();
