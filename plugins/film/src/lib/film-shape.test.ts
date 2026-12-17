import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmShape, spanShows, type ClipSpan } from './film-shape.ts';
import { layoutTracks } from './timeline-layout.ts';
import type { FilmDoc } from './film.ts';

/* a clip that plays to its file's end says no length in film.html: the timeline draws it from the file's probed length
   until the preview places it (a split's second half, a drop), so it shows at once */

const doc = (clips: Record<string, unknown>[]) => ({ stage: { w: 1920, h: 1080 }, tracks: [{ clips }] }) as unknown as FilmDoc;
const blocks = (film: FilmDoc, spans: ClipSpan[], media = new Map<string, { audio?: boolean; duration?: number }>()) =>
  layoutTracks(filmShape(film, spans, media)).flatMap((row) => row.blocks.map((b) => [b.clipId, b.startMs, b.endMs, b.sourceDurMs ?? null]));

test('a clip to the end of its file, not placed by the preview yet, is drawn from the file\'s probed length', () => {
  /* ⌘B at 5 s in a clip of a 10 s file: its first half is placed, its second half not yet */
  const film = doc([
    { src: 'assets/a.mp4', id: 'a', time: [2, 5] },
    { src: 'assets/a.mp4', id: 'a-2', at: 3, time: [5] },
    { src: 'assets/a.mp4', id: 'slow', at: 8, speed: 0.5 },
  ]);
  const spans: ClipSpan[] = [{ id: 'a', src: 'assets/a.mp4', at: 0, end: 3, native: 10 }];
  assert.deepEqual(blocks(film, spans), [['a', 0, 3000, 10_000]], 'without a probe the second half waits for the preview');
  const media = new Map([['assets/a.mp4', { audio: false, duration: 10 }]]);
  assert.deepEqual(blocks(film, spans, media), [
    ['a', 0, 3000, 10_000],
    ['a-2', 3000, 8000, 10_000],
    ['slow', 8000, 28_000, 10_000],
  ]);
});

test('where the preview placed a clip, its span stands; a still keeps the length film.html gives it', () => {
  const film = doc([
    { src: 'assets/a.mp4', id: 'a' },
    { src: 'assets/logo.png', id: 'logo', at: 9, time: [0, 2] },
  ]);
  const media = new Map([['assets/a.mp4', { duration: 10 }], ['assets/logo.png', { duration: 40 }]]);
  const spans: ClipSpan[] = [{ id: 'a', src: 'assets/a.mp4', at: 0, end: 9, native: 9 }];
  assert.deepEqual(blocks(film, spans, media).map((b) => b.slice(0, 3)), [['a', 0, 9000], ['logo', 9000, 11_000]]);
});

/* a layer selected on the picture lets go once the playhead leaves its clip (components/FilmStageSelect) */
test('a clip shows from its start up to, not including, its end', () => {
  const span = { at: 2, end: 6 };
  assert.equal(spanShows(span, 1990), false);
  assert.equal(spanShows(span, 2000), true);
  assert.equal(spanShows(span, 5999), true);
  assert.equal(spanShows(span, 6100), false);
  assert.equal(spanShows(span, 5160), true);
});

test('a video not probed yet may carry sound: the film is not known to be silent until every one has said', () => {
  const film = doc([{ src: 'assets/a.mp4', id: 'a', time: [0, 2] }, { src: 'assets/b.mp4', id: 'b', at: 2, time: [0, 2] }]);
  const spans: ClipSpan[] = [{ id: 'a', src: 'assets/a.mp4', at: 0, end: 2, native: 9 }, { id: 'b', src: 'assets/b.mp4', at: 2, end: 4, native: 9 }];
  assert.equal(filmShape(film, spans).unprobed, 2);
  assert.equal(filmShape(film, spans, new Map([['assets/a.mp4', { audio: false }]])).unprobed, 1);
  const both = filmShape(film, spans, new Map([['assets/a.mp4', { audio: false }], ['assets/b.mp4', { audio: true }]]));
  assert.equal(both.unprobed, undefined);
  assert.deepEqual(both.sounds.map((x) => x.src), ['assets/b.mp4']);
});

test('a <video> of a song kept as an .mp4 (a sound, no picture) is drawn as a sound, on a track of sounds when it is all its track holds', () => {
  const film = { stage: { w: 1920, h: 1080 }, tracks: [
    { clips: [{ src: 'assets/shot.mp4', id: 'shot', time: [0, 4] }] },
    { clips: [{ src: 'assets/song.mp4', id: 'song', time: [0, 30] }] },
  ] } as unknown as FilmDoc;
  const spans: ClipSpan[] = [
    { id: 'shot', src: 'assets/shot.mp4', at: 0, end: 4, native: 10, w: 1920, h: 1080 },
    { id: 'song', src: 'assets/song.mp4', at: 0, end: 30, native: 200 },
  ];
  const rows = (media: Map<string, { audio?: boolean; duration?: number; soundOnly?: boolean }>) => layoutTracks(filmShape(film, spans, media))
    .map((row) => [row.badge, row.role, ...row.blocks.map((b) => `${b.clipId}:${b.kind}`)]);
  /* not probed yet: as film.html says, two video tracks */
  assert.deepEqual(rows(new Map()), [['V2', 'video', 'shot:video'], ['V1', 'video', 'song:video']]);
  const media = new Map([['assets/shot.mp4', { audio: true, duration: 10 }], ['assets/song.mp4', { audio: true, duration: 200, soundOnly: true }]]);
  assert.deepEqual(rows(media), [['V1', 'video', 'shot:video'], ['A1', 'audio', 'song:music']]);
  const shape = filmShape(film, spans, media);
  /* a sound of its own (the shot's sound is the shot's), trimmed within its file */
  assert.deepEqual(shape.sounds.filter((s) => s.clipId === 'song').map((s) => [s.src, s.sourceDurMs]), [['assets/song.mp4', 200_000]]);
  assert.deepEqual(shape.videos.map((v) => v.clipId), ['shot'], 'no picture of it to draw');
  /* film.html is left as it is: a <video> still */
  assert.equal(shape.doc.tracks[1]!.clips[0]!.sound, undefined);
  /* beside a picture on one track, it is the track's sound block; the track is a picture track */
  const mixed = { ...film, tracks: [{ clips: [{ src: 'assets/shot.mp4', id: 'shot', time: [0, 4] }, { src: 'assets/song.mp4', id: 'song', at: 4, time: [0, 30] }] }] } as unknown as FilmDoc;
  const both = layoutTracks(filmShape(mixed, [spans[0]!, { ...spans[1]!, at: 4, end: 34 }], media));
  assert.deepEqual(both.map((row) => [row.role, ...row.blocks.map((b) => `${b.clipId}:${b.kind}`)]), [['video', 'shot:video', 'song:music']]);
});

test('a page at a speed is an MG block at that speed: its head room in film ms, a thing of the library\'s held as a still', () => {
  const film = doc([
    { src: 'scenes/title.html', id: 'title', time: [2, 6], speed: 2 },
    { src: 'saved/openfilm/rise.html', id: 'rise', at: 2, time: [0, 3], speed: 1.5 },
  ]);
  const spans: ClipSpan[] = [
    { id: 'title', src: 'scenes/title.html', at: 0, end: 2, native: 8 },
    { id: 'rise', src: 'saved/openfilm/rise.html', at: 2, end: 4 },
  ];
  const rows = layoutTracks(filmShape(film, spans, new Map()));
  const [title, rise] = rows.flatMap((row) => row.blocks);
  assert.deepEqual([title!.kind, title!.speed, title!.room], ['mg', 2, { headMs: 1000 }], '2 s of it before its in point, at 2×');
  assert.deepEqual([rise!.kind, rise!.speed, rise!.anchor?.still], ['mg', 1.5, true]);
});

test('a film the preview could not draw (its pages failed to load) keeps every clip, each up to the next on its track', () => {
  /* five scenes end to end, two of whose pages failed: the preview placed none of them, and no page said its length */
  const film = doc([0, 3, 6, 9, 12].map((at, i) => ({ src: `scene${i + 1}.html`, id: `s${i + 1}`, at })));
  const drawn = (media = new Map<string, { duration?: number }>()) => layoutTracks(filmShape(film, [], media, true))
    .map((row) => row.blocks.map((b) => [b.clipId, b.startMs, b.endMs]));
  assert.deepEqual(drawn(), [[
    ['s1', 0, 3000], ['s2', 3000, 6000], ['s3', 6000, 9000], ['s4', 9000, 12_000],
    /* the last has nothing after it to go up to */
    ['s5', 12_000, 17_000],
  ]], 'one row, as the film has them: none drawn over the next');
  /* a page that said its length (its probe worked) is drawn that long */
  assert.deepEqual(drawn(new Map([['scene1.html', { duration: 2 }]]))[0]![0], ['s1', 0, 2000]);
});
