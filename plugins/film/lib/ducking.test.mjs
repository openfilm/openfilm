import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bothLevels, duckedLevels, maySpeak, spokenAt } from './ducking.mjs';
import { clipMix, levelAt, soundRole, soundSays } from './film-doc.mjs';
import { checkAudio, tidyAudio } from './clip-audio.mjs';

const voice = { src: '/a.wav', at: 10, from: 2, to: 8, speed: 1 };
const bed = { src: '/bed.mp3', at: 0, from: 0, to: 60, speed: 1 };
const near = (a, b, d = 1e-3) => assert.ok(Math.abs(a - b) < d, `${a} is not ${b}`);

test('speech is where its file is on the film: trimmed, faster, backwards, by a speed curve, and not where it is silenced', () => {
  assert.deepEqual(spokenAt(voice, [[0, 1], [1.5, 3], [7, 20]]), [[10, 11], [15, 16]]);
  assert.deepEqual(spokenAt({ ...voice, speed: 2 }, [[4, 6]]), [[11, 12]]);
  assert.deepEqual(spokenAt({ ...voice, reverse: true }, [[2, 3]]), [[15, 16]]);
  assert.deepEqual(spokenAt({ ...voice, levels: [[0, 0], [2, 0], [2.5, 1], [4, 1], [4.5, 0]] }, [[2, 8]]), [[12, 14.5]]);
  const [[a, b]] = spokenAt({ ...voice, from: 0, to: 6, speed: 1.5, curve: [[0, 1], [6, 2]] }, [[0, 6]]);
  near(a, 10); near(b, 14);
});

test('music goes down before the first word, stays down for a breath, and comes back after the last', () => {
  const line = duckedLevels(bed, [[20, 21], [10, 12], [12.9, 14]], 20);
  assert.deepEqual(line.map(([t, v]) => [t, v]), [[9.82, 1], [10, 0.1], [14, 0.1], [14.65, 1], [19.82, 1], [20, 0.1], [21, 0.1], [21.65, 1]]);
  assert.equal(levelAt(line, 5), 1);
  near(levelAt(line, 12.4), 0.1);
  assert.equal(duckedLevels(bed, [], 20), undefined);
  assert.equal(duckedLevels(bed, [[70, 80]], 20), undefined);
});

test('a volume line drawn by hand is kept under it', () => {
  const own = [[0, 0.5], [11, 0.5], [30, 1, 'ease-in']];
  const line = duckedLevels({ ...bed, levels: own }, [[10, 12]], 20);
  for (const t of [0, 5, 13, 20, 30, 40]) near(levelAt(line, t), levelAt(own, t));
  near(levelAt(line, 10.5), 0.05);
  near(levelAt(line, 11.5), levelAt(own, 11.5) * 0.1, 2e-3);
  assert.ok(line.every((p, i) => !i || p[0] > line[i - 1][0]), 'in order of time');
  assert.deepEqual(bothLevels(null, [[0, 1]]), [[0, 1]]);
});

test('what may speak: not music nor effects, as marked or as named', () => {
  assert.equal(maySpeak({ ...voice, audioOnly: true }), true);
  assert.equal(maySpeak({ ...voice, audioOnly: true, src: '/配乐.mp3' }), false);
  assert.equal(maySpeak({ ...voice, src: '/music/talk.mp4' }), true, 'a video is listened to whatever its name');
  assert.equal(maySpeak({ ...voice, role: 'sfx' }), false);
  assert.equal(maySpeak({ ...voice, volume: 0 }), false);
  assert.deepEqual(['a/背景音乐.mp3', '音效/门.wav', '旁白1.wav', 'track-3.mp3'].map(soundSays), ['music', 'sfx', 'voice', null]);
  assert.equal(soundRole('track-3.mp3'), 'voice');
});

test('duck is a field of a clip\'s audio, and makes music of a sound whose file does not say what it is', () => {
  const problems = [];
  checkAudio({ duck: 10 }, '', problems);
  assert.deepEqual(problems, []);
  checkAudio({ duck: 31 }, '', problems);
  assert.equal(problems.length, 1);
  assert.deepEqual(tidyAudio({ duck: 0 }), null);
  assert.deepEqual(tidyAudio({ duck: 12 }), { duck: 12 });
  const clip = { src: 'track-3.mp3', overrides: [{ audio: { duck: 10 } }] };
  assert.equal(clipMix(clip).role, 'music');
  assert.equal(clipMix({ ...clip, attrs: { 'data-sound-role': 'ambience' } }).role, 'sfx');
  assert.equal(clipMix({ src: 'track-3.mp3' }).role, undefined);
});
