// A grade baked as it is changed (draft.mjs): the rough table has the whole one's own points, the whole one is exactly
// what `bake` makes, on a video and a still, whichever file changes and however often.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { filterCtf, withAdjust } from './adjust.mjs';
import { parseColorTransform } from './ctf.mjs';
import { draftBaker } from './draft.mjs';
import { bake } from './ops.mjs';
import { pictureCube } from './page-grade.mjs';

const transform = (name) => readFileSync(new URL(`transforms/${name}`, import.meta.url), 'utf8');
const IN = { name: '/looks/in-rec709.ctf', text: transform('in-rec709.ctf') }, OUT = { name: '/looks/out-rec709.ctf', text: transform('out-rec709.ctf') };
const layer = (how, name = 'shot-a') => ({ name: `/looks/${name}.ctf`, text: withAdjust(null, how) });
const FILTER = { name: '/looks/filter-warm-100.ctf', text: filterCtf('filter/warm', 'Warm', { mix: [0.9, 0.1, 0, 0.02, 0.05, 0.95, 0, 0, 0, 0.1, 0.9, -0.01], sat: 1.3, all: [0.03, 0.3, 0.62, 0.97] }, 1) };
const whole = (grade) => { for (let i = 0; i < 20; i++) { const made = grade.more(); if (made) return made; } throw new Error('never whole'); };
const every2 = (data) => { const out = []; for (let b = 0; b < 33; b += 2) for (let g = 0; g < 33; g += 2) for (let r = 0; r < 33; r += 2) { const n = 3 * (r + 33 * (g + 33 * b)); out.push(data[n], data[n + 1], data[n + 2]); } return Float32Array.from(out); };

test('a grade changed again and again: rough at once, then the very table a bake makes', () => {
  const baker = draftBaker();
  const chains = [
    [IN, layer({ exposure: 0.4 }), OUT], [IN, layer({ exposure: 0.5 }), OUT], [IN, layer({ exposure: 0.5, contrast: 40 }), OUT],
    /* a second layer over it, then the first again, then a filter after them, and none of it */
    [IN, layer({ exposure: 0.5 }), layer({ saturation: 30 }, 'shot-a~2'), OUT], [IN, layer({ exposure: 0.5 }), layer({ saturation: 60 }, 'shot-a~2'), OUT],
    [IN, layer({ exposure: -0.5 }), layer({ saturation: 60 }, 'shot-a~2'), OUT, FILTER], [FILTER], [],
  ];
  for (const files of chains) {
    const grade = baker.grade(files), { lut } = bake(files.flatMap((f) => parseColorTransform(f.text, f.name)), { size: 33 });
    assert.equal(grade.rough.size, 17);
    assert.deepEqual(grade.rough.data, every2(lut));
    assert.deepEqual(whole(grade), { size: 33, data: lut });
  }
});

test('a still’s grade the same, its input and output left out', () => {
  const baker = draftBaker();
  for (const files of [[IN, layer({ exposure: 0.4 }), OUT, FILTER], [IN, layer({ exposure: 0.6 }), OUT, FILTER], [FILTER, layer({ contrast: 20 })], [IN, layer({}), OUT, FILTER]]) {
    const grade = baker.grade(files, { picture: true }), { data } = pictureCube(files, 33);
    assert.deepEqual(grade.rough.data, every2(data));
    assert.deepEqual(whole(grade).data, data);
  }
});

test('a file that cannot be read is an Error, and the next grade is baked', () => {
  const baker = draftBaker();
  assert.throws(() => baker.grade([IN, { name: '/looks/shot-a.ctf', text: '<ProcessList><Nope/></ProcessList>' }, OUT]));
  const files = [IN, layer({ exposure: 1 }), OUT];
  assert.deepEqual(whole(baker.grade(files)).data, bake(files.flatMap((f) => parseColorTransform(f.text, f.name)), { size: 33 }).lut);
});
