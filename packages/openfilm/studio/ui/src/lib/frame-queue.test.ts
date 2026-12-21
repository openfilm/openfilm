import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFrameQueue } from './frame-queue.ts';

test('one animation callback, latest job wins, high priority first, safe reentry and cancellation', () => {
  const frames: FrameRequestCallback[] = [], got: string[] = [];
  const q = createFrameQueue(fn => frames.push(fn), () => { frames.pop(); }, () => 0);
  const a = {}, b = {}, c = {}, d = {};
  q.put(a, 'bitmap', () => got.push('obsolete'));
  q.put(b, 'paint', () => got.push('meter'));
  q.put(d, 'paint', () => got.push('removed'));
  q.put(a, 'bitmap', () => got.push('wave'));
  q.put(c, 'input', () => {
    got.push('playhead');
    q.cancel(d);
    q.put(c, 'input', () => got.push('next'));
  });
  assert.equal(frames.length, 1);
  frames.shift()!(10);
  assert.deepEqual(got, ['playhead', 'meter', 'wave']);
  frames.shift()!(18);
  assert.equal(got.at(-1), 'next');
  assert.equal(frames.length, 0);
  q.put(a, 'bitmap', () => {});
  q.cancel(a);
  assert.equal(frames.length, 0);
});

test('bitmap backlog yields at high refresh and makes progress even when input is expensive', () => {
  const frames: FrameRequestCallback[] = [];
  let time = 0, count = 0;
  const q = createFrameQueue(fn => frames.push(fn), () => {}, () => time);
  q.put({}, 'input', () => {});
  frames.shift()!(0);
  for (let i = 0; i < 9; i++) q.put({}, 'bitmap', () => { time += 1; count++; });
  frames.shift()!(8);
  assert.equal(count, 3);
  q.put({}, 'input', () => { time += 10; });
  frames.shift()!(16);
  assert.equal(count, 4);
  while (frames.length) frames.shift()!(24);
  assert.equal(count, 9);
});
