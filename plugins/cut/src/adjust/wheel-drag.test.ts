import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wheelAt, wheelColor, withPrimaryWheels, primaryWheelsOf, withWheels, wheelsOf } from 'openfilm/color';
import { angleOf, dragColor, editWheel } from './wheel-drag.ts';

const plain = { r: 1, g: 1, b: 1, m: 1.27 };
const green = wheelAt(plain, 1 / 3, 0.6);
const close = (n: number, v: number) => assert.ok(Math.abs(n - v) < 0.0006, `${n} ≠ ${v}`);

test('hue lock projects onto one ray, stops at neutral, and never flips to the opposite hue', () => {
  const { hue, far } = wheelColor(green);
  const a = angleOf(hue), x = Math.cos(a), y = Math.sin(a);
  const result = dragColor('hue', hue, far, 0.2 * x - y, 0.2 * y + x);
  close(result.far, 0.2);
  close(result.hue, 1 / 3);
  assert.equal(dragColor('hue', hue, far, -x, -y).far, 0);
  assert.equal(dragColor('hue', hue, far, 2 * x, 2 * y).far, 1);
});

test('strength lock keeps the radius through the center and round a turn, free drag changes both', () => {
  const a = angleOf(0.75);
  const point = [0.2 * Math.cos(a), 0.2 * Math.sin(a)] as const;
  assert.deepEqual(dragColor('strength', 0.3, 0.6, 0, 0), { hue: 0.3, far: 0.6 });
  const turn = dragColor('strength', 0.3, 0.6, ...point);
  close(turn.hue, 0.75); close(turn.far, 0.6);
  const free = dragColor('free', 0.3, 0.6, ...point);
  close(free.hue, 0.75); close(free.far, 0.2);
});

test('disc and brightness stay independent in other shots, both primary and log, including a neutral shot', () => {
  const target = wheelAt({ ...plain, m: 0.7 }, 0.7, 0.25);
  for (const lock of ['free', 'hue', 'strength'] as const) {
    assert.deepEqual(editWheel(green, target, 'line', lock), { ...green, m: 0.7 });
    const change = editWheel(green, target, 'disc', lock);
    const a = primaryWheelsOf(withPrimaryWheels(null, { gain: change })).gain;
    const b = wheelsOf(withWheels(null, { shadows: change })).shadows;
    for (const saved of [a, b]) {
      close(saved.m, 1.27);
      close(wheelColor(saved).hue, lock === 'hue' ? 1 / 3 : 0.7);
      close(wheelColor(saved).far, lock === 'strength' ? 0.6 : 0.25);
    }
    if (lock !== 'free') assert.deepEqual(editWheel(plain, target, 'disc', lock), plain);
  }
});
