import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, readFilm } from '@openfilm/film';
import type { ClipAudio } from '@openfilm/film/page';
import { MIXED } from './mixed.ts';
import {
  hasPitch, loudnessOf, loudParts, measureOf, sharedOf, soundEdits, soundsAlike, soundsWith, soundVersions, TONES, toneOf, voiceChanged, withPlace, withVoice, type SoundClip,
} from './clip-sound.ts';

const clip = (id: string, audio: ClipAudio | null, loc = `film.html#0.${id}`): SoundClip => ({ id, loc, audio });

test('a timeline sound takes its version from the file in this project, including shared media in a part', () => {
  const path = 'assets/声 1#50%.wav';
  const served = '/p/first/assets/%E5%A3%B0%201%2350%25.wav';
  const times = new Map([[path, 42], ['assets/a%20b.wav', 7], ['assets/a b.wav', 8]]);
  const folder = 'https://studio.test/p/first/';
  const version = soundVersions(folder, times);
  assert.equal(version(served), 42);
  assert.equal(version(path), 42);
  assert.equal(version('/p/first/assets/a%2520b.wav'), 7);
  assert.equal(version('/p/first/assets/a%20b.wav'), 8);
  assert.equal(version('/p/first2/assets/a%20b.wav'), undefined);
  assert.equal(version('/p/first/assets/%FF.wav'), undefined);
  assert.equal(soundVersions('', times)(served), undefined);
  assert.equal(soundVersions(folder, new Map([[path, 43]]))(served), 43);
  const shared = soundVersions(`${folder}parts/intro/`, new Map([[`../../${path}`, 12]]), '../../assets');
  assert.equal(shared(served), 12);
  assert.equal(shared(served.replace('/first/', '/second/')), undefined);
});

test('what several clips share of their sound, and MIXED where they differ', () => {
  const clips = [clip('a', { denoise: 0.5, voice: 'robot' }), clip('b', { denoise: 0.5 })];
  assert.equal(sharedOf(clips, (a) => a.denoise ?? 0), 0.5);
  assert.equal(sharedOf(clips, (a) => a.voice ?? null), MIXED);
  assert.equal(sharedOf([clip('a', null)], (a) => a.voice ?? null), null);
});

test('a change is written once for each clip it changes, tidy, and film.html takes it', () => {
  const clips = [clip('a', null), clip('b', { denoise: 0.5, eq: [3, 0, 0] })];
  assert.deepEqual(soundEdits(clips, (a) => ({ ...a, denoise: 0.5 })), [{ loc: 'film.html#0.a', prop: 'audio', value: { denoise: 0.5 } }], 'the one that has it already is left alone');
  assert.deepEqual(soundEdits(clips, (a) => ({ ...a, denoise: 0, eq: [0, 0, 0] })), [{ loc: 'film.html#0.b', prop: 'audio', value: null }], 'nothing left: no entry');
  const film = applyOps({ tracks: [{ clips: [{ id: 'b', src: 'b.wav' }] }] } as never, [{ op: 'props', edits: [{ clip: 'b', prop: 'audio', value: soundEdits([clip('b', null)], (a) => withPlace(withVoice(a, 'whisper'), 'hall'))[0]!.value }] }] as never);
  const { doc, problems } = readFilm(film);
  assert.deepEqual(problems, []);
  assert.deepEqual(doc!.tracks[0]!.clips[0]!.overrides, [{ audio: { voice: 'whisper', place: 'hall' } }]);
});

test('another voice comes with its own pitch and timbre; another place keeps how much of it there is', () => {
  const was: ClipAudio = { denoise: 0.4, voice: 'man', pitch: -2, formant: 1, place: 'hall', wet: 0.8 };
  assert.deepEqual(withVoice(was, 'child'), { denoise: 0.4, voice: 'child', place: 'hall', wet: 0.8 });
  assert.deepEqual(withVoice(was, null), { denoise: 0.4, place: 'hall', wet: 0.8 });
  assert.deepEqual(withPlace(was, 'cave'), { ...was, place: 'cave' });
  assert.deepEqual(withPlace(was, null), { denoise: 0.4, voice: 'man', pitch: -2, formant: 1 });
  assert.equal(hasPitch({ voice: 'whisper' }), false);
  assert.equal(hasPitch({ voice: 'robot' }), true);
  assert.deepEqual([voiceChanged({}), voiceChanged({ pitch: 2 }), voiceChanged({ voice: 'crowd' }), voiceChanged({ denoise: 1 })], [false, true, true, false]);
});

test('a tone is one of those there are, or its own', () => {
  assert.equal(toneOf({}), 'flat');
  for (const [name, eq] of Object.entries(TONES)) assert.equal(toneOf({ eq: [...eq] }), name);
  assert.equal(toneOf({ eq: [1.5, 0, 0] }), 'own');
});

test('a change tried is heard on its clip alone, and nothing else of its sound is lost', () => {
  const sounds = [
    { clip: 'a', src: '/a.wav', volume: 0.5, fade: [1, 1], chain: [{ name: 'clean', noise: 0.5, echo: 0 }], preservesPitch: false as const },
    { clip: 'b', src: '/b.wav', volume: 1 }, { clip: 'part/a', src: '/c.wav', volume: 1 },
  ];
  const heard = soundsWith(sounds, [{ clip: 'a', audio: { voice: 'robot' } }]);
  assert.deepEqual(heard[0], { clip: 'a', src: '/a.wav', volume: 0.5, fade: [1, 1], chain: [{ name: 'spoken', hz: 110, timbre: 0 }] });
  assert.equal(heard[1], sounds[1]);
  assert.equal(heard[2], sounds[2]);
  assert.deepEqual(soundsWith(sounds, [{ clip: 'a', audio: null }])[0], { clip: 'a', src: '/a.wav', volume: 0.5, fade: [1, 1] });
  assert.deepEqual(soundsWith(sounds, [{ clip: 'b', volume: 0.25 }])[1], { clip: 'b', src: '/b.wav', volume: 0.25 });
  assert.deepEqual(sounds[0]!.chain, [{ name: 'clean', noise: 0.5, echo: 0 }], 'the film\'s own are left as they are');
});

test('a clip as its file has it is measured in its file; one that is changed, as it is heard', async () => {
  const block = { src: 'assets/a b.wav', startMs: 1000, endMs: 3000, inMs: 500, speed: 2 };
  assert.deepEqual(measureOf(block, null), { part: { from: 0.5, to: 4.5 } });
  assert.deepEqual(measureOf(block, { overrides: [{ fade: [1, 1] }] }), { part: { from: 0.5, to: 4.5 } }, 'its fades are not its loudness');
  const changed = { overrides: [{ audio: { preservesPitch: false, eq: [3, 0, 0] } }] };
  assert.deepEqual(measureOf(block, changed), {
    mix: { src: 'assets/a b.wav', at: 0, from: 0.5, to: 4.5, volume: 1, speed: 2, preservesPitch: false, chain: [{ name: 'equalizer', low: 3, mid: 0, high: 0 }] }, duration: 2,
  });
  const points = measureOf(block, { overrides: [{ volume: [[1.5, 0.5], [2.5, 1]] }] });
  assert.deepEqual('mix' in points && points.mix.levels, [[0.5, 0.5], [1, 1]], 'its volume over its time, at seconds of the film');

  /* along a curve what plays slower is heard for longer, and its volume is where the film has it */
  const curve: [number, number][] = [[0.5, 1], [2.5, 4], [4.5, 1]];
  const bent = measureOf({ ...block, curve }, { overrides: [{ volume: [[0.5, 0.5], [2.5, 1]] }] });
  assert.ok('mix' in bent);
  assert.deepEqual([bent.mix.curve, bent.mix.speed, bent.duration], [curve, 2, 2]);
  assert.deepEqual(bent.mix.levels, [[0, 0.5], [1, 1]], 'half of its time for the first two seconds of its file');
  assert.ok('mix' in measureOf({ ...block, curve }, null));

  const asked: unknown[] = [];
  const api = {
    loudness: async (...args: unknown[]) => { asked.push(args); return { lufs: -20 }; },
    mixLoudness: async (...args: unknown[]) => { asked.push(args); return { lufs: null }; },
  };
  const plain = loudnessOf(api, 'p', block, null, 7);
  assert.equal(plain.known, undefined);
  assert.equal(await plain.ask(), -20);
  assert.equal(loudnessOf(api, 'p', block, null, 7).known, -20, 'known the next time');
  assert.equal(loudnessOf(api, 'p', block, null, 8).known, undefined, 'its file written anew: not any more');
  const mixed = loudnessOf(api, 'p', block, changed, 7);
  assert.equal(await mixed.ask(), null);
  assert.equal(loudnessOf(api, 'p', block, changed, 7).known, null, 'silent');
  assert.ok(mixed.work > plain.work);
  assert.deepEqual(asked[0], ['p', 'assets/a b.wav', 0.5, 4.5, undefined]);
  assert.equal((asked[1] as [string, { src: string }[]])[1][0]!.src, 'assets/a%20b.wav', 'the mix takes addresses');
});

test('the pieces of one shot are brought to a loudness together, unless they sound differently', () => {
  const piece = (id: string, startMs: number, endMs: number, inMs: number, more = {}) => ({ clipId: id, src: 'a.mp4', loc: `film.html#0.${id}`, startMs, endMs, inMs, ...more });
  const a = piece('a', 0, 2000, 1000), b = piece('b', 2000, 5000, 3000), other = piece('c', 5000, 6000, 0);
  const parts = loudParts([other, b, a], () => true);
  assert.deepEqual(parts.map((p) => p.pieces.map((x) => x.clipId)), [['a', 'b'], ['c']]);
  assert.deepEqual([parts[0]!.whole.startMs, parts[0]!.whole.endMs, parts[0]!.whole.inMs], [0, 5000, 1000]);
  assert.equal(parts[1]!.whole, other);
  assert.equal(loudParts([a, b], () => false).length, 2);
  assert.equal(soundsAlike({ overrides: [{ fade: [1, 0] }] }, null), true);
  assert.equal(soundsAlike({ overrides: [{ audio: { denoise: 0.5 } }] }, null), false);
  assert.equal(soundsAlike({ overrides: [{ volume: [[1, 0.5]] }] }, { overrides: [{ volume: [[1, 0.5]] }] }), false);
});

test('the sound inspector keeps the mixer cleanup and measures the repaired WAV on its own stream', async () => {
  const block = { src: 'assets/take.mov', stream: 2, startMs: 0, endMs: 2000, inMs: 500 };
  const audioRepair = { src: 'assets/repairs/clean.wav', source: block.src, stream: 2 };
  const clip = { src: block.src, stream: 2, overrides: [{ audioRepair, audio: { denoise: 0.3 }, voiceClean: 0.2 }] };
  const chain = [{ name: 'voice-clean', amount: 0.2 }, { name: 'clean', noise: 0.3, echo: 0 }];
  const sound = { clip: 'a', src: audioRepair.src, volume: 1, at: 0, from: 0.5, to: 2.5, speed: 1, chain };
  assert.deepEqual(soundsWith([sound], [{ clip: 'a', audio: null }])[0]?.chain, [chain[0]]);
  assert.equal(soundsAlike(clip, { ...clip, overrides: [{ audioRepair, audio: { denoise: 0.3 } }] }), false);
  assert.equal(soundsAlike(clip, { ...clip, overrides: [{ audio: { denoise: 0.3 }, voiceClean: 0.2 }] }), false);
  const api = {
    loudness: async () => assert.fail('the clean sound must be processed before measurement'),
    mixLoudness: async (_id: string, sounds: readonly unknown[]) => {
      assert.deepEqual(sounds, [{ src: audioRepair.src, stream: 1, volume: 1, at: 0, from: 0.5, to: 2.5, speed: 1, chain }]);
      return { lufs: -17 };
    },
  };
  assert.equal(await loudnessOf(api, 'p', block, clip).ask(), -17);
});
