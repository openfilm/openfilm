import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '@openfilm/film';
import { filmHtml, readFilmFile, type Clip, type TimelineBlock } from '@openfilm/film/page';
import { sceneFrames, sceneSplitOps } from './scene-cuts.ts';

test('shot detection accounts for trims, speed, reverse, duplicate frames and the minimum fragment', () => {
  const block = { startMs: 1000, endMs: 5000, inMs: 2000, speed: 2 } as TimelineBlock;
  const times = [0, 2.02, 4, 4.02, 5, 9.94, 11];
  assert.deepEqual(sceneFrames(block, times, 25), [2, 2.52]);
  assert.deepEqual(sceneFrames({ ...block, reverse: true }, times, 25), [3.52, 4]);
});

test('shot cuts leave no gaps or duplicate footage and each piece keeps its own linked audio', () => {
  for (const reverse of [false, true]) {
    const group = ['v', 'a'].map(id => ({
      clip: { id, src: id + (id === 'v' ? '.mp4' : '.wav'), at: 1, time: [2, 10], attrs: { 'data-link': 'pair' },
        speed: 2, ...(id === 'v' && reverse ? { reverse: true } : {}) } as Clip,
      block: { clipId: id, startMs: 1000, endMs: 5000 } as TimelineBlock,
    }));
    const ops = sceneSplitOps([], group, [2, 3, 4], 25);
    assert.equal(ops.length, 6);
    const film = applyOps({ stage: { w: 320, h: 180 }, tracks: group.map(({ clip }) => ({ clips: [clip] })) }, ops);
    const reread = readFilmFile(filmHtml(film));
    assert.deepEqual(reread.problems, []);
    const [v, a] = reread.value.tracks;
    const links = v.clips.map(c => c.attrs?.['data-link']);
    assert.equal(new Set(links).size, 4);
    assert.deepEqual(a.clips.map(c => c.attrs?.['data-link']), links);
    for (const track of [v, a]) {
      assert.deepEqual(track.clips.map(c => c.at), [1, 2, 3, 4]);
      const times = [[2, 4], [4, 6], [6, 8], [8, 10]];
      assert.deepEqual(track.clips.map(c => c.time), reverse && track === v ? times.reverse() : times);
    }
  }
});
