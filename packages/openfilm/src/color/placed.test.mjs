import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { withAdjust } from './adjust.mjs';
import { withOff } from './edit.mjs';
import { KEY_PLAIN, withKey } from './key.mjs';
import { movingGrade } from './moving.mjs';
import { intoWorking } from './page-grade.mjs';
import { placedGrade, throughPlaced } from './placed.mjs';

const ctf = (/** @type {string} */ name) => ({ name: `${name}.ctf`, text: readFileSync(new URL(`./transforms/${name}.ctf`, import.meta.url), 'utf8') });
const IN = ctf('in-rec709'), OUT = ctf('out-rec709'), SIZE = 33;
const COLORS = [[0.2, 0.2, 0.2], [0.5, 0.45, 0.4], [0.3, 0.5, 0.7], [0.75, 0.6, 0.5], [0.1, 0.3, 0.15]];
/** @param {number[]} a @param {number[]} b */
const far = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
/** Through one table of a whole grade. @param {Float32Array | Float64Array | number[]} data @param {number[]} rgb */
const through = (data, rgb) => throughPlaced({ size: SIZE, data: Float32Array.from([...data, ...data]), stages: [{ place: null, lo: [0, 0, 0], hi: [1, 1, 1] }], view: true }, rgb, {});

for (const picture of [false, true]) {
  const kind = picture ? 'a still' : 'a video';
  const first = { name: 'shot-a.ctf', text: withAdjust(null, { contrast: 15 }) }, second = { name: 'shot-a~2.ctf', text: withAdjust(null, { exposure: 1 }), placed: 2 };

  test(`${kind}: outside its place a layer does nothing at all, in it what it does everywhere, half in it half`, () => {
    const now = placedGrade([IN, first, second, OUT], { size: SIZE, picture }).at({});
    const without = movingGrade([IN, first, OUT], { size: SIZE, picture }).at({}), whole = movingGrade([IN, first, { ...second, placed: undefined }, OUT], { size: SIZE, picture }).at({});
    for (const rgb of COLORS) {
      assert.ok(far(throughPlaced(now, rgb, {}), through(without, rgb)) < 1e-6, `${rgb}`);
      assert.ok(far(throughPlaced(now, rgb, { 2: 1 }), through(whole, rgb)) < 0.02, `${throughPlaced(now, rgb, { 2: 1 })} for ${through(whole, rgb)}`);
      const [none, half, all] = [0, 0.5, 1].map((m) => throughPlaced(now, rgb, { 2: m }));
      assert.ok(half.every((v, i) => v > Math.min(none[i], all[i]) - 1e-3 && v < Math.max(none[i], all[i]) + 1e-3));
    }
  });

  test(`${kind}: two places, each its own; one put out does nothing; one that moves follows`, () => {
    const third = { name: 'shot-a~3.ctf', text: withAdjust(null, { exposure: -1 }), placed: 3 }, grade = placedGrade([IN, second, third, OUT], { size: SIZE, picture }).at({});
    const [plain, up, down, both] = [{}, { 2: 1 }, { 3: 1 }, { 2: 1, 3: 1 }].map((places) => throughPlaced(grade, COLORS[1], places));
    assert.ok(up[0] > plain[0] + 0.05 && down[0] < plain[0] - 0.05 && far(both, plain) < 0.02, `${plain} ${up} ${down} ${both}`);
    const out = placedGrade([IN, { ...second, text: withOff(second.text, true) }, OUT], { size: SIZE, picture }).at({});
    assert.ok(far(throughPlaced(out, COLORS[1], { 2: 1 }), throughPlaced(out, COLORS[1], {})) < 1e-6);
    const moving = placedGrade([IN, { ...second, own: 2 }, OUT], { size: SIZE, picture }), [a, b] = [0, 1.5].map((v) => throughPlaced(moving.at({ 'exposure-2': [v] }), COLORS[1], { 2: 1 })[0]);
    assert.ok(b > a + 0.1, `${a} ${b}`);
  });

  test(`${kind}: seen as what it works on, white where it does`, () => {
    const color = [0, 0, 0];
    intoWorking(0.3, 0.5, 0.7, color);
    const see = (/** @type {string} */ text) => placedGrade([IN, first, { ...second, text }, OUT], { size: SIZE, picture, view: 2 }).at({});
    assert.ok(far(throughPlaced(see(second.text), COLORS[2], { 2: 1 }), [1, 1, 1]) < 1e-3 && far(throughPlaced(see(second.text), COLORS[2], { 2: 0 }), [0, 0, 0]) < 1e-3);
    if (!picture) return;
    const keyed = see(withKey(second.text, { ...KEY_PLAIN, color: /** @type {[number, number, number]} */ (color) }));
    assert.ok(throughPlaced(keyed, COLORS[2], { 2: 1 })[0] > 0.6 && throughPlaced(keyed, COLORS[3], { 2: 1 })[0] < 0.2);
  });
}
