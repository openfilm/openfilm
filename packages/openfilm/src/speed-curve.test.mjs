import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clockFilm, clockRange, clockSource, clockSpeed, curveAverage, curveClock, curveMoved, curveOfText, curveProblem, curveSpeedAt, curveText } from './speed-curve.mjs';

const near = (a, b, by = 1e-6, why = '') => assert.ok(Math.abs(a - b) <= by, `${why} ${a} for ${b}`);
const HERO = [[2, 1], [3, 1], [3.6, 6], [4.4, 6], [5, 1], [8, 1]];

test('a curve’s clock: it starts at the in point, ends at the out point, only goes forward, and never jumps', () => {
  const from = 2, to = 8, speed = curveAverage(HERO, from, to), length = (to - from) / speed;
  assert.ok(speed > 1 && speed < 6);
  const clock = curveClock(HERO, from, to, speed);
  near(clockSource(clock, 0), from); near(clockSource(clock, length), to);
  let last = from, pace = clockSpeed(clock, 0);
  for (let t = 0.01; t < length; t += 0.01) {
    const s = clockSource(clock, t), v = clockSpeed(clock, t);
    assert.ok(s > last, `${t}`);
    near((s - last) / 0.01, (v + pace) / 2, 0.02, `the speed it says at ${t}`);
    near(clockFilm(clock, s), t, 1e-6, 'and back');
    last = s; pace = v;
  }
  /* as it is said, at its own average: 1× at both ends, 6× in the middle */
  near(clockSpeed(clock, 0), 1); near(clockSpeed(clock, length), 1);
  assert.deepEqual(clockRange(clock, length).map((v) => Math.round(v * 1e6) / 1e6), [1, 6]);
});

test('another average speed: the same bend, brought to it', () => {
  const own = curveAverage(HERO, 2, 8), clock = curveClock(HERO, 2, 8, own * 2), length = 6 / (own * 2);
  near(clockSource(clock, length), 8);
  assert.deepEqual(clockRange(clock, length).map((v) => Math.round(v * 1e6) / 1e6), [2, 12]);
});

test('cut in two, or trimmed, each part plays what it did, though a cut falls in a ramp', () => {
  const speed = curveAverage(HERO, 2, 8), clock = curveClock(HERO, 2, 8, speed), length = 6 / speed;
  for (const at of [0.4, 1.23, 1.5, 2.2, length - 0.05]) {
    const s = clockSource(clock, at);
    const left = curveClock(HERO, 2, s, (s - 2) / at), right = curveClock(HERO, s, 8, (8 - s) / (length - at));
    for (let t = 0; t <= at; t += 0.07) near(clockSource(left, t), clockSource(clock, t), 1e-6, `left of ${at}`);
    for (let t = at; t <= length; t += 0.07) near(clockSource(right, t - at), clockSource(clock, t), 1e-6, `right of ${at}`);
  }
});

test('outside its points a curve keeps the speed at its ends', () => {
  const points = [[3, 2], [4, 0.5]];
  assert.equal(curveSpeedAt(points, 0), 2); assert.equal(curveSpeedAt(points, 9), 0.5);
  near(curveAverage(points, 0, 3), 2); near(curveAverage(points, 4, 9), 0.5);
  const clock = curveClock(points, 0, 9, curveAverage(points, 0, 9));
  near(clockSource(clock, 1), 2); near(clockFilm(clock, 2), 1);
});

test('written and read back, and what is refused', () => {
  assert.equal(curveText(HERO), '2 1, 3 1, 3.6 6, 4.4 6, 5 1, 8 1');
  assert.deepEqual(curveOfText(curveText(HERO)), HERO);
  assert.equal(curveOfText('2 1, 3'), null);
  assert.equal(curveProblem(HERO, 0.1, 100), null);
  for (const bad of [[[1, 1]], [[1, 1], [1, 2]], [[2, 1], [1, 1]], [[0, 0.01], [1, 1]], [[0, 1], [1, 200]], [[-1, 1], [1, 1]], 'x', [[0, 1], [1]]]) assert.ok(curveProblem(bad, 0.1, 100), JSON.stringify(bad));
  assert.deepEqual(curveMoved([[1, 2], [3, 4]], -2), [[0, 2], [1, 4]]);
});
