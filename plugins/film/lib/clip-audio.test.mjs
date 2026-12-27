// How a clip's sound is changed (clip-audio.mjs): what film.html may say of it, what is left out when it is written,
// and what the sound engine is asked for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PLACE_NAMES, clipChain } from 'openfilm/kernel/sound-engine';
import { AUDIO_CHANNELS, AUDIO_FIELDS, AUDIO_PLACES, AUDIO_VOICES, audioSteps, clipAudio, joinSounds, tidyAudio, voiceOf } from './clip-audio.mjs';
import { filmHtml, readFilm, readFilmFile } from './film-doc.mjs';
import { applyOps } from '../server/ops.mjs';

const film = (clip) => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'a', ...clip }] }] });
const problems = (audio, src = 'a.mp3') => readFilm(film({ src, overrides: [{ audio }] })).problems.join('\n');

test('a video\'s or a sound\'s own entry says how its sound is changed; film.html keeps it, its fields in one order', () => {
  const audio = { wet: 0.7, place: 'hall', denoise: 0.5, eq: [2, 0, -3], channels: 'left', balance: -0.2, voice: 'robot', pitch: 3, formant: -1, dereverb: 0.4, enhance: 0.5, preservesPitch: false, duck: 12 };
  assert.deepEqual([...Object.keys(audio)].sort(), [...AUDIO_FIELDS].sort(), 'every field there is');
  for (const src of ['a.mp3', 'b.mp4']) {
    const html = filmHtml(film({ src, overrides: [{ audio, fade: [0.5, 0] }] }));
    const { doc, problems: wrong } = readFilmFile(html);
    assert.deepEqual(wrong, []);
    const [own] = doc.tracks[0].clips[0].overrides;
    assert.deepEqual(own, { fade: [0.5, 0], audio });
    assert.deepEqual(Object.keys(own), ['fade', 'audio']);
    assert.deepEqual(Object.keys(own.audio), [...AUDIO_FIELDS]);
    assert.deepEqual(clipAudio(doc.tracks[0].clips[0]), audio);
  }
  assert.equal(clipAudio({ overrides: [{ fade: [1, 0] }] }), null);
  assert.equal(clipAudio(undefined), null);
});

test('it is read strictly: each field in its range, names there are, nothing else; a page or a still has none', () => {
  assert.match(problems({ denoise: 1.2 }), /audio: denoise has to be a number from 0 to 1/);
  assert.match(problems({ balance: 'left' }), /audio: balance has to be a number from -1/);
  assert.match(problems({ eq: [1, 2] }), /audio: eq has to be \[low, mid, high\] in dB/);
  assert.match(problems({ eq: [0, 0, 13] }), /each from -12 to 12/);
  assert.match(problems({ channels: 'both' }), /audio: channels is "left", "right", "mono" or "swap"/);
  assert.match(problems({ voice: 'constructor' }), /audio: voice is "deep", /);
  assert.match(problems({ pitch: 30 }), /audio: pitch has to be semitones from -24 to 24/);
  assert.match(problems({ place: 'kitchen' }), /audio: place is "room", /);
  assert.match(problems({ wet: 0.5 }), /write the place with it/);
  assert.match(problems({ preservesPitch: true }), /preservesPitch is false, or not written/);
  assert.match(problems({ reverb: 1 }), /audio: unrecognised field: reverb/);
  assert.match(problems({}), /audio: it holds nothing/);
  assert.match(problems('robot'), /audio is how its sound is changed/);
  assert.match(problems({ denoise: 0.5 }, 'p.html'), /holds fade only: unrecognised field: audio/);
  assert.match(problems({ denoise: 0.5 }, 's.png'), /holds fade only: unrecognised field: audio/);
  assert.match(readFilm(film({ src: 'p.html', overrides: [{ at: 'h1', audio: { denoise: 0.5 } }] })).problems.join(), /unrecognised field: audio/);
});

test('what changes nothing is not written: rests, a voice\'s own pitch, a place\'s usual strength; numbers to a hundredth', () => {
  assert.equal(tidyAudio(null), null);
  assert.equal(tidyAudio({ denoise: 0, eq: [0, 0, 0], balance: 0, pitch: 0, formant: 0 }), null);
  assert.deepEqual(tidyAudio({ denoise: 0.123456, eq: [0, 1.005, 0] }), { denoise: 0.12, eq: [0, 1, 0] });
  assert.deepEqual(tidyAudio({ voice: 'deep', pitch: AUDIO_VOICES.deep.pitch, formant: AUDIO_VOICES.deep.formant }), { voice: 'deep' });
  assert.deepEqual(tidyAudio({ voice: 'deep', pitch: 0 }), { voice: 'deep', pitch: 0 }, 'its pitch taken off is said');
  assert.deepEqual(tidyAudio({ voice: 'whisper', pitch: 5 }), { voice: 'whisper' }, 'a whisper has no pitch');
  assert.deepEqual(tidyAudio({ place: 'cave', wet: 0.5 }), { place: 'cave' });
  assert.deepEqual(tidyAudio({ wet: 0.8 }), null, 'no place, no strength');
  assert.deepEqual(tidyAudio({ place: 'cave', wet: 0 }), { place: 'cave', wet: 0 });
  assert.deepEqual(voiceOf({ voice: 'child', formant: 1 }), { pitch: 7, formant: 1 });
  assert.deepEqual(voiceOf(null), { pitch: 0, formant: 0 });
});

test('the sound engine has every processor asked for, whatever is said; the places are its own, by its names', () => {
  assert.deepEqual([...AUDIO_PLACES], [...PLACE_NAMES]);
  assert.deepEqual(audioSteps(null), []);
  assert.deepEqual(audioSteps({ preservesPitch: false }), [], 'its pitch gone with its speed is no step');
  const all = [
    ...AUDIO_CHANNELS.map((channels) => ({ channels })), { balance: -1 }, { denoise: 0.5 }, { dereverb: 0.5 }, { enhance: 1 }, { eq: [1, 2, 3] }, { pitch: -4 }, { formant: 2 },
    ...Object.keys(AUDIO_VOICES).map((voice) => ({ voice })), ...AUDIO_PLACES.map((place) => ({ place })),
  ];
  for (const audio of all) {
    const steps = audioSteps(audio);
    assert.ok(steps.length, JSON.stringify(audio));
    const chain = clipChain(steps);
    const l = new Float32Array(4096).fill(0.1), r = new Float32Array(4096).fill(0.1);
    chain.process(l, r, l, r);
    assert.ok(l.every(Number.isFinite) && r.every(Number.isFinite), JSON.stringify(audio));
  }
  /* in the order they are heard: the sides, what is taken down, the voice, its tone, where it is, from which side */
  assert.deepEqual(audioSteps({ balance: 0.5, place: 'room', eq: [1, 0, 0], pitch: 2, enhance: 0.5, denoise: 0.5, dereverb: 0.2, channels: 'mono' }), [
    { name: 'channels', take: 'both' }, { name: 'clean', noise: 0.5, echo: 0.2 }, { name: 'voice', amount: 0.5 }, { name: 'shift', pitch: 2, timbre: 0 },
    { name: 'equalizer', low: 1, mid: 0, high: 0 }, { name: 'place', place: 'room', amount: 0.5 }, { name: 'channels', balance: 0.5 },
  ]);
  assert.deepEqual(audioSteps({ voice: 'robot', pitch: 12 }), [{ name: 'spoken', hz: 220, timbre: 0 }], 'a robot\'s pitch is its one note\'s');
  assert.deepEqual(audioSteps({ place: 'cave', wet: 0 }), []);
});

test('the pieces of one shot are told how much of the same sound is before and after them, where nothing is between', () => {
  const chain = audioSteps({ place: 'hall' }), sound = { src: '/a.mp4', at: 10, from: 2, to: 5, speed: 1, volume: 1, chain };
  const cut = (...changes) => joinSounds([sound, { ...sound, at: 13, from: 5, to: 6 }, { ...sound, at: 14, from: 6, to: 12 }].map((s, i) => ({ ...s, ...changes[i] }))).map((s) => s.joined);
  assert.deepEqual(cut(), [[0, 4], [3, 4], [4, 0]], 'no more than four seconds of it');
  /* listed in another order, the same */
  assert.deepEqual(joinSounds([{ ...sound, at: 13, from: 5, to: 6 }, sound]).map((s) => s.joined), [[3, 0], [0, 1]]);
  for (const other of [{ chain: audioSteps({ place: 'cave' }) }, { at: 13.1 }, { from: 5.1 }, { src: '/b.mp4' }, { stream: 2 }, { volume: 0 }, { fade: [0.2, 0.2] }, { preservesPitch: false }]) {
    assert.deepEqual(cut({}, other, { at: 40 }), [undefined, undefined, undefined], JSON.stringify(other));
  }
  assert.deepEqual(cut({}, { volume: 0.4 }, { at: 40 }), [[0, 1], [3, 0], undefined], 'another volume is the same sound');
  /* faster, and backwards: what goes on is what is heard next */
  assert.deepEqual(joinSounds([{ ...sound, from: 2, to: 8, speed: 2 }, { ...sound, at: 13, from: 8, to: 10, speed: 2 }]).map((s) => s.joined), [[0, 1], [3, 0]]);
  assert.deepEqual(joinSounds([{ ...sound, from: 5, to: 8, reverse: true }, { ...sound, at: 13, from: 2, to: 5, reverse: true }]).map((s) => s.joined), [[0, 3], [3, 0]]);
  assert.deepEqual(joinSounds([{ ...sound, from: 2, to: 5, reverse: true }, { ...sound, at: 13, from: 5, to: 8, reverse: true }]).map((s) => s.joined), [undefined, undefined]);
  /* a sound that goes through nothing is left alone; what was said before and is so no longer is taken off */
  const plain = { ...sound, chain: undefined }, stale = { ...sound, joined: [1, 1] };
  assert.equal(joinSounds([plain])[0], plain);
  assert.deepEqual(joinSounds([stale]), [sound]);
  assert.deepEqual(stale.joined, [1, 1], 'the list it is given is left as it is');
});

test('an edit writes it beside the clip\'s fades and volume over time, each left as it was; cut in two, both halves keep it', () => {
  const start = film({ src: 'a.mp3', time: [0, 6], overrides: [{ fade: [1, 1], volume: [[0, 1], [6, 0.5]] }] });
  /* ops change the film they are given: each edit here starts from a copy */
  const edit = (value, prop, v) => applyOps(structuredClone(value), [{ op: 'props', edits: [{ clip: 'a', prop, value: v }] }]);
  const own = (value) => value.tracks[0].clips[0].overrides;
  const one = edit(start, 'audio', { denoise: 0.5, pitch: 0 });
  assert.deepEqual(own(one), [{ fade: [1, 1], volume: [[0, 1], [6, 0.5]], audio: { denoise: 0.5 } }]);
  assert.deepEqual(own(edit(one, 'fade', null)), [{ volume: [[0, 1], [6, 0.5]], audio: { denoise: 0.5 } }]);
  assert.deepEqual(own(edit(one, 'volumeKeys', null)), [{ fade: [1, 1], audio: { denoise: 0.5 } }]);
  assert.deepEqual(own(edit(edit(edit(one, 'fade', null), 'volumeKeys', null), 'audio', null)), undefined, 'nothing left: no entry');
  assert.deepEqual(own(edit(one, 'audio', {})), own(start));
  assert.throws(() => edit(one, 'audio', { voice: 'nobody' }), /voice is/);
  const cut = applyOps(structuredClone(one), [{ op: 'split', clip: 'a', at: 3, time: [0, 3], restTime: [3, 6], restId: 'b' }]);
  const halves = cut.tracks[0].clips.map((c) => c.overrides[0]);
  assert.deepEqual(halves.map((o) => o.audio), [{ denoise: 0.5 }, { denoise: 0.5 }]);
  assert.deepEqual(halves.map((o) => o.fade), [[1, 0], [0, 1]]);
});
