import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseColorTransform, parseCtf } from './ctf.mjs';
import { compile } from './ops.mjs';
import { filterCtf, withAdjust, withCurves, withHsl, withHueCurves, withWheels } from './adjust.mjs';
import { filterMarkup, pageLut, pageStages, pictureCube, samplePictureLut, stagesFunction, stillHasHsl, TABLE } from './page-grade.mjs';

const T = new URL('./transforms/', import.meta.url);
const IN = { name: 'looks/in-rec709.ctf', text: readFileSync(new URL('in-rec709.ctf', T), 'utf8') };
const OUT = { name: 'looks/out-rec709.ctf', text: readFileSync(new URL('out-rec709.ctf', T), 'utf8') };

/* the grade as a page's picture has it, worked out apart: the picture into ACEScct by the sRGB curve and ACEScct's, the
   layer, and back; a screen's file on the picture as shown */
const fromSrgb = (/** @type {number} */ v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toSrgb = (/** @type {number} */ v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const toCct = (/** @type {number} */ x) => (x <= 0.0078125 ? 10.5402377416545 * x + 0.0729055341958355 : (Math.log2(x) + 9.72) / 17.52);
const fromCct = (/** @type {number} */ y) => (y <= 0.155251141552511 ? (y - 0.0729055341958355) / 10.5402377416545 : 2 ** (y * 17.52 - 9.72));
const c01 = (/** @type {number} */ v) => Math.min(1, Math.max(0, v));
function layerOnPicture(/** @type {string} */ layer) {
  const run = compile(parseCtf(layer));
  const o = [0, 0, 0];
  return (/** @type {number[]} */ rgb) => { run(...rgb.map((v) => toCct(fromSrgb(c01(v)))), o); return o.map((v) => c01(toSrgb(Math.max(0, fromCct(v))))); };
}
/** The most and the mean an 8-bit code the stages are off what they draw, over a grid of colors. */
function off(/** @type {(rgb: number[]) => number[]} */ want, /** @type {ReturnType<typeof pageStages>} */ got, quantize = false) {
  const run = stagesFunction(got?.stages ?? [], { quantize });
  const o = [0, 0, 0];
  let most = 0, sum = 0, n = 0;
  for (let r = 0; r <= 1.0001; r += 1 / 16) for (let g = 0; g <= 1.0001; g += 1 / 16) for (let b = 0; b <= 1.0001; b += 1 / 16) {
    const w = want([r, g, b]);
    run(r, g, b, o);
    for (let c = 0; c < 3; c++) { const e = Math.abs(w[c] - o[c]) * 255; most = Math.max(most, e); sum += e; n++; }
  }
  return { most, mean: sum / n };
}

const W = (/** @type {number} */ r, /** @type {number} */ g, /** @type {number} */ b, m = 1) => ({ r, g, b, m });
const GRADES = {
  'white balance': withAdjust(null, { temperature: 40, tint: -20 }),
  'exposure and contrast': withAdjust(null, { exposure: 0.5, contrast: 30 }),
  saturation: withAdjust(null, { saturation: 40 }),
  'every slider': withAdjust(null, { temperature: 30, exposure: 0.3, contrast: 25, saturation: 25, highlights: -30, shadows: 20 }),
  wheels: withWheels(null, { shadows: W(0.9, 1, 1.15), highlights: W(1.12, 1, 0.88), midtones: W(1, 1, 1, 1.2) }),
  curves: withCurves(null, { master: [[0, 0], [0.3, 0.22], [0.7, 0.8], [1, 1]], red: [[0, 0], [0.5, 0.56], [1, 1]] }),
};

test('a layer on a page draws as it works out: in ACEScct, the input and output left out', () => {
  for (const [name, layer] of Object.entries(GRADES)) {
    const got = pageStages([IN, { name: 'looks/shot-a.ctf', text: layer }, OUT]);
    assert.ok(got, name);
    assert.deepEqual(got.skipped, [], name);
    const exact = off(layerOnPicture(layer), got);
    assert.ok(exact.most < 0.5, `${name}: off by ${exact.most.toFixed(2)} of 255 at most, drawn exactly`);
    /* as the chip draws it, each table's input and output in 8 bits */
    const chip = off(layerOnPicture(layer), got, true);
    assert.ok(chip.mean < 0.7 && chip.most < 6, `${name}: off by ${chip.mean.toFixed(2)} on average, ${chip.most.toFixed(2)} at most, in 8 bits`);
  }
});

test('a grade without a saturation is one curve a channel; with one, a mix between two', () => {
  assert.deepEqual(pageStages([IN, { name: 'looks/shot-a.ctf', text: GRADES.wheels }, OUT])?.stages.map((s) => s.kind), ['table']);
  assert.deepEqual(pageStages([IN, { name: 'looks/shot-a.ctf', text: GRADES.saturation }, OUT])?.stages.map((s) => s.kind), ['table', 'mix', 'table']);
  /* two layers with a saturation each: a table between each two mixes */
  const two = pageStages([IN, { name: 'looks/group-1.ctf', text: GRADES.saturation }, { name: 'looks/shot-a.ctf', text: GRADES['every slider'] }, OUT]);
  assert.deepEqual(two?.stages.map((s) => s.kind), ['table', 'mix', 'table', 'mix', 'table']);
  for (const s of two?.stages ?? []) if (s.kind === 'table') for (const t of s.tables) assert.equal(t.length, TABLE);
});

test('nothing changed is nothing to draw; what cannot be drawn is left out and said', () => {
  assert.equal(pageStages([IN, OUT]), null);
  assert.equal(pageStages([IN, { name: 'looks/shot-a.ctf', text: withAdjust(null, {}) }, OUT]), null);
  const hue = pageStages([IN, { name: 'looks/shot-a.ctf', text: withHueCurves(withAdjust(null, { exposure: 0.4 }), { hueSat: [[0, 1], [0.5, 1.5], [1, 1]] }) }, OUT]);
  assert.deepEqual(hue?.skipped, ['shot-a.ctf: gradingHueCurve']);
  /* the rest of the layer is drawn all the same */
  assert.ok(off(layerOnPicture(withAdjust(null, { exposure: 0.4 })), hue).most < 0.5);
});

test('an HSL band on a still is baked whole into a canvas LUT matching exact math, leaving other colors and grey clean', () => {
  const layer = withHsl(withAdjust(null, { exposure: 0.2 }), { red: { hue: 35, saturation: 40, lightness: -15 } });
  const files = [IN, { name: 'looks/shot-a.ctf', text: layer }, OUT];
  /* an SVG filter leaves the band out (the old bug: nothing of it drawn); the canvas LUT bakes the whole grade */
  assert.deepEqual(pageStages(files)?.skipped, ['shot-a.ctf: gradingHueCurve']);
  const want = layerOnPicture(layer);
  const lut = pageLut(files);
  assert.equal(lut.domain, 'cct');
  assert.equal(lut.size, 65);
  const o = [0, 0, 0];
  let most = 0, sum = 0, n = 0;
  for (let r = 0; r <= 1.0001; r += 1 / 32) for (let g = 0; g <= 1.0001; g += 1 / 32) for (let b = 0; b <= 1.0001; b += 1 / 32) {
    samplePictureLut(lut, r, g, b, o);
    const w = want([r, g, b]);
    for (let c = 0; c < 3; c++) { const e = Math.abs(w[c] - o[c]) * 255; most = Math.max(most, e); sum += e; n++; }
  }
  const mean = sum / n;
  assert.ok(mean < 0.25, `mean error ${mean.toFixed(3)} of 255 over ${n} channel checks`);
  assert.ok(most < 8, `max error ${most.toFixed(3)} of 255`);

  const at = (r, g, b) => { const out = [0, 0, 0]; samplePictureLut(lut, r, g, b, out); return out; };
  const red = at(0.8, 0.15, 0.15), green = at(0.15, 0.75, 0.25), grey = at(0.5, 0.5, 0.5);
  const redWant = want([0.8, 0.15, 0.15]), greenWant = want([0.15, 0.75, 0.25]);
  /* red visibly moved from its original color and lands on the exact graded red */
  assert.ok(Math.max(Math.abs(red[0] - 0.8), Math.abs(red[1] - 0.15), Math.abs(red[2] - 0.15)) > 0.08, `red changed: ${red}`);
  assert.ok(red.every((v, i) => Math.abs(v - redWant[i]) < 0.02), `red on target: ${red} vs ${redWant}`);
  /* red band selectivity, compared against the same layer with only exposure (no HSL): green barely moves */
  const expOnly = pageLut([IN, { name: 'looks/shot-a.ctf', text: withAdjust(null, { exposure: 0.2 }) }, OUT]);
  const greenNoHsl = samplePictureLut(expOnly, 0.15, 0.75, 0.25, [0, 0, 0]);
  const redNoHsl = samplePictureLut(expOnly, 0.8, 0.15, 0.15, [0, 0, 0]);
  assert.ok(green.every((v, i) => Math.abs(v - greenWant[i]) < 0.02), `green on target: ${green}`);
  assert.ok(Math.max(...green.map((v, i) => Math.abs(v - greenNoHsl[i]))) < 0.02, 'green untouched by the red HSL band itself');
  assert.ok(Math.max(...red.map((v, i) => Math.abs(v - redNoHsl[i]))) > 0.08, 'red changed by the red HSL band');
  assert.ok(Math.abs(grey[0] - grey[1]) < 0.01 && Math.abs(grey[1] - grey[2]) < 0.01, `grey stays neutral: ${grey}`);
  assert.ok(grey[0] > 0.48, 'the exposure part of the grade is still in the LUT');
});

test('pageLut draws HSL, hue curves and a screen LUT once, in order', () => {
  /* a 2^3 cube that swaps red and blue (its output lines are b, g, r in .cube order) */
  const cubeSwap = ['LUT_3D_SIZE 2', '0 0 0', '0 0 1', '0 1 0', '0 1 1', '1 0 0', '1 0 1', '1 1 0', '1 1 1'].join('\n') + '\n';
  const base = withHsl(withAdjust(null, { exposure: 0.2 }), { red: { hue: 35, saturation: 40, lightness: -15 } });
  const mixed = withHueCurves(base, { hueSat: [[0, 1], [0.5, 1.5], [1, 1]] });
  const files = [IN, { name: 'looks/shot-a.ctf', text: mixed }, OUT, { name: 'looks/luts/rb-swap.cube', text: cubeSwap }];

  assert.equal(stillHasHsl(files), true);
  assert.equal(stillHasHsl([IN, { name: 'looks/shot-a.ctf', text: withHueCurves(null, { hueSat: [[0, 1], [0.5, 1.5], [1, 1]] }) }, OUT]), false);
  assert.equal(stillHasHsl([IN, OUT, { name: 'looks/luts/rb-swap.cube', text: cubeSwap }]), false);

  const lut = pageLut(files);
  const o = [0, 0, 0];
  const want = layerOnPicture(mixed);
  const hslOnly = layerOnPicture(base);
  for (const rgb of [[0.8, 0.15, 0.15], [0.15, 0.7, 0.2], [0.5, 0.5, 0.5]]) {
    samplePictureLut(lut, rgb[0], rgb[1], rgb[2], o);
    const expected = want(rgb).reverse(); // the screen cube swaps red and blue
    for (let c = 0; c < 3; c++) assert.ok(Math.abs(o[c] - expected[c]) < 0.03, `${rgb}: got ${o} want ${expected}`);
  }
  const red = [0.8, 0.15, 0.15];
  assert.ok(Math.abs(want(red)[0] - want(red)[2]) > 0.5, 'missing or double-applied swap would fail');
  assert.ok(Math.abs(want([0.15, 0.7, 0.2])[0] - hslOnly([0.15, 0.7, 0.2])[0]) > 0.03, 'non-HSL curve is visible');
  assert.ok(pageStages(files)?.skipped.some((s) => s.includes('rb-swap.cube')), 'SVG alone cannot draw the cube');
});

test('page-grade.mjs and its browser-side relative imports all sit in the /__film/color module server whitelist', () => {
  const visionSrc = readFileSync(new URL('../vision-assets.mjs', import.meta.url), 'utf8');
  const block = visionSrc.slice(visionSrc.indexOf('const scripts = new Set(['), visionSrc.indexOf(']);', visionSrc.indexOf('const scripts = new Set([')));
  const served = new Set([...block.matchAll(/'([^']+\.mjs)'/g)].map((m) => m[1]));
  const srcRoot = new URL('../', import.meta.url);
  const seen = new Set();
  const visit = (relFile) => {
    if (seen.has(relFile)) return;
    seen.add(relFile);
    const servedKey = relFile.startsWith('color/') || relFile === 'css-declarations.mjs' ? relFile : null;
    assert.ok(servedKey && served.has(servedKey), relFile + ' is not served under /__film/ by vision-assets.mjs');
    const src = readFileSync(new URL(relFile, srcRoot), 'utf8');
    for (const m of src.matchAll(/from\s+['"](\.[^'"]+)['"]/g)) {
      const spec = m[1];
      const nextUrl = new URL(spec, new URL(relFile, srcRoot));
      visit(decodeURIComponent(nextUrl.pathname.slice(srcRoot.pathname.length)));
    }
  };
  visit('color/page-grade.mjs');
});

test('a library filter after the output works on the picture as shown, exactly', () => {
  const items = JSON.parse(readFileSync(new URL('fixtures/filter-grades.json', import.meta.url), 'utf8')).items;
  assert.ok(items.length > 3);
  for (const item of items.slice(0, 8)) {
    const text = filterCtf(item.id, item.name.en, item.grade, 0.8);
    const got = pageStages([IN, OUT, { name: 'looks/filter-x-80.ctf', text }]);
    assert.deepEqual(got?.skipped, [], item.id);
    const run = compile(parseColorTransform(text, 'filter.ctf'));
    const o = [0, 0, 0];
    const want = (/** @type {number[]} */ rgb) => { run(rgb[0], rgb[1], rgb[2], o); return o.map(c01); };
    const e = off(want, got);
    assert.ok(e.most < 1, `${item.id}: off by ${e.most.toFixed(2)} of 255`);
  }
});

test('the filter is SVG the browser draws: tables, mixes, and a split that grades the right part only', () => {
  const got = /** @type {NonNullable<ReturnType<typeof pageStages>>} */ (pageStages([IN, { name: 'looks/shot-a.ctf', text: GRADES.saturation }, OUT]));
  const svg = filterMarkup(got.stages, 'of-grade-a');
  assert.match(svg, /^<filter id="of-grade-a" [^>]*color-interpolation-filters="sRGB">/);
  assert.equal(svg.match(/<feComponentTransfer /g)?.length, 2);
  assert.equal(svg.match(/<feColorMatrix [^>]*type="matrix"/g)?.length, 1);
  const values = /values="([^"]+)"/.exec(svg)?.[1].split(' ').map(Number) ?? [];
  assert.equal(values.length, 20);
  assert.deepEqual(values.slice(15), [0, 0, 0, 1, 0]);
  assert.equal(/tableValues="([^"]+)"/.exec(svg)?.[1].split(' ').length, TABLE);
  const split = filterMarkup(got.stages, 'of-grade-a', { split: 0.25 });
  assert.match(split, /x="0\.25" y="0" width="0\.75" height="1"/);
  assert.match(split, /<feMerge><feMergeNode in="SourceGraphic"\/><feMergeNode in="s2"\/><\/feMerge><\/filter>$/);
});

test('a still\'s whole grade baked into a cube: what the steps draw, and what they leave out too', () => {
  const at = (/** @type {ReturnType<typeof pictureCube>} */ cube, /** @type {number[]} */ [r, g, b]) => {
    const n = cube.size - 1, i = ((Math.round(b * n) * cube.size + Math.round(g * n)) * cube.size + Math.round(r * n)) * 3;
    return [...cube.data.slice(i, i + 3)];
  };
  const layer = GRADES['every slider'], want = layerOnPicture(layer);
  const plain = pictureCube([IN, { name: 'looks/shot-a.ctf', text: layer }, OUT], 9);
  assert.equal(plain.data.length, 9 ** 3 * 3);
  for (const color of [[0, 0, 0], [0.25, 0.5, 0.75], [1, 0.5, 0], [1, 1, 1]]) {
    at(plain, color).forEach((v, c) => assert.ok(Math.abs(v - want(color)[c]) < 0.002, `${color}: ${at(plain, color)} for ${want(color)}`));
  }
  /* red pulled out of the picture by a hue curve: a mix no step draws */
  const hues = withHueCurves(null, { hueSat: [[0, 0], [0.33, 1], [0.66, 1]] });
  const files = [IN, { name: 'looks/shot-a.ctf', text: hues }, OUT];
  assert.ok(pageStages(files) === null || pageStages(files)?.skipped.length, 'the steps leave it out');
  const [r, g, b] = at(pictureCube(files, 9), [0.75, 0.25, 0.25]);
  assert.ok(Math.max(r, g, b) - Math.min(r, g, b) < 0.4, `less red than it was: ${[r, g, b]}`);
});
