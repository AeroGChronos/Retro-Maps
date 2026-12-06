// Launch a built AppImage under Xvfb, drive it over the DevTools protocol and save README screenshots.
// Usage: xvfb-run -a -s "-screen 0 1280x900x24" node tools/appimage_screens.mjs desktop/dist/RetroIndiaMaps-<v>-x86_64.AppImage docs/screens-linux
// Uses the live network (OpenStreetMap tiles, Wikipedia, and one real scan download from UT Austin).
import { chromium } from 'playwright'; import { spawn } from 'node:child_process';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
const [img, out = 'docs/screens-linux'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'rim-appimage-'));
const PORT = 9334;
const proc = spawn(path.resolve(img), ['--appimage-extract-and-run', `--remote-debugging-port=${PORT}`],
  { env: { ...process.env, XDG_CONFIG_HOME: cfg, APPIMAGE_EXTRACT_AND_RUN: '1' }, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
let log = ''; proc.stderr.on('data', d => { log += d; });
let browser;
for (let i = 0; i < 60 && !browser; i++) { await new Promise(r => setTimeout(r, 500)); browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => null); }
if (!browser) { console.error('could not connect\n' + log); try { process.kill(-proc.pid, 'SIGTERM'); } catch (e) {} process.exit(1); }
const page = browser.contexts()[0].pages().find(p => p.url().startsWith('rim://')) || browser.contexts()[0].pages()[0];
page.on('dialog', d => d.accept());
await page.waitForSelector('body[data-ready]', { timeout: 30000 });
const info = await page.evaluate(() => ({ url: location.href, ua: navigator.userAgent, desktop: RIM.ST.desktop, version: RIM.ST.VERSION, size: [innerWidth, innerHeight] }));
console.log(JSON.stringify(info));
const go = async h => { await page.evaluate(x => { location.hash = x; }, h); await page.waitForFunction(x => document.body.dataset.at === x, h); };
await go('#/maps'); await page.waitForTimeout(500);
await page.screenshot({ path: path.join(out, '01-home.png') });
const sil = await page.evaluate(() => RIM.D.places.find(p => p.name === 'Siliguri' && p.kind === 'town').i);
await go('#/place/' + sil);
await page.waitForSelector('#wiki[data-status]', { timeout: 30000 }); await page.waitForTimeout(3000);
console.log('wiki:', (await page.textContent('#wiki')).slice(0, 120).replace(/\s+/g, ' '));
await page.screenshot({ path: path.join(out, '02-place.png') });
const sid = await page.evaluate(() => RIM.D.sheets.find(s => s.src === 'ams' && s.no === 'NG 45-7').id);
await go('#/sheet/' + encodeURIComponent(sid));
await page.click('#saveBtn');
await page.waitForFunction(() => /Saved offline/.test(document.querySelector('#saveBtn').textContent) || !document.querySelector('#saveBtn').disabled && /fail|could not|rejected/i.test(document.querySelector('#toast').textContent), null, { timeout: 180000 });
const saved = await page.evaluate(id => RIM.ST.downloads()[id] || null, sid);
console.log('saved:', JSON.stringify(saved), 'toast:', await page.textContent('#toast'));
const dir = path.join(cfg, 'Retro India Maps', 'sheets');
console.log('files in', dir, fs.existsSync(dir) ? fs.readdirSync(dir).map(f => f + ' ' + fs.statSync(path.join(dir, f)).size) : 'MISSING');
await go('#/view/' + encodeURIComponent(sid));
await page.waitForFunction(() => /\d+x\d+/.test(document.body.dataset.viewer || ''), null, { timeout: 60000 });
await page.evaluate(() => document.querySelector('#toast').classList.add('hidden')); await page.waitForTimeout(800);
await page.screenshot({ path: path.join(out, '03-viewer.png') });
console.log('viewer:', await page.evaluate(() => document.body.dataset.viewer), await page.textContent('#vMsg'));
await browser.close().catch(() => {});
try { process.kill(-proc.pid, 'SIGTERM'); } catch (e) {} await new Promise(r => setTimeout(r, 1500));
fs.rmSync(cfg, { recursive: true, force: true });
process.exit(0);
