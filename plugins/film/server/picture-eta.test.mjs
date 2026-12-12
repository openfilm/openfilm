import assert from 'node:assert/strict';
import test from 'node:test';
import { browserBacklog, minuteFramePace } from './picture-eta.mjs';

function sample(render, route, from, to, start, end, state = 'completed') {
  render.observe({ route, from, to, state: 'started', at: start });
  render.observe({ route, from, to, state, at: end });
}

function mixed() {
  const render = browserBacklog(0);
  for (let k = 0; k < 6; k++) {
    sample(render, 'composition', 100 * k, 100 * k + 40, k * 5000, k * 5000 + 80, 'cached');
    sample(render, 'browser', 40 + k * 10, 50 + k * 10, k * 5000, k * 5000 + 1000);
  }
  return render;
}

test('only browser work with a demonstrated backlog can raise a settled frame ETA', () => {
  const render = mixed();
  assert.equal(render.remaining(59000, 800), 800);
  // 540 native frontier - 240 native starts - 60 browser starts = 240 confirmed waiting frames.
  // Browser throughput of 50 frames/25000 ms is faster than its lifetime average.
  assert.equal(render.remaining(60000, 800), 120000);
  assert.equal(render.remaining(60000, 240000), 240000);
});

test('a pure render or a browser already ahead keeps its original ETA', () => {
  const straight = browserBacklog(0);
  for (let k = 0; k < 12; k++) sample(straight, 'direct', k*24, (k+1)*24, k*950, k*950+900);
  assert.equal(straight.remaining(65000, 1234), 1234);
  const film = mixed();
  sample(film, 'browser', 1000, 1300, 61000, 63000);
  assert.equal(film.remaining(64000, 1234), 1234);
});

test('retry, fallback, resume and out-of-order source intervals discard the proof', () => {
  for (const bad of [
    { route: 'composition', from: 0, to: 20, state: 'fallback' },
    { route: 'checkpoint', from: 600, to: 620, state: 'reused' },
    { route: 'direct', from: 501, to: 580, state: 'started' },
  ]) {
    const render = mixed();
    render.observe({ ...bad, at: 60000 });
    assert.equal(render.remaining(61000, 987), 987);
  }
});

test('one quiet output interval has bounded influence on a settled ETA; sustained changes are learned', () => {
  const pace = minuteFramePace();
  for (let i = 0; i < 60; i++) assert.equal(pace(i * 1000, i * 10, 4000), null);
  assert.equal(pace(60000, 600, 4000), 100);
  assert.ok(pace(68000, 601, 4000) < 120);
  for (let i = 1; i < 61; i++) pace(68000 + i * 1000, 601 + i, 4000);
  assert.equal(pace(129000, 662, 4000), 1000);
  assert.equal(pace(130000, 500, 4000), null);
});

test('a new total, resume counter or system clock reversal starts a fresh prediction', () => {
  const pace = minuteFramePace();
  assert.equal(pace(0, 80, 1000), null);
  assert.equal(pace(61000, 141, 1000), 1000);
  assert.equal(pace(62000, 142, 2000), null);
  assert.equal(pace(250, 143, 2000), null);
});
