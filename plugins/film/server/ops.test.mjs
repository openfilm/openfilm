import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EditError, applyOps, fitFades } from './ops.mjs';
import { readFilm } from '../lib/film-doc.mjs';

const film = () => ({
  stage: { w: 1920, h: 1080 },
  tracks: [
    { clips: [{ src: 'a.html', id: 'a' }, { src: 'b.html', id: 'b', at: 5, box: { x: 1, y: 2 } }] },
    { clips: [{ src: 'v.mp4', id: 'v', time: [2, 8] }] },
    { clips: [{ src: 's.wav', id: 's', volume: 0.5 }] },
  ],
});
const ids = (f) => f.tracks.map((t) => t.clips.map((c) => c.id));

test('props: fields as film.html writes them (defaults not written, times to the millisecond)', () => {
  const f = applyOps(film(), [{ op: 'props', edits: [
    { clip: 'b', prop: 'at', value: 6.00000001 },
    { clip: 'v', prop: 'start', value: 0 },
    { clip: 'v', prop: 'end', value: null },
    { clip: 's', prop: 'volume', value: 1 },
    { clip: 'a', prop: 'speed', value: 1 },
    { clip: 'a', prop: 'box', value: { x: 10, y: 0 } },
  ] }]);
  assert.equal(f.tracks[0].clips[1].at, 6);
  assert.equal(f.tracks[1].clips[0].time, undefined, 'start 0 and no end: no time');
  assert.equal(f.tracks[2].clips[0].volume, undefined);
  assert.deepEqual(f.tracks[0].clips[0].box, { x: 10, y: 0 });
});

test('props: track flags, moves planned against the clips (a batch of moves lands where each was sent), track order', () => {
  const f = applyOps(film(), [{ op: 'props', edits: [
    { clip: 'a', prop: 'locked', value: true },
    { clip: 'b', prop: 'track', value: 1 },
    { clip: 'a', prop: 'track', value: { insert: 0 } },
  ] }]);
  assert.deepEqual(ids(f), [['a'], ['v', 'b'], ['s']], 'track 0 emptied and went; a on a new track at the top');
  const o = applyOps(film(), [{ op: 'props', edits: [{ clip: 'a', prop: 'trackOrder', value: { from: 0, to: 2 } }] }]);
  assert.deepEqual(ids(o), [['v'], ['s'], ['a', 'b']]);
  const l = applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'hidden', value: true }] }]);
  assert.equal(l.tracks[1].hidden, true);
  assert.throws(() => applyOps(film(), [{ op: 'props', edits: [{ clip: 'gone', prop: 'at', value: 1 }] }]), EditError);
});

test('split into halves the timeline worked out: deep copies, the right one named <id>-b', () => {
  const f = applyOps(film(), [{ op: 'split', clip: 'b', left: { end: 2 }, right: { at: 7, start: 2 } }]);
  const [, l, r] = f.tracks[0].clips;
  assert.deepEqual([l.id, l.time, r.id, r.at, r.time], ['b', [0, 2], 'b-b', 7, [2]]);
  l.box.x = 9;
  assert.deepEqual(r.box, { x: 1, y: 2 }, 'the halves share nothing');
  /* the right half takes the id asked for when it is free and well formed */
  const named = applyOps(film(), [{ op: 'split', clip: 'b', left: { end: 2 }, right: { at: 7, start: 2 }, rightId: 'b-right' }]);
  assert.equal(named.tracks[0].clips[2].id, 'b-right');
  const taken = applyOps(film(), [{ op: 'split', clip: 'b', left: { end: 2 }, right: { at: 7, start: 2 }, rightId: 'b' }]);
  assert.equal(taken.tracks[0].clips[2].id, 'b-b');
});

test('insert: a copy of a clip, after a clip, on a new track, or on the last track of its kind', () => {
  const pasted = applyOps(film(), [{ op: 'insert', from: 'v', at: 12, track: 1 }]);
  assert.deepEqual(pasted.tracks[1].clips.map((c) => [c.id, c.at, c.time]), [['v', undefined, [2, 8]], ['v-2', 12, [2, 8]]]);
  const after = applyOps(film(), [{ op: 'insert', clip: { src: 'c.html' }, after: 'a' }]);
  assert.deepEqual(ids(after)[0], ['a', 'c', 'b']);
  const fresh = applyOps(film(), [{ op: 'insert', clip: { src: 'x.wav' }, at: 3, track: { insert: 1 } }]);
  assert.deepEqual(ids(fresh), [['a', 'b'], ['x'], ['v'], ['s']]);
  const kind = applyOps(film(), [{ op: 'insert', clip: { src: 'y.wav' }, at: 3 }]);
  assert.deepEqual(ids(kind)[2], ['s', 'y']);
  /* a song kept as an .mp4, put in as the sound it is (film-doc soundOnly): on the last track of sounds, not of videos */
  const song = applyOps(film(), [{ op: 'insert', clip: { src: 'song.mp4', sound: true }, at: 3 }]);
  assert.deepEqual(ids(song), [['a', 'b'], ['v'], ['s', 'song']]);
  assert.equal(song.tracks[2].clips[1].sound, true);
});

test('insert: a clip put back by its id that is there already is not put there twice', () => {
  const back = applyOps(film(), [{ op: 'insert', clip: { src: 'b.html', id: 'b', at: 5 }, track: 0 }]);
  assert.deepEqual(ids(back), ids(film()));
  /* another clip that took the id meanwhile: the one put back gets an id of its own */
  const other = applyOps(film(), [{ op: 'insert', clip: { src: 'x.wav', id: 'b' }, at: 3, track: 2 }]);
  assert.deepEqual(ids(other)[2], ['s', 'x']);
});

test('links: `link` writes data-link among the attributes a clip keeps, and takes it away; a copy gets its own or none', () => {
  const f = applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'link', value: 'v' }, { clip: 's', prop: 'link', value: 'v' }] }]);
  assert.deepEqual(f.tracks[1].clips[0].attrs, { 'data-link': 'v' });
  const kept = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: 'v', prop: 'link', value: null }] }]);
  assert.equal(kept.tracks[1].clips[0].attrs, undefined, 'no attributes left: none written');
  const pasted = applyOps(structuredClone(f), [{ op: 'insert', from: 'v', at: 12, track: 1, link: null }, { op: 'insert', from: 's', at: 12, track: 2, link: 'v-copy' }]);
  assert.deepEqual(pasted.tracks[1].clips.map((c) => c.attrs?.['data-link'] ?? null), ['v', null]);
  assert.deepEqual(pasted.tracks[2].clips.map((c) => c.attrs?.['data-link']), ['v', 'v-copy']);
  /* a split's right half takes a link of its own */
  const split = applyOps(structuredClone(f), [{ op: 'split', clip: 'v', left: { end: 5 }, right: { at: 3, start: 5, link: 'v-b' } }]);
  assert.deepEqual(split.tracks[1].clips.map((c) => [c.id, c.attrs?.['data-link']]), [['v', 'v'], ['v-b', 'v-b']]);
});

test('component properties: `props` writes data-props beside a link, takes it away, and a copy of the clip has them too', () => {
  const list = JSON.stringify([{ name: 'Title', type: 'text', at: '#title' }]);
  const f = applyOps(film(), [{ op: 'props', edits: [{ clip: 'a', prop: 'props', value: list }, { clip: 'a', prop: 'link', value: 'a' }] }]);
  assert.deepEqual(f.tracks[0].clips[0].attrs, { 'data-props': list, 'data-link': 'a' });
  const copy = applyOps(structuredClone(f), [{ op: 'insert', from: 'a', at: 20, track: 0, link: null }]);
  assert.equal(copy.tracks[0].clips.at(-1).attrs?.['data-props'], list, 'every clip of the page offers the same properties');
  const gone = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: 'a', prop: 'props', value: null }] }]);
  assert.deepEqual(gone.tracks[0].clips[0].attrs, { 'data-link': 'a' });
});

test('props: clips that moved in time are written in the order they play', () => {
  const f = applyOps(film(), [{ op: 'props', edits: [{ clip: 'a', prop: 'at', value: 8 }] }]);
  assert.deepEqual(ids(f)[0], ['b', 'a']);
});

test('fade: kept as the clip\'s own entry of its overrides, beside a page\'s element tweaks; [0, 0] or null takes it away', () => {
  const f = applyOps(film(), [{ op: 'props', edits: [
    { clip: 'v', prop: 'fade', value: [0.5, 0.25000001] },
    { clip: 'b', prop: 'overrides', value: [{ at: '#t', text: 'Hi' }] },
  ] }, { op: 'props', edits: [{ clip: 'b', prop: 'fade', value: [0, 1] }] }]);
  assert.deepEqual(f.tracks[1].clips[0].overrides, [{ fade: [0.5, 0.25] }]);
  assert.deepEqual(f.tracks[0].clips[1].overrides, [{ fade: [0, 1] }, { at: '#t', text: 'Hi' }]);
  const off = applyOps(f, [{ op: 'props', edits: [{ clip: 'v', prop: 'fade', value: [0, 0] }, { clip: 'b', prop: 'fade', value: null }] }]);
  assert.equal(off.tracks[1].clips[0].overrides, undefined);
  assert.deepEqual(off.tracks[0].clips[1].overrides, [{ at: '#t', text: 'Hi' }]);
  assert.throws(() => applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'fade', value: [-1, 0] }] }]), EditError);
});

test('fade: a split leaves the fade in on the left half and the fade out on the right; a trim shorter than both fits them in', () => {
  const faded = () => applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'fade', value: [1, 2] }] }]);
  const f = applyOps(faded(), [{ op: 'split', clip: 'v', left: { end: 5 }, right: { at: 3, start: 5 } }]);
  const [l, r] = f.tracks[1].clips;
  assert.deepEqual([l.overrides, r.overrides], [[{ fade: [1, 0] }], [{ fade: [0, 2] }]]);
  const g = applyOps(faded(), [{ op: 'split', clip: 'v', at: 3, time: [2, 5], restTime: [5, 8] }]);
  assert.deepEqual(g.tracks[1].clips.map((c) => c.overrides), [[{ fade: [1, 0] }], [{ fade: [0, 2] }]]);
  /* 6 s trimmed to 1.5 s: 1 + 2 shortened alike to 0.5 + 1 */
  const t = applyOps(faded(), [{ op: 'props', edits: [{ clip: 'v', prop: 'end', value: 3.5 }] }]);
  assert.deepEqual(t.tracks[1].clips[0].overrides, [{ fade: [0.5, 1] }]);
});

test('fitFades: a part of a file between two milliseconds is read to the millisecond, slowed down as far apart as its speed', () => {
  const clip = { src: 'a.mp4', id: 'v', time: [0.0006, 0.1004], speed: 0.1, overrides: [{ fade: [0.998, 0] }] };
  const value = { stage: { w: 320, h: 180 }, tracks: [{ clips: [clip] }] };
  assert.equal(readFilm(structuredClone(value)).problems.length, 1);
  const kept = clip.overrides;
  fitFades(value);
  assert.deepEqual(readFilm(structuredClone(value)).problems, []);
  assert.deepEqual(clip.overrides, [{ fade: [0.99, 0] }]);
  assert.deepEqual(kept, [{ fade: [0.998, 0] }], 'the list it had is left as it was');
});

test('volumeKeys: kept beside the fades in the clip\'s own entry, in order of time to the millisecond; each written apart; null takes them away', () => {
  const both = () => applyOps(film(), [{ op: 'props', edits: [
    { clip: 'v', prop: 'fade', value: [0.5, 0] },
    { clip: 'v', prop: 'volumeKeys', value: [[6, 0.25], [3.0004, 1], [6.0001, 0.5]] },
  ] }]);
  /* the later of two at one millisecond kept */
  assert.deepEqual(both().tracks[1].clips[0].overrides, [{ fade: [0.5, 0], volume: [[3, 1], [6, 0.5]] }]);
  /* a fade changed keeps the points, and the points the fade */
  const g = applyOps(both(), [{ op: 'props', edits: [{ clip: 'v', prop: 'fade', value: null }] }]);
  assert.deepEqual(g.tracks[1].clips[0].overrides, [{ volume: [[3, 1], [6, 0.5]] }]);
  const h = applyOps(both(), [{ op: 'props', edits: [{ clip: 'v', prop: 'volumeKeys', value: null }] }]);
  assert.deepEqual(h.tracks[1].clips[0].overrides, [{ fade: [0.5, 0] }]);
  const none = applyOps(g, [{ op: 'props', edits: [{ clip: 'v', prop: 'volumeKeys', value: null }] }]);
  assert.equal(none.tracks[1].clips[0].overrides, undefined);
  assert.throws(() => applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'volumeKeys', value: [[1, -1]] }] }]), EditError);
  assert.throws(() => applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'volumeKeys', value: [3, 1] }] }]), EditError);
});

test('volumeKeys: a split gives each half the points in its part of the file, and a point at the cut, so the volume there is as it was', () => {
  const keyed = () => applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'volumeKeys', value: [[3, 1], [7, 0.125]] }] }]);
  /* cut at the file's 5 s: half way from 1 to 1/8, cube roots 1 and 1/2 meet at 3/4 */
  for (const op of [
    { op: 'split', clip: 'v', left: { end: 5 }, right: { at: 3, start: 5 } },
    { op: 'split', clip: 'v', at: 3, time: [2, 5], restTime: [5, 8] },
  ]) {
    const [l, r] = applyOps(keyed(), [op]).tracks[1].clips;
    assert.deepEqual(l.overrides, [{ volume: [[3, 1], [5, 0.4219]] }]);
    assert.deepEqual(r.overrides, [{ volume: [[5, 0.4219], [7, 0.125]] }]);
  }
  /* points all on one side: the other half holds its level from the cut on */
  const early = applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'volumeKeys', value: [[2.5, 0.5]] }] }]);
  const [l, r] = applyOps(early, [{ op: 'split', clip: 'v', left: { end: 5 }, right: { at: 3, start: 5 } }]).tracks[1].clips;
  assert.deepEqual([l.overrides, r.overrides], [[{ volume: [[2.5, 0.5]] }], [{ volume: [[5, 0.5]] }]]);
  /* a trim keeps the points the part no longer plays: pulled out again, the line is as it was */
  const t = applyOps(keyed(), [{ op: 'props', edits: [{ clip: 'v', prop: 'end', value: 4 }] }]);
  assert.deepEqual(t.tracks[1].clips[0].overrides, [{ volume: [[3, 1], [7, 0.125]] }]);
});

test('volumeKeys: a point\'s curve to the next is its third, kept as written, linear none; a cut inside a curve keeps the points beyond it', () => {
  const keyed = (value) => applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'volumeKeys', value }] }]);
  assert.deepEqual(keyed([[3, 1, 'ease-in'], [5, 0.5, 'linear'], [7, 0.125, 'ease-in-out'], [7.0004, 0.25, 'ease-out']]).tracks[1].clips[0].overrides,
    [{ volume: [[3, 1, 'ease-in'], [5, 0.5], [7, 0.25, 'ease-out']] }], 'the later of two at one millisecond kept, with its curve');
  assert.throws(() => keyed([[3, 1, 'hold']]), EditError);
  assert.throws(() => keyed([[3, 1, 'ease-in', 2]]), EditError);
  assert.throws(() => keyed([[3, 1, 2]]), EditError);
  const splits = [
    { op: 'split', clip: 'v', left: { end: 5 }, right: { at: 3, start: 5 } },
    { op: 'split', clip: 'v', at: 3, time: [2, 5], restTime: [5, 8] },
  ];
  /* cut at the file's 5 s inside a curved stretch: no curve of its own fits a part of it, so each half keeps the
     point beyond the cut, and hears what it heard */
  for (const op of splits) {
    const [l, r] = applyOps(keyed([[3, 1, 'ease-in'], [7, 0.125]]), [op]).tracks[1].clips;
    assert.deepEqual(l.overrides, [{ volume: [[3, 1, 'ease-in'], [7, 0.125]] }]);
    assert.deepEqual(r.overrides, [{ volume: [[3, 1, 'ease-in'], [7, 0.125]] }]);
  }
  /* cut inside a straight stretch beside a curved one: a point at the cut, as before; the curve goes with its point */
  for (const op of splits) {
    const [l, r] = applyOps(keyed([[3, 1], [6, 0.125, 'ease-out'], [8, 1]]), [op]).tracks[1].clips;
    assert.deepEqual(l.overrides, [{ volume: [[3, 1], [5, 0.2963]] }]);
    assert.deepEqual(r.overrides, [{ volume: [[5, 0.2963], [6, 0.125, 'ease-out'], [8, 1]] }]);
  }
});

test('a page that offers its clip\'s length is told it after every edit: an insert, a trim, a split', () => {
  const props = JSON.stringify([{ name: 'Text', type: 'text', at: '.t' }, { name: 'Length', type: 'var', var: '--clip-length' }]);
  const clip = { src: 'text.html', id: 'w', time: [0, 3], attrs: { 'data-props': props }, overrides: [{ fade: [0.2, 0] }, { at: ':root', style: { '--color': 'red' } }] };
  const f = applyOps(film(), [{ op: 'insert', clip, at: 10, track: 0 }]);
  const w = (v) => v.tracks.flatMap((t) => t.clips).filter((c) => c.src === 'text.html');
  assert.deepEqual(w(f)[0].overrides, [{ fade: [0.2, 0] }, { at: ':root', style: { '--color': 'red', '--clip-length': '3s' } }]);
  const trimmed = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: w(f)[0].id, prop: 'end', value: 4.25 }] }]);
  assert.equal(w(trimmed)[0].overrides[1].style['--clip-length'], '4.25s');
  const split = applyOps(structuredClone(trimmed), [{ op: 'split', clip: w(trimmed)[0].id, left: { end: 1 }, right: { at: 11, start: 1 } }]);
  /* the right half's page runs from 1 s to 4.25 s of its own time: it goes out at 4.25 s, its end */
  assert.deepEqual(w(split).map((c) => c.overrides.at(-1).style['--clip-length']), ['1s', '4.25s']);
  /* a page that does not offer it is left as it is */
  const other = applyOps(film(), [{ op: 'insert', clip: { src: 'x.html', id: 'x', time: [0, 2] }, at: 12, track: 0 }]);
  assert.equal(other.tracks[0].clips.find((c) => c.id === 'x').overrides, undefined);
});

test('keyframes: set by name; a cut clip\'s right half and a copy move by keyframes of their own; unused ones go', () => {
  const style = 'animation: v--scale 4s linear both';
  const moving = () => applyOps(film(), [
    { op: 'props', edits: [{ clip: 'v', prop: 'style', value: style }] },
    { op: 'keyframes', set: { 'v--scale': '0% { scale: 1 } 100% { scale: 2 }', fade: 'to { opacity: 0 }' } },
  ]);
  const f = moving();
  assert.deepEqual(f.keyframes, { 'v--scale': '0% { scale: 1 } 100% { scale: 2 }', fade: 'to { opacity: 0 }' });
  /* cut 1 s in: the right half starts where the left was then */
  const cut = applyOps(moving(), [{ op: 'split', clip: 'v', left: { end: 3 }, right: { at: 1, start: 3 }, rightId: 'v2' }]);
  const right = cut.tracks[1].clips[1];
  assert.equal(right.style, 'animation: v2--scale 3s linear both');
  assert.equal(cut.keyframes['v2--scale'], '0% { scale: 1.25 } 100% { scale: 2 }');
  assert.equal(cut.keyframes['v--scale'], f.keyframes['v--scale']);
  /* a copy has its own */
  const copy = applyOps(moving(), [{ op: 'insert', from: 'v', at: 12, track: 1 }]);
  assert.equal(copy.tracks[1].clips[1].style, 'animation: v-2--scale 4s linear both');
  assert.equal(copy.keyframes['v-2--scale'], f.keyframes['v--scale']);
  /* the clip gone, its keyframes go; others stay */
  const gone = applyOps(moving(), [{ op: 'remove', clip: 'v' }]);
  assert.deepEqual(gone.keyframes, { fade: 'to { opacity: 0 }' });
  assert.throws(() => applyOps(film(), [{ op: 'keyframes', set: { 'bad name': 'x' } }]), EditError);
});

test('a page element\'s keyframes (an override\'s animation) stay while it plays them, and a copy gets its own', () => {
  const body = '0% { translate: 0px 0px } 100% { translate: 40px 0px }';
  const moving = () => applyOps(film(), [
    { op: 'props', edits: [{ clip: 'v', prop: 'overrides', value: [{ at: 'h1', style: { animation: 'v--e1a--translate 2s linear both' } }] }] },
    { op: 'keyframes', set: { 'v--e1a--translate': body } },
  ]);
  assert.equal(moving().keyframes['v--e1a--translate'], body);
  const copy = applyOps(moving(), [{ op: 'insert', from: 'v', at: 12, track: 1 }]);
  assert.equal(copy.tracks[1].clips[1].overrides[0].style.animation, 'v-2--e1a--translate 2s linear both');
  assert.equal(copy.keyframes['v-2--e1a--translate'], body);
  /* nothing plays them any more: they go */
  const still = applyOps(moving(), [{ op: 'props', edits: [{ clip: 'v', prop: 'overrides', value: null }] }]);
  assert.equal(still.keyframes['v--e1a--translate'], undefined);
});

test('motion: a clip\'s keyframes by property, written as its animations and the film\'s @keyframes', () => {
  const f = applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'motion', value: { opacity: [{ t: 0, v: 0 }, { t: 0.5, v: 1, ease: 'ease-out' }] } }] }]);
  assert.equal(f.tracks[1].clips[0].style, 'animation: v--opacity 0.5s linear both');
  assert.equal(f.keyframes['v--opacity'], '0% { opacity: 0 } 100% { opacity: 1; animation-timing-function: cubic-bezier(0, 0, 0.58, 1) }');
  const none = applyOps(f, [{ op: 'props', edits: [{ clip: 'v', prop: 'motion', value: null }] }]);
  assert.equal(none.tracks[1].clips[0].style, undefined);
  assert.deepEqual(none.keyframes, {});
});

test('caption tracks: put in at a place, known by their file, kept though they hold no clips, taken out by their file', () => {
  const zh = { src: 'captions/zh.vtt', kind: 'captions', srclang: 'zh', label: 'Captions' };
  const f = applyOps(film(), [{ op: 'captions', at: 0, captions: zh }]);
  assert.deepEqual(f.tracks[0], { clips: [], captions: zh });
  /* an edit that empties another track drops that one; the caption track stays */
  const g = applyOps(f, [{ op: 'remove', clip: 's' }]);
  assert.equal(g.tracks.length, 3);
  assert.deepEqual(g.tracks[0].captions, zh);
  assert.throws(() => applyOps(g, [{ op: 'captions', at: 1, captions: zh }]), (e) => e instanceof EditError && /already/.test(e.message));
  assert.throws(() => applyOps(g, [{ op: 'captions', at: 1, captions: { src: 'x.srt' } }]), EditError);
  const h = applyOps(g, [{ op: 'uncaptions', src: 'captions/zh.vtt' }]);
  assert.deepEqual(ids(h), [['a', 'b'], ['v']]);
});

test("a clip's name given in Studio is its data-name, kept with its other attributes; emptied, it goes", () => {
  const f = applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'link', value: 'v' }, { clip: 'v', prop: 'name', value: '开场 远景' }] }]);
  assert.deepEqual(f.tracks[1].clips[0].attrs, { 'data-link': 'v', 'data-name': '开场 远景' });
  const back = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: 'v', prop: 'name', value: null }] }]);
  assert.deepEqual(back.tracks[1].clips[0].attrs, { 'data-link': 'v' });
  assert.equal('name' in back.tracks[1].clips[0], false, 'never a field of the clip itself');
});

test("a clip's color label is its data-label, one of the timeline's colors, kept with its other attributes; none, it goes", () => {
  const f = applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'name', value: '开场' }, { clip: 'v', prop: 'label', value: 'orange' }] }]);
  assert.deepEqual(f.tracks[1].clips[0].attrs, { 'data-name': '开场', 'data-label': 'orange' });
  const recolored = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: 'v', prop: 'label', value: 'teal' }] }]);
  assert.equal(recolored.tracks[1].clips[0].attrs['data-label'], 'teal');
  const back = applyOps(structuredClone(f), [{ op: 'props', edits: [{ clip: 'v', prop: 'label', value: null }] }]);
  assert.deepEqual(back.tracks[1].clips[0].attrs, { 'data-name': '开场' });
  for (const value of ['Orange', 'magenta', '', 3, true]) {
    assert.throws(() => applyOps(film(), [{ op: 'props', edits: [{ clip: 'v', prop: 'label', value }] }]), EditError, String(value));
  }
});

test('stage: a wall of screens, lying or standing, up to 16384 a side and an 8192 square\'s pixels (#723)', () => {
  assert.deepEqual(applyOps(film(), [{ op: 'stage', w: 10800, h: 1080 }]).stage, { w: 10800, h: 1080 });
  assert.deepEqual(applyOps(film(), [{ op: 'stage', w: 1080, h: 10800 }]).stage, { w: 1080, h: 10800 });
  assert.deepEqual(applyOps(film(), [{ op: 'stage', w: 8192, h: 8192 }]).stage, { w: 8192, h: 8192 });
  assert.throws(() => applyOps(film(), [{ op: 'stage', w: 16386, h: 1080 }]), EditError);
  assert.throws(() => applyOps(film(), [{ op: 'stage', w: 16384, h: 8192 }]), EditError);
  assert.throws(() => applyOps(film(), [{ op: 'stage', w: 1920.5, h: 1080 }]), EditError);
});
