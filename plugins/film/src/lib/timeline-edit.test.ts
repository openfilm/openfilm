import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmHtml, readFilmFile } from '../../lib/film-doc.mjs';
import { applyOps } from '../../server/ops.mjs';
import type { Op } from './records.ts';
import { filmShape } from './film-shape.ts';
import { curveAverage } from '../../lib/speed-curve.mjs';
import {
  editModelOf,
  freshLink,
  gapAt,
  gapsOf,
  insertPointOn,
  linkedIds,
  hostOf,
  mainTrackOf,
  NO_SWITCHES,
  planCloseGap,
  planCloseMainGaps,
  planCloseTrackGaps,
  planFillGaps,
  planTrimSubframeOverlaps,
  planCutRange,
  planDetachAudio,
  planEdges,
  planLink,
  planMove,
  planRemove,
  planRippleTrim,
  planRippleTrimTo,
  planRoom,
  planSpeed,
  slowestSpeed,
  planUnlink,
  ridesOf,
  ridesOn,
  soundTrackFor,
  sourceLeftMs,
  withEdges,
  type EditClip,
  type EditModel,
  type EditPlan,
  type EditTrack,
} from './timeline-edit.ts';
import { layoutTracks, type TimelineTrack } from './timeline-layout.ts';
import { setTimecodeFps, timecodeFps } from './timecode.ts';

/*
 * Every plan is checked the way it will be written: its operations applied to film.html's value by the server's own
 * code (ops.mjs), and the film read back as tracks of [id, start, end] in seconds.
 */

type Spec = [id: string, startS: number, endS: number, more?: Partial<EditClip>];
const clip = ([id, s, e, more]: Spec): EditClip => ({
  id, startMs: s * 1000, endMs: e * 1000, inMs: 0, speed: 1, sourceMs: 60_000, ...more,
});
const model = (...tracks: (Spec[] | { locked?: boolean; role?: EditTrack['role']; clips: Spec[] })[]): EditTrack[] => tracks.map((t, index) => (
  Array.isArray(t)
    ? { index, clips: t.map(clip) }
    : { index, clips: t.clips.map(clip), ...(t.locked ? { locked: true } : {}), ...(t.role ? { role: t.role } : {}) }
));

type FilmClip = { id: string; src: string; at?: number; time?: number[]; speed?: number; reverse?: true; attrs?: Record<string, string> };
type FilmValue = { tracks: { clips: FilmClip[]; locked?: boolean }[] };

test('unlinking several groups drops only lone partners, keeping edit order and untouched groups', () => {
  const m = model(
    [['a', 0, 1, { link: 'x' }], ['b', 1, 2, { link: 'y' }], ['c', 2, 3, { link: 'z' }]],
    [['d', 0, 1, { link: 'z' }], ['e', 1, 2, { link: 'x' }], ['f', 2, 3, { link: 'y' }]],
    [['g', 0, 1, { link: 'y' }], ['h', 1, 2, { link: 'w' }]],
  );
  assert.deepEqual(linkedIds(m, ['c', 'a', 'a', 'b']), ['c', 'a', 'b', 'd', 'e', 'f', 'g']);
  assert.deepEqual(planUnlink(m, ['c', 'b', 'a']), [{
    op: 'props', edits: ['a', 'b', 'c', 'e', 'd'].map((clip) => ({ clip, prop: 'link', value: null })),
  }]);
});

/** film.html's value for a model: footage with its trim written, stills with their length. */
function filmOf(m: EditModel): FilmValue {
  return {
    tracks: m.map((t) => ({
      ...(t.locked ? { locked: true } : {}),
      clips: t.clips.map((c) => ({
        id: c.id,
        src: c.still ? `${c.id}.png` : `${c.id}.mp4`,
        ...(c.startMs ? { at: c.startMs / 1000 } : {}),
        time: c.still ? [0, (c.endMs - c.startMs) / 1000] : [c.inMs / 1000, (c.inMs + (c.endMs - c.startMs) * c.speed) / 1000],
        ...(c.speed !== 1 ? { speed: c.speed } : {}),
        ...(c.reverse ? { reverse: true as const } : {}),
        ...(c.link ? { attrs: { 'data-link': c.link } } : {}),
      })),
    })),
  };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
/** The film after a plan, as tracks of [id, start, end] (seconds), in the order they play. */
function after(m: EditModel, plan: { ops: Op[] }): [string, number, number][][] {
  const film = plan.ops.length ? applyOps(filmOf(m) as never, plan.ops as never) as unknown as FilmValue : filmOf(m);
  return film.tracks.map((t) => t.clips
    .map((c): [string, number, number] => {
      const at = c.at ?? 0;
      const [from = 0, to = 0] = c.time ?? [];
      return [c.id, r3(at), r3(at + (to - from) / (c.speed ?? 1))];
    })
    .sort((a, b) => a[1] - b[1]));
}
const timeOf = (m: EditModel, plan: { ops: Op[] }, id: string) => {
  const film = applyOps(filmOf(m) as never, plan.ops as never) as unknown as FilmValue;
  return film.tracks.flatMap((t) => t.clips).find((c) => c.id === id)?.time;
};

/** No two clips on a track overlap. */
function apart(tracks: [string, number, number][][]): void {
  for (const t of tracks) {
    for (let i = 1; i < t.length; i++) assert.ok(t[i]![1] >= t[i - 1]![2] - 0.001, `${t[i - 1]![0]} and ${t[i]![0]} overlap`);
  }
}

/* ── delete ── */

test('a plain delete leaves the gap, on every track', () => {
  const m = model([['a', 0, 2], ['b', 2, 5], ['c', 5, 7]], [['vo', 6, 8]]);
  assert.deepEqual(after(m, planRemove(m, ['b'], { ripple: false })), [[['a', 0, 2], ['c', 5, 7]], [['vo', 6, 8]]]);
});

test('a ripple delete closes the gap on its own track; the other tracks stay (they follow only by linkage)', () => {
  const m = model([['a', 0, 2], ['b', 2, 5], ['c', 5, 7]], [['vo', 6, 8]], { locked: true, clips: [['bed', 5, 9]] });
  const plan = planRemove(m, ['b'], { ripple: true });
  assert.deepEqual(after(m, plan), [[['a', 0, 2], ['c', 2, 4]], [['vo', 6, 8]], [['bed', 5, 9]]]);
  assert.equal(plan.shortMs, 0);
});

test('a ripple delete leaves a clip that starts before the cut where it is: a music bed under it stays', () => {
  const m = model({ role: 'video', clips: [['a', 0, 2], ['b', 2, 5], ['c', 5, 7]] }, { role: 'audio', clips: [['bed', 0, 9]] });
  assert.deepEqual(after(m, planRemove(m, ['b'], { ripple: true })), [[['a', 0, 2], ['c', 2, 4]], [['bed', 0, 9]]]);
});

test('linked clips are found by their link, and deleted together', () => {
  const m = model([['v', 0, 4, { link: 'v' }], ['w', 4, 6]], [['v-a', 0, 4, { link: 'v' }], ['x', 4, 5]]);
  assert.deepEqual(linkedIds(m, ['v']).sort(), ['v', 'v-a']);
  const out = after(m, planRemove(m, linkedIds(m, ['v']), { ripple: true }));
  assert.deepEqual(out, [[['w', 0, 2]], [['x', 0, 1]]]);
});

test('clips deleted on several tracks at once close up on each of their tracks', () => {
  const m = model([['t1', 0, 1], ['t2', 5, 6], ['t3', 7, 8]], [['a', 0, 2], ['b', 2, 3], ['c', 3, 9]]);
  const out = after(m, planRemove(m, ['b', 't2'], { ripple: true }));
  assert.deepEqual(out, [[['t1', 0, 1], ['t3', 6, 7]], [['a', 0, 2], ['c', 2, 8]]]);
  apart(out);
});

test('deleting the clips of a locked track does nothing to them', () => {
  const m = model({ locked: true, clips: [['a', 0, 2], ['b', 2, 4]] });
  assert.deepEqual(planRemove(m, ['a'], { ripple: true }).ops, []);
});

/* ── gaps ── */

test('a gap is the empty time between clips, or before the first; not after the last', () => {
  const m = model([['a', 1, 2], ['b', 4, 5]]);
  assert.deepEqual(gapAt(m, 0, 0.5 * 1000), { startMs: 0, endMs: 1000 });
  assert.deepEqual(gapAt(m, 0, 3000), { startMs: 2000, endMs: 4000 });
  assert.equal(gapAt(m, 0, 1500), null);
  assert.equal(gapAt(m, 0, 6000), null);
});

test('closing a gap moves what is after it back on its track', () => {
  const m = model([['a', 0, 2], ['b', 4, 5]], [['vo', 4, 6]], { locked: true, clips: [['bed', 4, 9]] });
  const gap = gapAt(m, 0, 3000)!;
  assert.deepEqual(after(m, planCloseGap(m, 0, gap)), [[['a', 0, 2], ['b', 2, 3]], [['vo', 4, 6]], [['bed', 4, 9]]]);
  /* a gap on a locked track stays */
  const locked = model({ locked: true, clips: [['a', 0, 2], ['b', 4, 5]] });
  assert.deepEqual(planCloseGap(locked, 0, gap).ops, []);
});

test('a gap closes whole on its track, however little room another track has', () => {
  /* the gap before the first clip on the top track ends at 4.6 s, where a title below plays on to 5 s and the next
     follows right after it: the top track closes up, the title track has no room and stays */
  const m = model([['top', 4.6, 9.6]], [['title', 0, 5], ['cards', 5, 10]], [['bed', 0, 15]]);
  const gap = gapAt(m, 0, 1000)!;
  assert.deepEqual(gap, { startMs: 0, endMs: 4600 });
  const plan = planCloseGap(m, 0, gap);
  assert.equal(plan.shortMs, 0);
  assert.deepEqual(after(m, plan), [[['top', 0, 5]], [['title', 0, 5], ['cards', 5, 10]], [['bed', 0, 15]]]);
});

test('trim only the selected subframe overlaps, including shots split onto different tracks by an automatic edit', () => {
  const video = { video: true } as const;
  const m = model(
    [['b', 4.4, 6.018, video]],
    [['a', 0, 4.41, { ...video, inMs: 1000 }], ['c', 6, 8, video]],
    { role: 'audio', clips: [['bed', 0, 4.415]] },
  );
  const plan = planTrimSubframeOverlaps(m, ['c', 'a', 'b']);
  assert.deepEqual(after(m, plan), [[['b', 4.4, 6]], [['a', 0, 4.4], ['c', 6, 8]], [['bed', 0, 4.415]]]);
  assert.deepEqual(timeOf(m, plan, 'a'), [1, 5.4]);
  assert.deepEqual([...plan.placed.keys()].sort(), ['a', 'b']);
  assert.deepEqual(planTrimSubframeOverlaps(m, ['a']).ops, []);
  assert.deepEqual(after(m, planTrimSubframeOverlaps(m, ['a', 'b']))[0], [['b', 4.4, 6.018]]);
  assert.equal(m[1]!.clips[0]!.endMs, 4410, 'planning never changes the project');
});

test('subframe repair respects the project rate, gaps, locks, linked transitions and non-video clips', () => {
  const plain = { video: true } as const;
  const repair = (end: number, extra: Partial<EditClip> = {}, locked = false) =>
    planTrimSubframeOverlaps(model({ locked, clips: [['a', 0, end, { ...plain, ...extra }], ['b', 4.4, 8, plain]] }), ['a', 'b']).ops;
  const fps = timecodeFps();
  try {
    setTimecodeFps(30);
    assert.equal(repair(4.42).length, 1);
    assert.deepEqual(repair(4.433), []);
    assert.deepEqual(repair(4.39), []);
    assert.deepEqual(repair(4.4), []);
    assert.deepEqual(repair(4.41, {}, true), []);
    assert.deepEqual(repair(4.41, { link: 'dissolve' }), []);
    assert.deepEqual(repair(4.41, { video: undefined }), []);
    assert.deepEqual(repair(4.41, { speed: 0.5 }), []);
    setTimecodeFps(60);
    assert.deepEqual(repair(4.42), []);
    assert.equal(repair(4.41).length, 1);
  } finally { setTimecodeFps(fps); }
});

test('all the gaps on a track closed at once, on that track', () => {
  const m = model([['t1', 1, 2], ['t2', 4, 5]], [['a', 0, 3], ['b', 3, 6]], [['vo', 4.5, 5]]);
  assert.deepEqual(gapsOf(m, 0), [{ startMs: 0, endMs: 1000 }, { startMs: 2000, endMs: 4000 }]);
  const out = after(m, planCloseTrackGaps(m, 0));
  assert.deepEqual(out, [[['t1', 0, 1], ['t2', 1, 2]], [['a', 0, 3], ['b', 3, 6]], [['vo', 4.5, 5]]]);
  assert.deepEqual(planCloseTrackGaps(m, 1).ops, [], 'no gap on the picture track');
});

test('the gaps after picked clips filled: each runs on to the next one\'s start, nothing moves', () => {
  const m = model(
    [['c1', 0, 1, { still: true }], ['c2', 1.5, 2, { still: true }], ['c3', 2, 3, { still: true }], ['c4', 5, 6, { still: true }], ['c5', 8, 9, { still: true }]],
    [['a', 0, 2], ['b', 4, 6]],
    { locked: true, clips: [['l1', 0, 1], ['l2', 3, 4]] },
  );
  const out = after(m, planFillGaps(m, ['c1', 'c2', 'c3', 'c4', 'a', 'l1']));
  assert.deepEqual(out[0], [['c1', 0, 1.5], ['c2', 1.5, 2], ['c3', 2, 5], ['c4', 5, 8], ['c5', 8, 9]], 'touching stays, the last picked runs to the next one');
  assert.deepEqual(out[1], [['a', 0, 4], ['b', 4, 6]], 'footage runs on while its file has more');
  assert.deepEqual(out[2], [['l1', 0, 1], ['l2', 3, 4]], 'a locked track stays');
  const short = model([['v', 0, 2, { sourceMs: 3000 }], ['w', 5, 6]]);
  assert.deepEqual(after(short, planFillGaps(short, ['v']))[0], [['v', 0, 3], ['w', 5, 6]], 'footage goes as far as its file');
  assert.deepEqual(planFillGaps(m, ['c5']).ops, [], 'the last on its track has no gap after it');
});

test('how much source a clip can still show at each edge', () => {
  /* 2–6 s of a 10 s file, at 2 s on the film; a still has no end */
  const m = model([['v', 2, 6, { inMs: 2000, sourceMs: 10_000 }], ['p', 6, 8, { still: true, sourceMs: Infinity }]]);
  assert.equal(sourceLeftMs(m, 'v', 'start'), 2000);
  assert.equal(sourceLeftMs(m, 'v', 'end'), 4000);
  assert.equal(sourceLeftMs(m, 'p', 'end'), Infinity);
  assert.equal(sourceLeftMs(m, 'gone', 'end'), undefined);
});

test('clips moved together to new tracks keep their rows: a new track per track they came from', () => {
  /* a title and a shot dragged above every track; the time the shot leaves stays open */
  const m = model({ role: 'mg', clips: [['t', 1, 3]] }, { role: 'video', clips: [['a', 0, 4], ['b', 4, 8]] });
  const up = planMove(m, { ids: ['t', 'b'], deltaMs: 0, pointerMs: 2000, to: new Map([['t', { insert: 0 }], ['b', { insert: 0 }]]), mode: 'overwrite' })!;
  assert.deepEqual(after(m, up), [[['t', 1, 3]], [['b', 4, 8]], [['a', 0, 4]]]);
  /* two clips of one track: one new track for both */
  const two = model({ role: 'mg', clips: [['t1', 0, 1], ['t2', 2, 3]] }, { role: 'video', clips: [['a', 0, 4]] });
  const both = planMove(two, { ids: ['t1', 't2'], deltaMs: 0, pointerMs: 500, to: new Map([['t1', { insert: 0 }], ['t2', { insert: 0 }]]), mode: 'overwrite' })!;
  assert.deepEqual(after(two, both), [[['t1', 0, 1], ['t2', 2, 3]], [['a', 0, 4]]]);
  /* and below every track */
  const down = planMove(m, { ids: ['t', 'b'], deltaMs: 0, pointerMs: 2000, to: new Map([['t', { insert: 2 }], ['b', { insert: 2 }]]), mode: 'overwrite' })!;
  assert.deepEqual(after(m, down), [[['a', 0, 4]], [['t', 1, 3]], [['b', 4, 8]]]);
});

test('a clip moved away leaves its time open; nothing else moves', () => {
  const m = model([['t1', 0, 1], ['t2', 2, 3]], [['a', 0, 2], ['b', 2, 4], ['c', 4, 6]]);
  const plan = planMove(m, { ids: ['b'], deltaMs: 0, pointerMs: 3000, to: new Map([['b', 0]]), mode: 'overwrite' })!;
  /* b lands on the title track over t2's time and covers it; c stays at 4 s */
  assert.deepEqual(after(m, plan), [[['t1', 0, 1], ['b', 2, 4]], [['a', 0, 2], ['c', 4, 6]]]);
});

test('a clip put down on a taken spot goes to a new track right above it; nothing there is cut', () => {
  const m = model([['img', 0, 1], ['x', 5, 6]], [['v', 0, 10]]);
  const plan = planMove(m, { ids: ['img'], deltaMs: 3000, pointerMs: 3500, to: new Map([['img', 1]]), mode: 'place' })!;
  assert.deepEqual(after(m, plan), [[['x', 5, 6]], [['img', 3, 4]], [['v', 0, 10]]]);
  assert.deepEqual(plan.placed.get('img'), { startMs: 3000, endMs: 4000, track: { insert: 1 } });
});

test('a clip put down where the time is free lands on that track', () => {
  const m = model([['img', 0, 1], ['x', 5, 6]], [['v', 0, 2]]);
  const plan = planMove(m, { ids: ['img'], deltaMs: 3000, pointerMs: 3500, to: new Map([['img', 1]]), mode: 'place' })!;
  assert.deepEqual(after(m, plan), [[['x', 5, 6]], [['v', 0, 2], ['img', 3, 4]]]);
  /* touching a neighbor is not taking its time */
  const flush = model([['a', 0, 1], ['b', 3, 4]]);
  assert.deepEqual(after(flush, planMove(flush, { ids: ['a'], deltaMs: 2000, pointerMs: 2500, mode: 'place' })!), [[['a', 2, 3], ['b', 3, 4]]]);
});

test('a clip put down over its neighbor on its own track goes to a new track above', () => {
  const m = model([['a', 0, 2], ['b', 2, 4]]);
  const plan = planMove(m, { ids: ['a'], deltaMs: 1000, pointerMs: 2000, mode: 'place' })!;
  assert.deepEqual(after(m, plan), [[['a', 1, 3]], [['b', 2, 4]]]);
});

test('clips put down together: only those whose spot is taken open a track', () => {
  /* a picture and its sound: the picture lands on x, the sound in free time */
  const m = model([['v', 0, 2, { link: 'v' }], ['x', 5, 9]], [['s', 0, 2, { link: 'v' }], ['y', 10, 12]]);
  const plan = planMove(m, { ids: ['v', 's'], deltaMs: 4000, pointerMs: 5000, mode: 'place' })!;
  assert.deepEqual(after(m, plan), [[['v', 4, 6]], [['x', 5, 9]], [['s', 4, 6], ['y', 10, 12]]]);
});

/* ── insert and overwrite ── */

test('an insert goes before or after the clip under the hand, in a gap where it is put, past the end flush', () => {
  const m = model([['a', 0, 4], ['b', 6, 8]], []);
  assert.equal(insertPointOn(m, 0, 1000, 1000), 0);
  assert.equal(insertPointOn(m, 0, 3000, 3000), 4000);
  assert.equal(insertPointOn(m, 0, 5000, 4500), 4500);
  assert.equal(insertPointOn(m, 0, 5000, 3500), 4000, 'kept inside the gap');
  assert.equal(insertPointOn(m, 0, 12_000, 12_000), 8000);
  assert.equal(insertPointOn(m, 1, 4233, 4233), 0, 'the first clip on an empty track starts at 0');
});

test('insert pushes what comes after on, cutting a clip the point falls inside, on the track it goes in on', () => {
  const m = model([['a', 0, 4], ['b', 4, 6]], [['vo', 1, 3], ['vo2', 5, 6]], { locked: true, clips: [['bed', 5, 9]] });
  const plan = planRoom(m, [{ track: 0, startMs: 2000, endMs: 3000 }], { mode: 'insert' });
  const out = after(m, plan);
  /* a is cut at 2 s: its rest a-b goes on with b, a second later */
  assert.deepEqual(out[0], [['a', 0, 2], ['a-b', 3, 5], ['b', 5, 7]]);
  /* another track stays as it is */
  assert.deepEqual(out[1], [['vo', 1, 3], ['vo2', 5, 6]]);
  assert.deepEqual(out[2], [['bed', 5, 9]]);
  assert.deepEqual(timeOf(m, plan, 'a-b'), [2, 4], 'the rest plays on from where the cut was');
});

test('overwrite takes the time off a track: trims, removes, cuts what spans it, leaves no slivers', () => {
  const m = model([['a', 0, 3], ['b', 3, 4], ['c', 4, 9]]);
  const out = after(m, planRoom(m, [{ track: 0, startMs: 2000, endMs: 5000 }], { mode: 'overwrite' }));
  assert.deepEqual(out, [[['a', 0, 2], ['c', 5, 9]]]);
  const span = model([['a', 0, 10]]);
  const plan = planRoom(span, [{ track: 0, startMs: 2000, endMs: 3000 }], { mode: 'overwrite' });
  assert.deepEqual(after(span, plan), [[['a', 0, 2], ['a-b', 3, 10]]]);
  assert.deepEqual(timeOf(span, plan, 'a-b'), [3, 10]);
  /* 10 ms left of a clip is not a shot */
  const sliver = model([['a', 0, 2.01]]);
  assert.deepEqual(after(sliver, planRoom(sliver, [{ track: 0, startMs: 0, endMs: 2000 }], { mode: 'overwrite' })), [], 'the track went with it');
});

test('room is never made on a locked track', () => {
  const m = model({ locked: true, clips: [['a', 0, 3]] });
  assert.deepEqual(planRoom(m, [{ track: 0, startMs: 1000, endMs: 2000 }], { mode: 'overwrite' }).ops, []);
  assert.deepEqual(planRoom(m, [{ track: 0, startMs: 1000, endMs: 2000 }], { mode: 'insert' }).ops, []);
});

/* ── moving ── */

test('an overwrite also cuts the sound linked to what it covers, on its own track, and nothing else there', () => {
  const m = model(
    [['v', 0, 6, { link: 'v' }]],
    [['s', 0, 6, { link: 'v' }], ['bed', 7, 9]],
    { locked: true, clips: [['vo', 0, 6, { link: 'v' }]] },
  );
  const plan = planRoom(m, [{ track: 0, startMs: 2000, endMs: 4000 }], { mode: 'overwrite' });
  const film = applyOps(filmOf(m) as never, plan.ops as never) as unknown as FilmValue;
  const shown = film.tracks.map((t) => t.clips.map((c) => [c.id, r3(c.at ?? 0), c.attrs?.['data-link'] ?? null]).sort((a, b) => Number(a[1]) - Number(b[1])));
  /* both cut in two; the right halves linked to each other, not to the left ones; the locked track untouched */
  assert.deepEqual(shown, [
    [['v', 0, 'v'], ['v-b', 4, 'v-b']],
    [['s', 0, 'v'], ['s-b', 4, 'v-b'], ['bed', 7, null]],
    [['vo', 0, 'v']],
  ]);
  /* a sound not linked keeps its time */
  const free = model([['v', 0, 6]], [['s', 0, 6]]);
  assert.deepEqual(after(free, planRoom(free, [{ track: 0, startMs: 2000, endMs: 4000 }], { mode: 'overwrite' })), [[['v', 0, 2], ['v-b', 4, 6]], [['s', 0, 6]]]);
});

test('a half cut alone by an insert is linked to nothing', () => {
  const m = model([['v', 0, 6, { link: 'v' }]], [['s', 0, 2, { link: 'v' }]]);
  const plan = planRoom(m, [{ track: 0, startMs: 3000, endMs: 4000 }], { mode: 'insert' });
  const film = applyOps(filmOf(m) as never, plan.ops as never) as unknown as FilmValue;
  assert.deepEqual(film.tracks[0]!.clips.map((c) => [c.id, c.attrs?.['data-link'] ?? null]), [['v', 'v'], ['v-b', null]]);
});

test('a move in overwrite mode over a picture cuts its linked sound too', () => {
  const m = model([['a', 0, 2], ['v', 4, 8, { link: 'v' }]], [['s', 4, 8, { link: 'v' }]]);
  const plan = planMove(m, { ids: ['a'], deltaMs: 4000, pointerMs: 5000, mode: 'overwrite' })!;
  assert.deepEqual(after(m, plan), [[['a', 4, 6], ['v', 6, 8]], [['s', 6, 8]]]);
});

test('a move in overwrite mode lands where it was let go and cuts what is under it', () => {
  const m = model([['a', 0, 2]], [['x', 0, 5]]);
  const plan = planMove(m, { ids: ['a'], deltaMs: 1000, pointerMs: 2000, to: new Map([['a', 1]]), mode: 'overwrite' })!;
  const out = after(m, plan);
  assert.deepEqual(out, [[['x', 0, 1], ['a', 1, 3], ['x-b', 3, 5]]]);
  apart(out);
});

test('a move in insert mode reorders: lifted out, the gap closes, in before or after the clip under the hand', () => {
  const m = model([['a', 0, 2], ['b', 2, 4], ['c', 4, 6]]);
  /* a grabbed in its middle (1 s) and let go over the second half of b (3.5 s) */
  const plan = planMove(m, { ids: ['a'], deltaMs: 2500, pointerMs: 3500, mode: 'insert' })!;
  assert.deepEqual(after(m, plan), [[['b', 0, 2], ['a', 2, 4], ['c', 4, 6]]]);
  /* over the first half of b: back where it was, nothing to write */
  const none = planMove(m, { ids: ['a'], deltaMs: 1500, pointerMs: 2500, mode: 'insert' })!;
  assert.deepEqual(none.ops, []);
});

test('an insert move takes its linked sound along and keeps the other tracks in sync', () => {
  const m = model(
    [['v1', 0, 2, { link: 'v1' }], ['v2', 2, 4]],
    [['a1', 0, 2, { link: 'v1' }], ['vo', 2.5, 3.5]],
  );
  /* v1 with its sound, moved after v2 */
  const plan = planMove(m, { ids: ['v1', 'a1'], deltaMs: 2000, pointerMs: 3500, mode: 'insert' })!;
  const out = after(m, plan);
  assert.deepEqual(out, [[['v2', 0, 2], ['v1', 2, 4]], [['vo', 0.5, 1.5], ['a1', 2, 4]]]);
  apart(out);
});

test('a move onto a locked track, or off one, is refused', () => {
  const m = model([['a', 0, 2]], { locked: true, clips: [['x', 4, 5]] });
  assert.equal(planMove(m, { ids: ['a'], deltaMs: 0, pointerMs: 0, to: new Map([['a', 1]]), mode: 'overwrite' }), null);
  assert.equal(planMove(m, { ids: ['x'], deltaMs: 1000, pointerMs: 4000, mode: 'overwrite' }), null);
});

test('a move to a new track opens it; an insert move still closes the gap it leaves', () => {
  const m = model([['a', 0, 2], ['b', 2, 4]]);
  const plan = planMove(m, { ids: ['a'], deltaMs: 0, pointerMs: 1000, to: new Map([['a', { insert: 0 }]]), mode: 'insert' })!;
  assert.deepEqual(after(m, plan), [[['a', 0, 2]], [['b', 0, 2]]]);
});

/* ── trims, rolls, slips, slides ── */

test('reverse trims change the facing source bound and retiming keeps the source range', () => {
  const m = model([['v', 2, 5, { inMs: 1000, speed: 2, sourceMs: 8000, reverse: true }], ['next', 6, 7]]);
  assert.equal(sourceLeftMs(m, 'v', 'start'), 500);
  assert.equal(sourceLeftMs(m, 'v', 'end'), 500);
  const head = planEdges(m, [{ id: 'v', kind: 'start' }], 500);
  assert.deepEqual(timeOf(m, head, 'v'), [1, 6]);
  const tail = planEdges(m, [{ id: 'v', kind: 'end' }], -500);
  assert.deepEqual(timeOf(m, tail, 'v'), [2, 7]);
  const ripple = planRippleTrim(m, ['v'], 'end', -500);
  assert.deepEqual(timeOf(m, ripple, 'v'), [2, 7]);
  assert.deepEqual(after(m, ripple), [[['v', 2, 4.5], ['next', 5.5, 6.5]]]);
  const retime = planSpeed(m, ['v'], 4, { ripple: false, magnet: false, linkage: false });
  assert.deepEqual(timeOf(m, retime, 'v'), [1, 7]);
});

test('a trim moves the same edge of linked clips, and stops at the first neighbor in the way', () => {
  const m = model([['v', 0, 4, { link: 'l' }], ['w', 5, 6]], [['s', 0, 4, { link: 'l' }], ['t', 4.5, 6]]);
  const plan = planEdges(m, [{ id: 'v', kind: 'end' }, { id: 's', kind: 'end' }], 2000);
  assert.equal(plan.deltaMs, 500, 't starts half a second after s ends');
  assert.deepEqual(after(m, plan), [[['v', 0, 4.5], ['w', 5, 6]], [['s', 0, 4.5], ['t', 4.5, 6]]]);
});

test('texts on several tracks trimmed together move the same edge by one amount, held back by the nearest neighbor of any (#674)', () => {
  const m = model([['a', 0, 3, { still: true }], ['x', 4, 6]], [['b', 1, 4, { still: true }]], [['c', 0.5, 2.5, { still: true }], ['d', 3, 4, { still: true }]]);
  const longer = planEdges(m, [{ id: 'a', kind: 'end' }, { id: 'b', kind: 'end' }, { id: 'c', kind: 'end' }], 2000);
  assert.equal(longer.deltaMs, 500, 'c meets d half a second later');
  assert.deepEqual(after(m, longer), [[['a', 0, 3.5], ['x', 4, 6]], [['b', 1, 4.5]], [['c', 0.5, 3], ['d', 3, 4]]]);
  const shorter = planEdges(m, [{ id: 'a', kind: 'end' }, { id: 'b', kind: 'end' }, { id: 'c', kind: 'end' }], -1000);
  assert.deepEqual(after(m, shorter), [[['a', 0, 2], ['x', 4, 6]], [['b', 1, 3]], [['c', 0.5, 1.5], ['d', 3, 4]]]);
  const heads = planEdges(m, [{ id: 'a', kind: 'start' }, { id: 'b', kind: 'start' }], 500);
  assert.deepEqual(after(m, heads), [[['a', 0.5, 3], ['x', 4, 6]], [['b', 1.5, 4]], [['c', 0.5, 2.5], ['d', 3, 4]]], 'their starts, as much each');
});

test('a trim stops at the end of its source and at the shortest clip', () => {
  const m = model([['v', 0, 4, { inMs: 1000, sourceMs: 6000 }]]);
  assert.equal(planEdges(m, [{ id: 'v', kind: 'end' }], 5000).deltaMs, 1000);
  assert.equal(planEdges(m, [{ id: 'v', kind: 'start' }], -5000).deltaMs, 0, 'nothing before 0 on the film');
  const later = model([['v', 3, 7, { inMs: 1000, sourceMs: 6000 }]]);
  assert.equal(planEdges(later, [{ id: 'v', kind: 'start' }], -5000).deltaMs, -1000, 'the head goes back to the source start');
  assert.equal(planEdges(m, [{ id: 'v', kind: 'end' }], -9000).deltaMs, -3900);
});

test('trimming a split still keeps its written source offset and updates its length', () => {
  const film = {
    stage: { w: 1920, h: 1080 },
    tracks: [{ clips: [{ id: 'overlay', src: 'assets/overlay.png', at: 200, time: [70.511, 158.511] as [number, number] }] }],
  };
  const rows = layoutTracks(filmShape(film, []));
  const editModel = editModelOf(rows);
  const plans = [
    { plan: planEdges(editModel, [{ id: 'overlay', kind: 'end' }], -17_495), at: 200, end: 141.016 },
    { plan: planEdges(editModel, [{ id: 'overlay', kind: 'start' }], 19_201), at: 219.201, end: 139.31 },
    { plan: planRippleTrim(editModel, ['overlay'], 'start', 19_201), at: 200, end: 139.31 },
  ];
  for (const { plan, at, end } of plans) {
    const saved = readFilmFile(filmHtml(applyOps(structuredClone(film), plan.ops as never)));
    assert.deepEqual(saved.problems, []);
    assert.equal(saved.doc?.tracks[0]?.clips[0]?.at, at);
    assert.deepEqual(saved.doc?.tracks[0]?.clips[0]?.time, [70.511, end]);
  }
});

test('a slip changes what a clip shows, not where or how long, inside its source', () => {
  const m = model([['v', 2, 4, { inMs: 3000, sourceMs: 6000 }]]);
  const plan = planEdges(m, [{ id: 'v', kind: 'slip' }], 1000);
  assert.deepEqual(after(m, plan), [[['v', 2, 4]]]);
  assert.deepEqual(timeOf(m, plan, 'v'), [2, 4], 'dragged right: earlier frames');
  assert.equal(planEdges(m, [{ id: 'v', kind: 'slip' }], -5000).deltaMs, -1000, 'up to the end of the file');
  const still = model([['p', 0, 3, { still: true, sourceMs: Infinity }]]);
  assert.deepEqual(planEdges(still, [{ id: 'p', kind: 'slip' }], 1000).ops, []);
});

/* ── ripple trims ── */

test('a ripple trim of the tail moves what follows on its own track alone', () => {
  const m = model([['a', 0, 4], ['b', 4, 6]], [['vo', 5, 6]], { locked: true, clips: [['bed', 4, 9]] });
  const plan = planRippleTrim(m, ['a'], 'end', -1000);
  assert.equal(plan.deltaMs, -1000);
  assert.deepEqual(after(m, plan), [[['a', 0, 3], ['b', 3, 5]], [['vo', 5, 6]], [['bed', 4, 9]]]);
  const longer = planRippleTrim(m, ['a'], 'end', 1500);
  assert.deepEqual(after(m, longer), [[['a', 0, 5.5], ['b', 5.5, 7.5]], [['vo', 5, 6]], [['bed', 4, 9]]]);
});

test('a ripple trim of the head keeps the clip where it starts', () => {
  const m = model([['a', 1, 5, { inMs: 2000 }], ['b', 5, 6]]);
  const plan = planRippleTrim(m, ['a'], 'start', 1000);
  assert.deepEqual(after(m, plan), [[['a', 1, 4], ['b', 4, 5]]]);
  assert.deepEqual(timeOf(m, plan, 'a'), [3, 6]);
  /* pulled out: as far as the source goes */
  assert.equal(planRippleTrim(m, ['a'], 'start', -5000).deltaMs, -2000);
});

test('Q and W trim to the playhead and close up', () => {
  const m = model([['a', 0, 4], ['b', 4, 6]], [['vo', 4, 5]]);
  assert.deepEqual(after(m, planRippleTrimTo(m, ['a'], 'start', 1000)!), [[['a', 0, 3], ['b', 3, 5]], [['vo', 4, 5]]]);
  assert.deepEqual(after(m, planRippleTrimTo(m, ['a'], 'end', 1000)!), [[['a', 0, 1], ['b', 1, 3]], [['vo', 4, 5]]]);
  assert.equal(planRippleTrimTo(m, ['a'], 'end', 5000), null, 'the playhead is not over it');
});

test('a caption cue is trimmed on its own edge; the cues after it keep their words where they are', () => {
  const cue = (id: string, start: number, end: number): EditClip => ({ id, startMs: start, endMs: end, inMs: 0, speed: 1, sourceMs: Infinity, still: true, cue: true });
  const m: EditModel = [{ index: 0, captions: true, clips: [cue('c1', 0, 530), cue('c2', 700, 1220), cue('c3', 1350, 1900)] }];
  const head = planRippleTrimTo(m, ['c1'], 'start', 317)!;
  assert.deepEqual(head.placed.get('c1'), { startMs: 317, endMs: 530, track: 0 });
  assert.equal(head.placed.has('c2'), false, 'the cue after it does not move off its words');
  assert.deepEqual(head.ops, [{ op: 'props', edits: [
    { clip: 'c1', prop: 'at', value: 0.317 },
    { clip: 'c1', prop: 'end', value: 0.213 },
  ] }]);
  const tail = planRippleTrimTo(m, ['c1'], 'end', 400)!;
  assert.deepEqual(tail.placed.get('c1'), { startMs: 0, endMs: 400, track: 0 });
  assert.equal(tail.placed.has('c2'), false);
});

/* ── speed ── */

test('slower with a ripple pushes what follows on its track; without, it says how slow it can go', () => {
  const m = model([['a', 0, 2], ['b', 3, 4]], [['vo', 3, 4]]);
  const pushed = planSpeed(m, ['a'], 0.5, { ripple: true });
  assert.deepEqual(after(m, pushed), [[['a', 0, 4], ['b', 5, 6]], [['vo', 3, 4]]]);
  const held = planSpeed(m, ['a'], 0.5, { ripple: false });
  assert.deepEqual(held.ops, []);
  assert.equal(held.slowest, 0.67);
  assert.deepEqual(after(m, planSpeed(m, ['a'], 0.8, { ripple: false })), [[['a', 0, 2.5], ['b', 3, 4]], [['vo', 3, 4]]]);
});

test('a speed set from the start edge keeps each clip\'s end, back to the clip before; rippling, the start stays', () => {
  const m = model([['p', 0, 1], ['a', 2, 4], ['b', 4, 5]], [['vo', 4, 5]]);
  assert.deepEqual(after(m, planSpeed(m, ['a'], 2, { ripple: false, edge: 'start' })), [[['p', 0, 1], ['a', 3, 4], ['b', 4, 5]], [['vo', 4, 5]]]);
  assert.deepEqual(after(m, planSpeed(m, ['a'], 0.8, { ripple: false, edge: 'start' })), [[['p', 0, 1], ['a', 1.5, 4], ['b', 4, 5]], [['vo', 4, 5]]]);
  /* 1 s free before it: no slower than 2 s of source over 3 s */
  const held = planSpeed(m, ['a'], 0.5, { ripple: false, edge: 'start' });
  assert.deepEqual([held.ops, held.slowest], [[], 0.67]);
  /* the first clip on its track goes back to the film's start, no further */
  assert.equal(planSpeed(model([['a', 1, 2]]), ['a'], 0.25, { ripple: false, edge: 'start' }).slowest, 0.5);
  assert.deepEqual(after(m, planSpeed(m, ['a'], 0.5, { ripple: true, edge: 'start' })), [[['p', 0, 1], ['a', 2, 6], ['b', 6, 7]], [['vo', 4, 5]]]);
});

test('how slow clips can go without the magnet: the clips linked to it counted, as planSpeed refuses', () => {
  /* a video free for 2 s after it, its sound (linked) with another sound right after it */
  const m = model([['v', 0, 2, { link: 'k' }], ['w', 4, 5]], [['s', 0, 2, { link: 'k' }], ['x', 2, 3]]);
  assert.equal(slowestSpeed(m, ['v']), 0.5, 'the video alone: 2 s of source over 4 s');
  assert.equal(slowestSpeed(m, ['v', 's']), 1, 'its sound can get no longer');
  assert.equal(planSpeed(m, ['v', 's'], 0.5, { ripple: false }).slowest, slowestSpeed(m, ['v', 's']));
  assert.ok(planSpeed(m, ['v', 's'], slowestSpeed(m, ['v', 's']), { ripple: false }).slowest == null);
  /* nothing after them: no limit */
  assert.equal(slowestSpeed(model([['a', 0, 2]]), ['a']), 0);
  /* 2 s of source over 3 s, up to the hundredth */
  assert.equal(slowestSpeed(model([['a', 0, 2], ['b', 3, 4]]), ['a']), 0.67);
});

test('linked clips get the speed together', () => {
  const m = model([['v', 0, 2, { link: 'v' }]], [['s', 0, 2, { link: 'v' }], ['x', 3, 4]]);
  const out = after(m, planSpeed(m, ['v', 's'], 2, { ripple: true }));
  assert.deepEqual(out, [[['v', 0, 1]], [['s', 0, 1], ['x', 2, 3]]]);
});

/* ── links ── */

test('link and unlink write data-link, and nothing else', () => {
  const m = model([['v', 0, 2]], [['s', 0, 2], ['t', 2, 3, { link: 'v' }]]);
  const link = planLink(m, ['v', 's']);
  const film = applyOps(filmOf(m) as never, link as never) as unknown as FilmValue;
  assert.deepEqual(film.tracks.flatMap((t) => t.clips).map((c) => c.attrs?.['data-link'] ?? null), ['v-2', 'v-2', 'v'], 'v is taken: a fresh one');
  const linked = model([['v', 0, 2, { link: 'k' }]], [['s', 0, 2, { link: 'k' }]]);
  const unlink = applyOps(filmOf(linked) as never, planUnlink(linked, ['v']) as never) as unknown as FilmValue;
  assert.deepEqual(unlink.tracks.flatMap((t) => t.clips).map((c) => c.attrs ?? null), [null, null], 'the one left alone goes too');
  assert.equal(freshLink(linked, 'k'), 'k-2');
  assert.deepEqual(planLink(m, ['v']), []);
});

/* ── where a detached sound goes ── */

test('detaching the sound of footage keeps the mix and role but not the video label', () => {
  const m = model({ role: 'video', clips: [['v', 0, 4]] });
  const film = filmOf(m);
  const video = { ...film.tracks[0].clips[0], attrs: { 'data-sound-role': 'voice', 'data-name': 'Picture' },
    overrides: [{ voiceClean: 0.35, volume: [[0, .8]] }] };
  const insert = planDetachAudio(m, [video]).find(o => o.op === 'insert');
  assert.deepEqual(insert?.clip?.attrs, { 'data-link': 'v', 'data-sound-role': 'voice' });
  assert.deepEqual(insert?.clip?.overrides, [{ volume: [[0, .8]], voiceClean: 0.35 }]);
});

test('detaching a repaired reversed video keeps the repair on the matching stream only', () => {
  const m = model({ role: 'video', clips: [['v', 0, 2]] });
  const audioRepair = { source: 'video.mp4', stream: 1, src: 'assets/repairs/clean.wav' };
  const video = { id: 'v', src: audioRepair.source, time: [1, 5], speed: 2, reverse: true, speedCurve: [[1, 1], [5, 3]],
    overrides: [{ audioRepair, fade: [0.25, 0.5], audio: { denoise: .4, preservesPitch: false }, voiceClean: .35 }] };
  const inserts = planDetachAudio(m, [video], () => [2]).filter(o => o.op === 'insert');
  assert.equal(inserts.length, 2);
  for (const { clip } of inserts) {
    assert.equal(clip?.src, video.src);
    assert.deepEqual(clip?.time, video.time);
    assert.equal(clip?.speed, 2);
    assert.equal(clip?.reverse, true);
    assert.deepEqual(clip?.speedCurve, video.speedCurve);
  }
  assert.deepEqual(inserts[0].clip?.overrides, video.overrides);
  assert.equal(inserts[1].clip?.stream, 2);
  assert.deepEqual(inserts[1].clip?.overrides, [{ audio: { preservesPitch: false } }]);
});

test('a detached sound goes on a sound track with room, else on a new one under the sound tracks', () => {
  const m = model(
    { role: 'video', clips: [['v', 0, 4]] },
    { role: 'audio', clips: [['vo', 1, 2]] },
    { role: 'audio', clips: [['bed', 5, 9]] },
  );
  assert.equal(soundTrackFor(m, { startMs: 0, endMs: 4000 }, 0), 2);
  const full = model({ role: 'video', clips: [['v', 0, 4]] }, { role: 'audio', clips: [['vo', 1, 2]] });
  assert.deepEqual(soundTrackFor(full, { startMs: 0, endMs: 4000 }, 0), { insert: 2 });
  const none = model({ role: 'video', clips: [['v', 0, 4]] }, { role: 'mg', clips: [['t', 0, 4]] });
  assert.deepEqual(soundTrackFor(none, { startMs: 0, endMs: 4000 }, 0), { insert: 2 });
  const locked = model({ role: 'video', clips: [['v', 0, 4]] }, { role: 'audio', locked: true, clips: [] });
  assert.deepEqual(soundTrackFor(locked, { startMs: 0, endMs: 4000 }, 0), { insert: 2 });
});

test('sounds detached together: each on a track with room, a track opened for one there for the next, each linked to its video', () => {
  /* two videos playing together and one after them; one sound track, busy over the first two */
  const m = model(
    { role: 'video', clips: [['a', 0, 4], ['c', 5, 8]] },
    { role: 'video', clips: [['b', 1, 3]] },
    { role: 'audio', clips: [['vo', 0, 4]] },
  );
  const film = filmOf(m);
  const ops = planDetachAudio(m, film.tracks.slice(0, 2).flatMap((t) => t.clips) as never);
  const out = applyOps(structuredClone(film) as never, ops as never) as unknown as FilmValue;
  const sounds = out.tracks.map((t) => t.clips.filter((c) => (c as { sound?: true }).sound));
  /* a's sound opens a track under vo's; b's overlaps it and opens another; c's has room beside vo, below c's own track */
  assert.deepEqual(sounds.map((t) => t.map((c) => [c.src, c.at ?? 0])), [[], [], [['c.mp4', 5]], [['a.mp4', 0]], [['b.mp4', 1]]]);
  const clips = out.tracks.flatMap((t) => t.clips);
  for (const id of ['a', 'b', 'c']) {
    const video = clips.find((c) => c.id === id)!;
    const sound = clips.find((c) => (c as { sound?: true }).sound && c.src === `${id}.mp4`)!;
    assert.equal((video as { volume?: number }).volume, 0, `${id} is silent`);
    assert.equal(video.attrs?.['data-link'], id, `${id} has its own link`);
    assert.equal(sound.attrs?.['data-link'], id, `${id}'s sound is linked to it`);
    assert.deepEqual(sound.time, video.time, `${id}'s sound plays the same seconds`);
  }
  /* no two sounds on one track at once */
  for (const t of out.tracks) {
    const spans = t.clips.map((c) => [c.at ?? 0, (c.at ?? 0) + c.time![1]! - c.time![0]!]).sort((x, y) => x[0]! - y[0]!);
    for (let i = 1; i < spans.length; i++) assert.ok(spans[i]![0]! >= spans[i - 1]![1]!, 'nothing overlaps on a track');
  }
  /* a video linked already keeps its link; a video not on the timeline is left alone */
  const linked = model({ role: 'video', clips: [['v', 0, 2, { link: 'k' }]] }, { role: 'audio', clips: [['s', 0, 2, { link: 'k' }]] });
  const kept = planDetachAudio(linked, [...filmOf(linked).tracks[0]!.clips, { id: 'gone', src: 'gone.mp4' }] as never);
  assert.deepEqual(kept[0], { op: 'props', edits: [{ clip: 'v', prop: 'volume', value: 0 }, { clip: 'v', prop: 'link', value: 'k' }] });
  assert.equal(kept.length, 2);
  assert.deepEqual(planDetachAudio(linked, [{ id: 'gone', src: 'gone.mp4' }]), []);
});

/* ── the model from the timeline ── */

test('the model joins a track spread over rows and leaves out drops not written yet', () => {
  const block = (id: string, s: number, e: number, more: object = {}) => ({
    id: `${id}@${s}`, title: id, kind: 'video' as const, startMs: s, endMs: e, clipId: id, loc: `film.html#0.0`,
    anchor: { move: 'at' as const, resize: 'end' as const, trimFrom: 1.5, parentStartMs: 0 }, sourceDurMs: 9000, ...more,
  });
  const rows: TimelineTrack[] = [
    { lane: 'doc-0', role: 'video', index: 1, name: null, kind: 'visual', docIndex: 0, blocks: [block('a', 0, 2000, { src: 'one.mp4#t=1' })] },
    { lane: 'doc-0#2', role: 'video', index: 2, name: null, kind: 'visual', docIndex: 0, blocks: [block('b', 1000, 3000, { speed: 2 })] },
    { lane: 'pending', role: 'video', index: 0, name: null, kind: 'visual', blocks: [{ id: 'p', title: 'p', kind: 'video', startMs: 0, endMs: 1 }] },
    { lane: 'doc-1', role: 'audio', index: 1, name: null, kind: 'audio', docIndex: 1, locked: true, blocks: [] },
  ];
  const m = editModelOf(rows, new Map([['a', 'L']]));
  assert.deepEqual(m.map((t) => [t.index, t.locked ?? false, t.clips.map((c) => c.id)]), [[0, false, ['a', 'b']], [1, true, []]]);
  assert.deepEqual(m[0]!.clips.map((c) => [c.inMs, c.speed, c.sourceMs, c.link ?? null]), [[1500, 1, 9000, 'L'], [1500, 2, 9000, null]]);
  assert.equal(m[0]!.clips[0]!.src, 'one.mp4', 'a linked clip says its file');
});

/* ── the main track: magnet and linkage ── */

const ON = { magnet: true, linkage: true };
/** A title track, the main track (the lowest picture track), a music bed and a sound effect. */
const filmWithMain = () => model(
  { role: 'mg', clips: [['title', 5, 7], ['logo', 9, 10]] },
  { role: 'video', clips: [['a', 0, 4], ['b', 4, 8], ['c', 8, 12]] },
  { role: 'audio', clips: [['bed', 0, 12]] },
  { role: 'audio', clips: [['sfx', 5, 6]] },
);

test('the main track is the lowest picture track; what rides on it starts over one of its clips', () => {
  const m = filmWithMain();
  assert.equal(mainTrackOf(m), 1);
  const main = m[1]!;
  assert.equal(hostOf(main, { startMs: 5000 })?.id, 'b');
  assert.ok(ridesOn(main, { startMs: 5000, endMs: 7000 }), 'a title over b');
  assert.ok(!ridesOn(main, { startMs: 0, endMs: 12_000 }), 'a music bed under several shots stays put');
  assert.equal(hostOf(main, { startMs: 12_500 }), null, 'past the end of the main track nothing rides');
});

test('batched linkage matches the single-clip rule at cuts, overlaps and gaps, including unsorted tracks', () => {
  const m = model([], [['long', 0, 4], ['over', 1, 2], ['next', 4, 5], ['last', 6, 8]]);
  const overlay = m[0]!;
  const main = m[1]!;
  for (const start of [0, 500, 998.9, 999, 1000, 2001, 3998.9, 3999, 4000, 5000, 5999, 6001]) {
    for (const length of [500, 1001, 1001.5, 3000]) {
      overlay.clips.push({ ...clip([String(overlay.clips.length), 0, 1]), startMs: start, endMs: start + length });
    }
  }
  for (let pass = 0; pass < 2; pass++) {
    const expected = overlay.clips.filter((c) => ridesOn(main, c)).map((c) => {
      const host = hostOf(main, c)!;
      return [c.id, { host: host.id, at: c.startMs - host.startMs }];
    });
    assert.deepEqual([...ridesOf(m, main.index)], expected);
    main.clips.reverse();
  }
});

test('a linked group follows its longest clip unless locked or partly in hand', () => {
  const m = model(
    [['head', 0, 1, { link: 'pair' }], ['part', 4, 5, { link: 'pair' }]],
    [['lead', 2, 4, { link: 'pair' }]],
    [['a', 0, 2], ['b', 2, 4], ['c', 4, 6]],
  );
  assert.deepEqual([...ridesOf(m, 2)], [
    ['head', { host: 'b', at: 0, lead: 'lead' }],
    ['part', { host: 'b', at: 0, lead: 'lead' }],
    ['lead', { host: 'b', at: 0 }],
  ]);
  assert.deepEqual([...ridesOf(m, 2, new Set(['lead']))], [
    ['head', { host: 'a', at: 0 }],
    ['part', { host: 'c', at: 0 }],
  ]);
  m[1]!.locked = true;
  assert.equal(ridesOf(m, 2).size, 0);
});

test('a stationary overlay displaces an earlier rider, keeping other riders on the original track', () => {
  const m = model(
    [['early', 0.2, 0.5], ['title', 2.5, 3.9], ['bed', 4, 9]],
    [['a', 0, 2], ['b', 2, 4], ['c', 4, 6], ['d', 6, 8], ['e', 8, 10]],
  );
  const plan = planRippleTrim(m, ['a'], 'end', 1200, ON);
  assert.deepEqual(after(m, plan), [
    [['title', 3.7, 5.1]],
    [['early', 0.2, 0.5], ['bed', 4, 9]],
    [['a', 0, 3.2], ['b', 3.2, 5.2], ['c', 5.2, 7.2], ['d', 7.2, 9.2], ['e', 9.2, 11.2]],
  ]);
});

test('with the magnet a delete on the main track closes up; with linkage the pictures riding on it go too, a sound stays', () => {
  const m = filmWithMain();
  assert.deepEqual(after(m, planRemove(m, ['b'], { ripple: false, ...ON })), [
    [['logo', 5, 6]],
    [['a', 0, 4], ['c', 4, 8]],
    [['bed', 0, 12]],
    [['sfx', 5, 6]],
  ]);
  /* without linkage the main track closes up and the rest stays */
  assert.deepEqual(after(m, planRemove(m, ['b'], { ripple: false, magnet: true, linkage: false })), [
    [['title', 5, 7], ['logo', 9, 10]],
    [['a', 0, 4], ['c', 4, 8]],
    [['bed', 0, 12]],
    [['sfx', 5, 6]],
  ]);
  /* without the magnet a gap is left; linkage still takes the title riding on b */
  assert.deepEqual(after(m, planRemove(m, ['b'], { ripple: false, magnet: false, linkage: true })), [
    [['logo', 9, 10]],
    [['a', 0, 4], ['c', 8, 12]],
    [['bed', 0, 12]],
    [['sfx', 5, 6]],
  ]);
});

test('a cross dissolve\'s head over a clip deleted goes back into its shot, which stays whole; the gap closes up to it', () => {
  /* two dissolves as Studio makes them (transitions.ts planTransition): b and c each cut where their dissolve begins,
     the head on the track above over the shot before, linked to its rest (bench, 2026-12-07: deleting b took c's head
     with it as a rider, and c lost its first half second and its dissolve) */
  const m = model(
    [['b', 5, 5.5, { link: 'b' }], ['c', 9.5, 10, { link: 'c' }]],
    [['a', 0, 5.5], ['b-2', 5.5, 10, { inMs: 500, link: 'b' }], ['c-2', 10, 15, { inMs: 500, link: 'c' }], ['d', 15, 18]],
    { role: 'audio', clips: [['bed', 0, 18]] },
  );
  /* b deleted, as the timeline picks it (its head and rest): c whole after a, from its first frame, and d after it */
  const plan = planRemove(m, linkedIds(m, ['b-2']), { ripple: false, ...ON });
  assert.deepEqual(after(m, plan).filter((t) => t.length), [
    [['a', 0, 5.5], ['c-2', 5.5, 11], ['d', 11, 14]],
    [['bed', 0, 18]],
  ]);
  assert.deepEqual(timeOf(m, plan, 'c-2'), [0, 5.5]);
  /* a deleted: b, whose head came in over it, whole at the start; c's dissolve, over b's end, stays */
  assert.deepEqual(after(m, planRemove(m, ['a'], { ripple: false, ...ON })), [
    [['c', 4.5, 5]],
    [['b-2', 0, 5], ['c-2', 5, 10], ['d', 10, 13]],
    [['bed', 0, 18]],
  ]);
  /* a head not linked to the shot after it is a rider as before: it goes with the clip it is over */
  const loose = model([['t', 9.5, 10]], [['a', 0, 5.5], ['b', 5.5, 10], ['c', 10, 15]]);
  assert.deepEqual(after(loose, planRemove(loose, ['b'], { ripple: false, ...ON })).filter((t) => t.length), [[['a', 0, 5.5], ['c', 5.5, 10.5]]]);
});

/**
 * Three shots of 4 s (seconds 2 to 6 of their files), a cross dissolve of half a second on each cut, as Studio makes
 * them (transitions.ts planTransition): b and c each a head over the shot before and the rest against the cut. With
 * `sound`, each shot's own on tracks below, linked to it.
 */
function dissolved(sound = false): EditTrack[] {
  const pieces = (n: string): [Spec[], Spec[]] => [
    [[`b${n}`, 3.5, 4, { inMs: 2000, link: 'b' }], [`c${n}`, 7, 7.5, { inMs: 2000, link: 'c' }]],
    [[`a${n}`, 0, 4, { inMs: 2000, link: 'a' }], [`b${n}-2`, 4, 7.5, { inMs: 2500, link: 'b' }], [`c${n}-2`, 7.5, 11, { inMs: 2500, link: 'c' }]],
  ];
  const [heads, rests] = pieces('');
  const [soundHeads, soundRests] = pieces('s');
  return model(heads, rests, ...(sound ? [{ role: 'audio' as const, clips: soundRests }, { role: 'audio' as const, clips: soundHeads }] : []));
}
/** Each clip after a plan: [start, end] on the film, and the seconds of its file. */
function shotsAfter(m: EditModel, plan: { ops: Op[] } | null): Record<string, [number, number, number, number]> {
  const film = applyOps(filmOf(m) as never, plan!.ops as never) as unknown as FilmValue;
  return Object.fromEntries(film.tracks.flatMap((t) => t.clips).map((c) => {
    const [from = 0, to = 0] = c.time ?? [];
    return [c.id, [c.at ?? 0, r3((c.at ?? 0) + (to - from) / (c.speed ?? 1)), from, to]];
  }));
}

test('an edit next to a cross dissolve keeps the incoming shot\'s head against its rest', () => {
  for (const sound of [false, true]) {
    const m = dissolved(sound);
    const L = (id: string) => linkedIds(m, [id]);
    const shots = (plan: { ops: Op[] } | null) => {
      const all = shotsAfter(m, plan);
      /* the detached sound is where its picture is */
      if (sound) for (const id of ['a', 'b', 'b-2', 'c', 'c-2']) assert.deepEqual(all[id.replace(/^./, '$&s')], all[id], id);
      return Object.fromEntries(['a', 'b', 'b-2', 'c', 'c-2'].flatMap((id) => (all[id] ? [[id, all[id]]] : [])));
    };
    /* the outgoing shot longer, shorter, trimmed to the playhead, twice as fast */
    assert.deepEqual(shots(planRippleTrim(m, L('a'), 'end', 1000, ON)), {
      a: [0, 5, 2, 7], b: [4.5, 5, 2, 2.5], 'b-2': [5, 8.5, 2.5, 6], c: [8, 8.5, 2, 2.5], 'c-2': [8.5, 12, 2.5, 6],
    });
    const shorter = { a: [0, 3, 2, 5], b: [2.5, 3, 2, 2.5], 'b-2': [3, 6.5, 2.5, 6], c: [6, 6.5, 2, 2.5], 'c-2': [6.5, 10, 2.5, 6] };
    assert.deepEqual(shots(planRippleTrim(m, L('a'), 'end', -1000, ON)), shorter);
    assert.deepEqual(shots(planRippleTrimTo(m, L('a'), 'end', 3000, ON)), shorter);
    assert.deepEqual(shots(planSpeed(m, L('a'), 2, { ripple: true, ...ON })), {
      a: [0, 2, 2, 6], b: [1.5, 2, 2, 2.5], 'b-2': [2, 5.5, 2.5, 6], c: [5, 5.5, 2, 2.5], 'c-2': [5.5, 9, 2.5, 6],
    });
    /* the incoming one: its end; its start (Q), the whole shot starting that much later in its file; its speed */
    assert.deepEqual(shots(planRippleTrim(m, L('b-2'), 'end', -1000, ON)), {
      a: [0, 4, 2, 6], b: [3.5, 4, 2, 2.5], 'b-2': [4, 6.5, 2.5, 5], c: [6, 6.5, 2, 2.5], 'c-2': [6.5, 10, 2.5, 6],
    });
    assert.deepEqual(shots(planRippleTrimTo(m, L('b-2'), 'start', 4200, ON)), {
      a: [0, 4, 2, 6], b: [3.5, 4, 2.2, 2.7], 'b-2': [4, 7.3, 2.7, 6], c: [6.8, 7.3, 2, 2.5], 'c-2': [7.3, 10.8, 2.5, 6],
    });
    assert.deepEqual(shots(planSpeed(m, L('b-2'), 2, { ripple: true, ...ON })), {
      a: [0, 4, 2, 6], b: [3.5, 4, 2, 3], 'b-2': [4, 5.5, 3, 6], c: [5, 5.5, 2, 2.5], 'c-2': [5.5, 9, 2.5, 6],
    });
    /* pulled out to its left it stops where the file starts, the head's part counted */
    assert.equal(planRippleTrim(m, L('b-2'), 'start', -9000, ON).deltaMs, -2000);
    assert.equal(sourceLeftMs(m, 'b-2', 'start'), 2000);
    /* a clip put in at the cut's shot before, and a gap closed before it all */
    assert.deepEqual(shots(planRoom(m, [{ track: 1, startMs: 0, endMs: 1000 }], { mode: 'insert', ...ON })), {
      a: [1, 5, 2, 6], b: [4.5, 5, 2, 2.5], 'b-2': [5, 8.5, 2.5, 6], c: [8, 8.5, 2, 2.5], 'c-2': [8.5, 12, 2.5, 6],
    });
  }
});

test('a dissolve whose two shots an edit parts is taken off, the shot that came in whole again', () => {
  for (const sound of [false, true]) {
    const m = dissolved(sound);
    const L = (id: string) => linkedIds(m, [id]);
    const whole = (plan: { ops: Op[] } | null, want: Record<string, [number, number, number, number]>) => {
      const all = shotsAfter(m, plan);
      const expected = sound ? { ...want, ...Object.fromEntries(Object.entries(want).map(([id, t]) => [id.replace(/^./, '$&s'), t])) } : want;
      assert.deepEqual(all, expected);
    };
    /* the first shot deleted: its sound's dissolve goes with its picture's */
    whole(planRemove(m, L('a'), { ripple: false, ...ON }), { 'b-2': [0, 4, 2, 6], c: [3.5, 4, 2, 2.5], 'c-2': [4, 7.5, 2.5, 6] });
    whole(planRemove(m, L('b-2'), { ripple: false, ...ON }), { a: [0, 4, 2, 6], 'c-2': [4, 8, 2, 6] });
    /* without the magnet it starts where its dissolve did */
    whole(planRemove(m, L('a'), { ripple: false, magnet: false, linkage: false }), { 'b-2': [3.5, 7.5, 2, 6], c: [7, 7.5, 2, 2.5], 'c-2': [7.5, 11, 2.5, 6] });
    whole(planEdges(m, L('a').map((id) => ({ id, kind: 'end' })), -1000, NO_SWITCHES), {
      a: [0, 3, 2, 5], 'b-2': [3.5, 7.5, 2, 6], c: [7, 7.5, 2, 2.5], 'c-2': [7.5, 11, 2.5, 6],
    });
    /* its own start trimmed away from the cut: it starts where it was put */
    whole(planEdges(m, L('b-2').map((id) => ({ id, kind: 'start' })), 200, NO_SWITCHES), {
      a: [0, 4, 2, 6], 'b-2': [4.2, 7.5, 2.7, 6], c: [7, 7.5, 2, 2.5], 'c-2': [7.5, 11, 2.5, 6],
    });
  }
  /* the first shot dragged to the end */
  const m = dissolved();
  assert.deepEqual(shotsAfter(m, planMove(m, { ids: ['a'], deltaMs: 12_000, pointerMs: 13_000, mode: 'place', ...ON })), {
    'b-2': [0, 4, 2, 6], c: [3.5, 4, 2, 2.5], 'c-2': [4, 7.5, 2.5, 6], a: [7.5, 11.5, 2, 6],
  });
  /* the last one to the front, picked with its head as the timeline picks it: it is one clip on the main track */
  assert.deepEqual(shotsAfter(m, planMove(m, { ids: linkedIds(m, ['c-2']), deltaMs: -7500, pointerMs: 100, mode: 'place', ...ON })), {
    'c-2': [0, 4, 2, 6], a: [4, 8, 2, 6], b: [7.5, 8, 2, 2.5], 'b-2': [8, 11.5, 2.5, 6],
  });
});

test('a shot whose speed changes, brought in by a dissolve, stays one shot along its curve', () => {
  /* b: seconds 2 to 8 of its file along a curve, half a second of it over a's end */
  const curve: [number, number][] = [[2, 1], [5, 3], [8, 1]];
  const speed = curveAverage(curve, 2, 8);
  const shot: EditClip = { ...clip(['b', 3.5, 3.5 + 6 / speed, { inMs: 2000, link: 'b' }]), speed, curve };
  const m: EditTrack[] = [
    { index: 0, clips: [withEdges(shot, 3500, 4000)] },
    { index: 1, clips: [clip(['a', 0, 4, { inMs: 2000 }]), { ...withEdges(shot, 4000, shot.endMs), id: 'b-2' }, clip(['c', 20, 22])] },
  ];
  /** b's two pieces after a plan: head to rest with no gap on the film or in the file. */
  const one = (plan: { ops: Op[] }, cut: number, [from, to]: [number, number], end: number) => {
    const all = shotsAfter(m, plan), head = all.b!, rest = all['b-2']!;
    const near = (x: number, y: number, what: string) => assert.ok(Math.abs(x - y) < 0.004, `${what}: ${x}, not ${y}`);
    near(head[1], cut, 'the head ends at the cut'); near(rest[0], cut, 'the rest starts there');
    near(head[1] - head[0], 0.5, 'as long as it was');
    near(head[2], from, 'its first moment'); near(head[3], rest[2], 'no moment lost or seen twice'); near(rest[3], to, 'its last');
    near(rest[1], end, 'as long as all of it is');
  };
  const len = 6 / speed;
  const longer = planRippleTrim(m, ['a'], 'end', 1000, ON);
  one(longer, 5, [2, 8], 4.5 + len);
  assert.deepEqual(longer.ops.flatMap((op) => (op.op === 'props' ? op.edits.map((e) => `${e.clip} ${e.prop}`) : [])).filter((e) => /^b.* (start|end|speed)/.test(e)), [], 'only its place changes');
  /* twice as fast, then at one speed: all of it, the part under the dissolve too */
  one(planSpeed(m, ['b-2', 'b'], m[1]!.clips[1]!.speed * 2, { ripple: true, ...ON }), 4, [2, 8], 3.5 + len / 2);
  one(planSpeed(m, ['b-2', 'b'], 2, { ripple: true, curve: null, ...ON }), 4, [2, 8], 3.5 + 3);
  /* the first shot deleted: whole again */
  const alone = shotsAfter(m, planRemove(m, ['a'], { ripple: false, ...ON }));
  assert.equal(alone.b, undefined);
  assert.deepEqual(alone['b-2']!.slice(2), [2, 8]);
  assert.ok(Math.abs(alone['b-2']![0]) < 0.001 && Math.abs(alone['b-2']![1] - len) < 0.004);
});

test('a slip of a shot whose speed changes stops at the ends of its file, its dissolve with it', () => {
  const curve: [number, number][] = [[1.24, 1], [3.22, 0.4], [5.2, 2]];
  const speed = curveAverage(curve, 1.24, 5.2);
  const alone = [{ index: 0, clips: [{ ...clip(['a', 0, 3.96 / speed, { inMs: 1240, sourceMs: 6000 }]), speed, curve }] }];
  const slid = (d: number) => shotsAfter(alone, planEdges(alone, [{ id: 'a', kind: 'slip' }], d, NO_SWITCHES)).a!.slice(2);
  assert.deepEqual([slid(9000), slid(-9000)], [[0, 3.96], [2.04, 6]]);
  const over: EditTrack[] = [
    { index: 0, clips: [{ ...withEdges(alone[0]!.clips[0]!, 0, 500), link: 'a' }] },
    { index: 1, clips: [{ ...withEdges(alone[0]!.clips[0]!, 500, 3960 / speed), id: 'a-2', link: 'a' }] },
  ];
  const film = over.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, startMs: c.startMs + 1000, endMs: c.endMs + 1000 })) }));
  film[1]!.clips.unshift(clip(['z', 0, 1.5]));
  for (const [d, from, to] of [[9000, 0, 3.96], [-9000, 2.04, 6]] as const) {
    const all = shotsAfter(film, planEdges(film, [{ id: 'a', kind: 'slip' }, { id: 'a-2', kind: 'slip' }], d, NO_SWITCHES));
    const ends = [all.a![2], all.a![3] - all['a-2']![2], all['a-2']![3]];
    assert.ok([from, 0, to].every((x, i) => Math.abs(ends[i]! - x) < 0.004), JSON.stringify(all));
  }
});

test('two cameras linked by hand, one going on where the other stops, are no dissolve: an edit before them leaves both whole', () => {
  const m = model(
    { role: 'video', clips: [['one', 1, 4, { inMs: 1000, link: 'k', src: 'one.mp4' }]] },
    { role: 'video', clips: [['z', 0, 4], ['two', 4, 8, { inMs: 4000, link: 'k', src: 'two.mp4' }]] },
  );
  const longer = shotsAfter(m, planRippleTrim(m, ['z'], 'end', 1000, ON));
  assert.deepEqual([longer.one, longer.two], [[1, 4, 1, 4], [5, 9, 4, 8]]);
  const shorter = shotsAfter(m, planEdges(m, [{ id: 'z', kind: 'end' }], -1000, NO_SWITCHES));
  assert.deepEqual([shorter.one, shorter.two], [[1, 4, 1, 4], [4, 8, 4, 8]]);
});

test('a dissolve onto a shot slowed to a tenth stays one shot', () => {
  for (const speed of [0.5, 0.2, 0.1]) {
    for (let off = 0; off < 10; off += 1) {
      /* the head's end, by its own file ms, is up to half of one off the cut */
      const half = 0.5 / speed, by = -half + (off / 9) * 2 * half;
      const m: EditTrack[] = [
        { index: 0, clips: [clip(['b', 3.5, 4, { inMs: 2000, speed, link: 'b' }])] },
        { index: 1, clips: [clip(['a', 0, 4]), clip(['b-2', 4, 9, { inMs: 2000 + 500 * speed, speed, link: 'b' }])] },
      ];
      m[0]!.clips[0]!.endMs += by;
      const all = shotsAfter(m, planRippleTrim(m, ['a'], 'end', 1000, ON));
      assert.ok(all.b && Math.abs(all.b[0] - 4.5) < 0.012 && all['b-2']![0] === 5, `${speed}, ${by.toFixed(1)} ms: ${JSON.stringify(all)}`);
    }
  }
});

test('a clip put in place of a dissolve\'s head: the head goes, the rest stays', () => {
  const m = dissolved();
  const more: EditTrack[] = [{ ...m[0]!, clips: [...m[0]!.clips, clip(['o', 9, 9.2])] }, m[1]!];
  const all = shotsAfter(more, planMove(more, { ids: ['o'], deltaMs: -5500, pointerMs: 3600, mode: 'place', replaceId: 'b', magnet: false, linkage: false }));
  assert.deepEqual([all.o, all.b, all['b-2'], all.c], [[3.5, 3.7, 0, 0.2], undefined, [4, 7.5, 2.5, 6], [7, 7.5, 2, 2.5]]);
});

test('a shot inserted after one made whole keeps its sound in step', () => {
  /* only a and c have a sound of their own */
  const m = model(
    [['b', 3.5, 4, { inMs: 2000, link: 'b' }]],
    { role: 'video', clips: [['a', 0, 4, { link: 'a' }], ['b-2', 4, 7.5, { inMs: 2500, link: 'b' }], ['c', 7.5, 10, { link: 'c' }]] },
    { role: 'audio', clips: [['as', 0, 4, { link: 'a' }], ['cs', 7.5, 10, { link: 'c' }]] },
  );
  const all = shotsAfter(m, planMove(m, { ids: ['a', 'as'], deltaMs: 7000, pointerMs: 7400, mode: 'insert', insertAtMs: 7500, ...ON }));
  assert.deepEqual([all['b-2'], all.a, all.c], [[0, 4, 2, 6], [4, 8, 0, 4], [8, 10.5, 0, 2.5]]);
  assert.deepEqual([all.as, all.cs], [all.a, all.c]);
});

test('a shot trimmed shorter than the dissolve over it leaves a dissolve as long as it', () => {
  const m = dissolved(true);
  const all = shotsAfter(m, planRippleTrimTo(m, linkedIds(m, ['a']), 'start', 3700, ON));
  assert.deepEqual([all.a, all.b, all['b-2']], [[0, 0.3, 5.7, 6], [0, 0.3, 2.2, 2.5], [0.3, 3.8, 2.5, 6]]);
  assert.deepEqual([all.as, all.bs, all['bs-2']], [all.a, all.b, all['b-2']]);
  /* a stretch cut out that takes the whole dissolve: none left; one that takes its start: what is after it */
  assert.equal(shotsAfter(m, planCutRange(m, { startMs: 3000, endMs: 4500 })).b, undefined);
  assert.deepEqual(shotsAfter(m, planCutRange(m, { startMs: 3000, endMs: 3800 })).b, [3, 3.2, 2.3, 2.5]);
});

test('a caption track below footage never becomes the magnetic main track, locked or unlocked', () => {
  const m = model(
    { role: 'video', clips: [['shot', 1, 5]] },
    { role: 'mg', clips: [['cue', 1, 2, { cue: true, still: true }]] },
  ).map((t, i) => i === 1 ? { ...t, captions: true } : t);
  assert.equal(mainTrackOf(m), 0);
  assert.equal(mainTrackOf([{ ...m[1]!, index: 0 }]), null, 'a captions-only film has no magnetic main track');
  assert.deepEqual(after(m, planMove(m, { ids: ['cue'], deltaMs: 2000, pointerMs: 3500, mode: 'place', ...ON })!), [[['shot', 1, 5]], [['cue', 3, 4]]]);
  assert.equal(mainTrackOf([m[0]!, { ...m[1]!, locked: true }]), 0);
});

test('a mixed selection of captions and media keeps one horizontal offset with the main-track magnet on', () => {
  const m = model(
    { role: 'mg', clips: [['cue', 1, 2, { cue: true, still: true }]] },
    { role: 'video', clips: [['a', 1, 5], ['b', 5, 8]] },
    { role: 'audio', clips: [['voice', 1, 4]] },
  ).map((t, i) => i === 0 ? { ...t, captions: true } : t);
  for (const ids of [['a', 'b', 'cue', 'voice'], ['cue', 'a', 'b', 'voice']]) {
    const plan = planMove(m, { ids, deltaMs: 2000, pointerMs: 3500, mode: 'place', ...ON });
    assert.ok(plan);
    assert.deepEqual(after(m, plan), [[['cue', 3, 4]], [['a', 3, 7], ['b', 7, 10]], [['voice', 3, 6]]]);
  }
});

test('a caption track\'s cues are clips: they ride on the main track, go with their shot, never leave caption tracks', () => {
  const m = model(
    { role: 'mg', clips: [['on-b', 5, 6.5, { cue: true, still: true }], ['long', 0, 12, { cue: true, still: true }]] },
    { role: 'video', clips: [['a', 0, 4], ['b', 4, 8], ['c', 8, 12]] },
  ).map((t, i) => (i === 0 ? { ...t, captions: true } : t));
  /* b deleted, the main track closing up: the cue over b goes with it, the long one stays */
  assert.deepEqual(after(m, planRemove(m, ['b'], { ripple: false, ...ON })), [[['long', 0, 12]], [['a', 0, 4], ['c', 4, 8]]]);
  /* a cue moves along its caption track, and never onto another kind of track (nor a clip onto a caption track) */
  assert.ok(planMove(m, { ids: ['on-b'], deltaMs: 2000, pointerMs: 7000, mode: 'place' }));
  assert.equal(planMove(m, { ids: ['on-b'], deltaMs: 0, pointerMs: 5000, mode: 'place', to: new Map([['on-b', 1]]) }), null);
  assert.equal(planMove(m, { ids: ['a'], deltaMs: 0, pointerMs: 1000, mode: 'place', to: new Map([['a', 0]]) }), null);
  /* put over another cue, it stays there (its file cuts the other short): no track opens */
  const over = planMove(m, { ids: ['on-b'], deltaMs: -5000, pointerMs: 500, mode: 'place' })!;
  assert.ok(!over.ops.some((op) => op.op === 'props' && op.edits.some((e) => e.prop === 'track')));
});

test('a clip past the end of the main track rides on nothing: deleting the last shot leaves it be', () => {
  /* the bug behind removing the main track on 10-18: a leftover fragment on V1 dragged what came after it along */
  const m = model({ role: 'mg', clips: [['late', 3, 5]] }, { role: 'video', clips: [['frag', 0, 1]] });
  assert.deepEqual(after(m, planRemove(m, ['frag'], { ripple: false, ...ON })), [[['late', 3, 5]]]);
  /* one starting where it ends stays too once nothing is left on it */
  const butted = model({ role: 'mg', clips: [['late', 1, 3]] }, { role: 'video', clips: [['frag', 0, 1]] });
  assert.deepEqual(after(butted, planRemove(butted, ['frag'], { ripple: false, ...ON })), [[['late', 1, 3]]]);
});

test('an end card starting where the main track ends keeps to its end: no black before it, none of the film under it', () => {
  /* as an agent made it (bench, 2026-12-07): a title before the first shot, 「完」 after the last, music under all;
     the person deleted the middle shot and the end card stayed, five seconds of black before it */
  const m = model(
    { role: 'mg', clips: [['intro', 0, 3], ['ending', 20.2, 22.2]] },
    { role: 'video', clips: [['s1', 3, 9], ['s2', 9, 14.6], ['s3', 14.6, 20.2]] },
    { role: 'audio', clips: [['bed', 0, 22.2]] },
  );
  assert.deepEqual(after(m, planRemove(m, ['s2'], { ripple: false, ...ON })), [
    [['intro', 0, 3], ['ending', 14.6, 16.6]],
    [['s1', 3, 9], ['s3', 9, 14.6]],
    [['bed', 0, 22.2]],
  ]);
  /* the last shot deleted: after the one before it */
  assert.deepEqual(after(m, planRemove(m, ['s3'], { ripple: false, ...ON }))[0], [['intro', 0, 3], ['ending', 14.6, 16.6]]);
  /* a shot made longer: still after the last one, not over it */
  assert.deepEqual(after(m, planRippleTrim(m, ['s1'], 'end', 1000, ON))[0], [['intro', 0, 3], ['ending', 21.2, 23.2]]);
  /* without linkage it stays where it is */
  assert.deepEqual(after(m, planRemove(m, ['s2'], { ripple: false, magnet: true, linkage: false }))[0], [['intro', 0, 3], ['ending', 20.2, 22.2]]);
});

test('linked clips off the main track ride as one, as the longest of them does: a title is never torn in two', () => {
  /* 「完」 dissolving in over the last shot, as an agent made it (bench, 2026-12-07): its head over the shot and its
     rest after it, linked; deleting the middle shot moved the head with the last shot and left the rest */
  const m = model(
    { role: 'mg', clips: [['end', 19, 19.5, { link: 'end' }], ['end-2', 19.5, 22, { link: 'end', inMs: 500 }]] },
    { role: 'video', clips: [['s1', 3, 8.5], ['s2', 8.5, 14], ['s3', 14, 19.5]] },
  );
  assert.deepEqual(after(m, planRemove(m, ['s2'], { ripple: false, ...ON })), [
    [['end', 13.5, 14], ['end-2', 14, 16.5]],
    [['s1', 3, 8.5], ['s3', 8.5, 14]],
  ]);
  /* the last shot deleted: the card keeps to the end, its head over the shot now last */
  assert.deepEqual(after(m, planRemove(m, ['s3'], { ripple: false, ...ON })), [
    [['end', 13.5, 14], ['end-2', 14, 16.5]],
    [['s1', 3, 8.5], ['s2', 8.5, 14]],
  ]);
  /* a lower third in two halves across a cut goes with the shot its longer half is over, both halves */
  const lower = model(
    { role: 'mg', clips: [['lt', 5, 8.5, { link: 'lt' }], ['lt-2', 8.5, 9, { link: 'lt', inMs: 3500 }]] },
    { role: 'video', clips: [['s1', 3, 8.5], ['s2', 8.5, 14], ['s3', 14, 19.5]] },
  );
  assert.deepEqual(after(lower, planRemove(lower, ['s1'], { ripple: false, ...ON })).filter((t) => t.length), [[['s2', 3, 8.5], ['s3', 8.5, 14]]]);
  /* the shot after it deleted: both halves stay with the first */
  assert.deepEqual(after(lower, planRemove(lower, ['s2'], { ripple: false, ...ON }))[0], [['lt', 5, 8.5], ['lt-2', 8.5, 9]]);
});

test('with the magnet a move along the main track reorders it; what rides on its clips goes with them', () => {
  const m = filmWithMain();
  /* c grabbed in its middle and let go over the first half of a */
  const plan = planMove(m, { ids: ['c'], deltaMs: -9000, pointerMs: 1000, mode: 'place', ...ON })!;
  assert.deepEqual(after(m, plan), [
    [['logo', 1, 2], ['title', 9, 11]],
    [['c', 0, 4], ['a', 4, 8], ['b', 8, 12]],
    [['bed', 0, 12]],
    [['sfx', 9, 10]],
  ]);
});

test('with the magnet a clip put on the main track goes in between; one taken off it closes up after it', () => {
  const m = model({ role: 'video', clips: [['ov', 20, 22]] }, { role: 'video', clips: [['a', 0, 4], ['b', 4, 8]] });
  /* the overlay onto the main track over the first half of b: in before b */
  const into = planMove(m, { ids: ['ov'], deltaMs: -15_000, pointerMs: 5000, to: new Map([['ov', 1]]), mode: 'place', ...ON })!;
  assert.deepEqual(after(m, into), [[['a', 0, 4], ['ov', 4, 6], ['b', 6, 10]]]);
  /* a taken up to the top track: the main track closes up behind it */
  const off = planMove(m, { ids: ['a'], deltaMs: 0, pointerMs: 1000, to: new Map([['a', 0]]), mode: 'place', ...ON })!;
  assert.deepEqual(after(m, off), [[['a', 0, 4], ['ov', 20, 22]], [['b', 0, 4]]]);
});

test('with linkage a ripple trim and a new speed on the main track keep what rides on its footage', () => {
  const m = filmWithMain();
  assert.deepEqual(after(m, planRippleTrim(m, ['a'], 'end', -1000, ON)), [
    [['title', 4, 6], ['logo', 8, 9]],
    [['a', 0, 3], ['b', 3, 7], ['c', 7, 11]],
    [['bed', 0, 12]],
    [['sfx', 4, 5]],
  ]);
  /* b twice as fast: the title a second into b goes half a second into it, c and its logo come 2 s earlier */
  assert.deepEqual(after(m, planSpeed(m, ['b'], 2, { ripple: true, ...ON })), [
    [['title', 4.5, 6.5], ['logo', 7, 8]],
    [['a', 0, 4], ['b', 4, 6], ['c', 6, 10]],
    [['bed', 0, 12]],
    [['sfx', 4.5, 5.5]],
  ]);
});

test('a clip linkage carries into another on its track goes to a free track nearby', () => {
  /* n crosses two cuts (it rides on nothing) and stays; r rides on c and lands on it once b is gone */
  const m = model({ role: 'mg', clips: [['n', 1.5, 4.5], ['r', 5.2, 5.8]] }, { role: 'video', clips: [['a', 0, 2], ['b', 2, 4], ['c', 4, 6]] });
  const out = after(m, planRemove(m, ['b'], { ripple: false, ...ON }));
  assert.deepEqual(out, [[['r', 3.2, 3.8]], [['n', 1.5, 4.5]], [['a', 0, 2], ['c', 2, 4]]]);
  apart(out);
});

test('turning the magnet on closes up the main track, what rides on it along', () => {
  const m = model({ role: 'mg', clips: [['t', 4.5, 5]] }, { role: 'video', clips: [['a', 1, 2], ['b', 4, 5]] });
  assert.deepEqual(after(m, planCloseMainGaps(m, ON)), [[['t', 1.5, 2]], [['a', 0, 1], ['b', 1, 2]]]);
});

/* ── every plan keeps the film whole ── */

test('no plan makes two clips on a track overlap', () => {
  const m = model(
    [['a', 0, 3], ['b', 3, 5], ['c', 6, 9]],
    [['d', 1, 4], ['e', 4.5, 7]],
    [['f', 0, 9]],
  );
  const plans: (EditPlan | null)[] = [
    planRemove(m, ['b'], { ripple: true }),
    planRemove(m, ['d', 'b'], { ripple: true }),
    planRoom(m, [{ track: 1, startMs: 2000, endMs: 5000 }], { mode: 'insert' }),
    planRoom(m, [{ track: 2, startMs: 2000, endMs: 5000 }], { mode: 'overwrite' }),
    planMove(m, { ids: ['e'], deltaMs: -3000, pointerMs: 2000, to: new Map([['e', 0]]), mode: 'overwrite' }),
    planMove(m, { ids: ['c'], deltaMs: -5000, pointerMs: 1000, mode: 'insert' }),
    planMove(m, { ids: ['a'], deltaMs: 4000, pointerMs: 5000, to: new Map([['a', 1]]), mode: 'insert' }),
    planRippleTrim(m, ['b'], 'end', 3000),
    planEdges(m, [{ id: 'b', kind: 'end' }, { id: 'c', kind: 'start' }], 2000),
    planSpeed(m, ['d'], 0.25, { ripple: true }),
  ];
  for (const plan of plans) apart(after(m, plan!));
});

test('a stretch cut out of the film: what is in it goes, what crosses it is trimmed or cut in two, all after it closes up', () => {
  const m = model([['a', 0, 4], ['b', 4, 8]], [['vo', 1, 6]], [['late', 7, 9]], { locked: true, clips: [['kept', 2, 5]] });
  assert.deepEqual(after(m, planCutRange(m, { startMs: 2000, endMs: 3000 })), [
    [['a', 0, 2], ['a-b', 2, 3], ['b', 3, 7]],
    [['vo', 1, 2], ['vo-b', 2, 5]],
    [['late', 6, 8]],
    [['kept', 2, 5]],
  ]);
  /* a clip wholly inside goes */
  const n = model([['x', 0, 2], ['y', 2, 3], ['z', 3, 5]]);
  assert.deepEqual(after(n, planCutRange(n, { startMs: 2000, endMs: 3000 })), [[['x', 0, 2], ['z', 2, 4]]]);
});
