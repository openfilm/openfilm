import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Book, mark, type Evidence } from './keepsake-book.ts';
import { emptyView } from './keepsake-frame.ts';
import { FilmKeepsakes } from './keepsakes.ts';
import { filmProgress, listenForKeepsakes, receipt } from './keepsake-live.ts';
import { maskCss, maskDefault } from '../../lib/clip-mask.mjs';
import type { Clip, Film } from './records.ts';
import type { ExportRequest } from './export-jobs.ts';
import type { Vtt } from './caption-edits.ts';

const shelf = () => {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k, v) };
};
const book = (name = 'one', session = 'A', store = shelf()) => new Book(name, session, store, () => {});
const video = (id = 'v', at = 0, length = 6): Clip => ({ id, src: 'assets/' + id + '.mp4', at, time: [0, length] });
const scene = (...clips: Clip[]): Film => ({ tracks: [{ clips }] });
const film = (id = 'project', record = book()) => new FilmKeepsakes(id, record);
const values = (f: FilmKeepsakes, kind: string) => (f.book.pending() ?? []).filter(v => v.kind === kind).map(v => v.data);
const has = (f: FilmKeepsakes, kind: string, data: Record<string, number>) => {
  assert(values(f, kind).some(v => Object.entries(data).every(([k,n]) => v[k] === n)), kind + ' ' + JSON.stringify(data));
};
const measured = (f: FilmKeepsakes, kind: string, field: string, request = ask) =>
  f.capture(request)?.events.find(event => event.kind === kind)?.data[field];
const watch = (f: FilmKeepsakes, end = 6, muted = false) => {
  f.stop();
  for (let i = 0; i <= end * 10; i++) f.tick(i / 10, i * 100, end, muted, null);
  f.stop();
};
const ask: ExportRequest = { kind: 'video', codec: 'h264', audio: true, fps: 30, frame: '16:9' };
const done = { id: 'queued', status: 'done' as const, kind: 'video' as const, bytes: 12, outputs: ['private.mp4'], finishedAt: 100, timelineCaptured: true };
function output(f: FilmKeepsakes, request: ExportRequest = ask, outputs?: string[]) {
  f.queue(done.id, f.capture(request));
  f.delivery({ ...done, kind: request.kind, outputs: outputs ?? done.outputs });
}

test('only the current signed-in account can consume successful actions, including delayed ones', () => {
  const store = shelf();
  const window = new EventTarget();
  Object.defineProperties(globalThis, { window: { value: window, configurable: true }, localStorage: { value: store, configurable: true } });
  let scope: string | null = null;
  let change = () => {};
  try {
    listenForKeepsakes({ scope: () => scope, offer: async () => assert.fail('unexpected offer'), watch: (watch) => { change = watch; return () => {}; } });
    assert.equal(receipt('p'), undefined);
    filmProgress('p', () => assert.fail());
    assert.equal(store.data.size, 0);
    scope = 'one'; change();
    const delayed = receipt('p');
    assert(delayed);
    window.dispatchEvent(new CustomEvent('openfilm:character', { detail: { projectId: 'source', id: 'id' } }));
    window.dispatchEvent(new CustomEvent('openfilm:character', { detail: { projectId: 'p', id: 'id', paths: ['assets/a.mp4'] } }));
    filmProgress('p', (f) => { f.update(emptyView, scene(video('a'))); output(f); });
    has(film('p', book('one', 'B', store)), 'retained', { characters: 1 });
    scope = 'two'; change();
    let called = false;
    delayed(() => { called = true; });
    assert.equal(called, false);
    const owner = book('two', 'B', store);
    assert.equal(owner.pending(), null);
    scope = null; change();
    assert.equal(receipt('p'), undefined);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
    Reflect.deleteProperty(globalThis, 'localStorage');
  }
});

test('sends only numeric observations and opaque keys. Unconfirmed sends survive retries and reloads', async () => {
  const store = shelf();
  const f = film('private-path', book('one', 'A', store));
  f.update(emptyView, scene(video('personal-title')));
  output(f);
  await f.book.sync(async () => false);
  const next = book('one', 'B', store);
  assert(!JSON.stringify([...store.data]).includes('personal-title'));
  let count = 0;
  await next.sync(async (owner, facts) => {
    assert.equal(owner, 'one');
    assert.deepEqual(facts.map(v => v.kind), ['retained', 'master', 'package']);
    assert(!/private-path|personal-title|deliver1|expert|earned|badges|progress/.test(JSON.stringify(facts)));
    assert(facts.every(v => Object.values(v.data).every(Number.isSafeInteger)));
    film('work', next).repair(190, 180);
    count++;
    return true;
  });
  await next.sync(async (_, facts) => {
    assert.deepEqual(facts.map(v => v.kind), ['listen']);
    count++;
    return true;
  });
  await next.sync(async () => assert.fail('duplicate'));
  assert.equal(count, 2);
  assert.equal(next.pending(), null);
});

test('editions count distinct work, not repeated saves, retries or projects', () => {
  const f = film();
  for (let i = 1; i < 27; i++) {
    f.commit(scene(video('v', 0, i)), scene(video('v', 0, i + 1)), [], 'do');
    f.history('save');
    f.history('save');
  }
  assert.equal(values(f, 'edition').length, 26);
  f.commit(scene(video()), scene(video('v', 0, 28)), [], 'do');
  f.history('save');
  assert.equal(values(f, 'edition').length, 27);
});

test('one window acknowledges only what it sent, in batches of at most 32', async () => {
  const store = shelf(), a = book('u', 'a', store), b = book('u', 'b', store);
  for (let i = 0; i < 55; i++) a.record(mark('p'), mark(i), { kind: 'edition', data: { writes: 1, restored: 0 } });
  const rows: Evidence[] = [];
  await a.sync(async (_, first) => {
    assert.equal(first.length, 32);
    await b.sync(async (_, same) => { assert.deepEqual(first, same); rows.push(...same); return true; });
    return true;
  });
  await a.sync(async (_, batch) => { rows.push(...batch); return true; });
  assert.equal(rows.length, 55);
  assert.equal(new Set(rows.map(row => row.rev)).size, 55);
  assert.equal(b.pending(), null);
});
test('queue-time evidence survives later edits. Clips, ranges, old exports and failed output are excluded', () => {
  const f = film();
  const before = video();
  f.commit(scene(before), scene({ ...before, reverse: true }), [], 'do');
  for (const request of [{ ...ask, clip: 'v' }, { ...ask, range: [1, 4] }, { ...ask, ranges: [[2, 3]] }]) {
    output(f, request as ExportRequest);
  }
  for (const overrides of [{ previousSession: true }, { timelineCaptured: false }, { bytes: 0 }, { bytes: null }, { status: 'failed' as const }, { outputs: [] }]) {
    f.queue(done.id, f.capture(ask));
    f.delivery({ ...done, ...overrides });
  }
  assert.equal(values(f, 'package').length, 0);
  f.queue(done.id, f.capture(ask));
  f.server(scene(before));
  f.delivery(done);
  has(f, 'retained', { reversed: 1 });
  f.delivery(done);
  assert.equal(values(f, 'package').length, 1);
});

test('video variants must share a revision. A changed film exported in a later session is a return', () => {
  const store = shelf();
  const a = film('work', book('one', 'A', store));
  a.update(emptyView, scene(video()));
  output(a);
  const b = film('work', book('one', 'B', store));
  b.update(emptyView, scene(video()));
  output(b);
  has(b, 'package', { later: 1, revised: 0 });
  b.commit(scene(video()), scene(video('v', 0, 7)), [], 'do');
  output(b, { ...ask, frame: '9:16' });
  has(b, 'package', { later: 1, revised: 1, edited: 1 });
  assert(!values(b, 'package').some(v => v.wide && v.tall));
  output(b);
  for (const job of [{ kind: 'audio', format: 'wav', mix: true, stems: false }, { kind: 'nle' }, { kind: 'project', parts: [], as: 'zip' }] as ExportRequest[]) output(b, job);
  has(b, 'package', { wide: 1, tall: 1, nle: 1, project: 1, audio: 0 });
});

test('undo, one-frame edits, recovery, grade and speed require a real change', () => {
  const f = film();
  const first = scene(video());
  const second = scene(video('v', 0, 6 - 1 / 30));
  f.commit(first, first, [], 'do');
  assert.equal(values(f, 'edit').length, 0);
  f.commit(first, second, [], 'do');
  has(f, 'edit', { trims: 1, deltaFrames: 1 });
  for (let i = 3; i > 0; i--) f.commit(scene(video('v', i)), scene(video('v', i - 1)), [], 'undo');
  assert(!values(f, 'edit').some(v => v.undoDepth));
  const fast = scene({ ...video(), speed: 2, style: 'color: #020f13' });
  f.commit(first, fast, [], 'do');
  has(f, 'edit', { undoDepth: 3, replaced: 1 });
  has(f, 'style', { low: 2, high: 19 });
  has(f, 'motion', { previousSpeed: 1000, speed: 2000 });
  f.history('restore');
  f.server(second);
  f.history('save');
  assert(!values(f, 'edition').some(v => v.restored));
  f.commit(second, scene({ ...video(), speed: 0.5 }), [], 'do');
  f.history('save');
  watch(f);
  has(f, 'edition', { restored: 1 });
  assert(values(f, 'motion').some(v => v.speed === 500 && v.playedMs > 0));
});

test('reviewing five real cuts and aligning three manually placed markers', () => {
  const f = film();
  const before = Array.from({ length: 6 }, (_, i) => video('clip' + i, i, 0.8));
  const after = before.map((clip) => ({ ...clip, time: [0, 1] as [number, number] }));
  for (let i = 1; i <= 3; i++) f.marker('m' + i, i);
  f.commit(scene(...before), scene(...after), [], 'do');
  has(f, 'layout', { markers: 3, aligned: 3 });
  has(f, 'edit', { trims: 6 });
  assert.equal(measured(f, 'master', 'reviewed'), 0);
  watch(f);
  assert.equal(measured(f, 'master', 'reviewed'), 5);
  assert.equal(measured(f, 'master', 'overlapMs'), 0);
  const attached = { ...after[1]!, id: 'sound', sound: true as const };
  const detach = (clip: Clip): Film => ({ tracks: [{ clips: after }, { clips: [clip] }] });
  f.commit(scene(...after), detach(attached), [], 'do');
  f.commit(detach(attached), detach({ ...attached, time: [0, 1.4] }), [], 'do');
  assert.equal(measured(f, 'master', 'overlapMs'), 400);
  output(f);
  has(f, 'master', { cuts: 5, reviewed: 5, overlapMs: 400 });
});

test('playback continuity distinguishes looping, jumping, muted playback and revisiting a new tail', () => {
  const f = film();
  const source = scene({ ...video(), src: 'song.wav' });
  f.update(emptyView, source);
  f.tick(0, 0, 6, true, null);
  f.tick(5.5, 40, 6, true, null);
  assert.equal(values(f, 'audio').length, 0);
  watch(f, 6, true);
  assert.equal(values(f, 'audio').length, 0);
  f.silence();
  watch(f, 6, true);
  has(f, 'audio', { mutedMs: 6000 });
  f.commit(source, scene(...source.tracks[0].clips, video('tail', 6, 2)), [], 'do');
  watch(f, 8);
  has(f, 'playback', { tailMs: 2000, crossed: 1 });
  for (let i = 0; i <= 60; i++) f.tick(i % 20 === 0 && i ? 2 : i % 20 / 10, i * 100, 8, false, i % 20 === 0 && i ? 0 : null);
  has(f, 'playback', { loops: 3, playedMs: 2000 });
});

test('the audio envelope and lowered music must actually play, a dry muted preview is insufficient', () => {
  const f = film();
  const audio = ['music', 'voice', 'sfx'].map((role) => ({ ...video(role), src: role + '.wav', attrs: { 'data-sound-role': role } }));
  const changed = audio.map((clip, i) => ({ ...clip, overrides: [{ volume: [[1, 0.6], [2, 1]], ...(i === 0 ? { audio: { duck: 12 } } : {}) }] }));
  const sounds = audio.map((clip) => ({ src: clip.src, clip: clip.id, at: 0, from: 0, to: 6, volume: 1, speed: 1, levels: [[1, 0.1], [2, 0.2]] as [number, number][] }));
  const doc = (clips: Clip[]): Film => ({ tracks: [{ clips: [video()] }, ...clips.map((clip) => ({ clips: [clip] }))] });
  f.update({ ...emptyView, sounds });
  f.commit(doc(audio), doc(changed), [], 'do');
  watch(f, 6, true);
  assert.equal(values(f, 'audio').length, 0);
  watch(f);
  has(f, 'audio', { mixChanges: 1 });
  has(f, 'audio', { dipsPlayed: 1, dipDb: 12 });
  assert.equal(measured(f, 'master', 'curves'), 3);
  output(f);
  has(f, 'master', { curves: 3, roles: 3 });
  output(f, { kind: 'audio', format: 'wav', mix: true, stems: true }, ['mix', 'voice']);
  has(f, 'mix', { tracks: 1, outfiles: 2 });
  output(f, { kind: 'audio', format: 'wav', mix: false, stems: true }, ['voice', 'music', 'sfx']);
  has(f, 'mix', { tracks: 3, outfiles: 3 });
});

test('caption changes use the visible tracks, retiming, language pairing and actual preview', () => {
  const f = film();
  const cues = (change: boolean): Vtt => ({ header: 'WEBVTT', notes: [], styles: [], regions: [], cues: Array.from({ length: 20 }, (_, i) =>
    ({ id: 'q' + i, start: i, end: i + (change && i < 5 ? 0.9 : 0.8), text: (change ? 'edited' : 'line') + i, settings: '' })) });
  const visible = cues(true), translated = cues(true);
  translated.cues.forEach((cue) => { cue.text = 'translation ' + cue.id; });
  f.update({ ...emptyView, cues: (src) => src === 'a' ? visible : translated }, { tracks: [
    { clips: [], captions: { src: 'a', kind: 'captions', srclang: 'en' } },
    { clips: [], captions: { src: 'b', kind: 'subtitles', srclang: 'es' } },
    { clips: [video('v', 0, 20)] },
  ] });
  f.caption('a', cues(false), visible);
  assert.equal(values(f, 'captions').length, 0);
  watch(f, 20);
  has(f, 'captions', { displayed: 1, aligned: 1 });
  assert.equal(f.capture(ask)?.captions, undefined);
  assert.equal(f.capture({ ...ask, burnSubtitles: true })?.captions?.data.retimed, 5);
  output(f, { kind: 'subtitles', format: 'srt' });
  assert(!values(f, 'captions').some(row => row.video));
  output(f);
  has(f, 'captions', { video: 1, retimed: 5, rewritten: 20 });
  output(f, { ...ask, burnSubtitles: true });
  has(f, 'captions', { video: 1, retimed: 5, rewritten: 20 });
});

test('canvas, template, color matching, cover and NLE follow the actual clips and outputs', () => {
  const b = book(), f = film('second', b);
  const first = film('first', b);
  first.keepPreset('saved/preset');
  f.placePreset('saved/preset', 'parts/preset');
  const clips = Array.from({ length: 8 }, (_, i) => ({ ...video('c' + i, i), time: [0, 1] as [number, number], style: '--of-lut: url(looks/shared.ctf)' }));
  const preset = { ...video('template', 8, 2), src: 'parts/preset/film.html' };
  f.update(emptyView, scene(...clips, preset));
  f.canvas([], clips.map((clip) => clip.src));
  has(f, 'pickup', { placed: 8 });
  let draft = clips.slice();
  for (let i = 0; i < 3; i++) {
    const next = draft.map((c, j) => i === j ? { ...c, time: [0, 0.8] as [number, number] } : c);
    f.commit(scene(...draft, preset), scene(...next, preset), [], 'do');
    draft = next;
    if (i === 0) assert.equal(measured(f, 'storyboard', 'edits'), 1);
  }
  f.grade(clips.map((clip) => clip.id), ['shared']);
  f.compare(0.4);
  for (const clip of clips.slice(0, 3)) f.grade([clip.id], ['tuned']);
  has(f, 'look', { adjusted: 8 });
  assert.equal(measured(f, 'storyboard', 'edits'), 3);
  assert.equal(measured(f, 'lighting', 'tuned'), 3);
  f.cover('one', 'frame');
  f.cover('one', 'draw');
  assert.equal(values(f, 'print').length, 0);
  f.cover('one', 'design');
  output(f, { ...ask, cover: 'one' });
  output(f, { kind: 'nle', format: 'otio', fps: 30, audio: 'clips' });
  has(f, 'print', { images: 1 });
  has(f, 'retained', { presets: 1 });
  has(f, 'handoff', { shots: 9 });
});

test('selected assistant targets must actually change and survive export', () => {
  const f = film();
  const original = video();
  f.update({ ...emptyView, media: new Map([['bite.mp4', { duration: 8 }], [original.src, { duration: 6, audio: true }]]) }, scene(original));
  f.agent({ kind: 'send', turnId: 'skip', refs: [{ kind: 'clip', id: 'wrong' }] });
  const next = { ...original, speed: 1.05 };
  f.server(scene(next));
  f.agent({ kind: 'finish', turnId: 'skip', changed: true, refs: [] });
  assert.equal(values(f, 'target').length, 0);
  f.agent({ kind: 'send', turnId: 'first', refs: [{ kind: 'region', clipIds: ['v'] }] });
  const ai = { ...next, style: 'opacity: 0.5' };
  f.server(scene(ai));
  f.agent({ kind: 'finish', turnId: 'first', changed: true, refs: [] });
  has(f, 'target', { references: 1, manual: 0 });
  const human = { ...ai, box: { x: 4, y: 5 } };
  f.agent({ kind: 'click', turnId: '', refs: [{ kind: 'clip', id: 'v' }] });
  f.commit(scene(ai), scene(human), [], 'do');
  has(f, 'target', { manual: 1, pointed: 1 });
  f.agent({ kind: 'send', turnId: 'second', refs: [{ kind: 'time', time: 1 }] });
  const then = { ...human, time: [0, 3] as [number, number] };
  f.agent({ kind: 'finish', turnId: 'second', changed: true, refs: [] });
  f.server(scene(then));
  has(f, 'target', { manual: 0, retained: 1 });
  assert.equal(measured(f, 'retained', 'triples'), 0);
  f.agent({ kind: 'send', turnId: 'third', refs: [{ kind: 'clip', id: 'v' }, { kind: 'file', path: 'bite.mp4', start: 2, end: 5 }] });
  f.server(scene({ ...then, volume: 0.5 }, { id: 'part', src: 'bite.mp4', at: 3, time: [2, 5] }));
  f.agent({ kind: 'finish', turnId: 'third', changed: true, refs: [] });
  has(f, 'range', { headFrames: 60, spanFrames: 90, errorFrames: 0 });
  assert.equal(measured(f, 'retained', 'triples'), 1);
  output(f);
  has(f, 'retained', { triples: 1, turns: 3 });
  f.server(scene(original));
  assert.equal(measured(f, 'retained', 'pairings'), 0);
});

test('a compound requires original assembly, a child edit and parent playback', () => {
  const b = book();
  const host = film('parent', b), part = film('child', b);
  host.update(emptyView, scene({ ...video('compound'), src: 'parts/compound/film.html' }));
  host.compound('parts/compound');
  watch(host);
  assert.equal(values(host, 'composite').length, 0);
  part.update({ ...emptyView, outer: { id: 'parent', kind: 'part', folder: 'compound' } });
  part.commit(scene(video()), scene(video('v', 0, 7)), [], 'do');
  assert.equal(part.capture(ask), null);
  watch(host);
  has(host, 'composite', { assembled: 1, edited: 1 });
});

test('a forward and reverse pair, and a real inserted freeze, need playback across their boundaries', () => {
  const f = film();
  const v = video('original', 0, 1);
  const backwards = { ...v, id: 'reverse', at: 1, reverse: true as const };
  f.update(emptyView, scene(v, backwards));
  f.tick(0.4, 0, 2, false, null);
  f.tick(1.6, 10, 2, false, null);
  assert.equal(values(f, 'splice').length, 0);
  watch(f, 2);
  has(f, 'splice', { forwardFrames: 30, reverseFrames: 30 });
  const frozen = { ...video('hold', 1, 1), src: 'hold.png' };
  const hand = { ...v, id: 'tail', at: 2, time: [1, 2] as [number, number] };
  f.commit(scene(video('original')), scene(v, frozen, hand), [], 'do', 'history.stepFroze|original');
  watch(f, 3);
  has(f, 'splice', { holdFrames: 30, joined: 2 });
});

test('overlapping picture criteria require visible geometry and a real underlying edit', () => {
  const f = film();
  const main = video();
  const top = { ...main, id: 'top' };
  const pip = { ...top, box: { x: 0, y: 0, w: 120, h: 60 } };
  const doc = (v: Clip, hidden = false, bottom = main): Film => ({ tracks: [{ clips: [v], hidden }, { clips: [bottom] }] });
  f.update(emptyView, doc(top));
  watch(f);
  assert.equal(values(f, 'stage').length, 0);
  f.commit(doc(top), doc(pip), [], 'do');
  watch(f);
  has(f, 'stage', { shrunk: 1, parallelMs: 1000, overlapMs: 1000 });
  f.commit(doc(pip), doc(pip, true), [], 'do');
  const changed = { ...main, style: 'opacity: 0.5' };
  f.commit(doc(pip, true), doc(pip, true, changed), [], 'do');
  f.commit(doc(pip, true, changed), doc(pip, false, changed), [], 'do');
  watch(f);
  has(f, 'stage', { reopened: 1, underEdits: 1 });
  const stack = (n: number): Film => ({ tracks: Array.from({ length: n }, (_, i) => ({ clips: [{ ...pip, id: 'item' + i, box: { ...pip.box, x: i * 125 } }] })) });
  f.commit(stack(5), stack(6), [], 'do');
  has(f, 'layout', { before: 5, after: 6 });
});

test('a mask needs two separate committed increases', () => {
  const box = { w: 120, h: 120 };
  const frame = (amount: number) => {
    const values = maskCss(() => undefined, { ...maskDefault('ellipse', box), feather: amount }, box);
    const style = Object.entries(values!).filter(([, v]) => !!v).map(([k, v]) => k + ': ' + v).join('; ');
    return scene({ ...video(), style, box: { ...box, x: 0, y: 0 } });
  };
  const f = film();
  f.commit(frame(1), frame(5), [], 'do');
  has(f, 'style', { adjustments: 1 });
  f.commit(frame(5), frame(10), [], 'do');
  has(f, 'style', { adjustments: 2 });
});

test('a duplicate project with the same timeline cannot multiply a delivered film', () => {
  const value = book();
  for (const id of ['first', 'copy', 'copy 2']) {
    const work = film(id, value);
    work.update(emptyView, scene(video()));
    output(work);
    output(work, { ...ask, frame: '9:16' });
  }
  const versions = value.pending()?.filter(v => v.kind === 'package' && v.data.wide && v.data.tall);
  assert.equal(versions?.length, 3);
  assert.equal(new Set(versions?.map(v => v.rev)).size, 1);
});

test('an invalid local ledger cannot be posted as account progress', () => {
  const store = shelf();
  film('work', book('owner', 'a', store)).repair(120, 120);
  const [key] = store.data.keys();
  const current = JSON.parse(store.getItem(key!)!);
  const [fact] = current.queue;
  for (const bad of [
    { ids: ['private/data.mp4'], work: {} },
    { ids: ['deliver1'], work: { deliver: 'not an array' } },
    { ...current, queue: [{ ...fact, earned: ['deliver1'] }] },
    { ...current, queue: [{ ...fact, kind: 'unknown' }] },
    { ...current, queue: [{ ...fact, data: { ...fact.data, expert: 1 } }] },
    { ...current, queue: [{ ...fact, work: 'private/path' }] },
  ]) {
    store.setItem(key!, JSON.stringify(bad));
    assert.equal(book('owner', 'b', store).pending(), null);
  }
});

test('a referenced subtitle can be the third retained, delivered assistant edit after its file refreshes', () => {
  const f = film(), original = video();
  const doc = (v: Clip): Film => ({ tracks: [{ clips: [v] }, { clips: [], captions: { src: 'a', kind: 'captions' } }] });
  const view = (text: string) => ({ ...emptyView, cues: (): Vtt => ({ header: 'WEBVTT', notes: [], styles: [], regions: [],
    cues: [{ id: 'a1', start: 1, end: 2, settings: '', text }] }) });
  f.update(view('before'), doc(original));
  f.agent({ kind: 'send', turnId: '1', refs: [{ kind: 'clip', id: 'v' }] });
  const picture = { ...original, box: { x: 8, y: 4 } };
  f.server(doc(picture));
  f.agent({ kind: 'finish', turnId: '1', changed: true, refs: [] });
  f.agent({ kind: 'send', turnId: '2', refs: [{ kind: 'time', time: 2 }] });
  const final = doc({ ...picture, speed: 1.2 });
  f.server(final);
  f.agent({ kind: 'finish', turnId: '2', changed: true, refs: [] });
  f.agent({ kind: 'send', turnId: '3', refs: [{ kind: 'subtitle', start: 1, end: 2, track: 1 }] });
  f.agent({ kind: 'finish', turnId: '3', changed: true, refs: [] });
  const withText = { ...ask, burnSubtitles: true };
  assert.equal(measured(f, 'retained', 'triples', withText), 0);
  f.update(view('after'), final);
  assert.equal(measured(f, 'retained', 'triples'), 0);
  assert.equal(measured(f, 'retained', 'triples', withText), 1);
  f.update(view('before'), final);
  assert.equal(measured(f, 'retained', 'triples', withText), 0);
});
