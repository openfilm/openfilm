import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HandThing, LibraryItem } from 'openfilm/studio';
import { filmHtml, LOOP_ATTR, readFilmFile } from '../../lib/film-doc.mjs';
import { readVtt, writeVtt } from '../../lib/captions.mjs';
import { withIds } from './caption-edits.ts';
import { captionsIn, fileKindOf, handKindOf, layIn, lengthOfHand, putCrossing, putFilter, putLaid, putMusic, putPicture, putSound, putText, songClips, STILL_MS, takeOut, usesOf, whereOf, WORDS_MS } from './film-hand.ts';
import { crossJoint, jointAt, jointsOf } from './film-joint.ts';
import { filmAfter, filmNow, type FilmNow } from './film-now.ts';
import type { ClipSpan } from './film-shape.ts';
import type { Clip, Film, Op, Track } from './records.ts';

/* A film as its picture has it: every clip's place from its own time, every file as long as `native` says. */
const NATIVE: Record<string, number> = {};
const native = (src: string) => NATIVE[src] ?? (/\.(?:mp4|mov)$/.test(src) ? 60 : /\.(?:mp3|m4a)$/.test(src) ? 30 : /\.html$/.test(src) ? 4 : null);
const lengthOf = (c: Clip) => ((c.time?.[1] ?? native(c.src) ?? 0) - (c.time?.[0] ?? 0)) / (c.speed ?? 1);
const seen = (value: Film, vttOf: FilmNow['vttOf']): FilmNow => filmNow({
  film: value, vttOf,
  spans: value.tracks.flatMap((t) => t.clips.map((c): ClipSpan => ({ id: c.id, src: c.src, at: c.at ?? 0, end: (c.at ?? 0) + lengthOf(c), native: native(c.src) }))),
});
function film(tracks: (Partial<Track> & { clips: Clip[] })[], vtt?: string): FilmNow {
  const cues = vtt ? withIds(readVtt(vtt)) : null;
  return seen({ stage: { w: 1920, h: 1080 }, tracks } as Film, () => cues);
}
const shot = (id: string, at: number, secs: number, from = 2, more: Partial<Clip> = {}): Clip => ({ id, src: `assets/${id}.mp4`, ...(at ? { at } : {}), time: [from, from + secs], ...more });
const after = (now: FilmNow, edit: { ops: Op[] } | { error: string }): FilmNow => {
  assert.ok('ops' in edit, `an edit, not ${JSON.stringify(edit)}`);
  const next = filmAfter(now, edit.ops);
  assert.ok(next, 'the film takes it');
  /* film.html written with it says the same, and its picture then knows how long each file is */
  const tracks = next.film.tracks.filter((t) => t.clips.length || t.captions);
  const read = readFilmFile(filmHtml({ ...next.film, tracks } as never));
  assert.deepEqual((read.value as Film).tracks.map((t) => t.clips.map((c) => c.id)), tracks.map((t) => t.clips.map((c) => c.id)));
  return seen({ ...next.film, tracks }, next.vttOf);
};
const rows = (now: FilmNow) => now.film.tracks.filter((t) => t.clips.length).map((t) => t.clips.map((c) => `${c.id}@${Math.round((c.at ?? 0) * 1000) / 1000}+${Math.round(lengthOf(c) * 1000) / 1000}`).join(' '));
const item = (of: Partial<LibraryItem>): LibraryItem => ({ id: 'x', cat: 'effect', group: 'g', name: { en: 'X' }, kind: 'page', ...of });
const FILTER = { src: 'saved/openfilm/community-v1-filter-dusk-v1-aa/layer.html', style: 'backdrop-filter: sepia(1)' };
const SNOW = { src: 'saved/openfilm/community-v1-effect-snow-v1-aa/snow.html' };
const HEART = { src: 'saved/openfilm/community-v1-sticker-heart-v1-aa/heart.html', box: { x: 10, y: 10, w: 50, h: 50 } };
const WORDS = { src: 'saved/openfilm/text-text/text.html', overrides: [{ at: 'span.t', text: 'Hello' }] };
const FLASH = { src: 'saved/openfilm/community-v1-transition-flash-v1-aa/flash.html' };
const SONG = 'assets/community-music-morning-1a.mp3';

const three = (over: Track[] = [], under: Track[] = []) => film([...over, { clips: [shot('a', 0, 4), shot('b', 4, 5), shot('c', 9, 3)] }, ...under]);

test('what a thing of the Library is to a film', () => {
  assert.equal(handKindOf(item({ kind: 'look', cat: 'filter' })), 'filter');
  assert.equal(handKindOf(item({ kind: 'fade', cat: 'transition' })), 'transition');
  assert.equal(handKindOf(item({ kind: 'motion', cat: 'transition', place: 'cut' })), 'transition');
  assert.equal(handKindOf(item({ kind: 'motion', cat: 'transition' })), null);
  assert.equal(handKindOf(item({ kind: 'page', cat: 'transition', place: 'cut' })), 'transition');
  assert.equal(handKindOf(item({ kind: 'page', cat: 'effect' })), 'effect');
  assert.equal(handKindOf(item({ kind: 'textstyle', cat: 'text' })), 'text');
  assert.equal(handKindOf(item({ kind: 'textstyle', cat: 'text', tags: ['subtitle'] })), 'captions');
  assert.equal(handKindOf(item({ kind: 'sound', cat: 'music' })), 'music');
  assert.equal(handKindOf(item({ kind: 'sound', cat: 'sound' })), 'sound');
});

test('how long a thing in hand is by itself', () => {
  const file = (of: Partial<Extract<HandThing, { of: 'file' }>>): HandThing => ({ of: 'file', path: 'saved/a', name: 'a', kind: 'video', saved: true, ...of });
  const of = (what: Partial<LibraryItem>): HandThing => ({ of: 'item', name: 'x', item: item(what) });
  assert.equal(lengthOfHand(file({ durationMs: 8000 })), 8000);
  assert.equal(lengthOfHand(file({ durationMs: 8000, range: { inMs: 1000, outMs: 3500 } })), 2500, 'the part taken of it');
  assert.equal(lengthOfHand(file({ kind: 'image' })), STILL_MS);
  assert.equal(lengthOfHand(file({})), undefined, 'not known yet');
  assert.equal(lengthOfHand(of({ kind: 'motion', cat: 'transition', place: 'cut', motion: { in: { name: 'push', body: '', secs: 0.4, ease: 'ease' } } })), 400, 'as long as the shot takes to come in');
  assert.equal(lengthOfHand(of({ kind: 'textstyle', cat: 'text', durationMs: 900 })), WORDS_MS);
  assert.equal(lengthOfHand(of({ kind: 'page', cat: 'effect', durationMs: 900 })), 900);
});

test('a thing goes in by its kind, the moves it plays with it; what has no place does not', () => {
  const now = three();
  const span = { from: 4000, to: 9000 };
  const laid = layIn(now, { kind: 'effect', clip: SNOW, keyframes: { fall: 'from { opacity: 0 } to { opacity: 1 }' } }, { on: 'shot', n: 2, ...span });
  assert.ok('ops' in laid);
  assert.deepEqual(laid.ops.map((op) => op.op), ['keyframes', 'insert'], 'its moves first');
  assert.deepEqual(rows(after(now, laid)), ['snow@4+5', 'a@0+4 b@4+5 c@9+3']);
  assert.deepEqual(rows(after(now, layIn(now, { kind: 'music', sound: { src: SONG, ms: 12_000 } }, { on: 'film', from: 0, to: 12_000 }))), ['a@0+4 b@4+5 c@9+3', 'community-music-morning-1a@0+12']);
  assert.deepEqual(layIn(now, { kind: 'effect' }, { on: 'shot', n: 2, ...span }), { error: 'none' }, 'nothing of it is there');
  assert.deepEqual(layIn(now, { kind: 'captions', look: {} }, { on: 'captions', from: 0, to: 12_000 } as never), { error: 'none' }, 'a look of captions is no edit of the film');
  assert.deepEqual(layIn(now, { kind: 'transition', crossing: { kind: 'dissolve', ms: 500 } }, { on: 'none', why: 'short' }), { error: 'short' });
});

test('every caption takes on a look, those that had one of their own too; how large they are stays', () => {
  const CAPTIONS = 'WEBVTT\n\nSTYLE\n::cue { --size: 60px; --color: #fff }\n::cue(#b) { --color: #f00 }\n\na\n00:00:01.000 --> 00:00:02.000\nOne\n\nb\n00:00:03.000 --> 00:00:04.000\nTwo\n';
  const now = film([{ clips: [], captions: { src: 'captions/en.vtt', kind: 'captions', srclang: 'en', label: 'English' } }, { clips: [shot('a', 0, 4)] }], CAPTIONS);
  const [one] = captionsIn(now, { '--color': '#ffe04d' });
  assert.equal(one!.src, 'captions/en.vtt');
  const written = writeVtt(one!.next);
  assert.match(written, /::cue \{[^}]*--size: 60px/);
  assert.match(written, /::cue \{[^}]*--color: #ffe04d/);
  assert.doesNotMatch(written, /#f00/);
  assert.deepEqual(captionsIn(three(), { '--color': '#ffe04d' }), [], 'a film without captions has none to change');
});

test('shots: the lowest pictures, two tracks taking turns, a ground under changing pictures; nothing laid over them', () => {
  assert.deepEqual(three([{ clips: [{ id: 's', ...HEART, time: [0, 3] }] }]).shots.map((s) => s.id), ['a', 'b', 'c']);
  const turns = film([{ clips: [shot('b', 3.5, 5)] }, { clips: [shot('a', 0, 4), shot('c', 8, 3)] }]);
  assert.deepEqual(turns.shots.map((s) => s.id), ['a', 'b', 'c']);
  const talk = film([{ clips: [shot('roll', 6, 3)] }, { clips: [shot('talk', 0, 30)] }]);
  assert.deepEqual(talk.shots.map((s) => s.id), ['talk'], 'a picture over a talk is no shot of its own');
  const ground = film([
    { clips: [{ id: 'p', src: 'pages/p.html', time: [0, 5] }, { id: 'q', src: 'pages/q.html', at: 5, time: [0, 5] }] },
    { clips: [{ id: 'bg', src: 'pages/bg.html', time: [0, 10] }] },
  ]);
  assert.deepEqual(ground.shots.map((s) => s.id), ['p', 'q']);
});

test('a filter goes over the whole film, above its pictures and under its words, in place of the one there', () => {
  const now = three([{ clips: [{ id: 'title', ...WORDS, time: [0, 3] } as Clip] }]);
  assert.deepEqual(whereOf(now, { kind: 'filter' }, 5000), { on: 'film', from: 0, to: 12_000 });
  const once = after(now, putFilter(now, FILTER));
  assert.deepEqual(rows(once), ['title@0+3', 'layer@0+12', 'a@0+4 b@4+5 c@9+3']);
  const again = after(once, putFilter(once, { ...FILTER, src: FILTER.src.replace('dusk', 'noon') }));
  assert.deepEqual(rows(again), ['title@0+3', 'layer@0+12', 'a@0+4 b@4+5 c@9+3']);
  assert.match(again.film.tracks.find((t) => t.clips[0]?.src.includes('layer'))!.clips[0]!.src, /noon/);
  const locked = film([{ locked: true, clips: [{ id: 'f', ...FILTER, time: [0, 4] } as Clip] }, { clips: [shot('a', 0, 4)] }]);
  assert.deepEqual(whereOf(locked, { kind: 'filter' }, 0), { on: 'none', why: 'locked' });
});

test('an effect covers the shot seen, going round, in place of the one on it; a sticker joins what is there', () => {
  const now = three();
  const where = whereOf(now, { kind: 'effect', ms: 4000 }, 5200);
  assert.deepEqual(where, { on: 'shot', n: 2, from: 4000, to: 9000 });
  const once = after(now, putLaid(now, 'effect', SNOW, { from: 4000, to: 9000 }));
  assert.deepEqual(rows(once), ['snow@4+5', 'a@0+4 b@4+5 c@9+3']);
  assert.equal(once.film.tracks[0]!.clips[0]!.attrs?.[LOOP_ATTR], '');
  const other = after(once, putLaid(once, 'effect', { src: SNOW.src.replaceAll('snow', 'rain') }, { from: 4000, to: 9000 }));
  assert.deepEqual(rows(other), ['rain@4+5', 'a@0+4 b@4+5 c@9+3']);
  const next = after(other, putLaid(other, 'effect', SNOW, { from: 9000, to: 12_000 }));
  assert.deepEqual(rows(next), ['rain@4+5 snow@9+3', 'a@0+4 b@4+5 c@9+3'], 'on another shot, beside it');
  const stuck = after(next, putLaid(next, 'sticker', HEART, { from: 4000, to: 9000 }));
  const two = after(stuck, putLaid(stuck, 'sticker', HEART, { from: 4000, to: 9000 }));
  assert.equal(rows(two).length, 4, 'two stickers on one shot, a track each');
  assert.deepEqual(rows(two).slice(-2), ['rain@4+5 snow@9+3', 'a@0+4 b@4+5 c@9+3']);
});

test('a file is what its place or its name says; a sticker of one\'s own is a sticker, and a picture does not go round', () => {
  assert.equal(fileKindOf({ path: 'assets/a.mp4', kind: 'video' }), 'picture');
  assert.equal(fileKindOf({ path: 'saved/x/a.mp3', kind: 'audio', role: 'sfx' }), 'sound');
  assert.equal(fileKindOf({ path: 'saved/x/a.mp3', kind: 'audio', role: 'music' }), 'music');
  assert.equal(fileKindOf({ path: 'saved/OpenFilm Packs/mine/cat.png', kind: 'image', role: 'sticker' }), 'sticker');
  assert.equal(fileKindOf({ path: 'saved/OpenFilm Packs/words/Morning', kind: 'mg', role: 'text' }), 'text', 'a title one kept is laid over the picture');
  assert.equal(fileKindOf({ path: 'assets/voice/a.mp3', kind: 'audio', role: 'text' }), 'recording', 'what is heard goes by its place');
  const now = three();
  const next = after(now, putLaid(now, 'sticker', { src: 'assets/cat.png', box: { x: 10, y: 10, w: 40, h: 40 } }, { from: 0, to: 4000 }));
  const cat = next.film.tracks.flatMap((t) => t.clips).find((c) => c.src === 'assets/cat.png');
  assert.ok(cat && !(LOOP_ATTR in (cat.attrs ?? {})));
});

test('on a long shot a thing goes from where the film stands, for its own length', () => {
  const now = film([{ clips: [shot('talk', 0, 40)] }]);
  assert.deepEqual(whereOf(now, { kind: 'effect', ms: 4000 }, 12_000), { on: 'time', from: 12_000, to: 16_000 });
  assert.deepEqual(whereOf(now, { kind: 'effect', ms: 4000 }, 39_800), { on: 'time', from: 36_000, to: 40_000 }, 'hardly any film left: its last seconds');
});

test('words and sounds never make a film longer; somebody speaking is heard to the end', () => {
  const now = three();
  assert.deepEqual(whereOf(now, { kind: 'text' }, 11_900), { on: 'time', from: 9000, to: 12_000 });
  const said = after(now, putText(now, WORDS, { from: 9000, to: 12_000 }));
  assert.equal(said.lengthMs, 12_000);
  assert.deepEqual(whereOf(now, { kind: 'sound', ms: 5000 }, 10_000), { on: 'time', from: 10_000, to: 12_000 });
  const rung = after(now, putSound(now, { src: 'assets/community-sound-bell-1a.mp3', ms: 5000 }, { from: 10_000, to: 12_000 }));
  assert.equal(rung.lengthMs, 12_000);
  assert.deepEqual(whereOf(now, { kind: 'recording', ms: 30_000 }, 10_000), { on: 'time', from: 10_000, to: 40_000 });
});

test('music lies under the whole film, again and again, in place of its music and as loud', () => {
  assert.deepEqual(songClips({ src: SONG, ms: 5000 }, 12_000).map(({ at, clip }) => [at, clip.time]), [[0, [0, 5]], [5000, [0, 5]], [10_000, [0, 2]]]);
  const now = three([], [{ clips: [{ id: 'vo', src: 'assets/audio/vo/one.m4a', at: 1, time: [0, 6] }] }]);
  NATIVE[SONG] = 5;
  const once = after(now, putMusic(now, { src: SONG, ms: 5000 }));
  const song = once.film.tracks.at(-1)!.clips;
  assert.deepEqual(song.map((c) => c.volume), [0.3, 0.3, 0.3], 'under a voice');
  assert.deepEqual((song.at(-1)!.overrides?.[0] as { fade: number[] }).fade, [0, 0.667]);
  assert.equal(once.lengthMs, 12_000);
  const louder = after(once, { ops: song.map((c) => ({ op: 'props' as const, edits: [{ clip: c.id, prop: 'volume', value: 0.5 }] })) });
  const other = 'assets/community-music-evening-2b.mp3';
  NATIVE[other] = 60;
  const again = after(louder, putMusic(louder, { src: other, ms: 60_000 }));
  assert.deepEqual(again.film.tracks.at(-1)!.clips.map((c) => [c.src, c.volume, c.time]), [[other, 0.5, [0, 12]]]);
  assert.equal(again.film.tracks.filter((t) => t.clips.length).length, 3);
  delete NATIVE[SONG]; delete NATIVE[other];
});

test('a picture goes in after the shot seen; what follows moves along, the filter and the music grow with the film', () => {
  NATIVE[SONG] = 5;
  const vtt = 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:03.000\none\n\n2\n00:00:05.000 --> 00:00:07.000\ntwo\n';
  const base = film([
    { clips: [], captions: { src: 'captions/zh.vtt', kind: 'captions' } },
    { clips: [{ id: 'title', ...WORDS, at: 10, time: [0, 2] } as Clip] },
    { clips: [shot('a', 0, 4), shot('b', 4, 5), shot('c', 9, 3)] },
  ], vtt);
  const dressed = after(base, putFilter(base, FILTER));
  const now = after(dressed, putMusic(dressed, { src: SONG, ms: 5000 }));
  const where = whereOf(now, { kind: 'picture', ms: 4000 }, 1500);
  assert.deepEqual(where, { on: 'after', n: 1, from: 4000, to: 8000 });
  const next = after(now, putPicture(now, { src: 'assets/new.jpg', time: [0, 4] }, where));
  assert.equal(next.lengthMs, 16_000);
  assert.deepEqual(next.shots.map((s) => [s.id, s.startMs]), [['a', 0], ['new', 4000], ['b', 8000], ['c', 13_000]]);
  const at = (id: string) => next.model.flatMap((t) => t.clips).find((c) => c.id === id)!;
  assert.equal(at('title').startMs, 14_000);
  assert.deepEqual([at('layer').startMs, at('layer').endMs], [0, 16_000]);
  assert.deepEqual(next.film.tracks.at(-1)!.clips.map((c) => [c.at ?? 0, c.time![1]]), [[0, 5], [5, 5], [10, 5], [15, 1]]);
  /* and keeps how its sound is changed */
  const audio = { eq: [3, 0, 0], place: 'hall' };
  const changed = after(now, { ops: now.film.tracks.at(-1)!.clips.map((c) => ({ op: 'props' as const, edits: [{ clip: c.id, prop: 'audio', value: audio }] })) });
  const longer = after(changed, putPicture(changed, { src: 'assets/new.jpg', time: [0, 4] }, where)).film.tracks.at(-1)!.clips;
  assert.deepEqual(longer.map((c) => (c.overrides?.[0] as { audio?: unknown } | undefined)?.audio), [audio, audio, audio, audio]);
  assert.deepEqual((longer.at(-1)!.overrides?.[0] as { fade: number[] }).fade, [0, 0.333]);
  assert.deepEqual(next.vttOf('captions/zh.vtt')!.cues.map((c) => [c.start, c.end]), [[1, 3], [9, 11]]);
  delete NATIVE[SONG];
});

test('a picture lies over the shot, silent, while somebody goes on speaking across its end, and over a long shot', () => {
  const now = three([], [{ clips: [{ id: 'vo', src: 'assets/audio/vo/one.m4a', at: 1, time: [0, 9] }] }]);
  const where = whereOf(now, { kind: 'picture', ms: 8000 }, 5000);
  assert.deepEqual(where, { on: 'over', n: 2, from: 5000, to: 9000 });
  const next = after(now, putPicture(now, { src: 'assets/new.mp4' }, where));
  assert.deepEqual(rows(next)[0], 'new@5+4');
  assert.equal(next.film.tracks[0]!.clips[0]!.volume, 0);
  assert.equal(next.lengthMs, 12_000);
  assert.deepEqual(whereOf(now, { kind: 'picture', ms: 2000 }, 8500), { on: 'over', n: 3, from: 9000, to: 11_000 }, 'hardly any of the shot left: over the next');
  const talk = film([{ clips: [shot('talk', 0, 40)] }]);
  assert.deepEqual(whereOf(talk, { kind: 'picture', ms: 3000 }, 12_000), { on: 'over', n: 1, from: 12_000, to: 15_000 });
  assert.deepEqual(whereOf(talk, { kind: 'picture', ms: 3000 }, 39_500), { on: 'after', n: 1, from: 40_000, to: 43_000 });
});

const LAP = { kind: 'move' as const, in: { name: 'motion-cut-in-push', body: 'from { translate: 100% }', secs: 0.8, ease: 'ease' }, out: { name: 'motion-cut-out-push', body: 'to { translate: -100% }', secs: 0.8, ease: 'ease' } };
const kindAt = (now: FilmNow, n: number) => jointsOf(now).find((j) => j.n === n)?.tr?.kind ?? null;
/** What every shot shows at a moment, by its file's own second: nothing of it may move but the outgoing shot's end. */
const startsOf = (now: FilmNow) => now.model.flatMap((t) => t.clips).filter((c) => !now.clip(c.id)!.src.includes('saved/')).map((c) => [now.clip(c.id)!.src, Math.round(c.startMs - c.inMs / c.speed)] as const);

test('a transition leaves the film as long as it is: the outgoing shot runs on, nothing after it moves', () => {
  const now = three();
  const joint = jointAt(jointsOf(now), 3000)!;
  assert.equal(joint.n, 1);
  for (const what of [{ kind: 'dissolve' as const, ms: 500 }, LAP, { kind: 'dip-black' as const, ms: 500 }, { kind: 'dip-white' as const, ms: 500 }]) {
    const next = after(now, crossJoint(now, joint, what));
    assert.equal(next.lengthMs, 12_000, what.kind);
    assert.equal(kindAt(next, 1), what.kind);
    assert.deepEqual(next.shots.map((s) => s.n), [1, 2, 3]);
    const was = new Map(startsOf(now));
    for (const [src, at] of startsOf(next)) if (was.has(src)) assert.equal(at, was.get(src), `${what.kind}: ${src} shows what it showed when it did`);
    /* and taken off again, the film is what it was */
    const back = after(next, takeOut(next, { ids: [], kind: 'transition', n: 1 }));
    assert.deepEqual(rows(back), rows(now), what.kind);
    assert.equal(kindAt(back, 1), null);
  }
});

test('one transition takes the place of another, whatever each is', () => {
  const kinds = [{ kind: 'dissolve' as const, ms: 500 }, LAP, { kind: 'dip-white' as const, ms: 600 }, { kind: 'page' as const, clip: FLASH, ms: 800 }, { kind: 'dip-black' as const, ms: 400 }];
  for (const first of kinds) for (const then of kinds) {
    const now = three();
    const one = after(now, putCrossing(now, 2, first));
    const two = after(one, putCrossing(one, 2, then));
    const said = `${first.kind} then ${then.kind}`;
    assert.equal(two.lengthMs, 12_000, said);
    assert.equal(kindAt(two, 2), then.kind === 'page' ? null : then.kind, said);
    assert.equal(jointsOf(two).find((j) => j.n === 2)!.pages.length, then.kind === 'page' ? 1 : 0, said);
    const back = after(two, takeOut(two, usesOf(two).find((u) => u.kind === 'transition')!));
    assert.deepEqual(rows(back), rows(now), said);
  }
});

test('shots on two tracks taking turns: a transition between them, changed and taken off', () => {
  const now = film([{ clips: [shot('b', 3.5, 5, 2, { overrides: [{ fade: [0.5, 0] }] })] }, { clips: [shot('a', 0, 4), shot('c', 8.5, 3)] }]);
  assert.equal(kindAt(now, 1), 'dissolve');
  const moved = after(now, putCrossing(now, 1, LAP));
  assert.equal(kindAt(moved, 1), 'move');
  assert.equal(moved.lengthMs, now.lengthMs);
  const plain = after(moved, takeOut(moved, { ids: [], kind: 'transition', n: 1 }));
  assert.equal(kindAt(plain, 1), null);
  assert.equal(plain.model.flatMap((t) => t.clips).find((c) => c.id === 'a')!.endMs, 3500);
  /* the outgoing shot over the incoming one: it is put under it */
  const under = after(now, putCrossing(now, 2, { kind: 'dissolve', ms: 500 }));
  assert.equal(kindAt(under, 2), 'dissolve');
  assert.equal(under.lengthMs, now.lengthMs);
});

test('an outgoing shot with nothing more to show: the incoming one begins earlier and goes on for longer, else the film closes up', () => {
  const short = film([{ clips: [shot('a', 0, 4, 56), shot('b', 4, 5), shot('c', 9, 3)] }]);
  const next = after(short, putCrossing(short, 1, { kind: 'dissolve', ms: 500 }));
  assert.equal(kindAt(next, 1), 'dissolve');
  assert.equal(next.lengthMs, 12_000);
  assert.equal(next.shots[2]!.startMs, 9000);
  const both = film([{ clips: [shot('a', 0, 4, 56), shot('b', 4, 5, 55), shot('c', 9, 3)] }]);
  const closed = after(both, putCrossing(both, 1, { kind: 'dissolve', ms: 500 }));
  assert.equal(kindAt(closed, 1), 'dissolve');
  assert.equal(closed.lengthMs, 11_500);
});

test('stills and pages hold under a transition; shots too short for one say so', () => {
  const now = film([{ clips: [{ id: 'a', src: 'a.jpg', time: [0, 3] }, { id: 'b', src: 'b.html', at: 3, time: [0, 4] }] }]);
  const next = after(now, putCrossing(now, 1, { kind: 'dissolve', ms: 500 }));
  assert.equal(kindAt(next, 1), 'dissolve');
  assert.equal(next.lengthMs, 7000);
  const tiny = film([{ clips: [shot('a', 0, 4), shot('b', 4, 0.1)] }]);
  assert.deepEqual(putCrossing(tiny, 1, { kind: 'dissolve', ms: 500 }), { error: 'short' });
});

test('a picture put in where two shots cross: the transition goes, the shots stand apart', () => {
  const now = three();
  const crossed = after(now, putCrossing(now, 1, { kind: 'dissolve', ms: 500 }));
  const where = whereOf(crossed, { kind: 'picture', ms: 2000 }, 1000);
  const next = after(crossed, putPicture(crossed, { src: 'assets/new.jpg', time: [0, 2] }, where));
  assert.deepEqual(next.shots.map((s) => [s.id, s.startMs, s.endMs]), [['a', 0, 4000], ['new', 4000, 6000], ['b', 6000, 11_000], ['c', 11_000, 14_000]]);
});

test('what a film uses is found and taken out again', () => {
  NATIVE[SONG] = 5;
  let now = three();
  now = after(now, putFilter(now, FILTER));
  now = after(now, putLaid(now, 'effect', SNOW, { from: 4000, to: 9000 }));
  now = after(now, putLaid(now, 'sticker', HEART, { from: 9000, to: 12_000 }));
  now = after(now, putText(now, WORDS, { from: 1000, to: 4000 }));
  now = after(now, putMusic(now, { src: SONG, ms: 5000 }));
  now = after(now, putCrossing(now, 1, { kind: 'dissolve', ms: 500 }));
  const uses = usesOf(now);
  assert.deepEqual(uses.map((u) => [u.kind, u.whole ?? false, u.n ?? null, u.ids.length]), [
    ['music', true, null, 3], ['filter', true, null, 1], ['transition', false, 1, 0], ['effect', false, 2, 1], ['sticker', false, 3, 1], ['text', false, 1, 1],
  ]);
  assert.equal(uses.at(-1)!.words, 'Hello');
  for (const use of uses) now = after(now, takeOut(now, use));
  assert.deepEqual(rows(now), rows(three()));
  delete NATIVE[SONG];
});

test('two shots that each move in their turn: the transition that is, found by both and taken out again', () => {
  const now = three();
  const blur = item({ id: 'cut-blur', cat: 'transition', kind: 'motion', place: 'cut' });
  const turn = { kind: 'turn' as const, in: { name: 'motion-in-blur', body: 'from { opacity: 0 }', secs: 0.3, ease: 'ease-out' }, out: { name: 'motion-out-blur', body: 'to { opacity: 0 }', secs: 0.5, ease: 'ease-in' } };
  const next = after(now, putCrossing(now, 1, turn));
  const turnOf = (out: string | undefined, into: string | undefined) => (out === 'motion-out-blur' && into === 'motion-in-blur' ? blur : null);
  const uses = usesOf(next, () => null, turnOf);
  assert.deepEqual(uses, [{ key: 'joint:a', kind: 'transition', ids: [], n: 1, from: 3500, to: 4300, item: blur }]);
  const back = after(next, takeOut(next, uses[0]!, (name) => name.endsWith('-blur')));
  assert.deepEqual(back.film.tracks[0]!.clips.map((c) => c.style), [undefined, undefined, undefined]);
  /* a shot's own way in, with nothing before it going out: no transition of the Library's */
  assert.deepEqual(usesOf(film([{ clips: [shot('a', 0, 4), shot('b', 4, 5, 2, { style: 'animation: motion-in-blur 0.3s ease-out backwards' })] }]), () => null, turnOf), []);
});

test('an empty film begins with what can stand alone', () => {
  const now = film([]);
  assert.deepEqual(whereOf(now, { kind: 'picture', ms: 5000 }, 0), { on: 'start', from: 0, to: 5000 });
  assert.deepEqual(whereOf(now, { kind: 'filter' }, 0), { on: 'none', why: 'empty' });
  const begun = after(now, putPicture(now, { src: 'assets/a.jpg', time: [0, 4] }, { on: 'start', from: 0, to: 4000 }));
  assert.equal(begun.lengthMs, 4000);
});

test('the first picture seen in a film gives it its shape, in the edit that puts it in', () => {
  const now = film([]);
  const edit = layIn(now, { kind: 'picture', clip: { src: 'assets/phone.jpg', time: [0, 4] }, canvas: { w: 1080, h: 1920 } }, { on: 'start', from: 0, to: 4000 });
  assert.ok('ops' in edit);
  assert.deepEqual(edit.ops.map((op) => op.op), ['stage', 'insert']);
  assert.deepEqual(after(now, edit).film.stage, { w: 1080, h: 1920 });
});

test('a film is as long as what is in it, told of by its picture yet or not', () => {
  const stage = { w: 1920, h: 1080 };
  const still = (id: string, at: number, more: Partial<Clip> = {}): Clip => ({ id, src: `assets/${id}.jpg`, ...(at ? { at } : {}), time: [0, 4], ...more }) as Clip;
  const span = (id: string, at: number, end: number): ClipSpan => ({ id, src: `assets/${id}.jpg`, at, end, native: null });
  const first = filmNow({ film: { stage, tracks: [{ clips: [still('a', 0)] }] } as Film, spans: [] });
  assert.equal(first.lengthMs, 4000);
  assert.deepEqual(whereOf(first, { kind: 'picture', ms: 4000 }, 1), { on: 'after', n: 1, from: 4000, to: 8000 }, 'the next goes after it, not at the start again');
  assert.equal(filmNow({ film: first.film, spans: [span('a', 0, 4), span('gone', 4, 9)] }).lengthMs, 4000, 'one taken out counts no more');
  assert.equal(filmNow({ film: { stage, tracks: [{ clips: [still('a', 0), still('off', 4, { disabled: true })] }, { hidden: true, clips: [still('under', 8)] }] } as Film, spans: [span('a', 0, 4)] }).lengthMs, 4000, 'nor one that is not played');
});
