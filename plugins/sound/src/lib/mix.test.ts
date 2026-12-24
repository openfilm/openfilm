import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOps, clipAudio, clipFade, clipVolumeKeys, filmHtml, levelAt, readFilmFile, type FilmDoc, type FilmValue } from '@openfilm/film/page';
import type { CutAudioClip } from 'openfilm/workbench/cut';
import { defaults, inRange, mixOf, rowsOf, sourceOf, type Analysis, type Readings, type Role } from './mix.ts';

const talk: CutAudioClip = {
  id: 'talk', src: 'assets/interview.wav', title: 'Interview', kind: 'sound', role: 'voice',
  inMs: 1000, startMs: 1000, endMs: 5000, speed: 1, reverse: false, stream: 1,
  volume: 0.8, muted: false, locked: false,
};
const song: CutAudioClip = {
  ...talk, id: 'song', src: 'assets/music/bed.mp3', title: 'Music', role: 'music',
  inMs: 0, startMs: 0, endMs: 10000, volume: 0.4,
};
const speech: Analysis = {
  activeDb: -26, peakDb: -12, noiseDb: -50, ranges: [[2, 4]], method: 'transcript', peaks: [],
};
const music: Analysis = { ...speech, activeDb: -15, peakDb: -4, method: 'energy', ranges: [[0, 10]] };
const key = (clip: CutAudioClip) => JSON.stringify(sourceOf(clip));
const measured: Readings = new Map([[key(talk), speech], [key(song), music]]);
const off = { ...defaults, match: false, clean: 0, duckDb: 0 };

function original(): FilmValue {
  return { tracks: [
    { clips: [{ id: talk.id, src: talk.src, at: 1, time: [1, 5], volume: talk.volume, attrs: { 'data-name': 'Guest' }, overrides: [{ fade: [0.1, 0] }] }] },
    { clips: [{ id: song.id, src: song.src, time: [0, 10], volume: song.volume, overrides: [{ fade: [0, 1.5] }] }] },
  ] };
}

/** Apply through the same ops as Cut, then reread film.html, including rounding and data-* attributes. */
function commit(film: FilmValue, edits: ReturnType<typeof mixOf>['edits']): FilmDoc {
  const next = applyOps(structuredClone(film), [{ op: 'props', edits }] as Parameters<typeof applyOps>[1]);
  const parsed = readFilmFile(filmHtml(next));
  assert.deepEqual(parsed.problems, []);
  return parsed.value!;
}

function rows(film: FilmValue, readings = measured, roles: ReadonlyMap<string, Role> = new Map()) {
  const audio = [talk, song].flatMap((c, i) => {
    const placed = film.tracks[i]?.clips[0];
    if (!placed) return [];
    const startMs = Number(placed.at ?? 0) * 1000;
    return [{ ...c, startMs, endMs: startMs + c.endMs - c.startMs, volume: Number(placed.volume ?? 1) }];
  });
  return rowsOf({ film, audio }, readings, roles);
}

function applied() {
  const film = original();
  return commit(film, mixOf(rows(film), defaults).edits);
}

test('source analysis is reusable after moving or reversing the clip. A different trim or stream gets its own reading', () => {
  const video = { ...talk, kind: 'video' as const, role: 'footage' as const, src: 'camera.mp4', speed: 2, stream: 2 };
  assert.deepEqual(sourceOf(video), { src: 'camera.mp4', from: 1, to: 9, stream: 2 });
  assert.equal(key(video), key({ ...video, startMs: 5000, endMs: 9000, reverse: true }));
  assert.notEqual(key(video), key({ ...video, stream: 1 }));
  assert.notEqual(key(video), key({ ...video, inMs: 4000 }));
  const local = (reading?: Analysis) => rowsOf({ audio: [video], film: null },
    reading ? new Map([[key(video), reading]]) : new Map(), new Map())[0];
  assert.equal(local().role, 'mixed');
  assert.equal(local(music).role, 'mixed', 'activity alone does not classify camera audio as speech');
  assert.equal(local(speech).role, 'voice');
});

test('avatar takes and imported sounds with recognisable names get useful starting roles', () => {
  const audio = [{ ...talk, src: 'assets/avatar-laura.mp4', role: 'footage' as const, kind: 'video' as const },
    ...['music_02.wav', 'foley-rain.wav', 'room tone.wav', '背景配乐.mp3'].map(src => ({ ...talk, src }))];
  const rows = rowsOf({ audio, film: null }, new Map(), new Map());
  assert.deepEqual(rows.map(c => c.role), ['voice', 'music', 'sfx', 'ambience', 'music']);
});

test('a repaired recording is measured on its own stream, keeping the original source clock and transcript', () => {
  const src = 'assets/repairs/take.wav';
  const film = original();
  const repaired = commit(film, [{ clip: talk.id, prop: 'audioRepair', value: { src, source: talk.src, stream: 1 } }]);
  const row = rows(repaired).find(c => c.id === talk.id)!;
  assert.deepEqual(JSON.parse(row.sourceKey), { ...sourceOf(talk), src, timingSrc: talk.src });
  assert.equal(row.src, talk.src);
  const missing = rowsOf({ audio: [talk], film: repaired }, measured, new Map(), new Set([talk.src]))[0];
  assert.deepEqual(JSON.parse(missing.sourceKey), sourceOf(talk));
});

test('the selection is half-open. Only the portion of dialogue and music inside it is previewed', () => {
  const range = [2500, 3400] as const;
  assert.equal(inRange({ startMs: 2000, endMs: 2500 }, range), false);
  assert.equal(inRange({ startMs: 3400, endMs: 3500 }, range), false);
  assert.equal(inRange({ startMs: 3000, endMs: 3000 }, range), false);
  for (const empty of [[3000, 3000], [3400, 2500]] as const) {
    assert.deepEqual(mixOf(rows(original()), defaults, empty).edits, []);
  }
  const mix = mixOf(rows(original()), defaults, range);
  assert.deepEqual(mix.preview.map(e => e.prop), ['volumeKeys', 'volumeKeys']);
  assert.equal(mix.previewMs, range[0]);
  const film = commit(original(), mix.edits);
  for (const track of film.tracks) {
    const keys = clipVolumeKeys(track.clips[0]);
    assert.ok(keys);
    assert.equal(levelAt(keys, 2.4), 1);
    assert.notEqual(levelAt(keys, 2.8), 1);
    assert.equal(levelAt(keys, 3.5), 1);
  }
  assert.deepEqual(mixOf(rows(film), defaults, range).edits, []);
});

test('one application survives film.html, keeps fades and custom attributes and is idempotent. Turning it off restores the sources', () => {
  const film = applied();
  const [voice, bed] = film.tracks.map(t => t.clips[0]);
  assert.equal(voice.volume, 1.995);
  assert.equal(voice.attrs?.['data-name'], 'Guest');
  assert.deepEqual(clipAudio(voice), { role: 'voice', chain: [{ name: 'voice-clean', amount: 0.35 }] });
  assert.deepEqual(clipFade(voice), [0.1, 0]);
  assert.equal(bed.volume, 0.4);
  assert.deepEqual(clipFade(bed), [0, 1.5]);
  assert.ok(Math.abs(levelAt(clipVolumeKeys(bed), 3) - 0.3162) < 1e-6);
  const repeat = mixOf(rows(film), defaults);
  assert.deepEqual(repeat.preview, []);
  assert.deepEqual(repeat.edits, []);
  const restored = commit(film, mixOf(rows(film), off).edits);
  const [a, b] = restored.tracks.map(t => t.clips[0]);
  assert.equal(a.volume, 0.8);
  assert.deepEqual(clipAudio(a), { role: 'voice' });
  assert.deepEqual(clipFade(a), [0.1, 0]);
  assert.equal(clipVolumeKeys(b), null);
  assert.deepEqual(clipFade(b), [0, 1.5]);
  assert.ok(!a.attrs?.['data-sound-mix'] && !b.attrs?.['data-sound-mix']);
  assert.deepEqual(mixOf(rows(restored), off).edits, []);
});

test('recalculating after a dialogue move or removal releases the old dip without changing the voice twice', () => {
  const film = applied();
  film.tracks[0].clips[0].at = 5;
  const moved = mixOf(rows(film), defaults);
  assert.deepEqual(moved.preview.map(e => [e.clip, e.prop]), [['song', 'volumeKeys']]);
  const next = commit(film, moved.edits);
  const keys = clipVolumeKeys(next.tracks[1].clips[0]);
  assert.equal(levelAt(keys, 3), 1);
  assert.ok(Math.abs(levelAt(keys, 7) - 0.3162) < 1e-6);
  next.tracks[0].clips = [];
  assert.deepEqual(mixOf(rows(next), defaults).preview, [{ clip: song.id, prop: 'volumeKeys', value: null }]);
});

test('locked clips, manual volume and noise edits stay untouched. A failed reading never erases existing music automation', () => {
  const film = applied();
  for (const [prop, value] of [['volume', 0.7], ['voiceClean', 0.9]] as const) {
    const changed = commit(film, [{ clip: talk.id, prop, value }]);
    const mix = mixOf(rows(changed), defaults);
    assert.ok(mix.protectedIds.has(talk.id));
    assert.ok(!mix.edits.some(e => e.clip === talk.id));
  }
  const locked = rows(original()).map(c => ({ ...c, locked: true }));
  assert.deepEqual(mixOf(locked, defaults).edits, []);
  assert.deepEqual(mixOf(locked.map(c => ({ ...c, muted: true, locked: false })), defaults).edits, []);
  const failed = mixOf(rows(film, new Map(measured).set(key(talk), null)), defaults);
  assert.equal(failed.failed, 1);
  assert.ok(failed.protectedIds.has(song.id));
  assert.deepEqual(failed.edits, []);
});

test('editing or deliberately deleting generated music points protects the entire line on the next run', () => {
  const film = applied();
  for (const value of [[[0, 0.4], [9, 0.9]], null]) {
    const edited = commit(film, [{ clip: song.id, prop: 'volumeKeys', value }]);
    const mix = mixOf(rows(edited), defaults);
    assert.ok(mix.protectedIds.has(song.id));
    assert.deepEqual(mix.edits, []);
  }
});

test('an explicit mixed role survives a reopen and overrides the dialogue suggested by a transcript', () => {
  const film = original();
  const changed = mixOf(rows(film, measured, new Map([[talk.id, 'mixed']])), defaults);
  assert.deepEqual(changed.preview, []);
  const reopened = rows(commit(film, changed.edits));
  assert.equal(reopened.find(c => c.id === talk.id)?.role, 'mixed');
});

test('a later range correction keeps the original whole-clip gain and cleanup for a complete reset', () => {
  const film = applied();
  const selected = mixOf(rows(film), { ...defaults, targetDb: -24 }, [2500, 3400]);
  const next = commit(film, selected.edits);
  const reset = commit(next, mixOf(rows(next), off).edits);
  const clip = reset.tracks[0].clips[0];
  assert.equal(clip.volume, talk.volume);
  assert.deepEqual(clipAudio(clip), { role: 'voice' });
  assert.equal(clipVolumeKeys(clip), null);
});
