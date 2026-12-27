import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collectPlate, translation } from './erase-plate.mjs';

const w = 96, h = 64, center = (h / 2 * w + w / 2) * 4;
const signal = new AbortController().signal;
const noModel = () => assert.fail('A reference picture covers the selection.');
const frame = (value, covered = false) => {
  const rgba = Buffer.alloc(w * h * 4);
  for (let i = 0; i < rgba.length; i += 4) rgba.fill(value, i, i + 3);
  if (covered) rgba[center + 3] = 255;
  return rgba;
};

test('prefer an explicit reference outside the automatic samples, except where it is masked', async () => {
  for (const covered of [false, true]) {
    const plate = collectPlate(w, h, 25, { reference: 1 });
    for (let i = 0; i < 25; i++) plate.add(frame(i === 1 ? 94 : 82, i === 0 || i === 1 && covered));
    const overlay = await plate.finish(signal, noModel);
    assert.equal(overlay(0)[center], covered ? 82 : 94);
  }
});

test('paint and protect affect only the indicated frame, in stroke order', async () => {
  const stroke = { frame: 0, keep: false, radius: .08, points: [[.25, .5], [.75, .5]] };
  const plate = collectPlate(w, h, 2, { strokes: [stroke, { ...stroke, keep: true, points: [[.5, .5]] }] });
  plate.add(frame(50, true));
  plate.add(frame(50));
  const overlay = await plate.finish(signal, noModel);
  assert.equal(overlay(0)[center + 3], 0);
  assert.equal(overlay(0)[center + 12 * 4 + 3], 255);
  assert.equal(overlay(1)[center + 12 * 4 + 3], 0);
  assert.throws(() => collectPlate(w, h, 2, { reference: 2 }), /reference/);
  for (const bad of [{ frame: -1 }, { points: [[2, 1]] }, { radius: 1 }, { points: [] }, { points: Array(8193).fill([0, 0]) }])
    assert.throws(() => collectPlate(w, h, 2, { strokes: [{ ...stroke, ...bad }] }), /correction/);
});

test('fixed brush corrections span the shot and individual frames can override them', async () => {
  const stroke = { frame: 0, keep: false, radius: .08, points: [[.5, .5]] };
  // Cover the feathered edge too, so frame zero supplies the entire clean donor.
  const plate = collectPlate(w, h, 3, { strokes: [{ ...stroke, keep: true, radius: .12 }, { ...stroke, all: true }] });
  for (let i = 0; i < 3; i++) plate.add(frame(42));
  const overlay = await plate.finish(signal, noModel);
  assert.equal(overlay(0)[center + 3], 0);
  assert.equal(overlay(1)[center + 3], 255);
  assert.equal(overlay(2)[center + 3], 255);
});

test('a persistent hole is filled once and reused for every picture', async () => {
  const plate = collectPlate(w, h, 4);
  for (let i = 0; i < 4; i++) plate.add(frame(30, true));
  let calls = 0;
  const overlay = await plate.finish(signal, (rgb, mask) => {
    calls++;
    assert.equal(rgb.length, 512 * 512 * 3);
    assert.ok(mask.includes(255) && mask.includes(0));
    return rgb.fill(64);
  });
  for (let i = 0; i < 4; i++) {
    const rgba = overlay(i);
    assert.equal(rgba[center], 64);
    assert.equal(rgba[center + 4], 30);
    assert.equal(rgba[center + 7], 0);
  }
  assert.equal(calls, 1);
});

test('motion estimation follows a small pan and rejects an abrupt cut', () => {
  const picture = shift => {
    const rgba = frame(0);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const color = ((Math.floor((x + shift) / 9) + Math.floor(y / 13)) % 2) * 140;
      const index = (y * w + x) * 4;
      rgba.fill(color, index, index + 3);
    }
    return rgba;
  };
  const still = { x: 0, y: 0 };
  assert.deepEqual(translation(picture(0), picture(3), w, h, still), { x: 3, y: 0 });
  assert.throws(() => translation(frame(10), frame(180), w, h, still), /eraseMotion/);
});
