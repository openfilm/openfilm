import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrubFrames } from './timeline-scrub.ts';

function gesture() {
  const queued = new Map<number, FrameRequestCallback>();
  const positions: number[] = [];
  const previews: number[] = [];
  let id = 0, ms = 0;
  const frames = scrubFrames(
    () => ms,
    t => positions.push(t),
    t => previews.push(t),
    fn => { queued.set(id, fn); return id++; },
    key => { queued.delete(key); },
  );
  return {
    frames, positions, previews, queued,
    move(t: number) { ms = t; frames.queue(); },
    set(t: number) { ms = t; },
    show(at: number) {
      const callbacks = [...queued.values()];
      queued.clear();
      for (const fn of callbacks) fn(at);
    },
  };
}

test('a high refresh display previews each changed frame, including the last reversal before a rest', () => {
  const g = gesture();
  assert.equal(g.frames.initial, 0);
  for (let i = 1; i <= 100; i++) g.move(i);
  assert.equal(g.queued.size, 1);
  g.show(8);
  g.move(67);
  g.show(16);
  g.move(33);
  g.show(24);
  assert.deepEqual(g.previews, [100, 67, 33]);
  // The content can scroll under a stationary pointer without a new move.
  g.frames.queue();
  g.set(100);
  g.show(32);
  g.move(100);
  g.show(40);
  assert.deepEqual(g.positions, [100, 67, 33, 100, 100]);
  assert.deepEqual(g.previews, [100, 67, 33, 100]);
  assert.equal(g.frames.finish(), 100, 'commit even on the last previewed frame');
});

test('release wins before the first animation callback, including a zero frame handle', () => {
  const g = gesture();
  g.move(120);
  const stale = g.queued.get(0)!;
  g.set(87.25);
  assert.equal(g.frames.finish(), 87.25);
  assert.equal(g.queued.size, 0);
  stale(10);
  g.move(340);
  g.show(20);
  assert.deepEqual(g.positions, []);
  assert.deepEqual(g.previews, []);
});

test('replacing a gesture or unmounting cancels pending movement without posting a preview', () => {
  const g = gesture();
  g.move(33);
  g.show(16);
  g.move(67);
  g.frames.stop();
  g.frames.stop();
  g.show(33);
  assert.deepEqual(g.previews, [33]);
  assert.equal(g.queued.size, 0);
});
