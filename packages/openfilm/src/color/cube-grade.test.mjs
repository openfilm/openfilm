import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gradeOfCube, readCube } from './cube-grade.mjs';

/** A table of `size` points a side, `of` a colour for a colour. */
const cube = (of, size = 17, head = '') => {
  const lines = [`${head}LUT_3D_SIZE ${size}`];
  for (let b = 0; b < size; b += 1) for (let g = 0; g < size; g += 1) for (let r = 0; r < size; r += 1) lines.push(of([r, g, b].map((v) => v / (size - 1))).map((v) => Math.min(1, Math.max(0, v)).toFixed(6)).join(' '));
  return lines.join('\n');
};
const near = (a, b, by) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= by, `${a} against ${b}`));
/** A colour through a grade, as the filter draws it: the mix, then a curve a channel. */
const through = ({ mix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], r, g, b }, rgb) => [r, g, b].map((curve, c) => {
  const x = Math.min(1, Math.max(0, mix[c * 4] * rgb[0] + mix[c * 4 + 1] * rgb[1] + mix[c * 4 + 2] * rgb[2] + mix[c * 4 + 3])) * 16;
  const low = Math.min(15, Math.floor(x));
  return curve[low] + (curve[low + 1] - curve[low]) * (x - low);
});

test('a table that changes nothing is a grade that changes nothing', () => {
  const { grade, off } = gradeOfCube(cube((rgb) => rgb));
  assert.equal(grade.mix, undefined);
  near(grade.r, Array.from({ length: 17 }, (_, i) => i / 16), 0.001);
  assert.ok(off < 0.001);
});

test('a black and white table, a warm one and one of a mix and curves are met', () => {
  for (const look of [
    ([r, g, b]) => Array(3).fill(0.3 * r + 0.59 * g + 0.11 * b),
    ([r, g, b]) => [r ** 0.8, g, b ** 1.3],
    ([r, g, b]) => [(0.8 * r + 0.2 * g) ** 0.9, 0.1 * r + 0.8 * g + 0.1 * b, 0.1 + 0.8 * (0.3 * g + 0.7 * b)],
  ]) {
    const { grade, off } = gradeOfCube(cube(look));
    assert.ok(off < 0.02, String(off));
    for (const rgb of [[0.2, 0.5, 0.8], [0.9, 0.3, 0.1], [0.5, 0.5, 0.5]]) near(through(grade, rgb), look(rgb), 0.05);
  }
});

test('greys are the table\'s own, and what a grade can not say is told by how far off it is', () => {
  /* red alone turned to blue: no mix and no curves do that and leave the rest */
  const { grade, off } = gradeOfCube(cube(([r, g, b]) => (r > 0.7 && g < 0.3 && b < 0.3 ? [0, 0, 1] : [r * 0.9, g * 0.9, b * 0.9])));
  near(through(grade, [0.5, 0.5, 0.5]), [0.45, 0.45, 0.45], 0.002);
  assert.ok(off > 0.05, String(off));
});

test('a table of its own range and a table of one curve are read; words are not', () => {
  near(readCube(cube((rgb) => rgb, 5, 'DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\n'))([1, 0.5, 0]), [0.5, 0.25, 0], 0.001);
  near(readCube('LUT_1D_SIZE 3\n0 0 0\n0.8 0.5 0.2\n1 1 1')([0.5, 0.5, 0.25]), [0.8, 0.5, 0.1], 0.001);
  assert.throws(() => gradeOfCube('not a table'));
});
