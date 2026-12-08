import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Clip, Film } from '@openfilm/film/page';
import { clipFade, fadeGain, filmHtml, readFilmFile } from '@openfilm/film/page';
import { applyOps, type FilmValue } from '@openfilm/film/page';
import { planMusicDucking } from './music-ducking.ts';

const make = (): Film => ({
  stage: { w: 1920, h: 1080 },
  tracks: [
    { clips: [{ id: 'pic', src: 'assets/scene.mp4', time: [0, 24.5], volume: 0 }] },
    { clips: [{ id: 'take-1', src: 'assets/audio/vo/intro.wav', at: 4, time: [0, 2] },
      { id: 'take-2', src: 'assets/audio/vo/detail.wav', at: 15, time: [0, 2] }] },
    { clips: [{ id: 'bed', src: 'assets/audio/music/bed.wav', time: [2, 26.5], volume: 0.5,
      overrides: [{ fade: [0.2, 0.4] }] }] },
  ],
});

function envelope(parts: readonly Clip[], t: number) {
  return parts.reduce((sum, part) => {
    const from = part.time![0]!, to = part.time![1]!, local = t - (part.at ?? 0);
    if (local < 0 || local >= to - from) return sum;
    assert(Math.abs(from + local - (2 + t)) < 1e-7, 'overlapping audio must play the identical source time');
    return sum + (part.volume ?? 1) * fadeGain(local, to - from, clipFade(part));
  }, 0);
}

test('keeps source timing and original end fades; linear joins reach the requested dB only under narration', () => {
  const film = make();
  const before = structuredClone(film);
  const plan = planMusicDucking(film, 'bed', 10)!;
  assert.equal(plan.voiceCount, 2);
  assert.deepEqual(plan.windows.map(w => [w.start, w.speechStart, w.speechEnd, w.end]),
    [[3820, 4000, 6000, 6250], [14820, 15000, 17000, 17250]]);
  const raised = 0.5, reduced = raised * 10 ** (-10 / 20);
  const near = (at: number, gain: number) => assert(Math.abs(envelope(plan.parts, at) - gain) < 1e-6, String(at));
  near(0.1, 0.25); near(2, raised); near(3.91, (raised + reduced) / 2); near(4.5, reduced);
  near(6.125, (raised + reduced) / 2); near(9, raised); near(16, reduced); near(22, raised); near(24.3, 0.25);
  assert.deepEqual(film, before);
  const edited = applyOps(film as unknown as FilmValue, plan.ops as never);
  const roundTrip = readFilmFile(filmHtml(edited));
  assert.deepEqual(roundTrip.problems, []);
  assert.deepEqual(edited.tracks.slice(0, 2), before.tracks.slice(0, 2));
  assert.equal(edited.tracks[2]!.clips.length, 5);
  assert.equal(planMusicDucking(edited as unknown as Film, 'bed', 10), null);
});

test('merges nearby narration so the music does not pump, and excludes muted or effect clips', () => {
  const film = make();
  const [first, closest] = film.tracks[1]!.clips;
  closest!.at = 6.3;
  film.tracks.push({ muted: true, clips: [{ ...first!, id: 'mute', at: 10 }] });
  film.tracks.push({ clips: [{ ...first!, id: 'effect', src: 'assets/audio/sfx/vo-hit.wav', at: 15 }] });
  const plan = planMusicDucking(film, 'bed', 6)!;
  assert.equal(plan.voiceCount, 2);
  assert.deepEqual(plan.windows.map(w => [w.speechStart, w.speechEnd]), [[4000, 8300]]);
  assert.equal(plan.parts.length, 3);
});

test('does not rewrite a locked, linked, accelerated or overlapping bed, or trim an existing fade', () => {
  const lock = make(); lock.tracks[2]!.locked = true;
  const link = make(); link.tracks[2]!.clips[0]!.attrs = { 'data-link': 'linked' };
  const accelerated = make(); accelerated.tracks[2]!.clips[0]!.speed = 1.2;
  const faded = make(); faded.tracks[1]!.clips[0]!.at = 0.12;
  const noSpeech = make(); noSpeech.tracks[1]!.muted = true;
  for (const f of [lock, link, accelerated, faded, noSpeech]) assert.equal(planMusicDucking(f, 'bed', 10), null);
});

test('leaves reverse playback, explicit streams and existing volume automation alone', () => {
  for (const field of [{ reverse: true }, { stream: 2 }, { overrides: [{ levels: [[0, 0.3], [3, 0.6]] }] }]) {
    const film = make(); Object.assign(film.tracks[2]!.clips[0]!, field);
    assert.equal(planMusicDucking(film, 'bed', 10), null);
  }
});
