import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boxTop, createSnow, ledgeOf, rest, roundsTop, settle, type Snow } from './snow.ts';

/* the same numbers every time */
const dice = (seed = 7) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
const run = (snow: Snow, seconds: number) => { for (let n = 0; n < seconds * 30; n += 1) snow.step(1 / 30); };
const lying = (snow: Snow, name: string) => snow.ledges.find((ledge) => ledge.name === name)!.snow.reduce((sum, one) => sum + one, 0);
const composer = () => ledgeOf('composer', boxTop(100, 900, 200, 24), 7)!;
const back = () => ledgeOf('sheep', roundsTop([[400, 170, 12], [416, 168, 12]]), 3)!;

test('what is in the way of the flakes grows white, never more than it holds, and nothing else does', () => {
  const snow = createSnow(dice());
  snow.lay(1000, 230, [composer(), back()]);
  assert.equal(lying(snow, 'composer'), 0);
  run(snow, 60);
  const early = lying(snow, 'composer');
  assert.ok(early > 0 && lying(snow, 'sheep') > 0);
  run(snow, 120);
  assert.ok(lying(snow, 'composer') > early);
  for (const ledge of snow.ledges) ledge.snow.forEach((much, n) => assert.ok(much >= 0 && much <= ledge.most + 1e-4, `${ledge.name} ${n}: ${much}`));
  for (const one of snow.flakes) for (const value of [one.x, one.y, one.vx, one.vy]) assert.ok(Number.isFinite(value));
  assert.ok(snow.flakes.every((one) => one.x < 100 || one.x > 900 || one.y < 230), 'none falls through the composer');
});

test('a flake that has come down is as large as the one that fell, and stays so', () => {
  const ledge = composer(), wide = () => ledge.snow.filter((much) => much > 0.05).length, much = () => ledge.snow.reduce((sum, one) => sum + one, 0);
  for (const r of [0.8, 1.2, 1.7]) {
    ledge.snow.fill(0);
    rest(ledge, 500.3, r);
    const before = wide();
    assert.ok(before <= 2 * r + 2 && Math.abs(much() - Math.PI * r * r) < 0.01, `${r}: ${before} ${much()}`);
    for (let n = 0; n < 60 * 30; n += 1) settle(ledge, 1 / 30);
    assert.ok(wide() <= before && Math.max(...ledge.snow) <= 2 * r, `${r}: ${wide()}`);
  }
});

test('they lie one beside and upon the other: a ledge gets no more than what falls, and none stands on another like a tower', () => {
  const snow = createSnow(dice());
  snow.lay(1000, 230, [composer()]);
  const [ledge] = snow.ledges;
  let before = 0;
  for (let n = 0; n < 90 * 30; n += 1) {
    snow.step(1 / 30);
    const now = lying(snow, 'composer');
    /* a few may come to rest in the same moment */
    assert.ok(now - before < 4 * Math.PI * 1.7 * 1.7, `${now - before} at once`);
    before = now;
  }
  assert.ok(before > 50);
  assert.ok(Math.max(...ledge!.snow) < 7 && ledge!.snow.filter((much) => much > 0.05).length > 150);
  assert.ok(ledge!.snow.slice(0, 3).every((much) => much < 1), 'on the round of a corner nothing stays');
});

test('a hand sweeps the snow off where it goes and carries the flakes along; one that rests does nothing', () => {
  const snow = createSnow(dice());
  snow.lay(1000, 230, [composer()], 1);
  const [ledge] = snow.ledges, at = (x: number) => ledge!.snow[Math.round(x - 100)]!;
  const there = at(500), far = at(700), before = snow.flakes.length;
  snow.hand([500, 197], [500, 197], 0.016);
  assert.equal(at(500), there);
  snow.hand([420, 197], [560, 197], 0.016);
  for (const x of [430, 460, 500, 550]) assert.ok(at(x) < there * 0.3, `${x}`);
  assert.equal(at(700), far);
  assert.ok(snow.flakes.length > before, 'it flies up as grains');
  run(snow, 20);
  assert.ok(snow.flakes.filter((one) => one.grain).length < 4 && snow.dust.length === 0, 'and they come down again');
  assert.ok(at(460) + at(500) < there, 'little of it where it was');
});

test('a knock lifts what lies above it, and a shake clears what is named', () => {
  const snow = createSnow(dice());
  snow.lay(1000, 230, [composer(), back()], 1);
  const all = lying(snow, 'composer'), sheep = snow.laden('sheep');
  snow.knock('composer', 300);
  assert.ok(lying(snow, 'composer') < all && lying(snow, 'composer') > all * 0.85);
  assert.equal(snow.laden('sheep'), sheep);
  snow.shake('sheep');
  assert.ok(snow.laden('sheep') < sheep * 0.2);
  for (let n = 0; n < 400; n += 1) { snow.lay(1000, 230, [composer(), back()], 1); snow.knock('composer', 300 + n); }
  assert.ok(snow.flakes.filter((one) => one.grain).length <= 400, 'however often it is knocked');
});

test('what is shaken off is what flies: none of it is gone at once', () => {
  const snow = createSnow(dice());
  snow.lay(1000, 230, [composer()], 0.34);
  const before = lying(snow, 'composer');
  snow.shake('composer', 1);
  const flying = snow.flakes.filter((one) => one.grain).reduce((sum, one) => sum + Math.PI * one.r * one.r, 0);
  assert.equal(lying(snow, 'composer'), 0);
  assert.ok(Math.abs(flying - before) < before * 0.2, `${flying} of ${before}`);
});

test('a ledge that is moved or made narrower keeps its snow; a new one is strewn as asked', () => {
  const snow = createSnow(dice());
  snow.lay(1000, 230, [composer()], 0.6);
  const share = snow.laden('composer');
  assert.ok(share > 0.3 && share < 0.95);
  snow.lay(700, 230, [ledgeOf('composer', boxTop(40, 660, 210, 24), 7)!, back()]);
  assert.ok(Math.abs(snow.laden('composer') - share) < 0.12);
  assert.equal(snow.laden('sheep'), 0);
  assert.equal(ledgeOf('none', [], 3), null);
});

test('at first it lies as if it had long snowed: smooth, deep where it is level, thin to the ends, and drifted against what stands there', () => {
  const snow = createSnow(dice()), ledge = ledgeOf('composer', boxTop(100, 900, 200, 24), 9, 0.002, [[800, 3, 13]])!;
  snow.lay(1000, 230, [ledge], 0.5);
  const at = (x: number) => ledge.snow[x - 100]!, level = Array.from(ledge.snow.slice(40, 660));
  assert.ok(Math.min(...level) > 2 && Math.max(...level) < 7.5, `${Math.min(...level)} ${Math.max(...level)}`);
  assert.ok(level.every((much, n) => !n || Math.abs(much - level[n - 1]!) < 0.15), 'no grain stands out');
  assert.ok(at(102) < 1 && at(898) < 1);
  assert.ok(at(800) > at(760) + 1, 'a drift');
  assert.equal(ledge.shown, 1);
});

test('snow that is too steep slides until it is not, and none of it is lost', () => {
  const ledge = ledgeOf('composer', [[0, 100], [300, 100]], 20, 0)!, much = () => ledge.snow.reduce((sum, one) => sum + one, 0) + ledge.over[0] + ledge.over[1];
  ledge.snow.fill(9, 100, 200);
  const before = much();
  for (let n = 0; n < 200; n += 1) settle(ledge, 0.1);
  assert.ok(Math.abs(much() - before) < 0.5, `${before} ${much()}`);
  for (let n = 3; n < 300; n += 1) assert.ok(Math.abs(ledge.snow[n]! - ledge.snow[n - 3]!) < 3.6, `${n}`);
  assert.ok(ledge.snow[150]! > 8 && ledge.snow[95]! > 0.5 && ledge.snow[60] === 0);
});

test('the wake of a hand turns the flakes about it and dies down; nothing is reckoned where nothing happens', () => {
  const pace = (snow: Snow) => { const near = snow.flakes.filter((one) => Math.hypot(one.x - 500, one.y - 100) < 70); return near.reduce((sum, one) => sum + Math.abs(one.vx), 0) / Math.max(1, near.length); };
  const snow = createSnow(dice(11));
  snow.lay(1000, 230, []);
  run(snow, 3);
  const still = pace(snow);
  for (let n = 0; n < 8; n += 1) { snow.hand([440 + n * 14, 100], [454 + n * 14, 100], 0.033); snow.step(1 / 30); }
  assert.ok(pace(snow) > still * 1.8, `${still} ${pace(snow)}`);
  const ledge = composer();
  snow.lay(1000, 230, [ledge]);
  ledge.awake = -1;
  const { version } = snow;
  snow.step(1 / 30);
  assert.ok(snow.version - version <= 1);
});
