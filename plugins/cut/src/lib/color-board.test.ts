import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wheelsOf, withWheels, type Wheel } from 'openfilm/color';
import { overallOf } from '../adjust/overall.ts';
import { BOARD_ZONES, REST, pushOf, pushed } from './color-board.ts';

const PLAIN: Wheel = { r: 1, g: 1, b: 1, m: 1 };

test('a push is the wheel\'s: toward a color, or away from it, and read back as it was set', () => {
  const red = pushed('shadows', { ...PLAIN, m: 1.2 }, { angle: 0, amount: 50 });
  assert.ok(red.r > 1.05 && red.g < 1 && Math.abs(red.g - red.b) < 1e-9 && red.m === 1.2, JSON.stringify(red));
  const away = pushed('shadows', PLAIN, { angle: 0, amount: -50 });
  assert.ok(away.r < 0.95 && away.g > 1, 'less red');
  for (const zone of BOARD_ZONES) for (const push of [{ angle: 35, amount: 40 }, { angle: 35, amount: -40 }, { angle: 305, amount: 12 }, { angle: 359, amount: -3 }]) {
    const w = pushed(zone, PLAIN, push), kept = zone === 'overall' ? w : wheelsOf(withWheels(null, { [zone]: w }))[zone];
    assert.deepEqual(pushOf(zone, kept, push), push, `${zone} ${JSON.stringify(push)}`);
  }
});

test('a wheel set elsewhere shows where it is; one that pushes nothing keeps the angle its puck had', () => {
  const w = pushed('highlights', PLAIN, { angle: 60, amount: 30 });
  assert.deepEqual(pushOf('highlights', w), { angle: 60, amount: 30 });
  assert.deepEqual(pushOf('highlights', w, { angle: 60, amount: 80 }), { angle: 60, amount: 30 }, 'an undo');
  assert.deepEqual(pushOf('highlights', w, { angle: 240, amount: -80 }), { angle: 240, amount: -30 }, 'on the side it was pushed from');
  assert.deepEqual(pushOf('highlights', PLAIN), REST.highlights);
  assert.deepEqual(pushOf('highlights', PLAIN, { angle: 77, amount: 30 }), { angle: 77, amount: 0 });
});

test('the whole picture\'s push is its white balance, within its range', () => {
  const cold = overallOf(pushed('overall', PLAIN, { angle: 220, amount: 60 }));
  assert.ok(cold.temperature < -30, JSON.stringify(cold));
  const { tint } = overallOf(pushed('overall', PLAIN, { angle: 120, amount: 100 }));
  assert.equal(tint, -100);
  assert.ok(pushOf('overall', pushed('overall', PLAIN, { angle: 120, amount: 100 })).amount < 100, 'the puck goes as far as it does');
});
