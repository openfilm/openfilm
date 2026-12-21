import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isBeat, musicBeats, withBeats } from './music-beats.ts';
import { clipMarkerMs, MARKERS_MAX, type Marker } from './markers.ts';

const hits = [250, 750, 1250, 1750, 3500, 3900, 4300, 4700];

test('local pulses follow a tempo change, ignore a weak offbeat and leave a pause clear', () => {
  for (const step of [1, 25]) {
    const wave = Array(5000 / step).fill(0.02);
    for (const ms of hits) wave[ms / step] = 0.8;
    wave[1000 / step] = 0.18;
    assert.deepEqual(musicBeats(wave, step, 0, 5000), hits);
    assert.deepEqual(musicBeats(wave, step, 500, 1800), [750, 1250, 1750]);
  }
  for (const value of [0, 0.9]) assert.deepEqual(musicBeats(Array(300).fill(value), 25, 0, 7500), []);
});

test('generated beats use source time, leave existing markers alone and respect the marker limit', () => {
  const manual: Marker[] = [{ id: 'one', clip: 'song', t: 0.25, color: 'red' }];
  const list = withBeats(manual, 'song', hits)!;
  assert.equal(list.length, hits.length);
  assert.deepEqual(list.filter(m => !isBeat(m, 'song')), manual);
  assert.deepEqual(withBeats(list, 'song', hits), list);
  assert.equal(clipMarkerMs(list[1]!, { startMs: 4000, endMs: 6000, inMs: 250, speed: 2, reverse: true }), 5750);
  assert.equal(withBeats(Array(MARKERS_MAX).fill(manual[0]), 'song', hits), null);
});
