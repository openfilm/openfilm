import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSnow, ledgeOf, rest } from './snow.ts';
import { wishRoof } from './wish-snow.ts';

test('at the same screen position a flake can meet the crest, slide down a shoulder, or miss the post', () => {
  const roof = wishRoof(0, 0, 112);
  const snow = createSnow(() => 0.5);
  snow.lay(200, 120, roof.ledges);
  const [back, side, front] = snow.flakes;
  for (const flake of [back, side, front]) {
    Object.assign(flake!, { x: 34, y: 20, r: 1, vy: 40, sway: 0, drag: 0, near: false });
  }
  back!.depth = 0;
  side!.depth = roof.ledges[3]!.depth![0];
  front!.depth = 0.99;
  snow.step(0.05);
  assert.equal(back!.on, roof.ledges[0]);
  assert.equal(side!.on, null);
  assert.equal(front!.on, null);
  for (let i = 0; i < 6; i++) snow.step(0.05);
  assert.ok(snow.laden('post 0') > 0);
  assert.ok(side!.vx < 0 && side!.x < 34);
  assert.equal(front!.on, null);
  assert.equal(front!.x, 34);
  assert.ok(front!.y > side!.y);
  assert.equal(roof.hides(55, 36, 0.1), true);
  assert.equal(roof.hides(55, 36, 0.95), false);
  assert.equal(roof.hides(55, 5, 0.1), false);
});

test('the projected cap follows the loaded sections at both sizes and disappears when swept', () => {
  const snow = createSnow(() => 0.5);
  const wide = wishRoof(100, 80, 56);
  snow.lay(900, 250, wide.ledges, 0.5);
  assert.ok(wide.path().startsWith('M'));
  const before = snow.laden('post ');
  const small = wishRoof(40, 60, 46);
  snow.lay(600, 250, small.ledges);
  assert.ok(Math.abs(snow.laden('post ') - before) < 0.1);
  assert.ok(small.path().endsWith('Z'));
  snow.hand([36, 69], [92, 69], 0.1);
  assert.ok(snow.flakes.some(flake => flake.grain));
  assert.ok(snow.laden('post ') < before * 0.1);
  assert.equal(small.path(), '');
  rest(small.ledges[0]!, 54, 1.2);
  assert.match(small.path(), /^M[\d Q.]+Z$/);
});

test('shaking the post sheds snow onto the composer, removing the post leaves no suspended surface', () => {
  let seed = 17;
  const snow = createSnow(() => (seed = seed * 16807 % 2147483647) / 2147483647);
  const roof = wishRoof(100, 100, 56);
  const composer = ledgeOf('composer', [[0, 152], [400, 152]], 9, 0, [roof.drift])!;
  snow.fall(0);
  snow.lay(400, 210, [...roof.ledges, composer], 0.5);
  composer.snow.fill(0);
  snow.shake('post ', 1);
  assert.equal(roof.path(), '');
  assert.equal(snow.laden('composer'), 0);
  snow.lay(400, 210, [composer]);
  assert.equal(snow.ledges.length, 1);
  for (let i = 0; i < 120; i++) snow.step(1 / 30);
  assert.ok(snow.laden('composer') > 0);
});
