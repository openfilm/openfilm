import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFilm } from '../../lib/film-doc.mjs';
import { applyOps } from '../../server/ops.mjs';
import { filmNow } from './film-now.ts';
import type { Film, Op } from './records.ts';
import { planDetachAudio, planEdges, planRippleTrim } from './timeline-edit.ts';
import { findTransitions, planRemoveTransition, planResizeTransition, planTransition } from './transitions.ts';

const opts = { ripple: true, linked: true, linkage: true };
const switches = { magnet: true, linkage: true };
const clips = (film: Film) => film.tracks.flatMap((t) => t.clips);
const trackOf = (film: Film, id: string) => film.tracks.find((t) => t.clips.some((c) => c.id === id))!;

/** Go through the same rows as the editor, including stream numbers and track flags. */
function read(film: Film) {
  parseFilm(film);
  const media = new Map(clips(film).map((c) => [c.src, { duration: 20 }]));
  return filmNow({ film, spans: [], media });
}

function apply(film: Film, plan: { ops: Op[] } | { error: string }): Film {
  assert.ok('ops' in plan, JSON.stringify(plan));
  const next = applyOps(structuredClone(film), plan.ops) as Film;
  parseFilm(next);
  return next;
}

function dissolve(extra: number[] = [], flags: { muted?: boolean; hidden?: boolean } = {}) {
  const film: Film = { stage: { w: 1920, h: 1080 }, tracks: [
    { clips: ['a', 'b', 'z'].map((id, i) => ({ id, src: id + '.mp4', time: [0, 4], at: i * 4 })) },
  ] };
  const detached = apply(film, { ops: planDetachAudio(read(film).model, film.tracks[0]!.clips.slice(0, 2), () => extra) });
  Object.assign(trackOf(detached, 'a-2'), flags);
  const { model, facts } = read(detached);
  return apply(detached, planTransition(model, facts, 'dissolve', { a: 'a', b: 'b' }, 500, opts));
}

test('a dissolve with two detached streams keeps both through an unrelated trim, a resize and removal', () => {
  const film = dissolve([2]);
  const { model, facts } = read(film);
  const trim = planEdges(model, [{ id: 'z', kind: 'end' }], 500);
  assert.deepEqual(trim.ops, [{ op: 'props', edits: [{ clip: 'z', prop: 'end', value: 4.5 }] }]);
  const [tr] = findTransitions(model, facts);
  const resized = apply(film, planResizeTransition(model, facts, tr!, 750, opts));
  const sounds = (f: Film) => clips(f).filter((c) => c.sound && c.src === 'b.mp4');
  for (const stream of [1, 2]) {
    const parts = sounds(resized).filter((c) => (c.stream ?? 1) === stream).sort((a, b) => a.at! - b.at!);
    assert.deepEqual(parts.map((c) => [c.at, c.time]), [[3.25, [0, 0.75]], [4, [0.75, 4]]]);
  }
  const next = read(resized);
  const [again] = findTransitions(next.model, next.facts);
  const back = apply(resized, planRemoveTransition(next.model, next.facts, again!, opts));
  assert.deepEqual(sounds(back).map((c) => [c.stream ?? 1, c.at, c.time]), [[1, 4, [0, 4]], [2, 4, [0, 4]]]);
});

test('ambiguous linked sound heads cannot claim one another’s rest', () => {
  const film = dissolve([2]);
  for (const c of clips(film)) delete c.stream;
  const trim = planEdges(read(film).model, [{ id: 'z', kind: 'end' }], 500);
  assert.deepEqual(trim.ops, [{ op: 'props', edits: [{ clip: 'z', prop: 'end', value: 4.5 }] }]);
});

test('an overlay ending at the same cut cannot steal a dissolve from its outgoing shot', () => {
  const film = dissolve();
  const overlay = { locked: false, clips: [{ id: 'title', src: 'title.mp4', time: [0, 1] as [number, number], at: 3 }] };
  film.tracks.splice(1, 0, overlay);
  const unlocked = read(film);
  assert.deepEqual(findTransitions(unlocked.model, unlocked.facts).map((t) => [t.a, t.b]), [['a', 'b']]);
  overlay.locked = true;
  const { model, facts } = read(film);
  assert.deepEqual(findTransitions(model, facts).map((t) => [t.a, t.b]), [['a', 'b']]);
  const moved = apply(film, planRippleTrim(model, ['a', 'a-2'], 'end', 1000, switches));
  assert.deepEqual(trackOf(moved, 'title'), overlay);
  for (const id of ['b', 'b-2']) {
    const head = clips(moved).find((c) => c.id === id);
    assert.deepEqual([head?.at, head?.time], [4.5, [0, 0.5]]);
  }
  const next = read(moved);
  assert.deepEqual(findTransitions(next.model, next.facts).map((t) => [t.a, t.b, t.endMs]), [['a', 'b', 5000]]);
});

test('a displaced dissolve opens a track with its original visibility and mute state', () => {
  for (const flag of ['muted', 'hidden'] as const) for (const enabled of [false, true]) {
    const film = dissolve([], { [flag]: enabled });
    const original = trackOf(film, 'b-2');
    assert.equal(Boolean(original[flag]), enabled);
    original.clips.unshift({ id: 'blocker', src: 'c.mp4', sound: true, time: [0, 3], at: 0.5 });
    film.tracks.push({ [flag]: !enabled, clips: [{ id: 'spare', src: 'm.mp4', sound: true, at: 0, time: [0, 1] }] });
    const moved = apply(film, planRippleTrim(read(film).model, ['a', 'a-2'], 'end', -1000, switches));
    const headTrack = trackOf(moved, 'b-2');
    assert.deepEqual(headTrack.clips.map((c) => [c.id, c.at]), [['b-2', 2.5]]);
    assert.equal(Boolean(headTrack[flag]), enabled);
    assert.equal(Boolean(trackOf(moved, 'blocker')[flag]), enabled);
    assert.equal(Boolean(trackOf(moved, 'spare')[flag]), !enabled);
  }
});
