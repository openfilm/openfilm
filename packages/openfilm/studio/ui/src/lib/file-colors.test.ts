import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FILE_COLORS, sampleColors } from './file-color-sample.ts';

test('the colors in the file filter each find their own swatch', () => {
  for (const [name, hex] of Object.entries(FILE_COLORS)) {
    const rgb = hex.slice(1).match(/../g)!.map(value => parseInt(value, 16));
    assert.deepEqual(sampleColors(new Uint8ClampedArray([...rgb, 255])), [name]);
  }
});

test('neutral tints and pink highlights stay distinct from saturated red', () => {
  assert.deepEqual(sampleColors(new Uint8ClampedArray([
    247, 242, 238, 255, 125, 124, 128, 255, 255, 192, 203, 255, 214, 12, 35, 255,
  ])), ['white', 'gray', 'pink', 'red']);
});

test('colored regions count by visible area, ignoring transparent borders and stray highlights', () => {
  const red = [230, 12, 0, 255], blue = [0, 42, 235, 255];
  const clear = new Uint8ClampedArray(200);
  assert.deepEqual(sampleColors(clear), []);
  assert.deepEqual(sampleColors(new Uint8ClampedArray([
    ...clear, ...Array(8).fill(blue).flat(), ...Array(2).fill(red).flat(), 245, 242, 228, 255, 25, 240, 36, 100,
  ])), ['blue', 'red']);
});
