import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '@openfilm/film';
import { averageSpeed, clipEnd, clipSpan, curveAverage, filmHtml, readFilmFile, sourceMsAt } from '@openfilm/film/page';
import { splitHalves, splitOnFrame } from './timeline-split.ts';

/* A split's halves meet exactly (SPEC: clips on one track do not overlap), whatever the speed and wherever the playhead
   is (a click on the ruler puts it between milliseconds). */

/** Where a clip starts and ends on the film, in whole ms, as the timeline draws it from film.html. */
const span = (c: { at?: number; time?: number[]; speed?: number }) => {
  const start = Math.round((c.at ?? 0) * 1000);
  return [start, start + Math.round(((c.time![1] - c.time![0]) / (c.speed ?? 1)) * 1000)];
};

test('the halves of a split meet: the rest starts where the first half ends', () => {
  for (const speed of [0.5, 1, 2, 3, 0.7, 1.25]) {
    const clip = { src: 'a.mp4', id: 'slow', at: 4, time: [6, 9], ...(speed === 1 ? {} : { speed }) };
    const endMs = 4000 + Math.round((3 / speed) * 1000);
    for (const atMs of [4000 + (1845.4 / 6000) * (endMs - 4000), 4000 + 0.3 * (endMs - 4000) + 0.6, 4000 + (endMs - 4000) / 3, endMs - 1.5]) {
      const halves = splitHalves({ startMs: 4000, endMs, speed, anchor: { trimFrom: 6, parentStartMs: 0 } }, atMs, 9);
      assert.ok(halves, `speed ${speed} at ${atMs}`);
      const film = applyOps({ stage: { w: 1, h: 1 }, tracks: [{ clips: [structuredClone(clip)] }] }, [{ op: 'split', clip: 'slow', left: halves.left, right: halves.right }]);
      const [left, right] = film.tracks[0].clips as { at?: number; time?: number[]; speed?: number }[];
      assert.equal(span(left)[1], span(right)[0], `speed ${speed} at ${atMs}: ${JSON.stringify(film.tracks[0].clips)}`);
      assert.ok(Math.abs(span(right)[0] - atMs) <= Math.max(1, 1 / speed), 'the cut is at the playhead');
      assert.deepEqual(right.time?.[1], 9, 'the rest ends where the clip did');
    }
  }
});

test('a split at either end of a clip is no split', () => {
  const block = { startMs: 4000, endMs: 10000, speed: 0.5, anchor: { trimFrom: 6, parentStartMs: 0 } };
  assert.equal(splitHalves(block, 4000.4, 9), null);
  assert.equal(splitHalves(block, 9999.6, 9), null);
});

test('a reversed split keeps higher source times on the left and lower times on the right', () => {
  const clip = { id: 'v', src: 'a.mp4', at: 2, time: [1, 7], speed: 2, reverse: true };
  const halves = splitHalves({ startMs: 2000, endMs: 5000, speed: 2, reverse: true, anchor: { trimFrom: 1, parentStartMs: 0 } }, 3000, 7);
  assert.ok(halves);
  const film = applyOps({ tracks: [{ clips: [clip] }] }, [{ op: 'split', clip: 'v', left: halves.left, right: halves.right }]);
  const [left, right] = film.tracks[0].clips;
  assert.deepEqual(left.time, [5, 7]);
  assert.deepEqual(right.time, [1, 5]);
  assert.equal(right.at, 3);
  assert.equal(left.reverse, true);
  assert.equal(right.reverse, true);
});

test('a clip that plays to the end of its file still does after a split', () => {
  /* a dropped video, 10.010667 s long, used whole: its length on the film is 10011 ms. The rest's end worked out from
     that was 10.011, past the file, and the film refused it */
  const halves = splitHalves({ startMs: 1000, endMs: 11_011, anchor: { trimFrom: 0, parentStartMs: 0 } }, 6000);
  assert.ok(halves);
  assert.equal(halves.right.end, undefined);
  assert.equal(halves.right.start, 5);
});

test('a new frame cut survives save and reopen at exact project rates, including NTSC and high frame rates', () => {
  for (const fps of [24, 25, 30_000 / 1001, 60, 120]) {
    const frame = 4 / fps;
    for (const speed of [0.5, 1, 2]) for (const reverse of [false, true]) {
      const clip = { id: 'meter', src: 'clock.mp4', time: [1, 3], speed, reverse };
      const halves = splitOnFrame(clip, frame);
      assert.ok(halves);
      const film = applyOps({ stage: { w: 320, h: 180 }, tracks: [{ clips: [clip] }] },
        [{ op: 'split', clip: 'meter', left: halves.left, right: halves.right, frameCut: fps }]);
      const reread = readFilmFile(filmHtml(film));
      assert.deepEqual(reread.problems, []);
      const [left, right] = reread.value.tracks[0].clips;
      assert.equal(right.at, frame);
      assert.equal(clipEnd(left, clipSpan(left, 3).length), frame);
      const boundary = reverse ? left.time[0] : left.time[1];
      assert.equal(boundary, reverse ? right.time[1] : right.time[0]);
      assert.ok(Math.abs((reverse ? 3 - boundary : boundary - 1) / speed - frame) < 1e-14);
      assert.equal(Math.round(right.at * 48_000), Math.round(frame * 48_000));
    }
  }
});
test('source in-point subtraction rounds only floating-point noise on an explicitly marked frame', () => {
  const at = 4 / 24;
  const length = (0.2 + at) - 0.2;
  assert.ok(length > at);
  assert.equal(clipEnd({ time: [0.2, 0.2 + at], attrs: { 'data-openfilm-frame-cut': '24' } }, length), at);
  assert.equal(clipEnd({ time: [0.2, 0.2 + at] }, length), length);
  assert.equal(clipEnd({ attrs: { 'data-openfilm-frame-cut': '24' } }, 0.167), 0.167);
});
test('an authored millisecond cut keeps its time and unmarked sub-millisecond files keep their former rounding', () => {
  const html = '<meta name="viewport" content="width=320,height=180"><body><section><video id="free" src="a.mp4#t=0,0.167" at="0.123456"></video></section></body>';
  const { value, problems } = readFilmFile(html);
  assert.deepEqual(problems, []);
  const clip = value.tracks[0].clips[0];
  assert.equal(clip.at, 0.123);
  assert.deepEqual(clip.time, [0, 0.167]);
  assert.doesNotMatch(filmHtml(value), /data-openfilm-frame-cut/);
});

test('both halves of a shot whose speed changes keep its points, play what they did, and meet', () => {
  const speedCurve: [number, number][] = [[2, 1], [4, 5], [5, 0.5], [8, 2]];
  for (const reverse of [false, true]) {
    const speed = averageSpeed(6000, (6 / curveAverage(speedCurve, 2, 8)) * 1000);
    const clip = { id: 'v', src: 'a.mp4', at: 1, time: [2, 8], speed, speedCurve, ...(reverse ? { reverse: true } : {}) };
    const whole = { startMs: 1000, endMs: 1000 + 6000 / speed, inMs: 2000, speed, curve: speedCurve, reverse };
    for (const share of [0.12, 0.5, 0.83]) {
      const atMs = 1000 + share * (whole.endMs - 1000);
      const shared = splitHalves({ ...whole, anchor: { trimFrom: 2, parentStartMs: 0 } }, atMs, 8)!;
      const onFrame = splitOnFrame(clip, atMs / 1000)!;
      for (const halves of [shared, onFrame]) {
        const film = applyOps({ stage: { w: 1, h: 1 }, tracks: [{ clips: [structuredClone(clip)] }] }, [{ op: 'split', clip: 'v', left: halves.left, right: halves.right, ...(halves === onFrame ? { frameCut: 30 } : {}) }]);
        const parts = film.tracks[0].clips as { at?: number; time: [number, number]; speed: number; speedCurve: [number, number][] }[];
        assert.deepEqual(parts.map((p) => p.speedCurve), [speedCurve, speedCurve]);
        const timed = parts.map((p) => ({ startMs: (p.at ?? 0) * 1000, endMs: (p.at ?? 0) * 1000 + ((p.time[1] - p.time[0]) / p.speed) * 1000, inMs: p.time[0] * 1000, speed: p.speed, curve: p.speedCurve, reverse }));
        assert.ok(Math.abs(timed[0]!.endMs - timed[1]!.startMs) < 0.2, `${share}: ${timed[0]!.endMs} ${timed[1]!.startMs}`);
        assert.ok(Math.abs(timed[1]!.endMs - whole.endMs) < 1);
        /* every moment of the film shows the moment of the file it showed */
        for (const p of timed) for (let ms = p.startMs + 5; ms < p.endMs; ms += 97) {
          assert.ok(Math.abs(sourceMsAt(p, ms - p.startMs) - sourceMsAt(whole, ms - whole.startMs)) < 6, `${share} ${reverse} at ${ms}`);
        }
      }
    }
  }
});
