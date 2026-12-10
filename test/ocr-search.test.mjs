// 1.3.2: fuzzy / old-spelling matching used by "Find text on this sheet". Run: node test/ocr-search.test.mjs
import fs from 'node:fs'; import vm from 'node:vm'; import { ok, done } from './_t.mjs';
const ctx = { window: {}, console, setTimeout }; ctx.globalThis = ctx; vm.createContext(ctx);
vm.runInContext(fs.readFileSync('www/js/ocr.js', 'utf8'), ctx);
const O = ctx.window.RIM_OCR;
const words = [{t: 'KARIMGANJ', b: [0, 0, 10, 10]}, {t: 'Badar pur Chandsri', b: [0, 0, 1, 1]}, {t: 'Silchar', b: [0, 0, 1, 1]}, {t: 'Cawnpore', b: [0, 0, 1, 1]}, {t: 'Hatimgan', b: [0, 0, 1, 1]}];
const top = q => (O.search(words, q, 5)[0] || {}).t;
ok('exact match ignores case', top('Karimganj') === 'KARIMGANJ');
ok('match across a space the OCR inserted', top('Badarpur') === 'Badar pur Chandsri');
ok('one wrong letter still matches', top('Silcher') === 'Silchar');
ok('old spelling: Kanpur finds Cawnpore', top('Kanpur') === 'Cawnpore', JSON.stringify(O.search(words, 'Kanpur', 5).map(w => w.t)));
ok('unrelated text does not match', O.search(words, 'Darjeeling', 5).length === 0);
done();
