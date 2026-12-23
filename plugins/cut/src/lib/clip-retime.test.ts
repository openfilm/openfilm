import assert from 'node:assert/strict';
import test from 'node:test';
import { applyOps } from '@openfilm/film';
import { localMsOf, readVtt, retimedStyle } from '@openfilm/film/page';
import type { Op } from '@openfilm/film/page';
import {
  filmSpeed, planRetime, planSpeeds, retimeMarkers, retimedLength, retimeRange, retimeVtt, retimedSpeed, slowestSpeeds,
} from './clip-retime.ts';
import type { EditClip, EditModel, EditTrack } from '@openfilm/film/page';
import { averageOf, pointsOf } from './speed-curve.ts';

/*
 * As in timeline-edit's tests: every plan is applied to film.html's value by the server's own code (ops.mjs), and the
 * film read back as tracks of [id, start, end] in seconds.
 */

type Spec = [id: string, startS: number, endS: number, more?: Partial<EditClip>];
const clip = ([id, s, e, more]: Spec): EditClip => ({
  id, startMs: s * 1000, endMs: e * 1000, inMs: 0, speed: 1, sourceMs: 600_000, ...more,
});
const model = (...tracks: (Spec[] | { locked?: boolean; role?: EditTrack['role']; captions?: boolean; clips: Spec[] })[]): EditTrack[] => tracks.map((t, index) => (
  Array.isArray(t)
    ? { index, clips: t.map(clip) }
    : { index, clips: t.clips.map(clip), ...(t.locked ? { locked: true } : {}), ...(t.role ? { role: t.role } : {}), ...(t.captions ? { captions: true } : {}) }
));

type FilmClip = { id: string; src: string; at?: number; time?: number[]; speed?: number; style?: string; overrides?: unknown[]; attrs?: Record<string, string> };
type FilmValue = { tracks: { clips: FilmClip[]; locked?: boolean }[] };

function filmOf(m: EditModel, extra: Record<string, Partial<FilmClip>> = {}): FilmValue {
  return {
    tracks: m.map((t) => ({
      ...(t.locked ? { locked: true } : {}),
      clips: t.clips.map((c) => ({
        id: c.id,
        /* a thing of the library's: a page held as a still, with a time of its own */
        src: c.paced ? `${c.id}.html` : c.still ? `${c.id}.png` : `${c.id}.mp4`,
        ...(c.startMs ? { at: c.startMs / 1000 } : {}),
        time: c.still && !c.paced ? [0, (c.endMs - c.startMs) / 1000] : [c.inMs / 1000, (c.inMs + (c.endMs - c.startMs) * c.speed) / 1000],
        ...(c.speed !== 1 ? { speed: c.speed } : {}),
        ...(c.link ? { attrs: { 'data-link': c.link } } : {}),
        ...extra[c.id],
      })),
    })),
  };
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
function filmAfter(m: EditModel, plan: { ops: Op[] }, extra?: Record<string, Partial<FilmClip>>): FilmValue {
  return plan.ops.length ? applyOps(filmOf(m, extra) as never, plan.ops as never) as unknown as FilmValue : filmOf(m, extra);
}
function after(m: EditModel, plan: { ops: Op[] }): [string, number, number][][] {
  return filmAfter(m, plan).tracks.map((t) => t.clips
    .map((c): [string, number, number] => {
      const at = c.at ?? 0;
      const [from = 0, to = 0] = c.time ?? [];
      return [c.id, r3(at), r3(at + (to - from) / (c.speed ?? 1))];
    })
    .sort((a, b) => a[1] - b[1]));
}
const clipIn = (film: FilmValue, id: string) => film.tracks.flatMap((t) => t.clips).find((c) => c.id === id)!;

/* ── several clips, one speed ── */

test('rippling, clips take one speed each, keep their source, and what follows moves with the gaps kept', () => {
  /* a talking head: cuts on the main track, each with its dialogue linked under it, and a gap before the last */
  const m = model(
    [['a', 0, 2, { link: 'ka' }], ['b', 2, 4, { link: 'kb' }], ['c', 5, 7, { link: 'kc' }], ['d', 7, 8]],
    [['sa', 0, 2, { link: 'ka' }], ['sb', 2, 4, { link: 'kb' }], ['sc', 5, 7, { link: 'kc' }]],
  );
  const plan = planSpeeds(m, ['a', 'b', 'c', 'sa', 'sb', 'sc'], 2, { ripple: true });
  assert.deepEqual(after(m, plan), [
    [['a', 0, 1], ['b', 1, 2], ['c', 3, 4], ['d', 4, 5]],
    [['sa', 0, 1], ['sb', 1, 2], ['sc', 3, 4]],
  ]);
  assert.deepEqual(plan.span, { beforeMs: 7000, afterMs: 4000 });
  /* their in and out points stay */
  const film = filmAfter(m, plan);
  assert.deepEqual(clipIn(film, 'b').time, [0, 2]);
  assert.equal(clipIn(film, 'b').speed, 2);
});

test('held in place, each run of clips that touch keeps its start and stays together; a slower speed fits only before the next clip', () => {
  const m = model([['a', 0, 2], ['b', 2, 4], ['x', 6, 7], ['c', 8, 9], ['y', 9.5, 10]]);
  assert.deepEqual(after(m, planSpeeds(m, ['a', 'b', 'c'], 2, { ripple: false })), [
    [['a', 0, 1], ['b', 1, 2], ['x', 6, 7], ['c', 8, 8.5], ['y', 9.5, 10]],
  ]);
  /* a and b (4 s of source) have until x at 6 s: no slower than 4 / 6; c has 1.5 s before y */
  assert.equal(slowestSpeeds(m, ['a', 'b']), 0.67);
  assert.equal(slowestSpeeds(m, ['a', 'b', 'c']), 0.67);
  const held = planSpeeds(m, ['a', 'b', 'c'], 0.5, { ripple: false });
  assert.deepEqual([held.ops, held.slowest], [[], 0.67]);
  assert.deepEqual(after(m, planSpeeds(m, ['a', 'b'], 0.8, { ripple: false })), [
    [['a', 0, 2.5], ['b', 2.5, 5], ['x', 6, 7], ['c', 8, 9], ['y', 9.5, 10]],
  ]);
  /* the last clips on their track have nothing in their way */
  assert.equal(slowestSpeeds(model([['a', 0, 1], ['b', 1, 2]]), ['a', 'b']), 0);
});

test('a speed for many clips leaves locked tracks, stills and clips not in hand (a music bed) as they are', () => {
  const m = model(
    [['a', 0, 2], ['p', 2, 3, { still: true }], ['b', 3, 5]],
    { locked: true, clips: [['l', 0, 4]] },
    [['bed', 0, 5]],
  );
  const plan = planSpeeds(m, ['a', 'p', 'b', 'l'], 2, { ripple: true });
  assert.deepEqual(after(m, plan), [[['a', 0, 1], ['p', 1, 2], ['b', 2, 3]], [['l', 0, 4]], [['bed', 0, 5]]]);
});

test('with linkage, a title riding on a main-track clip stays on its footage when many clips change speed', () => {
  const m = model([['t', 3, 3.5, { still: true }]], [['a', 0, 2], ['b', 2, 4]]);
  m[1]!.index = 1;
  /* t rides on b, a second into it: after a and b at 2×, that moment is at 1.5 s */
  const plan = planSpeeds(m, ['a', 'b'], 2, { ripple: true, linkage: true });
  assert.deepEqual(after(m, plan), [[['t', 1.5, 2]], [['a', 0, 1], ['b', 1, 2]]]);
});

test('a speed that changes goes along each clip\'s own time, the sound linked to it bending with it', () => {
  const m = model(
    [['a', 0, 6, { link: 'ka', inMs: 2000 }], ['b', 6, 9], ['page', 9, 11, { still: true, paced: true, page: true }]],
    [['sa', 1, 5, { link: 'ka', inMs: 3000 }]],
  );
  const points = pointsOf('hero');
  const plan = planSpeeds(m, ['a', 'sa', 'b'], averageOf(points), { ripple: true, points });
  const film = filmAfter(m, plan);
  const at = (id: string) => clipIn(film, id) as FilmClip & { time: [number, number]; speedCurve: [number, number][] };
  const a = at('a'), b = at('b'), sa = at('sa');
  assert.deepEqual([a.time, b.time, sa.time], [[2, 8], [0, 3], [3, 7]], 'each plays the part it played');
  assert.deepEqual([a.speedCurve[0], a.speedCurve.at(-1), b.speedCurve[0], b.speedCurve.at(-1)], [[2, 1.2], [8, 1.2], [0, 1.2], [3, 1.2]]);
  assert.ok(Math.abs(a.speed! - b.speed!) < 2e-3 && Math.abs(a.speed! - averageOf(points)) < 2e-3);
  assert.ok(Math.abs(b.at! - 6 / a.speed!) < 2e-3, 'what follows closes up');
  assert.deepEqual(sa.speedCurve, a.speedCurve, 'the same seconds of the same recording');
  const ms = (c: typeof a) => ({ startMs: (c.at ?? 0) * 1000, endMs: (c.at ?? 0) * 1000 + ((c.time[1] - c.time[0]) / c.speed!) * 1000, inMs: c.time[0] * 1000, speed: c.speed!, curve: c.speedCurve });
  assert.ok(Math.abs((ms(sa).endMs - ms(sa).startMs) - (localMsOf(ms(a), 7000) - localMsOf(ms(a), 3000))) < 1, 'as long as that part of the picture');
  /* one speed for them all again */
  const even = applyOps(film as never, planSpeeds(m.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, curve: a.speedCurve })) })), ['a', 'sa', 'b'], 2, { ripple: true }).ops as never) as unknown as FilmValue;
  for (const id of ['a', 'b', 'sa']) assert.deepEqual([clipIn(even, id).speed, (clipIn(even, id) as { speedCurve?: unknown }).speedCurve], [2, undefined]);
  /* held in place, an average too slow for the room is refused as one speed is */
  const slow = [{ x: 0, v: 0.5 }, { x: 1, v: 0.5 }];
  assert.deepEqual([planSpeeds(m, ['a'], averageOf(slow), { ripple: false, points: slow }).slowest], [1]);
});

test('the pieces of one shot share one curve along all of it', () => {
  const m = model([['head', 0, 2]], [['rest', 2, 6, { inMs: 2000 }]]);
  const points = pointsOf('jump');
  const film = filmAfter(m, planSpeeds(m, ['head', 'rest'], averageOf(points), { ripple: false, points, whole: true }));
  const [head, rest] = ['head', 'rest'].map((id) => clipIn(film, id) as FilmClip & { speedCurve: [number, number][] });
  assert.deepEqual(head!.speedCurve, rest!.speedCurve);
  assert.deepEqual([head!.speedCurve[0], head!.speedCurve.at(-1)], [[0, 1], [6, 1]]);
  assert.ok(head!.speed !== rest!.speed);
  assert.ok(Math.abs(2 / head!.speed! + 4 / rest!.speed! - 6 / averageOf(points)) < 2e-3);
});

/* ── the whole film ── */

test('the whole film at 1.1×: 110 s becomes 100 s, every cut point scaled and linked picture and dialogue in sync', () => {
  const m = model(
    [['a', 0, 33, { link: 'ka', inMs: 4000 }], ['b', 33, 77, { link: 'kb' }], ['c', 77, 110, { link: 'kc', speed: 2 }]],
    [['sa', 0, 33, { link: 'ka', inMs: 4000 }], ['sb', 33, 77, { link: 'kb' }], ['sc', 77, 110, { link: 'kc', speed: 2 }]],
    [['title', 11, 22, { still: true }]],
    [['bed', 0, 110]],
  );
  const speedable = new Set(['a', 'b', 'c', 'sa', 'sb', 'sc', 'bed']);
  const plan = planRetime(m, 1.1, { speedable });
  assert.equal(r3(plan.lengthMs / 1000), 100);
  assert.deepEqual(after(m, plan), [
    [['a', 0, 30], ['b', 30, 70], ['c', 70, 100]],
    [['sa', 0, 30], ['sb', 30, 70], ['sc', 70, 100]],
    [['title', 10, 20]],
    [['bed', 0, 100]],
  ]);
  const film = filmAfter(m, plan);
  /* the source in and out points are kept; the speed is the old one times 1.1 */
  assert.deepEqual(clipIn(film, 'a').time, [4, 37]);
  assert.equal(clipIn(film, 'a').speed, 1.1);
  assert.equal(clipIn(film, 'c').speed, 2.2);
  assert.equal(clipIn(film, 'sc').speed, 2.2);
  /* a picture has no speed: it is shorter */
  assert.equal(clipIn(film, 'title').speed, undefined);
  assert.deepEqual(clipIn(film, 'title').time, [0, 10]);
});

test('pages take a speed: one, many, or the whole film\'s, a thing of the library\'s held as a still too', () => {
  const m = model(
    [['shot', 0, 4], ['title', 4, 6, { still: true, paced: true }], ['card', 6, 8, { inMs: 1000 }]],
    [['pic', 0, 2, { still: true }]],
  );
  /* one speed for all of them: each keeps its seconds, a picture stays as it is */
  const many = planSpeeds(m, ['title', 'card', 'pic'], 2, { ripple: true });
  assert.deepEqual(after(m, many), [[['shot', 0, 4], ['title', 4, 5], ['card', 5, 6]], [['pic', 0, 2]]]);
  const sped = filmAfter(m, many);
  assert.deepEqual([clipIn(sped, 'title').time, clipIn(sped, 'title').speed], [[0, 2], 2]);
  assert.deepEqual([clipIn(sped, 'card').time, clipIn(sped, 'card').speed], [[1, 3], 2]);
  assert.equal(clipIn(sped, 'pic').speed, undefined);
  /* the whole film at 2×: pages twice as fast too, as everything else */
  const whole = planRetime(m, 2, { speedable: new Set(['shot', 'title', 'card']) });
  assert.deepEqual(after(m, whole), [[['shot', 0, 2], ['title', 2, 3], ['card', 3, 4]], [['pic', 0, 1]]]);
  const film = filmAfter(m, whole);
  assert.deepEqual([clipIn(film, 'title').time, clipIn(film, 'title').speed], [[0, 2], 2]);
  assert.deepEqual([clipIn(film, 'pic').time, clipIn(film, 'pic').speed], [[0, 1], undefined]);
});

test('the whole film slowed down, a factor below 1, makes it longer in proportion', () => {
  const m = model([['a', 0, 2], ['b', 2, 6]]);
  const plan = planRetime(m, 0.5, { speedable: new Set(['a', 'b']) });
  assert.deepEqual(after(m, plan), [[['a', 0, 4], ['b', 4, 12]]]);
  assert.equal(plan.lengthMs, 12000);
});

test('retiming the film leaves locked tracks and caption tracks to themselves, and scales fades and animations', () => {
  const m = model(
    [['a', 0, 4], ['b', 4, 8]],
    { locked: true, clips: [['l', 0, 8]] },
    { captions: true, clips: [['cue:x#c1', 1, 2, { still: true }]] },
  );
  const styles: Record<string, string> = { b: 'animation: b--scale 2.5s linear both, out .6s ease-in calc(var(--clip-length) - .6s) both' };
  const plan = planRetime(m, 2, {
    speedable: new Set(['a', 'b', 'l']),
    fades: new Map([['a', [1000, 500] as const]]),
    styleOf: (id) => styles[id],
  });
  /* the caption track is not written here (its file is retimed with retimeVtt) */
  assert.ok(!JSON.stringify(plan.ops).includes('cue:'));
  const film = filmAfter(m.filter((t) => !t.captions), plan, { b: { style: styles.b } });
  assert.deepEqual(after(m.filter((t) => !t.captions), plan), [[['a', 0, 2], ['b', 2, 4]], [['l', 0, 8]]]);
  assert.deepEqual(clipIn(film, 'a').overrides, [{ fade: [0.5, 0.25] }]);
  assert.equal(clipIn(film, 'b').style, 'animation: b--scale 1.25s linear both, out 0.3s ease-in calc(var(--clip-length) - 0.3s) both');
});

test('the factors in reach keep every clip\'s speed inside 0.1× to 100×', () => {
  const m = model([['a', 0, 1, { speed: 50 }], ['b', 1, 2, { speed: 0.5 }], ['p', 2, 3, { still: true }]], { locked: true, clips: [['l', 0, 1, { speed: 99 }]] });
  assert.deepEqual(retimeRange(m, new Set(['a', 'b', 'l'])), { min: 0.2, max: 2 });
  assert.deepEqual(retimeRange(model([['p', 0, 1, { still: true }]]), new Set()), { min: 0.1, max: 100 });
});

test('a retimed speed is as short as keeps the clip\'s length within a quarter of a millisecond', () => {
  assert.equal(retimedSpeed(1, 1.1, 10_000), 1.1);
  assert.equal(retimedSpeed(1.5, 1.1, 10_000), 1.65);
  const s = retimedSpeed(1.3333, 1.1, 60_000);
  assert.ok(Math.abs(60_000 / s - 60_000 / (1.3333 * 1.1)) < 0.25, String(s));
  assert.ok(String(s).length <= 8, String(s));
  assert.equal(retimedSpeed(95, 1.1, 1000), 100);
});

test('a style\'s animation times are divided, its names and other numbers left alone', () => {
  assert.equal(retimedStyle('opacity: 0.5', 2), null);
  assert.equal(retimedStyle('animation: fade2s 500ms steps(4, end) 2 both', 2), 'animation: fade2s 250ms steps(4, end) 2 both');
  assert.equal(retimedStyle('animation: spin infinite linear', 2), null);
});

test('caption cues and their words\' timestamps, and the film\'s markers, follow the factor', () => {
  const vtt = readVtt('WEBVTT\n\nc1\n00:00:01.100 --> 00:00:03.300\nHello <00:00:02.200>there\n');
  const next = retimeVtt(vtt, 1.1);
  assert.deepEqual([next.cues[0]!.start, next.cues[0]!.end], [1, 3]);
  assert.equal(next.cues[0]!.text, 'Hello <00:00:02.000>there');
  assert.deepEqual(retimeMarkers([{ id: 'm', t: 55, color: 'blue' }, { id: 'n', t: 3, clip: 'a', color: 'red' }], 1.1), [
    { id: 'm', t: 50, color: 'blue' }, { id: 'n', t: 3, clip: 'a', color: 'red' },
  ]);
});

test("the film's speed is what most of its main track plays at, and putting it back is as it was", () => {
  const all = (m: EditModel) => new Set(m.flatMap((t) => t.clips.map((c) => c.id)));
  const m = model([['music', 0, 9]], [['slow', 0, 2, { speed: 0.5 }], ['a', 2, 6], ['b', 6, 9]]);
  assert.equal(filmSpeed(m, all(m)), 1);
  const twice = planRetime(m, 2, { speedable: all(m) });
  assert.equal(retimedLength(m, 2), twice.lengthMs);
  const film = filmAfter(m, twice);
  assert.deepEqual(['slow', 'a', 'music'].map((id) => clipIn(film, id).speed ?? 1), [1, 2, 2]);
  const fast = m.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, startMs: c.startMs / 2, endMs: c.endMs / 2, speed: c.speed * 2 })) }));
  assert.equal(filmSpeed(fast, all(fast)), 2, 'most of it is at 2× now, the slow one beside it');
  const back = filmAfter(fast, planRetime(fast, 1 / filmSpeed(fast, all(fast)), { speedable: all(fast) }));
  assert.deepEqual(['slow', 'a', 'b', 'music'].map((id) => clipIn(back, id).speed ?? 1), [0.5, 1, 1, 1]);
  assert.equal(filmSpeed(m, new Set()), 1, 'nothing in it has a speed');
  const locked = model({ locked: true, clips: [['kept', 0, 8]] }, [['a', 0, 4]]);
  assert.equal(retimedLength(locked, 2), 8000, 'a locked track stays');
});

test('several clips at one speed: a cross dissolve between them stays, its shot in one piece', () => {
  /* b comes in over a's last half second: its head on the track above, its rest against the cut */
  const m = model(
    [['b', 3.5, 4, { inMs: 2000, link: 'b' }]],
    [['a', 0, 4, { inMs: 2000 }], ['b-2', 4, 7.5, { inMs: 2500, link: 'b' }], ['c', 8, 9]],
  );
  const ids = ['a', 'b', 'b-2'];
  const plan = planSpeeds(m, ids, 2, { ripple: true });
  assert.deepEqual(after(m, plan), [[['b', 1.5, 2]], [['a', 0, 2], ['b-2', 2, 3.5], ['c', 4, 5]]]);
  assert.deepEqual([clipIn(filmAfter(m, plan), 'b').time, clipIn(filmAfter(m, plan), 'b-2').time], [[2, 3], [3, 6]]);
  /* no slower than the 8 s before c hold: 8 s of footage, half a second of them seen twice */
  assert.equal(slowestSpeeds(m, ids), 0.95);
  assert.equal(planSpeeds(m, ids, 0.9, { ripple: false }).slowest, 0.95);
});
