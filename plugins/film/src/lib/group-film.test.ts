import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audioRepairOf } from '../../lib/film-doc.mjs';
import { filmLength, groupFilm, tuneUnder } from './group-film.ts';

const clip = (track: number, at: number, src: string, secs: number, more: Record<string, unknown> = {}) => ({ track, at, clip: { src, time: [0, secs], ...more } });

test('a group is a film of its own: laid out for the picture, its files named from where it is kept, its music last', () => {
  const words = clip(0, 1, 'saved/openfilm/text-title/text.html', 2, { size: { w: 400, h: 100 }, attrs: { 'data-place': '{"x":0.5,"y":0.5,"fit":0.1}' } });
  const { film, length } = groupFilm([words, clip(1, 0, 'saved/openfilm/templates-a/slot.html', 6)], { w: 1000, h: 1000 }, 'templates-a', {
    keyframes: { in: 'from { opacity: 0 }' }, tune: tuneUnder('assets/community-music-a.mp3', 6000, 4000),
  });
  assert.equal(length, 6);
  assert.deepEqual(film.stage, { w: 1000, h: 1000 });
  const [top, under, sound] = film.tracks as unknown as { clips: { src: string; box?: unknown; attrs?: unknown; time: number[]; overrides?: unknown[] }[] }[];
  assert.equal(top!.clips[0]!.src, '../../saved/openfilm/text-title/text.html');
  assert.deepEqual(top!.clips[0]!.box, { x: 300, y: 450, w: 400, h: 100 });
  assert.equal(top!.clips[0]!.attrs, undefined);
  assert.equal(under!.clips[0]!.src, '../../saved/openfilm/templates-a/slot.html');
  assert.equal(sound!.clips[0]!.src, '../../assets/community-music-a.mp3');
  assert.deepEqual(sound!.clips[0]!.time, [0, 4]);
  assert.deepEqual((film as { keyframes?: unknown }).keyframes, { in: 'from { opacity: 0 }' });
});

test('the length of clips is to the last one\'s end', () => {
  assert.equal(filmLength([{ clips: [{ at: 1, time: [2, 5] }] }, { clips: [{ time: [0, 3.2504] }] }]), 4);
  assert.equal(filmLength([]), 0);
});

test('a group moves a repaired recording and its WAV into the same source clock', () => {
  const source = 'assets/movie.mp4', src = 'assets/repairs/voice.wav';
  const sound = clip(0, 0, source, 3, { sound: true, stream: 2, overrides: [{ audioRepair: { source, src, stream: 2 } }] });
  const { film } = groupFilm([sound], { w: 1920, h: 1080 }, 'intro');
  assert.deepEqual(audioRepairOf(film.tracks[0]!.clips[0]), { source: '../../' + source, src: '../../' + src, stream: 2 });
});
