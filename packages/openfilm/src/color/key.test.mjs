import assert from 'node:assert/strict';
import { test } from 'node:test';
import { withAdjust } from './adjust.mjs';
import { parseColorTransform } from './ctf.mjs';
import { elementsOf } from './edit.mjs';
import { KEY_PLAIN, keyOf, keyWeight, withKey } from './key.mjs';
import { compile } from './ops.mjs';
import { intoWorking } from './page-grade.mjs';

/** @param {string} hex @returns {[number, number, number]} */
const cct = (hex) => { const v = [0, 0, 0]; intoWorking(...(/** @type {[number, number, number]} */ ([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255))), v); return /** @type {[number, number, number]} */ (v); };
const SKY = cct('#627a9d'), LEAF = cct('#578043'), GREY = cct('#7a7a79');
/** @type {import('./key.mjs').ColorKey} */
const KEY = { ...KEY_PLAIN, color: SKY };

test('a key is written into a layer, changed there and taken out, the rest of it as it was', () => {
  const layer = withAdjust(null, { exposure: 1, contrast: 20 }, 'shot-a');
  const keyed = withKey(layer, { ...KEY, invert: true }, 'shot-a');
  const back = /** @type {import('./key.mjs').ColorKey} */ (keyOf(keyed));
  assert.ok(back.color.every((v, i) => Math.abs(v - SKY[i]) < 1e-4));
  assert.deepEqual({ ...back, color: SKY }, { ...KEY, invert: true });
  assert.equal(withKey(keyed, null), layer);
  assert.equal(elementsOf(withKey(keyed, { ...KEY, hue: 40 })).length, elementsOf(keyed).length, 'one, not two');
  assert.deepEqual([keyOf(layer), keyOf(null)], [null, null]);
  assert.ok(keyOf(withKey(null, KEY, 'shot-b')), 'in a layer with nothing else');
});

test('how much a color counts: near the one picked whole, less past each range, the others not', () => {
  const near = keyWeight(KEY);
  assert.equal(near(...SKY), 1);
  assert.ok(near(...LEAF) < 0.02 && near(...GREY) < 0.1);
  assert.equal(keyWeight({ ...KEY, invert: true })(...SKY), 0);
  /* all of a range: it says nothing */
  const any = keyWeight({ ...KEY, hue: 100, saturation: 100, brightness: 100 });
  for (const c of [SKY, LEAF, GREY]) assert.equal(any(...c), 1);
  const wide = keyWeight({ ...KEY, hue: 60 })(...LEAF);
  assert.ok(wide > near(...LEAF), `${wide}`);
});

test('a layer with a key does what it does to those colors alone', () => {
  const layer = withAdjust(null, { exposure: 1 }), out = [0, 0, 0], all = [0, 0, 0];
  const keyed = compile(parseColorTransform(withKey(layer, KEY), 'k.ctf')), plain = compile(parseColorTransform(layer, 'p.ctf'));
  keyed(...SKY, out); plain(...SKY, all);
  assert.ok(out.every((v, i) => Math.abs(v - all[i]) < 1e-4), `${out} for ${all}`);
  keyed(...LEAF, out);
  assert.ok(out.every((v, i) => Math.abs(v - LEAF[i]) < 0.005), `${out} for ${LEAF}`);
});
