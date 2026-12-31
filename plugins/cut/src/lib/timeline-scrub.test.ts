import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pastedStartMs, rulerTimeMs, savedTailPaste, scrubFrames, scrubReports } from './timeline-scrub.ts';

test('a long ruler drag publishes the most recent cumulative spans and one Layers refresh on release', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const changes: [number | undefined, boolean][] = [];
  const reports = scrubReports<number>((spans, shown) => changes.push([spans, shown]));
  reports.learned(1);
  t.mock.timers.tick(90);
  reports.moving(true);
  for (let i = 2; i <= 100; i++) {
    reports.learned(i);
    reports.appeared();
    t.mock.timers.tick(130);
  }
  assert.equal(reports.dragging, true);
  assert.deepEqual(changes, []);
  reports.moving(false);
  reports.moving(false);
  t.mock.timers.tick(500);
  assert.equal(reports.dragging, false);
  assert.deepEqual(changes, [[100, true]]);
  reports.appeared();
  assert.deepEqual(changes.at(-1), [undefined, true]);
});

test('reloading supersedes queued page reports and the normal batch period resumes after a scrub', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const changes: [string | undefined, boolean][] = [];
  const reports = scrubReports<string>((spans, shown) => changes.push([spans, shown]));
  reports.moving(true);
  reports.learned('old film');
  reports.appeared();
  reports.clear();
  reports.learned('new film');
  t.mock.timers.tick(200);
  assert.deepEqual(changes, []);
  reports.moving(false);
  assert.deepEqual(changes, [['new film', false]]);
  reports.learned('first');
  t.mock.timers.tick(110);
  reports.learned('second');
  t.mock.timers.tick(10);
  reports.learned('cancelled');
  reports.clear();
  t.mock.timers.tick(200);
  assert.deepEqual(changes, [['new film', false], ['second', false]]);
});

test('the group start and the first copied media can differ, and captions alone have no media to wait for', () => {
  const clip = (id: string, at: number) => ({ id, src: 'card.svg', at });
  const before = { tracks: [{ clips: [clip('old', 5)] }] };
  const after = { tracks: [
    { hidden: true, clips: [clip('hidden', 5)] },
    { clips: [clip('unrelated', 4.5), { ...clip('off', 5), disabled: true as const }, clip('later', 7), clip('copy', 5.5)] },
    ...before.tracks,
  ] };
  const target = savedTailPaste(4500, before, after, new Set([5000, 5500, 7000]));
  assert.deepEqual(target, { state: 'saved', atMs: 4500, clipId: 'copy', clipAtMs: 5500 });
  assert.ok(target?.state === 'saved');
  assert.equal(pastedStartMs(target, { duration: 8, spans: [{ id: 'copy', at: 5.5, end: 7 }] }), 4500);
  assert.equal(savedTailPaste(4500, before, after, new Set()), null);
  assert.equal(savedTailPaste(4500, before, after, new Set([5000])), null);
});

test('seek the first frame of the saved copy only when that copy has reached the player', () => {
  const target = { state: 'saved' as const, atMs: 112467, clipId: 'copy', clipAtMs: 112467 };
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
