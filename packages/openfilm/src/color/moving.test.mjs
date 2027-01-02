import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ADJUST_KEYS, HSL_COLORS, filterCtf, withAdjust, withCurves, withHsl, withPrimaryWheels, withWheels, wheelsOf } from './adjust.mjs';
import { parseColorTransform } from './ctf.mjs';
import { newCtf, withOff } from './edit.mjs';
import { movingChain, ownIn } from './chain.mjs';
import { COLOR_PARTS, colorFits, colorIn, gradeAt, movingGrade, withColor } from './moving.mjs';
import { bake } from './ops.mjs';
import { intoWorking, outOfWorking, pageLut, pageStages, pictureCube, stillHasHsl } from './page-grade.mjs';

const standard = (name) => readFileSync(new URL(`./transforms/${name}`, import.meta.url), 'utf8');
const IN = { name: 'in-rec709.ctf', text: standard('in-rec709.ctf') }, OUT = { name: 'out-rec709.ctf', text: standard('out-rec709.ctf') };
const SIZE = 9;
const still = (files) => bake(files.flatMap((f) => parseColorTransform(f.text, f.name)), { size: SIZE }).lut;
const far = (a, b) => { assert.equal(a.length, b.length); let most = 0; for (let i = 0; i < a.length; i++) most = Math.max(most, Math.abs(a[i] - b[i])); return most; };

test('every part is said in a layer and read back from it', () => {
  const said = {
    exposure: [0.8], temperature: [-30], contrast: [25], saturation: [40], vibrance: [-20], fade: [30], shadows: [50], highlights: [-40], whites: [10], blacks: [-15], brilliance: [35], tint: [12],
    'saturation-shadows': [-60], 'saturation-midtones': [15], 'saturation-highlights': [100],
    'red-hue': [20], 'red-lightness': [10], 'blue-hue': [-40], 'blue-saturation': [25], lift: [1.1, 1, 0.9, 1.05], gamma: [1, 1.2, 1, 0.9], gain: [0.9, 1, 1.1, 1],
    'wheel-shadows': [1.1, 1, 0.95], 'wheel-midtones': [1, 0.9, 1], 'wheel-highlights': [1, 1, 1.2], curve: [0, 0, 0.4, 0.55, 1, 1], 'curve-blue': [0, 0.1, 1, 0.9],
  };
  const text = withColor(null, said, 'shot-a');
  for (const [part, value] of Object.entries(said)) {
    const read = colorIn(text, part);
    assert.equal(read.length, value.length, part);
    for (const [i, v] of value.entries()) assert.ok(Math.abs(read[i] - v) < 0.11 && (Math.abs(v) > 3 || Math.abs(read[i] - v) < 2e-3), `${part}: ${read} for ${value}`);
  }
  /* a log wheel's ring is its slider: a wheel that moves leaves it, and the other way round */
  assert.deepEqual(wheelsOf(withColor(withAdjust(null, { shadows: 50 }), { 'wheel-shadows': [1.1, 1, 1] })).shadows, { r: 1.1, g: 1, b: 1, m: 1.4 });
  /* what is there stays */
  const kept = withColor(withHsl(withAdjust(null, { contrast: 30, exposure: 1 }), { green: { saturation: 50 } }), { exposure: [-1] });
  assert.deepEqual(['contrast', 'exposure', 'green-saturation', 'green-hue'].map((k) => colorIn(kept, k)[0]), [30, -1, 50, 0]);
  /* one slider of a color moved leaves its others, and the other colors */
  assert.deepEqual(['green-saturation', 'green-hue'].map((k) => colorIn(withColor(kept, { 'green-hue': [25] }), k)[0]), [50, 25]);
  assert.equal(Object.keys(COLOR_PARTS).length, ADJUST_KEYS.length + HSL_COLORS.length * 3 + 3 + 3 + 3 + 4 + 2);
  assert.ok(colorFits('exposure', [1]) && !colorFits('exposure', [1, 2]) && colorFits('curve', [0, 0, 1, 1]) && !colorFits('curve', [0, 0, 1]) && !colorFits('nothing', [1]) && !colorFits('lift', [1, NaN, 1, 1]));
});

test('at a moment the table is that of the grade with the numbers of the moment written in it', () => {
  const layer = withPrimaryWheels(withCurves(withAdjust(null, { contrast: 20, saturation: 15 }), { red: [[0, 0], [0.5, 0.6], [1, 1]] }), { gain: { r: 1.1, g: 1, b: 1, m: 1 } });
  const files = [IN, { name: 'group.ctf', text: withAdjust(null, { temperature: 20 }) }, { name: 'shot-a.ctf', own: 1, text: layer }, OUT];
  const grade = movingGrade(files, { size: SIZE });
  for (const now of [{ exposure: [1.5] }, { exposure: [-1], saturation: [-100] }, { 'red-hue': [60], 'red-lightness': [-30], 'wheel-midtones': [1.1, 1, 0.9] }, {}]) {
    const whole = still([IN, files[1], { name: 'shot-a.ctf', text: withColor(layer, now) }, OUT]);
    assert.ok(far(grade.at(now), whole) < 1e-6, JSON.stringify(now));
  }
  /* put out, it does nothing, whatever moves of it */
  const out = [IN, { name: 'shot-a.ctf', own: 1, text: withOff(layer, true) }, OUT];
  assert.ok(far(movingGrade(out, { size: SIZE }).at({ exposure: [1.5] }), still([IN, OUT])) < 1e-6);
  /* no layer there yet: one is made for them */
  assert.ok(far(movingGrade([IN, { name: 'shot-b.ctf', own: 1, text: null }, OUT], { size: SIZE }).at({ exposure: [1] }), still([IN, { name: 'shot-b.ctf', text: withAdjust(null, { exposure: 1 }) }, OUT])) < 1e-6);
});

test('a filter and a LUT as strong as the moment says', () => {
  const grade = { mix: [0.8, 0.2, 0, 0.02, 0.1, 0.9, 0, 0, 0, 0.1, 0.9, -0.01], sat: 1.4, all: [0.05, 0.3, 0.6, 0.95], r: [0, 0.6, 1] };
  const at = (amount) => ({ name: `filter-warm-${Math.round(amount * 100)}.ctf`, text: filterCtf('filter/warm', 'Warm', grade, amount) });
  const moving = movingGrade([at(1)], { size: SIZE });
  for (const k of [1, 0.6, 0.25]) assert.ok(far(moving.at({ filter: [k * 100] }), still([at(k)])) < 2e-3, `filter at ${k}`);
  const plain = still([{ name: 'none.ctf', text: newCtf('none') }]);
  assert.ok(far(moving.at({ filter: [0] }), plain) < 1e-6, 'none of it');
  assert.ok(far(movingGrade([at(0.5)], { size: SIZE }).at({ filter: [25] }), still([at(0.25)])) < 3e-3, 'from a file worn at half');

  const n = 5;
  let cube = `LUT_3D_SIZE ${n}\n`;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) cube += `${[1 - r / (n - 1), g / (n - 1) / 2, b / (n - 1)].map((v) => v.toFixed(6)).join(' ')}\n`;
  const lut = { name: 'turned.cube', url: 'looks/luts/turned.cube', text: cube };
  const whole = still([lut]), half = movingGrade([lut], { size: SIZE }).at({ lut: [50] });
  assert.ok(far(half, whole.map((v, i) => (v + plain[i]) / 2)) < 1e-6);
});

test('a still: its layers by the sRGB curve, a filter and an imported LUT on the picture as shown', () => {
  const layer = withAdjust(null, { exposure: 0.5, saturation: -40 });
  const filter = { name: 'filter-warm-100.ctf', text: filterCtf('filter/warm', 'Warm', { sat: 1.3, all: [0.1, 0.5, 1] }, 1) };
  let cube = 'LUT_3D_SIZE 2\n';
  for (let i = 0; i < 8; i++) cube += `${[i & 1, (i >> 1) & 1, (i >> 2) & 1].map((v) => (v / 2).toFixed(6)).join(' ')}\n`;
  const lut = { name: 'half.cube', url: 'looks/luts/half.cube', text: cube };
  const files = [IN, { name: 'shot-a.ctf', own: 1, text: layer }, OUT, filter, lut];
  const same = [IN, { name: 'shot-a.ctf', text: withColor(layer, { exposure: [-1] }) }, OUT, filter, { name: '/projects/one/looks/luts/half.cube', text: cube }];
  assert.ok(far(movingGrade(files, { size: SIZE, picture: true }).at({ exposure: [-1] }), pictureCube(same, SIZE).data) < 1e-6);
  /* the LUT is made for what the screen shows: white is half as bright through it, by whatever address it is named */
  const { data } = pictureCube([{ name: '/projects/one/looks/luts/half.cube', text: cube }], 5);
  assert.deepEqual([...data.slice(-3)], [0.5, 0.5, 0.5]);
});

test('a still keeps its HSL grid when exposure moves, including the screen LUT at its current strength', () => {
  const text = withHsl(withAdjust(null, { exposure: 0.2 }), { red: { hue: 35, saturation: 40, lightness: -15 } });
  const files = [IN, { name: 'shot-a.ctf', own: true, text }, OUT];
  const grade = movingGrade(files, { size: SIZE, picture: true });
  const fixed = pageLut(files, SIZE);
  assert.deepEqual(grade.range, fixed.range);
  assert.equal(grade.domain, 'cct');
  assert.equal(far(grade.at({ exposure: [0.2] }), fixed.data), 0);
  const changed = grade.at({ exposure: [-1] });
  assert.ok(far(changed, fixed.data) > 0.01);
  assert.equal(far(changed, pageLut([{ name: 'shot-a.ctf', text: withAdjust(text, { exposure: -1 }) }], SIZE).data), 0);

  const cube = (gain) => 'LUT_3D_SIZE 2\n' + Array.from({ length: 8 }, (_, i) => [i & 1, (i >> 1) & 1, (i >> 2) & 1].map(v => gain * v).join(' ')).join('\n');
  const url = 'looks/luts/half.cube';
  const filtered = movingGrade([...files, { name: 'half.cube', url, text: cube(0.5) }], { size: SIZE, picture: true });
  assert.equal(far(filtered.at({ lut: [100] }), pageLut([...files, { name: url, text: cube(0.5) }], SIZE).data), 0);
  /* The cube clamps its input at white. Its unfiltered half can still be above white. */
  const half = filtered.at({ lut: [50] });
  for (let i = 0; i < half.length; i += 3) {
    const rgb = [...fixed.data.slice(i, i + 3)];
    outOfWorking(rgb);
    const [r, g, b] = rgb.map((v) => (v + Math.min(1, v) * 0.5) / 2);
    intoWorking(r, g, b, rgb);
    assert.ok(far(half.subarray(i, i + 3), rgb) < 1e-6);
  }
  assert.equal(far(movingGrade(files, { size: SIZE }).at({ exposure: [0.2] }), still(files)), 0);
});

test('a still with only keyframed HSL uses one HSL grid even at the neutral endpoint', () => {
  const files = [{ name: 'shot-a.ctf', own: true, text: null }];
  const hsl = stillHasHsl(files, ['red-hue']);
  assert.equal(hsl, true);
  assert.equal(stillHasHsl(files, ['exposure']), false);
  const grade = movingGrade(files, { size: SIZE, picture: true, hsl });
  assert.equal(far(grade.at({ 'red-hue': [0] }), pageLut([], SIZE).data), 0);
  const red = [{ name: 'shot-a.ctf', text: withHsl(null, { red: { hue: 35 } }) }];
  assert.equal(far(grade.at({ 'red-hue': [35] }), pageLut(red, SIZE).data), 0);
});

test('a page: the steps of its filter at a moment are those of the grade written so', () => {
  const layer = withAdjust(null, { contrast: 20 });
  const files = [IN, { name: 'shot-a.ctf', own: 1, text: layer }, OUT];
  const at = pageStages(gradeAt(files, { exposure: [0.7], saturation: [-50] }));
  assert.deepEqual(at, pageStages([{ name: 'shot-a.ctf', text: withColor(layer, { exposure: [0.7], saturation: [-50] }) }]));
  assert.ok(at?.stages.length);
});

test('the files a color that moves goes through', () => {
  const names = (list) => list.map((f) => `${f.standard ? '+' : ''}${f.own ? '*' : ''}${f.name}`);
  /* nothing yet, or a filter alone: what a layer needs comes with OpenFilm */
  assert.deepEqual(names(movingChain([], 'a', ['exposure']).then), ['+in-rec709.ctf', '*shot-a.ctf', '+out-rec709.ctf']);
  assert.deepEqual(names(movingChain(['looks/filter-warm-100.ctf'], 'a', ['filter']).then), ['filter-warm-100.ctf']);
  assert.deepEqual(names(movingChain(['looks/filter-warm-100.ctf'], 'a', ['filter', 'red-hue']).then), ['+in-rec709.ctf', '*shot-a.ctf', '+out-rec709.ctf', 'filter-warm-100.ctf']);
  const own = ['looks/in-rec709.ctf', 'looks/group.ctf', 'looks/shot-a.ctf', 'looks/out-rec709.ctf', 'looks/luts/film.cube'];
  assert.deepEqual(movingChain(own, 'a', ['exposure']).first, []);
  assert.deepEqual(names(movingChain(own, 'a', ['exposure']).then), ['in-rec709.ctf', 'group.ctf', '*shot-a.ctf', 'out-rec709.ctf', 'film.cube']);
  /* a camera's footage: developed first, in the copy its host makes at the file's own depth */
  const log = movingChain(['looks/in-sony-slog3.ctf', 'looks/shot-a.ctf', 'looks/out-rec709.ctf'], 'a', ['exposure']);
  assert.deepEqual(log.first, ['looks/in-sony-slog3.ctf', 'looks/out-rec709.ctf']);
  assert.deepEqual(names(log.then), ['+in-rec709.ctf', '*shot-a.ctf', 'out-rec709.ctf']);
  /* an output of its own cannot be gone back from: the footage's own input stays */
  assert.deepEqual(movingChain(['looks/in-sony-slog3.ctf', 'looks/shot-a.ctf', 'looks/out-print.ctf'], 'a', ['exposure']).first, []);

  assert.equal(ownIn(own, 'a'), 'looks/shot-a.ctf');
  assert.equal(ownIn(own, 'a-2'), 'looks/shot-a.ctf', 'split off: the layer of the clip it was one with');
  assert.equal(ownIn(['looks/shot-a.ctf', 'looks/shot-b.ctf'], 'a'), 'looks/shot-a.ctf');
  assert.equal(ownIn(['looks/in-rec709.ctf', 'looks/group.ctf', 'looks/out-rec709.ctf'], 'a'), null);
});
