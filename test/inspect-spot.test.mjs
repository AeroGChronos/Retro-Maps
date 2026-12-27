// v23: Inspect tap / under-crosshair reads only the single label directly under the point.
// Run: node test/inspect-spot.test.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import { ok, done } from './_t.mjs';
const win = {};
vm.runInNewContext(fs.readFileSync('www/js/maptools.js', 'utf8'), { window: win, console });
const { labelUnderPoint, spotPointInCrop } = win.RIM_MAPTOOLS;
const L = (text, x0, y0, x1, y1) => ({ text, bbox_px: [x0, y0, x1, y1] });
const eq = (name, a, b) => ok(name, a === b, JSON.stringify(a) + ' !== ' + JSON.stringify(b));

// Crop 360x240 with several nearby labels (boxes include the detector padding).
const lines = [
  L('SILIGURI', 40, 60, 150, 90),
  L('Jn.', 158, 62, 190, 90),
  L('Bagdogra', 250, 64, 340, 92),
  L('Matigara', 60, 120, 170, 150),
  L('R.S.', 200, 118, 240, 146),
  L('Tista', 80, 180, 150, 208),
];
eq('point on SILIGURI returns the whole label incl. its "Jn." word', labelUnderPoint(lines, { x: 90, y: 75 }), 'SILIGURI Jn.');
eq('point on "Jn." returns the same single label', labelUnderPoint(lines, { x: 172, y: 76 }), 'SILIGURI Jn.');
eq('point on Bagdogra does not pick up SILIGURI Jn.', labelUnderPoint(lines, { x: 300, y: 78 }), 'Bagdogra');
eq('point on Matigara (line below) returns only Matigara', labelUnderPoint(lines, { x: 110, y: 135 }), 'Matigara');
eq('point on R.S. returns only R.S.', labelUnderPoint(lines, { x: 220, y: 132 }), 'R.S.');
eq('point on Tista returns only Tista', labelUnderPoint(lines, { x: 100, y: 194 }), 'Tista');
eq('empty space between SILIGURI Jn. and Bagdogra returns nothing', labelUnderPoint(lines, { x: 220, y: 76 }), '');
eq('empty space between lines returns nothing', labelUnderPoint(lines, { x: 100, y: 105 }), '');
eq('empty space below everything returns nothing', labelUnderPoint(lines, { x: 300, y: 225 }), '');
eq('empty space left of everything returns nothing', labelUnderPoint(lines, { x: 10, y: 75 }), '');
eq('no detected lines returns nothing', labelUnderPoint([], { x: 90, y: 75 }), '');
eq('lines without boxes are never used as a fallback', labelUnderPoint(['SILIGURI', 'Bagdogra'], { x: 90, y: 75 }), '');
eq('missing point returns nothing', labelUnderPoint(lines, null), '');

// Overlapping padded boxes: the label whose centre is nearest wins, neighbours are not merged across a wide gap.
// padded boxes overlap, but the printed extents are a label-sized gap apart
const overlap = [L('Kurseong', 50, 50, 170, 84), L('Tindharia', 196, 52, 310, 86)];
eq('overlap: point near Kurseong centre', labelUnderPoint(overlap, { x: 100, y: 66 }), 'Kurseong');
eq('overlap: point near Tindharia centre', labelUnderPoint(overlap, { x: 215, y: 68 }), 'Tindharia');

// Stacked two-line label parts are not merged into one query.
const stacked = [L('DARJEELING', 60, 40, 200, 70), L('DIST.', 100, 74, 160, 100)];
eq('stacked line below is a separate label', labelUnderPoint(stacked, { x: 120, y: 55 }), 'DARJEELING');

// Three-word label.
const three = [L('New', 20, 20, 60, 44), L('Jalpaiguri', 68, 20, 170, 44), L('Jn', 178, 20, 200, 44), L('Haldibari', 300, 20, 390, 44)];
eq('three-word label is kept complete', labelUnderPoint(three, { x: 120, y: 32 }), 'New Jalpaiguri Jn');
eq('separate label further right stays separate', labelUnderPoint(three, { x: 340, y: 32 }), 'Haldibari');

// Point in the padding halo around a label (not on the printed text) returns nothing.
const halo = [L('Ghum', 100, 100, 200, 130)];   // printed extent approx x 107..193, y 105..125
eq('padding halo left of the printed text returns nothing', labelUnderPoint(halo, { x: 103, y: 115 }), '');
eq('padding halo above the printed text returns nothing', labelUnderPoint(halo, { x: 150, y: 102 }), '');
eq('printed text itself is read', labelUnderPoint(halo, { x: 150, y: 115 }), 'Ghum');
// Point in the space between two words of the same label is not on text: nothing (no guessing).
const wg = [L('Victoria', 40, 40, 120, 70), L('Terminus', 124, 40, 220, 70)];
eq('space between words of one label returns nothing', labelUnderPoint(wg, { x: 122, y: 55 }), '');
eq('word of a multi-word label returns the whole label', labelUnderPoint(wg, { x: 170, y: 55 }), 'Victoria Terminus');

// Coordinate mapping: point in container px -> crop-image px, at several zoom-dependent crop sizes.
const p1 = spotPointInCrop({ rect: [100, 200, 180, 120], centerPt: [190, 260], width: 360, height: 240 });
ok('centred spot maps to crop centre (2x scale)', p1 && Math.abs(p1.x - 180) < 1e-9 && Math.abs(p1.y - 120) < 1e-9, JSON.stringify(p1));
const p2 = spotPointInCrop({ rect: [0, 0, 120, 96], centerPt: [20, 10], width: 240, height: 192 });
ok('edge-clamped spot maps off-centre correctly', p2 && Math.abs(p2.x - 40) < 1e-9 && Math.abs(p2.y - 20) < 1e-9, JSON.stringify(p2));
const p3 = spotPointInCrop({ rect: [30, 40, 220, 150], centerPt: [140, 115], width: 220, height: 150 });
ok('1x scale keeps container offset', p3 && Math.abs(p3.x - 110) < 1e-9 && Math.abs(p3.y - 75) < 1e-9, JSON.stringify(p3));
const p4 = spotPointInCrop({ rect: [30, 40, 220, 150], centerPt: [140, 115], width: 440, height: 300 });
ok('2x scale doubles the offset (zoomed crop)', p4 && Math.abs(p4.x - 220) < 1e-9 && Math.abs(p4.y - 150) < 1e-9, JSON.stringify(p4));

// Source checks: spot crops are tagged, area crops keep the old join, spot never falls back to nearest place.
const src = fs.readFileSync('www/js/maptools.js', 'utf8');
ok('spot selection is tagged kind spot', /centerPt: \[pt\.x, pt\.y\], kind: 'spot'/.test(src));
ok('area selection is tagged kind area', /centerPt: \[centerPt\.x, centerPt\.y\], kind: 'area'/.test(src));
ok('drag area still joins all detected lines', /\} else \{\s*text = lines\.map\(l => typeof l === 'string'/.test(src));
ok('spot search term does not fall back to the nearest catalogued place', /crop\.kind === 'spot' \? '' : \(near\[0\]/.test(src));
done();
