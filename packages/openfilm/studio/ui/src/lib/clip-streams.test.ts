import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmHtml, readFilm } from '../../../../../../plugins/film/lib/film-doc.mjs';
import { applyOps } from '../../../../../../plugins/film/server/ops.mjs';
import type { Clip, Op } from '../api.ts';
import { missingStreams, otherStreams, streamOf, withStreams } from './clip-streams.ts';
import { planAddStreams, planDetachAudio, type EditModel, type EditTrack } from './timeline-edit.ts';

type Spec = [id: string, startS: number, endS: number];
const model = (...tracks: { role: EditTrack['role']; clips: Spec[]; locked?: boolean }[]): EditModel => tracks.map((t, index) => ({
  index, role: t.role, ...(t.locked ? { locked: true } : {}),
  clips: t.clips.map(([id, s, e]) => ({ id, startMs: s * 1000, endMs: e * 1000, inMs: 0, speed: 1, sourceMs: 600_000 })),
}));
type Value = { tracks: { clips: Clip[] }[] };
/** film.html's value for a model: each clip its own file, trimmed to its length. */
const filmOf = (m: EditModel): Value => ({
  tracks: m.map((t) => ({ clips: t.clips.map((c) => ({ id: c.id, src: t.role === 'audio' ? `${c.id}.wav` : `${c.id}.mp4`,
    ...(c.startMs ? { at: c.startMs / 1000 } : {}), time: [0, (c.endMs - c.startMs) / 1000] as [number, number] })) })),
});
/** The film after ops, read as film.html reads it (every clip checked, `#track=` and all). */
const applied = (value: Value, ops: Op[]) => {
  const out = applyOps(structuredClone(value) as never, ops as never) as unknown as Value;
  const read = readFilm(out as never);
  assert.deepEqual(read.problems, []);
  return out;
};
/** Each track's clips as [src, which sound, at, link]. */
const sounds = (v: Value) => v.tracks.map((t) => t.clips.map((c) => [c.src, streamOf(c), c.at ?? 0, c.attrs?.['data-link'] ?? null]));

test('a file\'s other sounds are its second on; one of one sound has none', () => {
  assert.deepEqual(otherStreams(3), [2, 3]);
  assert.deepEqual(otherStreams(1), []);
  assert.deepEqual(otherStreams(undefined), []);
});

test('a recording put on the timeline brings its other sounds, linked to it, on sound tracks with room over its time', () => {
  const m = model(
    { role: 'video', clips: [['a', 0, 4]] },
    { role: 'audio', clips: [['vo', 6, 8]] },
    { role: 'audio', clips: [['bed', 0, 30]] },
  );
  const facts = (src: string) => (src === 'assets/rec.mp4' ? { sounds: 3, durationMs: 10_000 } : undefined);
  /* dropped on the picture track after a, as a whole file (no #t=: its length is the file's) */
  const drop: Op[] = [{ op: 'insert', clip: { src: 'assets/rec.mp4' }, at: 5, track: 0 }];
  const made = withStreams(m, drop, facts);
  assert.equal(made.added, 2);
  const out = applied(filmOf(m), made.ops);
  /* the video linked; its second sound on the first sound track free over 5–15 s (vo is in the way: a new one under
     the sound tracks), its third under that */
  assert.deepEqual(sounds(out), [
    [['a.mp4', 1, 0, null], ['assets/rec.mp4', 1, 5, 'rec']],
    [['vo.wav', 1, 6, null]],
    [['bed.wav', 1, 0, null]],
    [['assets/rec.mp4', 2, 5, 'rec']],
    [['assets/rec.mp4', 3, 5, 'rec']],
  ]);
  assert.match(filmHtml(out as never), /<audio id="rec-2" src="assets\/rec\.mp4#track=2" at="5" data-link="rec"><\/audio>/);
  /* a part of it at another speed: the sounds play that part at that speed */
  const part = withStreams(m, [{ op: 'insert', clip: { src: 'assets/rec.mp4', time: [2, 6], speed: 2 }, at: 10, track: 0 }], facts);
  const parted = applied(filmOf(m), part.ops);
  const second = parted.tracks.flatMap((t) => t.clips).find((c) => c.stream === 2)!;
  assert.deepEqual([second.time, second.speed, second.at], [[2, 6], 2, 10]);
  /* on a track the drop opens (at the top): the others' places counted after it */
  const top = withStreams(m, [{ op: 'insert', clip: { src: 'assets/rec.mp4' }, at: 0, track: { insert: 0 } }], facts);
  const opened = applied(filmOf(m), top.ops);
  assert.deepEqual(opened.tracks.map((t) => t.clips.map((c) => `${c.src}${c.stream ? `#${c.stream}` : ''}`)),
    [['assets/rec.mp4'], ['a.mp4'], ['vo.wav'], ['bed.wav'], ['assets/rec.mp4#2'], ['assets/rec.mp4#3']]);
});

test('a one-sound video, a sound file, and a recording whose length is not known yet come in as they always did', () => {
  const m = model({ role: 'video', clips: [] });
  const ops: Op[] = [
    { op: 'insert', clip: { src: 'one.mp4' }, at: 0, track: 0 },
    { op: 'insert', clip: { src: 'song.m4a' }, at: 0 },
    { op: 'insert', clip: { src: 'rec.mp4' }, at: 0, track: 0 },
  ];
  const made = withStreams(m, ops, (src) => (src === 'one.mp4' ? { durationMs: 5000 } : src === 'song.m4a' ? { sounds: 2, durationMs: 5000 } : { sounds: 3 }));
  assert.equal(made.added, 0);
  assert.deepEqual(made.ops, ops);
});

test('a video already on the timeline gets the sounds it has no clip of; detached, its own comes off with them', () => {
  const m = model(
    { role: 'video', clips: [['rec', 0, 4], ['other', 5, 9]] },
    { role: 'audio', clips: [['mic', 0, 4]] },
  );
  const value = filmOf(m);
  const video = value.tracks[0]!.clips[0]!;
  Object.assign(video, { src: 'assets/rec.mp4', attrs: { 'data-link': 'rec' } });
  /* its second sound is there already, linked; its third is not */
  Object.assign(value.tracks[1]!.clips[0]!, { src: 'assets/rec.mp4', sound: true, stream: 2, attrs: { 'data-link': 'rec' } });
  assert.deepEqual(missingStreams(value.tracks, video, 3), [3]);
  assert.deepEqual(missingStreams(value.tracks, value.tracks[0]!.clips[1]!, 3), [2, 3], 'one linked to nothing has none of them');
  assert.deepEqual(missingStreams(value.tracks, video, undefined), []);
  const added = applied(value, planAddStreams(m, [video], () => missingStreams(value.tracks, video, 3)));
  assert.deepEqual(sounds(added), [
    [['assets/rec.mp4', 1, 0, 'rec'], ['other.mp4', 1, 5, null]],
    [['assets/rec.mp4', 2, 0, 'rec']],
    [['assets/rec.mp4', 3, 0, 'rec']],
  ]);
  assert.equal(added.tracks[0]!.clips[0]!.volume, undefined, 'the video still plays its own');
  assert.deepEqual(planAddStreams(m, [video], () => []), []);
  /* detached: the video silent, its first sound a clip of its own, and the third that was missing */
  const detached = applied(value, planDetachAudio(m, [video], () => [3]));
  assert.equal(detached.tracks[0]!.clips[0]!.volume, 0);
  assert.deepEqual(sounds(detached).slice(1), [
    [['assets/rec.mp4', 2, 0, 'rec']],
    [['assets/rec.mp4', 1, 0, 'rec']],
    [['assets/rec.mp4', 3, 0, 'rec']],
  ]);
});

test('the timeline shows which sound of its file each clip plays, and a video whose other sounds are not in the film', async () => {
  const { filmShape } = await import('./film-shape.ts');
  const { layoutTracks } = await import('./timeline-layout.ts');
  const doc = {
    tracks: [
      { clips: [{ id: 'rec', src: 'assets/rec.mp4', time: [0, 4], attrs: { 'data-link': 'rec' } }, { id: 'old', src: 'assets/rec.mp4', at: 5, time: [0, 4] }] },
      { clips: [{ id: 'rec-2', src: 'assets/rec.mp4', sound: true, stream: 2, time: [0, 4], attrs: { 'data-link': 'rec' } }] },
      { clips: [{ id: 'song', src: 'song.mp3', time: [0, 4] }] },
    ],
  };
  const media = new Map([['assets/rec.mp4', { audio: true, duration: 10, sounds: 3 }], ['song.mp3', { audio: true, duration: 4 }]]);
  const blocks = layoutTracks(filmShape(doc as never, [], media, true)).flatMap((t) => t.blocks);
  const of = (id: string) => blocks.find((b) => b.clipId === id)!;
  assert.deepEqual([of('rec-2').stream, of('rec-2').streams], [2, 3]);
  assert.equal(of('song').stream, undefined, 'a file of one sound says nothing of it');
  assert.deepEqual(of('rec').streamsMissing, [3]);
  assert.deepEqual(of('old').streamsMissing, [2, 3]);
});
