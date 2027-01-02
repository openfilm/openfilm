import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyOps } from '../../server/ops.mjs';
import type { Film, Op } from './records.ts';
import { inverse } from './undo.ts';

/* Undo is worked out from the films before and after an edit, by clip id: every edit the timeline, the inspector and
   the picture make must come back exactly. */

const film = (...tracks: object[][]): Film => ({ stage: { w: 1920, h: 1080 }, tracks: tracks.map((clips) => ({ clips })) as Film['tracks'] });
const apply = (f: Film, ops: Op[]) => applyOps(structuredClone(f), ops) as Film;
test('batch edits and undo locate a shared track once, with exact redo and unrelated fields intact', () => {
  const before = film(Array.from({ length: 600 }, (_, i) => ({ id: `c${i}`, src: 'a.mp4', at: i, time: [0, 1] })));
  const edits: Op[] = [{ op: 'props', edits: Array.from({ length: 150 }, (_, i) => ({ clip: `c${599 - i}`, prop: 'volume', value: 0.5 })) }];
  const after = structuredClone(before);
  let reads = 0;
  for (const doc of [before, after]) for (const c of doc.tracks[0]!.clips) {
    const id = c.id;
    Object.defineProperty(c, 'id', { enumerable: true, get() { reads++; return id; } });
  }
  applyOps(after, edits);
  const back = inverse(before, after, edits);
  const restored = apply(after, back);
  assert.ok(reads < 600 * 20, `read clip ids ${reads} times`);
  assert.equal(after.tracks[0]!.clips.filter((c) => c.volume === 0.5).length, 150);
  assert.deepEqual(restored, before);
  assert.deepEqual(apply(restored, edits), after);
});

const roundTrip = (f: Film, ops: Op[]) => {
  const after = apply(f, ops);
  assert.deepEqual(apply(after, inverse(f, after, ops)), f, 'undo puts the film back');
  return after;
};
const ids = (f: Film) => f.tracks.map((t) => t.clips.map((c) => `${c.id}@${c.at ?? 0}`));
const props = (...edits: [string, string, unknown][]): Op[] => [{ op: 'props', edits: edits.map(([clip, prop, value]) => ({ clip, prop, value: value as never })) }];

test('a high clip speed is undone and redone without changing its source trim', () => {
  const f = film([{ src: 'v.mp4', id: 'v', time: [8, 72] }]);
  const edits = props(['v', 'speed', 16]);
  const after = roundTrip(f, edits);
  assert.equal(after.tracks[0].clips[0].speed, 16);
  assert.deepEqual(after.tracks[0].clips[0].time, [8, 72]);
  assert.deepEqual(apply(apply(after, inverse(f, after, edits)), edits), after);
});

test('moves: along a track, to another, onto a new one, with the emptied track going and coming back', () => {
  const f = film([{ src: 'a.html', id: 'a' }, { src: 'b.html', id: 'b', at: 6 }], [{ src: 'v.mp4', id: 'v', time: [0, 3] }], [{ src: 's.wav', id: 's' }]);
  assert.deepEqual(ids(roundTrip(f, props(['a', 'at', 1.5]))), [['a@1.5', 'b@6'], ['v@0'], ['s@0']]);
  assert.deepEqual(ids(roundTrip(f, props(['b', 'at', 4], ['b', 'track', 1]))), [['a@0'], ['v@0', 'b@4'], ['s@0']]);
  assert.deepEqual(ids(roundTrip(f, props(['v', 'track', { insert: 0 }]))), [['v@0'], ['a@0', 'b@6'], ['s@0']]);
  /* the clip taken in goes where it plays among the track's clips: the file reads like the timeline */
  assert.deepEqual(ids(roundTrip(f, props(['v', 'track', 0]))), [['a@0', 'v@0', 'b@6'], ['s@0']], 'track 1 emptied and went');
  /* every clip of a track moved together, and moved back */
  roundTrip(f, props(['a', 'at', 2], ['b', 'at', 8]));
});

test('trims, volume, speed, box and in-page tweaks', () => {
  const f = film([{ src: 'p.html', id: 'p', overrides: [{ at: '#t', text: 'Hi' }] }, { src: 'v.mp4', id: 'v', at: 2, time: [1, 5], volume: 0.3 }]);
  roundTrip(f, props(['v', 'at', 3], ['v', 'start', 2]));
  roundTrip(f, props(['v', 'end', null]));
  roundTrip(f, props(['v', 'volume', 0.5], ['v', 'speed', 2]));
  roundTrip(f, props(['p', 'box', { x: 10, y: 20, w: 960 }]));
  roundTrip(f, props(['p', 'overrides', [{ at: '#t', text: 'Hello' }, { at: '.logo', t: [0, 4] }]]));
  roundTrip(f, props(['p', 'overrides', null]));
});

test('track flags and order', () => {
  const f = film([{ src: 'a.html', id: 'a' }], [{ src: 's.wav', id: 's' }]);
  roundTrip(f, props(['a', 'locked', true], ['s', 'muted', true]));
  roundTrip(f, props(['a', 'trackOrder', { from: 0, to: 1 }]));
  roundTrip(f, [{ op: 'track', track: 1, field: 'hidden', value: true }]);
});

test('a track order undone after the agent added a track above: the track that moved goes back, not the one now there', () => {
  const f = film([{ src: 'a.html', id: 'a' }], [{ src: 'b.html', id: 'b' }], [{ src: 'c.html', id: 'c' }]);
  const edit = props(['c', 'trackOrder', { from: 2, to: 0 }]);
  const after = apply(f, edit);
  assert.deepEqual(ids(after), [['c@0'], ['a@0'], ['b@0']]);
  const undo = inverse(f, after, edit);
  /* the agent writes a new track on top meanwhile */
  const written = structuredClone(after);
  written.tracks.unshift({ clips: [{ src: 'n.html', id: 'n' }] } as Film['tracks'][number]);
  assert.deepEqual(ids(apply(written, undo)), [['n@0'], ['a@0'], ['b@0'], ['c@0']]);
  /* and redone */
  const back = apply(written, undo);
  assert.deepEqual(ids(apply(back, inverse(written, back, undo))), [['n@0'], ['c@0'], ['a@0'], ['b@0']]);
});

test('split, delete (with a ripple), paste, drop, duplicate', () => {
  const f = film([{ src: 'v.mp4', id: 'v', at: 1, time: [2, 8] }, { src: 'b.html', id: 'b', at: 9 }], [{ src: 's.wav', id: 's' }]);
  const split = roundTrip(f, [{ op: 'split', clip: 'v', left: { end: 4 }, right: { start: 4, end: 8, at: 3 } }]);
  assert.deepEqual(ids(split)[0], ['v@1', 'v-b@3', 'b@9']);
  roundTrip(f, [{ op: 'props', edits: [{ clip: 'b', prop: 'at', value: 3 }] }, { op: 'remove', clip: 'v' }]);
  roundTrip(f, [{ op: 'remove', clip: 's' }]);
  roundTrip(f, [{ op: 'insert', from: 'v', at: 12, track: 0 }, { op: 'insert', from: 's', at: 12 }]);
  roundTrip(f, [{ op: 'insert', clip: { src: 'assets/x.png', time: [0, 4] }, at: 2, track: { insert: 1 } }]);
  roundTrip(f, [{ op: 'insert', from: 'b', at: 13, after: 'b' }]);
});

test('the canvas size', () => {
  const f = film([{ src: 'a.html', id: 'a' }]);
  assert.deepEqual(roundTrip(f, [{ op: 'stage', w: 1080, h: 1920 }]).stage, { w: 1080, h: 1920 });
});

test('a track the edit emptied comes back with its flags: muted stays muted, hidden stays hidden', () => {
  const f = film([{ src: 'a.html', id: 'a' }], [{ src: 's.wav', id: 's' }]);
  f.tracks[1].muted = true;
  f.tracks[1].hidden = true;
  roundTrip(f, [{ op: 'remove', clip: 's' }]);
  roundTrip(f, props(['s', 'track', 0]));
  roundTrip(f, props(['s', 'track', { insert: 0 }]));
  const locked = film([{ src: 'v.mp4', id: 'v', time: [0, 2] }], [{ src: 'a.html', id: 'a' }]);
  locked.tracks[0].locked = true;
  roundTrip(locked, [{ op: 'remove', clip: 'v' }]);
});

test('a whole track deleted comes back as one track, its clips in their places, not a track each', () => {
  const pages = [{ src: 'p1.html', id: 'p1' }, { src: 'p2.html', id: 'p2', at: 8 }, { src: 'p3.html', id: 'p3', at: 12 }, { src: 'p4.html', id: 'p4', at: 26 }];
  const f = film(pages, [{ src: 'v.mp4', id: 'v', time: [0, 90] }], [{ src: 'w.wav', id: 'w1', at: 7 }, { src: 'w.wav', id: 'w2', at: 11 }], [{ src: 'm.wav', id: 'm' }]);
  const remove = (...clips: string[]): Op[] => clips.map((clip) => ({ op: 'remove', clip }));
  const gone = apply(f, remove('p1', 'p2', 'p3', 'p4'));
  assert.equal(gone.tracks.length, 3);
  assert.equal(apply(gone, inverse(f, gone, remove('p1', 'p2', 'p3', 'p4'))).tracks.length, 4);
  roundTrip(f, remove('p1', 'p2', 'p3', 'p4'));
  /* two whole tracks, one between tracks still there, in any order */
  roundTrip(f, remove('w2', 'p3', 'p1', 'w1', 'p4', 'p2'));
  /* and with a clip left on the track below moved meanwhile (its index is the one after the delete) */
  roundTrip(f, [...remove('p4', 'p1', 'p2', 'p3', 'w1', 'w2'), ...props(['m', 'at', 2])]);
  /* a muted track emptied keeps its flag, once */
  const muted = structuredClone(f);
  muted.tracks[2].muted = true;
  roundTrip(muted, remove('w1', 'w2'));
});

test('undoing a delete the agent already put back: the clip is not put back twice', () => {
  const f = film([{ src: 'a.html', id: 'a' }, { src: 'a.html', id: 'a2', at: 7.5 }]);
  const after = apply(f, [{ op: 'remove', clip: 'a2' }]);
  const undo = inverse(f, after, [{ op: 'remove', clip: 'a2' }]);
  /* the agent writes the film back as it was, then the person presses ⌘Z */
  assert.deepEqual(apply(structuredClone(f), undo), f);
});

test('a clip\'s keyframes set, changed, cut and taken away come back exactly', () => {
  const start = film([{ id: 'v', src: 'v.mp4', time: [0, 6] }]);
  const set = props(['v', 'motion', { scale: [{ t: 0, v: 1 }, { t: 2, v: 1.3, ease: 'ease-out' }] }]);
  const keyed = apply(start, set);
  /* undone, the film has no keyframes left (an emptied set: written, it takes them out of the file) */
  assert.deepEqual(apply(keyed, inverse(start, keyed, set)), { ...start, keyframes: {} });
  /* it had keyframes: undone, the film has them as they were (an emptied map is none) */
  const changed = apply(keyed, props(['v', 'motion', { scale: [{ t: 0, v: 1 }, { t: 4, v: 2 }] }]));
  assert.deepEqual(apply(changed, inverse(keyed, changed, props(['v', 'motion', null]))), keyed);
  const cut: Op[] = [{ op: 'split', clip: 'v', left: { end: 3 }, right: { at: 3, start: 3 }, rightId: 'w' }];
  const halves = apply(keyed, cut);
  assert.ok(halves.keyframes?.['w--scale']);
  assert.deepEqual(apply(halves, inverse(keyed, halves, cut)), keyed);
});

test('a caption track put in is taken out by undo; one taken out comes back where it was, hidden as it was', () => {
  const base: Film = { tracks: [{ clips: [{ id: 'v', src: 'v.mp4' }] }] };
  const zh = { src: 'captions/zh.vtt', kind: 'captions' as const };
  const add: Op[] = [{ op: 'captions', at: 0, captions: zh }];
  const added = applyOps(structuredClone(base), add) as Film;
  assert.deepEqual(applyOps(structuredClone(added), inverse(base, added, add)), base);
  const hidden: Film = { tracks: [{ clips: [{ id: 'v', src: 'v.mp4' }] }, { clips: [], hidden: true, captions: zh }] };
  const drop: Op[] = [{ op: 'uncaptions', src: zh.src }];
  const dropped = applyOps(structuredClone(hidden), drop) as Film;
  assert.deepEqual(applyOps(structuredClone(dropped), inverse(hidden, dropped, drop)), hidden);
});

test('one timed grade crosses a cut, edits and reopens without rewriting either shot', async () => {
  const { filmHtml, readFilmFile } = await import('../../lib/film-doc.mjs');
  const { keepFilm, keptValue, merge3 } = await import('../../server/person-merge.mjs');
  const style = '--of-lut: url(looks/shot-a.ctf) url(looks/ai.ctf)';
  const before = film([{ id: 'a', src: 'a.mp4', time: [0, 4], style }, { id: 'b', src: 'b.mp4', at: 4, time: [0, 4], style }]);
  const grade = { id: 'day', startMs: 0, endMs: 8000, steps: [
    { id: 'light', key: 'exposure', value: 1, origin: 'user' },
    { id: 'tone', key: 'contrast', value: 25, origin: 'user' },
    { id: 'warm', key: 'temperature', value: 32, origin: 'agent', agentId: 'a&b"' },
  ] } as const;
  const layer = { ...grade, steps: [...grade.steps] };
  const full = roundTrip(before, [{ op: 'color-layer', id: 'day', from: null, to: layer }]);
  assert.deepEqual(full.tracks, before.tracks);
  const trim: Op[] = [{ op: 'color-layer', id: 'day', from: layer, to: { ...layer, startMs: 1000, endMs: 7000 } }];
  const shorter = roundTrip(full, trim);
  const text = filmHtml(shorter, filmHtml(full, filmHtml(before)));
  const opened = readFilmFile(text);
  assert.deepEqual(opened.problems, []);
  assert.deepEqual(opened.value, shorter);
  assert.equal(opened.doc!.colorLayers!.length, 1);
  assert.deepEqual(opened.doc!.colorLayers![0].steps, grade.steps);
  const again = apply(shorter, inverse(full, shorter, trim));
  assert.deepEqual(apply(again, trim), shorter);
  assert.throws(() => apply(shorter, trim), /changed/);
  assert.throws(() => apply(full, [{ op: 'color-layer', id: 'day', from: layer, to: { ...layer, endMs: 0 } }]));
  const moved = apply(shorter, [{ op: 'move', clip: 'b', at: 9 }]);
  assert.deepEqual(moved.colorLayers, shorter.colorLayers);
  assert.equal(moved.tracks[0].clips[1].style, style);
  assert.deepEqual(keptValue(keepFilm(shorter)), shorter);
  assert.deepEqual(merge3(full, shorter, { ...full, tracks: moved.tracks }).value, moved);
  const gone = roundTrip(full, [{ op: 'color-layer', id: 'day', from: layer, to: null }]);
  assert.deepEqual(readFilmFile(filmHtml(gone, text)).value, before);
  const stack = ['first', 'second', 'third'].map(id => ({ ...layer, id }));
  roundTrip({ ...before, colorLayers: stack }, [stack[1], stack[0]].map(from => ({ op: 'color-layer', id: from.id, from, to: null })));
  roundTrip(before, [{ op: 'color-layer', id: 'day', from: null, to: layer }, ...trim]);
});
