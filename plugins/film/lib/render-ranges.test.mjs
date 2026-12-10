import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderSelection, selectionClips, selectionFrame } from './render-ranges.mjs';

test('a joined render keeps chosen order and repeats, with only the selected source frames', () => {
  const plan = renderSelection([[8.02, 8.34], [1.01, 1.21], [8.02, 8.34]], 30, 10);
  assert.equal(plan.count, 24);
  assert.equal(plan.duration, 0.8);
  assert.deepEqual(Array.from({ length: 24 }, (_, f) => selectionFrame(plan.spans, f)), [
    ...Array.from({ length: 9 }, (_, f) => 241 + f),
    ...Array.from({ length: 6 }, (_, f) => 30 + f),
    ...Array.from({ length: 9 }, (_, f) => 241 + f),
  ]);
});

test('the sound is clipped at each cut, moved to the joined clock, and keeps its speed and fade phase', () => {
  const clips = [{ file: 'voice.wav', at: 1, from: 4, to: 20, speed: 2, volume: 0.7, fade: { in: 2, out: 1, length: 8, skip: 0 } }];
  const selected = selectionClips(clips, [{ from: 5, to: 7 }, { from: 0, to: 2 }]);
  assert.deepEqual(selected.map(({ at, from, to, speed, volume, fade }) => ({ at, from, to, speed, volume, fade })), [
    { at: 0, from: 12, to: 16, speed: 2, volume: 0.7, fade: { in: 2, out: 1, length: 8, skip: 4 } },
    { at: 3, from: 4, to: 6, speed: 2, volume: 0.7, fade: { in: 2, out: 1, length: 8, skip: 0 } },
  ]);
  assert.deepEqual(selectionClips(clips, [{ from: 20, to: 22 }]), []);
});

test('joined ranges trim reversed sound from its playback start and leave its fade on the film clock', () => {
  const clip = { at: 1, from: 4, to: 20, speed: 2, reverse: true, fade: { skip: 0 } };
  assert.deepEqual(selectionClips([clip], [{ from: 5, to: 7 }, { from: 0, to: 2 }]), [
    { ...clip, at: 0, from: 8, to: 12, fade: { skip: 4 } },
    { ...clip, at: 3, from: 18, to: 20 },
  ]);
});

test('a stretch with an edge on a sound\'s edge holds none of the sound: rounding leaves no piece of it, and a short sound stays', () => {
  const sound = { file: 'voice.wav', at: 0.1, from: 0, to: 0.2, speed: 1, volume: 1 };
  /* 0.1 + 0.2 is 0.30000000000000004: the sound ends 5.6e-17 s after the stretch starts */
  assert.deepEqual(selectionClips([sound], [{ from: 0.3, to: 0.8 }]), []);
  /* cut from 1 s into its file, the piece's two ends round to one number: a length of 0, ffmpeg's "the rest of the file" */
  assert.deepEqual(selectionClips([{ ...sound, from: 1, to: 1.2 }], [{ from: 0.3, to: 0.8 }]), []);
  assert.deepEqual(selectionClips([{ ...sound, from: 1, to: 1.2, reverse: true }], [{ from: 0.3, to: 0.8 }]), []);
  /* 0.3 - 0.1 is 0.19999999999999998: the sound starts 2.8e-17 s before the stretch ends */
  assert.deepEqual(selectionClips([{ ...sound, at: 0.3 - 0.1, to: 0.5 }], [{ from: 0, to: 0.2 }]), []);
  /* the sounds beside it are whole, and each stretch's own */
  const next = { ...sound, file: 'next.wav', at: 0.3, to: 0.5 };
  const length = (c) => Number((c.to - c.from).toFixed(9));
  assert.deepEqual(selectionClips([sound, next], [{ from: 0.3, to: 0.8 }, { from: 0, to: 0.3 }]).map((c) => [c.file, c.at, length(c)]),
    [['next.wav', 0, 0.5], ['voice.wav', 0.6, 0.2]]);
  /* one frame of 30 fps, 10 ms and 1 ms of sound are sounds */
  const short = [{ ...sound, at: 0.3, to: 1 / 30 }, { ...sound, at: 0.5, from: 2, to: 2.01 }, { ...sound, at: 0.7, from: 2, to: 2.001 }];
  assert.deepEqual(selectionClips(short, [{ from: 0.3, to: 0.8 }]).map(length), [Number((1 / 30).toFixed(9)), 0.01, 0.001]);
});

test('empty, malformed and sub-frame selections fail before drawing; ends past the film are clamped', () => {
  for (const ranges of [[], [[1, 1]], [[2, 1]], [[-1, 2]], [[0, Infinity]], [[0, 0.001]], [[5, 6]]]) {
    assert.throws(() => renderSelection(ranges, 30, 3));
  }
  assert.equal(renderSelection([[2, 9]], 30, 3).count, 30);
});
