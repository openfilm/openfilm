import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PERSON_FEATHER, placeAt, placeCss, placeOf, placesOf } from './layer-place.mjs';

test('where a layer works is written and read back, each shape with the numbers it has', () => {
  for (const said of ['ellipse x 50 y 40 w 30 h 45 rotate 10 feather 20', 'linear x 50 y 50 rotate -30 feather 10', 'mirror x 50 y 50 h 30', 'rect x 20 y 50 w 30 h 40 radius 12 invert', 'person feather 15 invert', 'pen x 50 y 50 w 20 h 20 path "M0 0L1 0L1 1Z"']) assert.equal(placeCss(placeOf(said)), said);
  assert.equal(placeOf('person')?.feather, PERSON_FEATHER);
  assert.equal(placeCss(null), null);
  /* in any order, in range; none that is not understood: the layer then works everywhere */
  assert.equal(placeCss(placeOf('rect h 40 invert w 0 x 20 y 50 feather 400')), 'rect x 20 y 50 w 0.5 h 40 feather 100 invert');
  for (const bad of ['', 'none', 'blob x 1', 'rect x', 'rect x a', 'rect depth 3', 'pen x 1', 'pen path "alert(1)"', null, undefined]) assert.equal(placeOf(bad), null, String(bad));
});

test('a style’s layers each have their own, and where one is moved to', () => {
  const places = placesOf('--of-lut: url(a.ctf); --of-place-3: person; --of-place: rect x 10 y 10 w 20 h 20; --of-place-2: nowhere');
  assert.deepEqual([...places].map(([n, p]) => [n, p.shape]), [[1, 'rect'], [3, 'person']]);
  const place = /** @type {import('./layer-place.mjs').Place} */ (places.get(1));
  assert.equal(placeAt(place, { 'place-x-2': [90] }, 1), place, 'another layer’s');
  assert.deepEqual([placeAt(place, { 'place-x': [90], 'place-feather': [-5] }, 1).x, placeAt(place, { 'place-feather': [-5] }, 1).feather], [90, 0]);
  assert.equal(placesOf(undefined).size, 0);
});
