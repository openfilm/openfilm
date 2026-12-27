import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { HandThing, LibraryItem } from 'openfilm/studio';
import { filmHtml } from '../../lib/film-doc.mjs';
import { readVtt } from '../../lib/captions.mjs';
import { withIds, type Vtt } from './caption-edits.ts';
import { kindOfHand, type Brought } from './film-hand.ts';
import { filmAfter, filmNow, type FilmNow } from './film-now.ts';
import { WHITE_SRC } from './timeline-edit.ts';
import type { ClipSpan } from './film-shape.ts';
import { ofTrial, Trying, type FileFacts, type TryingHost } from './film-trying.ts';
import type { Clip, Film, Op, Track } from './records.ts';

const lengthOf = (c: Clip) => ((c.time?.[1] ?? 30) - (c.time?.[0] ?? 0)) / (c.speed ?? 1);
const seen = (film: Film, cues: Vtt | null): FilmNow => filmNow({
  film, vttOf: () => cues,
  spans: film.tracks.flatMap((t) => t.clips.map((c): ClipSpan => ({ id: c.id, src: c.src, at: c.at ?? 0, end: (c.at ?? 0) + lengthOf(c), native: 60 }))),
});
const shot = (id: string, at: number, secs: number): Clip => ({ id, src: `assets/${id}.mp4`, ...(at ? { at } : {}), time: [2, 2 + secs], volume: 1 }) as Clip;
const item = (of: Partial<LibraryItem>): HandThing => ({ of: 'item', name: of.id ?? 'x', item: { id: 'x', cat: 'effect', group: 'g', name: { en: 'X' }, kind: 'page', ...of } });

const SNOW = item({ id: 'snow', durationMs: 4000 });
const RAIN = item({ id: 'rain', durationMs: 4000 });
const DUSK = item({ id: 'dusk', cat: 'filter', kind: 'look' });
const FADE = item({ id: 'fade', cat: 'transition', kind: 'fade', fade: 'dip-white' });
const SONG = item({ id: 'song', cat: 'music', kind: 'sound', durationMs: 20_000 });
const HIT = item({ id: 'hit', cat: 'sound', kind: 'sound', durationMs: 500 });
const LOOK = item({ id: 'look', cat: 'text', kind: 'textstyle', tags: ['subtitle'], vars: { '--fill': '#ff0' } });
const TOUR = item({ id: 'tour', cat: 'template', kind: 'group', durationMs: 8000 });
const CLIP: HandThing = { of: 'file', path: 'saved/sea.mp4', name: 'sea', kind: 'video', saved: true, durationMs: 3000, w: 1920, h: 1080 };

function broughtOf(thing: HandThing, trial: boolean): Brought {
  const kind = kindOfHand(thing)!;
  const at = trial ? '__tried/' : 'saved/openfilm/';
  const id = thing.of === 'item' ? thing.item.id : 'sea';
  switch (kind) {
    case 'music': case 'sound': return { kind, sound: { src: `assets/community-${kind}-${id}.mp3`, ms: thing.of === 'item' ? thing.item.durationMs ?? 0 : 0 } };
    case 'transition': return { kind, crossing: { kind: 'dip-white', ms: 500 }, ...(trial ? { white: '__tried/see/layer.html' } : {}) };
    case 'captions': return { kind, look: { '--fill': '#ff0' } };
    case 'filter': return { kind, clip: { src: `${at}filters-${id}/layer.html`, style: 'backdrop-filter: sepia(1)' } };
    case 'recording': return { kind, sound: { src: 'assets/talk.m4a', ms: (thing.of === 'file' && thing.durationMs) || 0 } };
    case 'picture': return { kind, clip: { src: 'assets/sea.mp4', time: [0, ((thing.of === 'file' && thing.durationMs) || 0) / 1000] } };
    case 'template': return { kind, ...(trial ? {} : { clip: { src: 'parts/tour/film.html', time: [0, 8] } }) };
    default: return { kind, clip: { src: `${at}effects-${id}/x.html`, box: { x: 0, y: 0, w: 1920, h: 1080 } } };
  }
}

/** A workbench made up: its picture says what it was given when `settle` is asked, its timers go when `pass` is. */
function bench(tracks: (Partial<Track> & { clips: Clip[] })[], vtt?: string, view = false) {
  const it = {
    film: { stage: { w: 1920, h: 1080 }, tracks } as Film,
    cues: vtt ? withIds(readVtt(vtt)) : null as Vtt | null,
    head: 0, playing: false, ms: 0,
    given: null as Film | null, texts: null as unknown, alone: null as string | null,
    owed: null as { of?: Film } | null,
    log: [] as string[], viewed: null as HandThing | null, went: null as string[] | null,
    slow: null as Promise<void> | null,
    /** what is read from a file in hand, and how often it was */
    facts: null as FileFacts | null, measured: 0,
    calm: false,
    /** the part marked in the viewer of files, and the part of a file that was last asked for */
    part: null as { inMs: number; outMs: number } | null, brought: null as { inMs: number; outMs: number } | null,
    /** a workbench that has the film an edit made only a while after it answered */
    late: 0,
    /** how many clips were in the film when each thing was made ready to go in */
    among: [] as number[],
  };
  let timers: { at: number; fn: () => void }[] = [];
  const host: TryingHost = {
    now: () => (it.film.tracks.length ? seen(it.film, it.cues) : null),
    head: () => it.head, playing: () => it.playing,
    play: () => { it.playing = true; it.log.push('play'); trying.playChanged(); },
    pause: () => { if (!it.playing) return; it.playing = false; it.log.push('pause'); trying.playChanged(); },
    seek: (ms) => { it.head = ms; it.log.push(`to ${Math.round(ms)}`); trying.headMoved(); },
    give: (film) => { it.given = film; it.owed = { of: film ?? it.film }; },
    captions: (cues) => { it.texts = cues; },
    alone: (clip) => { it.alone = clip; },
    calm: () => it.calm,
    bring: async (thing, trial) => { await it.slow; if (!trial) it.among.push(it.film.tracks.flatMap((t) => t.clips).length); it.brought = (thing.of === 'file' && thing.range) || null; return broughtOf(thing, trial); },
    measure: async () => { it.measured += 1; return it.facts; },
    edit: async (ops: Op[], cues) => {
      if (cues.length) { it.cues = cues[0]!.next; return null; }
      const next = filmAfter(host.now()!, ops);
      if (!next) return 'no';
      const written = () => write({ ...next.film, tracks: next.film.tracks.filter((t) => t.clips.length || t.captions) });
      if (it.late) setTimeout(written, it.late); else written();
      return null;
    },
    ...(view ? { view: { show: (thing) => { it.viewed = thing; }, part: () => it.part } } : {}),
    went: (ids) => { it.went = ids; },
    changed: () => {},
    later: (fn, ms) => { const timer = { at: it.ms + ms, fn }; timers.push(timer); return () => { timers = timers.filter((t) => t !== timer); }; },
    clock: () => it.ms,
  };
  const trying = new Trying(host);
  const write = (film: Film) => { it.film = film; it.given = null; it.owed = { of: film }; trying.filmChanged(); };
  const pass = (ms: number) => {
    it.ms += ms;
    for (const t of timers.filter((x) => x.at <= it.ms)) { timers = timers.filter((x) => x !== t); t.fn(); }
  };
  /** the things that were waited for come, the picture says what it shows */
  const settle = async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => { setImmediate(r); });
    const said = it.owed;
    it.owed = null;
    if (said) trying.told(said);
  };
  /** the film plays on, the workbench telling each refresh */
  const plays = (ms: number) => { for (let gone = 0; gone < ms && it.playing; gone += 20) { it.ms += 20; it.head += 20; trying.headMoved(); } };
  /** the person puts the playhead somewhere */
  const goes = (ms: number) => { it.head = ms; trying.headMoved(); };
  const rows = (film: Film | null) => (film?.tracks ?? []).map((t) => t.clips.map((c) => `${c.id}@${c.at ?? 0}+${Math.round(lengthOf(c) * 1000) / 1000}`).join(' '));
  return { it, trying, write, pass, settle, plays, goes, rows, tried: async (thing: HandThing | null) => { trying.tryOut(thing); await settle(); } };
}
const three = (over: Track[] = [], vtt?: string, view = false) => bench([...over, { clips: [shot('a', 0, 4), shot('b', 4, 5), shot('c', 9, 3)] }], vtt, view);

test('an effect is seen on the shot in sight, going by itself; let go, the film is as it was', async () => {
  const b = three();
  b.it.head = 5000;
  await b.tried(SNOW);
  assert.deepEqual(b.rows(b.it.given), ['x@4+5', 'a@0+4 b@4+5 c@9+3']);
  assert.equal(ofTrial({ of: b.it.given! }), true);
  assert.equal(ofTrial({ of: b.it.film }), false);
  assert.equal(b.it.alone, b.it.given!.tracks[0]!.clips[0]!.id);
  assert.deepEqual(b.trying.where, { on: 'shot', n: 2, from: 4000, to: 9000 });
  assert.deepEqual([b.it.head, b.it.playing], [5000, false], 'the film stands where it stood');
  assert.equal(b.it.film.tracks.length, 1, 'nothing of the film is touched');
  await b.tried(null);
  assert.deepEqual([b.it.given, b.it.alone, b.trying.thing, b.trying.where], [null, null, null, null]);
  assert.equal(b.it.head, 5000);
});

test('it follows the film while that stands, not while it plays', async () => {
  const b = three();
  b.it.head = 5000;
  await b.tried(SNOW);
  b.goes(10_000);
  b.goes(10_100);
  assert.equal(b.trying.where?.on === 'shot' && b.trying.where.n, 2, 'not before the playhead is at rest');
  b.pass(200);
  assert.deepEqual(b.trying.where, { on: 'shot', n: 3, from: 9000, to: 12_000 });
  assert.deepEqual(b.rows(b.it.given), ['x@9+3', 'a@0+4 b@4+5 c@9+3']);
  await b.settle();
  b.it.head = 1000;
  b.trying.headMoved();
  b.pass(200);
  await b.settle();
  assert.equal(b.trying.where?.on === 'shot' && b.trying.where.n, 1);
  /* the person plays: past the shot it is on, which it stays on; stopped on another, it goes there */
  b.it.playing = true;
  b.trying.playChanged();
  b.plays(4000);
  b.pass(200);
  assert.equal(b.trying.where?.on === 'shot' && b.trying.where.n, 1);
  b.it.playing = false;
  b.trying.playChanged();
  b.pass(200);
  assert.equal(b.trying.where?.on === 'shot' && b.trying.where.n, 2);
});

test('a filter leaves the film playing or standing as it is', async () => {
  const b = three();
  b.it.head = 5000;
  b.it.playing = true;
  await b.tried(DUSK);
  assert.deepEqual([b.it.playing, b.it.log], [true, []]);
  assert.deepEqual(b.rows(b.it.given), ['layer@0+12', 'a@0+4 b@4+5 c@9+3']);
  await b.tried(null);
  assert.equal(b.it.playing, true, 'and so does letting go');
});

test('a transition is played over its joint once, a dip to white on a page lent for it', async () => {
  const b = three();
  b.it.head = 5000;
  await b.tried(FADE);
  assert.equal(b.trying.where?.on === 'joint' && b.trying.where.n, 1);
  assert.deepEqual([b.it.playing, b.it.head], [true, 4000 - 250 - 700]);
  const clips = b.it.given!.tracks.flatMap((t) => t.clips);
  assert.equal(clips.some((c) => c.src === WHITE_SRC), false);
  assert.equal(clips.find((c) => c.src === '__tried/see/layer.html')?.style, 'background: #fff');
  b.plays(3000);
  assert.deepEqual([b.it.playing, b.it.head], [false, 4000 - 250 - 700], 'once, and it stands before it');
  b.pass(5000);
  assert.equal(b.it.playing, false);
  await b.tried(null);
  assert.deepEqual([b.it.playing, b.it.head], [false, 5000], 'back where the film stood');
});

test('put elsewhere while a transition plays, the film goes on from there', async () => {
  const b = three();
  b.it.head = 5000;
  await b.tried(FADE);
  b.plays(400);
  b.goes(10_000);
  b.plays(400);
  assert.equal(b.it.head, 10_400);
  await b.tried(null);
  assert.deepEqual([b.it.playing, b.it.head], [true, 10_400]);
});

test('the last joint of a film is over before the film ends', async () => {
  const b = bench([{ clips: [shot('a', 0, 4), shot('b', 4, 0.8)] }]);
  await b.tried(FADE);
  b.plays(3000);
  assert.deepEqual([b.it.playing, b.it.head], [false, 4000 - 250 - 700], 'the player did not stop at its end first');
});

test('what goes by itself goes once, and stands there', async () => {
  const b = three();
  b.it.head = 6000;
  await b.tried(SNOW);
  assert.ok(b.it.alone);
  b.pass(3900);
  assert.ok(b.it.alone);
  b.pass(200);
  assert.equal(b.it.alone, null);
  assert.deepEqual([b.rows(b.it.given), b.it.head, b.it.playing], [['x@4+5', 'a@0+4 b@4+5 c@9+3'], 6000, false], 'still seen there');
  /* looked at without it and with it again, it does not go anew */
  b.trying.hold(true);
  b.trying.hold(false);
  assert.equal(b.it.alone, null);
  await b.tried(RAIN);
  assert.ok(b.it.alone, 'another one goes');
  await b.tried(null);
  b.pass(5000);
  assert.deepEqual([b.it.given, b.it.alone, b.it.head], [null, null, 6000]);
  /* where it has not come in yet, the film goes to where it is all there, and back again */
  b.it.head = 4100;
  await b.tried(SNOW);
  b.pass(4100);
  assert.ok(b.it.head > 5000 && b.it.head < 6000);
  await b.tried(null);
  assert.equal(b.it.head, 4100);
});

test('songs are heard from the same moment, one after another', async () => {
  const b = three();
  b.it.head = 3000;
  await b.tried(SONG);
  assert.deepEqual([b.it.playing, b.it.head], [true, 3000]);
  b.plays(5000);
  await b.tried(item({ id: 'other', cat: 'music', kind: 'sound', durationMs: 9000 }));
  assert.deepEqual([b.it.playing, b.it.head], [true, 3000]);
  assert.match(b.it.given!.tracks.at(-1)!.clips[0]!.src, /other/);
  await b.tried(null);
  assert.deepEqual([b.it.playing, b.it.head], [false, 3000]);
});

test('stopped by the person where a song took them, the film is there for what is tried next', async () => {
  const b = three();
  b.it.head = 3000;
  await b.tried(SONG);
  b.plays(7000);
  b.it.playing = false;
  b.trying.playChanged();
  b.pass(200);
  await b.tried(SNOW);
  assert.deepEqual(b.trying.where, { on: 'shot', n: 3, from: 9000, to: 12_000 });
  assert.equal(b.it.head, 10_000);
});

test('an effect after a transition is seen where the film stood, not where the transition is', async () => {
  const b = three();
  b.it.head = 7000;
  await b.tried(FADE);
  b.plays(200);
  await b.tried(SNOW);
  assert.deepEqual([b.it.playing, b.it.head], [false, 7000]);
  assert.equal(b.trying.where?.on === 'shot' && b.trying.where.n, 2);
});

test('a video laid in after a shot is played once, the film shown longer with it', async () => {
  const b = three();
  b.it.head = 1000;
  await b.tried(CLIP);
  assert.deepEqual(b.trying.where, { on: 'after', n: 1, from: 4000, to: 7000 });
  assert.deepEqual([b.it.playing, b.it.head], [true, 4000]);
  assert.deepEqual(b.rows(b.it.given), ['a@0+4 sea@4+3 b@7+5 c@12+3']);
  b.plays(5000);
  assert.deepEqual([b.it.playing, b.it.head], [false, 4000]);
  /* moved on, it is after another shot, and the same moment of the film is in sight */
  b.goes(8500);
  b.pass(200);
  assert.deepEqual(b.trying.where, { on: 'after', n: 2, from: 9000, to: 12_000 });
  assert.equal(b.it.head, 5500);
  assert.deepEqual(b.rows(b.it.given), ['a@0+4 b@4+5 sea@9+3 c@12+3']);
});

test('the editor looks at a file by itself, the film left as it is', async () => {
  const b = three([], undefined, true);
  await b.tried(CLIP);
  assert.equal(b.it.viewed, CLIP);
  assert.equal(b.it.given, null);
  await b.tried(SNOW);
  assert.equal(b.it.viewed, null);
  /* a film that plays stands while a file is looked at, and is there again once it is let go of */
  b.it.head = 3000;
  await b.tried(null);
  b.it.playing = true;
  await b.tried(CLIP);
  assert.deepEqual([b.it.playing, b.it.viewed], [false, CLIP]);
  await b.tried(null);
  assert.deepEqual([b.it.viewed, b.it.given], [null, null]);
});

test('what says where it is read from is looked at by itself, whatever it is, and nothing is asked of its file', async () => {
  const sources = { file: () => '/x', wave: () => '' };
  const b = three([], undefined, true);
  for (const thing of [
    { of: 'file', path: 'assets/audio/music/song.mp3', name: 'song', kind: 'audio', saved: false, sources },
    { of: 'file', path: 'notes.pdf', name: 'notes', kind: 'other', saved: false, sources },
    { of: 'file', path: 's:sea', name: 'sea', kind: 'video', saved: true, sources },
  ] satisfies HandThing[]) {
    await b.tried(thing);
    assert.deepEqual([b.it.viewed, b.trying.bare, b.it.playing, b.it.given, b.it.measured], [thing, true, false, null, 0]);
  }
  /* a document has no place in a film */
  assert.equal('error' in await b.trying.put({ of: 'file', path: 'notes.pdf', name: 'notes', kind: 'other', saved: false }), true);
});

test('a file nobody knows the length of is read, once, before it is laid in', async () => {
  const b = three([], undefined, true);
  b.it.facts = { durationMs: 7000, w: 1280, h: 720 };
  const film: HandThing = { of: 'file', path: 'saved/long.mp4', name: 'long', kind: 'video', saved: true };
  b.it.head = 5000;
  await b.tried(film);
  assert.deepEqual(b.trying.where, { on: 'after', n: 2, from: 9000, to: 16_000 }, 'where it goes is said with its own length');
  assert.deepEqual(await b.trying.put(film), { where: { on: 'after', n: 2, from: 9000, to: 16_000 } });
  assert.deepEqual(b.rows(b.it.film), ['a@0+4 b@4+5 x@9+7 c@16+3'.replace('x', b.it.went![0]!)], 'what follows moves along by all of it');
  const talk: HandThing = { of: 'file', path: 'saved/talk.m4a', name: 'talk', kind: 'audio', saved: true, role: 'voice' };
  b.goes(1000);
  await b.tried(talk);
  assert.deepEqual(b.trying.where, { on: 'time', from: 1000, to: 8000 });
  await b.tried(film);
  await b.tried(talk);
  assert.equal(b.it.measured, 2, 'each file once');
});

test('a look of captions is drawn from words lent to the picture; none in sight, the film goes to the nearest', async () => {
  const b = bench([{ captions: { src: 'captions/zh.vtt', kind: 'captions', srclang: 'zh', label: '' } as never, clips: [] }, { clips: [shot('a', 0, 12)] }], 'WEBVTT\n\n00:02.000 --> 00:04.000\nhello\n');
  b.it.head = 8000;
  await b.tried(LOOK);
  assert.equal((b.it.texts as { src: string }[])[0]!.src, 'captions/zh.vtt');
  assert.equal(b.it.head, 3000);
  assert.equal(b.it.given, null);
  b.trying.hold(true);
  assert.equal(b.it.texts, null);
  b.trying.hold(false);
  assert.ok(b.it.texts);
  await b.tried(SNOW);
  assert.equal(b.it.texts, null, 'one thing at a time');
  assert.ok(b.it.given);
  const none = three();
  await none.tried(LOOK);
  assert.deepEqual(none.trying.where, { on: 'none', why: 'no-captions' });
});

test('what is heard or shown by itself leaves the film as it is', async () => {
  const b = three();
  b.it.playing = true;
  await b.tried(HIT);
  assert.deepEqual([b.it.given, b.it.playing], [null, false]);
  assert.equal(b.trying.where?.on, 'time');
  await b.tried(SNOW);
  assert.ok(b.it.given);
  await b.tried(TOUR);
  assert.deepEqual([b.it.given, b.it.alone], [null, null]);
  assert.equal(b.trying.where?.on, 'after');
});

test('held, the film as it is written is seen', async () => {
  const b = three();
  await b.tried(SNOW);
  const film = b.it.given;
  b.trying.hold(true);
  assert.deepEqual([b.it.given, b.it.alone], [null, null]);
  await b.settle();
  b.trying.hold(false);
  assert.equal(b.it.given, film);
  assert.ok(b.it.alone);
});

test('put in, it is in the film where it was tried, and nothing of the try is left', async () => {
  const b = three();
  b.it.head = 5000;
  await b.tried(SNOW);
  const got = await b.trying.put(SNOW);
  assert.deepEqual(got, { where: { on: 'shot', n: 2, from: 4000, to: 9000 } });
  assert.deepEqual(b.rows(b.it.film), ['x@4+5', 'a@0+4 b@4+5 c@9+3']);
  assert.match(b.it.film.tracks[0]!.clips[0]!.src, /^saved\/openfilm/);
  assert.deepEqual([b.it.given, b.it.alone, b.trying.thing], [null, null, null]);
  assert.deepEqual(b.it.went, [b.it.film.tracks[0]!.clips[0]!.id]);
  assert.ok(b.trying.placed);
  assert.equal(b.it.head, 5200, 'where it is all there to be seen');
  b.pass(2000);
  assert.equal(b.trying.placed, null);
  assert.doesNotThrow(() => filmHtml(b.it.film as never));
  /* already past its beginning, or playing: the film stays where it is */
  b.it.head = 7000;
  await b.trying.put(RAIN);
  assert.equal(b.it.head, 7000);
});

test('pressed as the project opens, before its film is there, it goes in as soon as it is', async () => {
  const b = three();
  const film = b.it.film;
  b.it.film = { ...film, tracks: [] };
  const put = b.trying.put(CLIP);
  await new Promise((done) => { setTimeout(done, 60); });
  assert.equal(b.it.went, null);
  b.it.film = film;
  b.it.head = 10_000;
  assert.deepEqual(await put, { where: { on: 'after', n: 3, from: 12_000, to: 15_000 } });
});

test('put in without being tried, it goes where the film stands; a file is gone to', async () => {
  const b = three();
  b.it.head = 10_000;
  assert.deepEqual(await b.trying.put(CLIP), { where: { on: 'after', n: 3, from: 12_000, to: 15_000 } });
  assert.equal(b.it.head, 12_001);
  const none = three();
  assert.deepEqual(await none.trying.put(LOOK), { error: 'no-captions' });
});

test('the film changed under a try: it is laid into the film as it is now', async () => {
  const b = three();
  b.it.head = 5000;
  await b.tried(SNOW);
  b.write({ ...b.it.film, tracks: [{ clips: [shot('a', 0, 4), shot('b', 4, 2)] }] } as Film);
  assert.equal(b.it.given, null, 'the picture has the new film first');
  await b.settle();
  assert.deepEqual(b.rows(b.it.given), ['x@4+2', 'a@0+4 b@4+2']);
  assert.ok(b.it.alone);
});

test('a picture loaded anew is given what is tried once more, not for ever', async () => {
  const b = three();
  await b.tried(SNOW);
  const film = b.it.given;
  b.it.given = null;
  b.trying.told({});
  assert.equal(b.it.given, film);
  b.it.given = null;
  b.trying.told({});
  assert.equal(b.it.given, null);
  assert.deepEqual(b.trying.where, { on: 'none', why: 'not-here' });
});

test('slow to come, the one before it goes; late, it is not shown over a newer one', async () => {
  const b = three();
  await b.tried(DUSK);
  let come = () => {};
  b.it.slow = new Promise((r) => { come = r; });
  b.trying.tryOut(SNOW);
  assert.ok(b.it.given, 'for a moment the one before stays');
  b.pass(400);
  assert.deepEqual([b.it.given, b.trying.getting], [null, true]);
  b.it.slow = null;
  b.trying.tryOut(RAIN);
  await b.settle();
  const film = b.it.given;
  come();
  await b.settle();
  assert.equal(b.it.given, film);
  assert.equal(b.trying.getting, false);
});

test('a sticker dragged on the picture goes in where it was let go', async () => {
  const b = three();
  const HEART = item({ id: 'heart', cat: 'sticker', durationMs: 3000 });
  await b.tried(HEART);
  b.trying.moveTo({ x: 100, y: 50, w: 300, h: 200 });
  assert.deepEqual(b.it.given!.tracks[0]!.clips[0]!.box, { x: 100, y: 50, w: 300, h: 200 });
  await b.settle();
  await b.trying.put(HEART);
  assert.deepEqual(b.it.film.tracks[0]!.clips[0]!.box, { x: 100, y: 50, w: 300, h: 200 });
});

test('held over the picture it is seen where it would go, and nothing plays', async () => {
  const b = three();
  b.it.head = 5000;
  const over = async (thing: HandThing) => { b.trying.tryOut(thing, true); await b.settle(); };
  await over(FADE);
  assert.deepEqual([b.it.playing, b.it.head], [false, 4000], 'in the middle of the two shots');
  b.trying.letGo();
  assert.equal(b.it.head, 5000, 'carried away again, the film is where it was');
  await over(SONG);
  assert.deepEqual([b.it.playing, b.it.head, b.trying.where?.on], [false, 5000, 'film']);
  assert.match(b.it.given!.tracks.at(-1)!.clips[0]!.src, /song/);
  b.trying.letGo();
  await over(CLIP);
  assert.deepEqual([b.it.playing, b.trying.where?.on === 'after' && b.trying.where.n], [false, 2]);
  assert.ok(b.it.head >= 9000 && b.it.head < 9100, 'its first picture');
  await b.trying.put(CLIP);
  assert.deepEqual(b.rows(b.it.film), ['a@0+4 b@4+5 x@9+3 c@12+3'.replace('x', b.it.went![0]!)]);
});

test('of a file looked at by itself, the part marked there is what goes in', async () => {
  const b = three([], undefined, true);
  b.it.head = 1000;
  await b.tried(CLIP);
  assert.equal(b.it.viewed, CLIP);
  b.it.part = { inMs: 500, outMs: 2000 };
  await b.trying.put(CLIP);
  assert.deepEqual(b.it.brought, { inMs: 500, outMs: 2000 });
  assert.equal(b.it.viewed, null);
  /* tried in the film, or not tried at all, it is the whole of it */
  b.it.head = 1000;
  await b.trying.put({ ...CLIP, path: 'saved/other.mp4' });
  assert.equal(b.it.brought, null);
});

test('a file held over the editor is seen in the film, not in the viewer of files; over a film with nothing in it, only said', async () => {
  const b = three([], undefined, true);
  b.it.head = 1000;
  b.trying.tryOut(CLIP, true);
  await b.settle();
  assert.equal(b.it.viewed, null);
  assert.ok(ofTrial({ of: b.it.given! }));
  const none = bench([{ clips: [] }]);
  none.trying.tryOut(CLIP, true);
  await none.settle();
  assert.deepEqual([none.trying.where?.on, none.it.given], ['start', null]);
});

test('a sticker let go of on the picture lies where the pointer held it, this once', async () => {
  const HEART = item({ id: 'heart', cat: 'sticker', durationMs: 3000 });
  const b = three();
  b.it.head = 5000;
  b.trying.aim(HEART, { x: 400, y: 300 });
  b.trying.tryOut(HEART, true);
  await b.settle();
  const boxOf = (film: Film | null) => film!.tracks.flatMap((t) => t.clips).find((c) => /heart/.test(c.src))!.box;
  assert.deepEqual(boxOf(b.it.given), { x: 400 - 960, y: 300 - 540, w: 1920, h: 1080 });
  b.trying.aim(HEART, { x: 500, y: 200 });
  await b.trying.put(HEART);
  assert.deepEqual(boxOf(b.it.film), { x: 500 - 960, y: 200 - 540, w: 1920, h: 1080 });
  b.it.head = 10_000;
  await b.tried(HEART);
  assert.deepEqual(b.it.given!.tracks.flatMap((t) => t.clips).filter((c) => /heart/.test(c.src)).map((c) => c.box?.x).sort(), [-460, 0], 'pressed the next time, it is where such a thing goes');
});

test('with less motion asked for, the film goes to where a thing is all there', async () => {
  const b = three();
  b.it.calm = true;
  b.it.head = 4000;
  await b.tried(SNOW);
  assert.equal(b.it.head, 5200);
  await b.tried(null);
  assert.equal(b.it.head, 4000);
  b.it.head = 7000;
  await b.tried(SNOW);
  assert.equal(b.it.head, 7000, 'it is there already');
});

test('one put in right after another goes after it, however late the film has the first', async () => {
  const b = three();
  b.it.late = 60;
  b.it.head = 1000;
  const first = await b.trying.put({ ...CLIP, path: 'saved/one.mp4', name: 'one' } as HandThing);
  const next = await b.trying.put({ ...CLIP, path: 'saved/two.mp4', name: 'two' } as HandThing);
  await b.trying.put({ ...CLIP, path: 'saved/three.mp4', name: 'three' } as HandThing);
  await new Promise((r) => { setTimeout(r, 100); });
  assert.deepEqual([first, next].map((one) => ('where' in one ? [one.where.from, one.where.to] : one.error)), [[4000, 7000], [7000, 10_000]]);
  const [track] = b.it.film.tracks;
  assert.deepEqual(track!.clips.map((c) => c.at ?? 0), [0, 4, 7, 10, 13, 18]);
  assert.deepEqual(b.it.among, [3, 4, 5], 'each made ready for the film with the one before in it, whose shape that may have changed');
});

test('what was taken out of the film again is not waited for', async () => {
  const b = three();
  const { film } = b.it;
  b.it.late = 20;
  await b.trying.put({ ...CLIP, path: 'saved/one.mp4', name: 'one' } as HandThing);
  await new Promise((r) => { setTimeout(r, 60); });
  b.write(film);
  b.it.late = 0;
  const from = performance.now();
  const next = await b.trying.put({ ...CLIP, path: 'saved/two.mp4', name: 'two' } as HandThing);
  assert.ok('where' in next);
  assert.ok(performance.now() - from < 500, 'it goes in at once');
});
