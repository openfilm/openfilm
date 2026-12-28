import { test } from 'node:test';
import assert from 'node:assert/strict';
import { draftCaptionSpan, draftCaptionTracks } from './draft-captions.mjs';
import { nleRate } from './nle.mjs';

test('subtitle cuts land on the first displayed frame at both edges, including fractional rates', () => {
  for (const [fps, cut, frame] of [[25, 401, 11], [30, 689, 21], [30, 1462, 44], [29.97, 1001, 30],
    [29.97, 1002, 31], [23.976, 1001, 24], [59.94, 1002, 61]]) {
    const span = (startMs, durMs) => draftCaptionSpan({ startMs, durMs }, nleRate(fps));
    assert.deepEqual(span(0, cut), { start: 0, end: frame });
    assert.equal(span(cut, 100).start, frame);
  }
});

test('keep positive sub-frame cues editable without extending a film or reviving out-of-range cues', () => {
  const span = (startMs, durMs) => draftCaptionSpan({ startMs, durMs }, nleRate(30), 30);
  assert.deepEqual(span(-10, 80), { start: 0, end: 3 });
  assert.deepEqual(span(995, 5), { start: 29, end: 30 });
  assert.deepEqual(span(800, 500), { start: 24, end: 30 });
  assert.deepEqual(span(500, 1), { start: 15, end: 16 });
  for (const [start, duration] of [[-50, 50], [1000, 15], [50, 0], [50, -1], [NaN, 20], [0, Infinity]]) {
    assert.equal(span(start, duration), null);
  }
});

test('overlapping captions get independent lanes, adjacent cues can reuse a lane, and translations stay separate', () => {
  const timeline = { rate: nleRate(25), durationFrames: 50, width: 1080, height: 1080 };
  const cue = (text, index, startMs, durMs) => ({ text, captionTrack: { index }, startMs, durMs });
  const tracks = draftCaptionTracks([
    cue('B', 0, 200, 200), cue('A', 0, 0, 400), cue('C', 0, 400, 200),
    cue('字\n幕', 1, 0, 400), cue('  ', 2, 0, 20), cue('past end', 3, 2000, 500),
  ], timeline);
  assert.deepEqual(tracks.map((t) => [t.source.index, t.lane, t.items.map((s) => s.cue.text)]),
    [[0, 0, ['A', 'C']], [0, 1, ['B']], [1, 0, ['字\n幕']]]);
  const [[a, c], [b], [translation]] = tracks.map((t) => t.items.map((s) => s.position.y));
  assert.ok(b > a && a > translation);
  assert.equal(c, translation);
});

test('captions drawn over one another go one above the other, though their middles differ a little; ones side by side stay', () => {
  const timeline = { rate: nleRate(25), durationFrames: 50, width: 1080, height: 1080 };
  const cue = (text, index, x, w) => ({ text, captionTrack: { index }, startMs: 0, durMs: 1000,
    draftLook: { css: {}, drawn: { lines: [text], x, y: 0.93, w, size: 0.05, pitch: 0.06 } } });
  const places = (...cues) => draftCaptionTracks(cues, timeline).flatMap((t) => t.items.map((s) => s.position.y));
  const [over, under] = places(cue('Hello', 0, 0.501, 0.4), cue('你好', 1, 0.5, 0.2));
  assert.equal(under, -0.86);
  assert.ok(over - 0.06 >= under + 0.06, `${over} clears ${under}`);
  assert.deepEqual(places(cue('Left', 0, 0.2, 0.2), cue('Right', 1, 0.8, 0.2)), [-0.86, -0.86]);
});
