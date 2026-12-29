import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pastedStartMs, rulerTimeMs, scrubFrames, tailPasteHistory } from './timeline-scrub.ts';

test('undoing successive tail pastes pulls an out-of-bounds clock back each time, without moving an in-film choice', () => {
  const history = tailPasteHistory();
  const first = { duration: 117.467, spans: [{ id: 'original' }, { id: 'first' }] };
  const original = { duration: 108.267, spans: [{ id: 'original' }] };
  history.landed('first');
  history.landed('second');
  assert.equal(history.restoredEndMs(first, 120), 117467);
  assert.equal(history.restoredEndMs(original, 117.467), 108267);
  history.landed('again');
  assert.equal(history.restoredEndMs(original, 105), null);
  assert.equal(history.restoredEndMs(original, 120), null, 'no paste removed on this update');
});

test('seek the first frame of the saved copy only when that copy has reached the player', () => {
  const target = { atMs: 112467, clipId: 'copy' };
  const copy = { id: 'copy', at: 112.467, end: 117.467 };
  const other = { ...copy, id: 'other' };
  assert.equal(pastedStartMs(target, { duration: 117.467, spans: [other] }), null);
  assert.equal(pastedStartMs(target, { duration: 108.267, spans: [copy] }), null);
  assert.equal(pastedStartMs(target, { duration: 117.467, spans: [{ ...copy, at: 112.5 }] }), null);
  assert.equal(pastedStartMs(target, { duration: 117.467, spans: [other, copy] }), 112467);
});

test('only the unmagnetized ruler can park beyond the whole film, at the millisecond the clip will start', () => {
  // 30 fps: end 01:48:08, target 01:52:14. A paste writes whole milliseconds.
  const frame = 3374 * 1000 / 30;
  assert.equal(rulerTimeMs(frame, 108267, false), 112467);
  assert.equal(rulerTimeMs(frame, 108267, true), 108267);
  assert.equal(rulerTimeMs(frame, 115000, false), frame, 'an audio track still runs here');
  assert.equal(rulerTimeMs(1000 / 30, 33, false), 33, 'rounding at the end cannot create a gap');
});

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
