// Where does the desktop app's memory go? Linux only, run under xvfb. Prints, per stage, PSS split into anonymous
// (heaps, decoded images, JS), file-backed (libraries) and shared memory (graphics buffers) for each process.
// Stages: idle; 3 sheets saved (downloaded, never shown); one viewer open per sheet in turn; after closing the viewer.
// Usage: xvfb-run -a -s "-screen 0 1280x900x24" node tools/profile_mem.mjs <AppImage|binary>
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path';
import { launch, processTree, findPids, sleep } from '../test/_desktop_driver.mjs';
const bin = process.argv[2];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rim-prof-'));
const env = { ...process.env, XDG_DATA_HOME: tmp, XDG_CONFIG_HOME: tmp, XDG_CACHE_HOME: tmp, APPIMAGE_EXTRACT_AND_RUN: '1', ...(process.env.PROF_ENV ? JSON.parse(process.env.PROF_ENV) : {}) };
const before = new Set(findPids(/retro-india-maps$/));
const d = await launch(path.resolve(bin), { env });
const appPid = () => findPids(/retro-india-maps$/).filter(p => !before.has(p)).sort((a, b) => a - b)[0];
const rows = [];
const snap = label => {
  const per = {};
  for (const p of processTree(appPid())) {
    try {
      const t = fs.readFileSync(`/proc/${p}/smaps_rollup`, 'utf8'); const kb = Object.fromEntries([...t.matchAll(/^(\w+):\s+(\d+) kB$/gm)].map(m => [m[1], +m[2]])); const g = k => Math.round((kb[k] || 0) / 1024);
      const name = path.basename(fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').split('\0')[0]);
      per[name] = { pss: g('Pss'), anon: g('Pss_Anon'), file: g('Pss_File'), shmem: g('Pss_Shmem') };
    } catch (e) {}
  }
  const total = Object.values(per).reduce((a, x) => a + x.pss, 0);
  rows.push({ label, total, per }); console.log(JSON.stringify({ label, total, per }));
};
const go = async h => { await d.eval(x => { location.hash = x; }, h); await d.waitFor(x => document.body.dataset.at === location.hash && location.hash.startsWith(x), h.split('/').slice(0, 2).join('/'), 20000); };
await go('#/maps'); await sleep(15000); snap('idle');
const ids = await d.eval(() => RIM.D.sheets.filter(s => s.src === 'ams' && /^NG 45-/.test(s.no)).slice(0, 3).map(s => s.id));
for (const id of ids) {
  await go('#/sheet/' + encodeURIComponent(id));
  await d.eval(() => { document.querySelector('#saveBtn').click(); return true; }); await sleep(300);
  await d.waitFor(() => /Saved offline/.test(document.querySelector('#saveBtn').textContent), null, 240000);
}
await go('#/maps'); await sleep(5000); snap('3 saved, none shown');
let n = 0;
for (const id of ids) {
  await go('#/view/' + encodeURIComponent(id));
  await d.waitFor(() => /\d+x\d+/.test(document.body.dataset.viewer || ''), null, 90000);
  await sleep(5000); snap(`viewer ${++n} open`);
}
await go('#/maps'); await sleep(10000); snap('viewer closed, 10 s');
await sleep(30000); snap('viewer closed, 40 s');
fs.writeFileSync(path.join(process.env.RAM_OUT || '.', 'profile.json'), JSON.stringify(rows, null, 1));
await d.close(); await sleep(1000); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(0);
