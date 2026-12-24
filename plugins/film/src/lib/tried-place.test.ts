import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmNow, type FilmNow } from './film-now.ts';
import { tryIn } from './film-trying.ts';
import { withCueBlocks } from './caption-blocks.ts';
import { readVtt } from '../../lib/captions.mjs';
import { withIds } from './caption-edits.ts';
import type { ClipSpan } from './film-shape.ts';
import type { Clip, Film, Track } from './records.ts';
import { triedPlace, withTried } from './tried-place.ts';
import { whereOf, type Brought } from './film-hand.ts';
import type { HandKind, HandThing } from 'openfilm/studio';

const lengthOf = (c: Clip) => ((c.time?.[1] ?? 4) - (c.time?.[0] ?? 0)) / (c.speed ?? 1);
function film(tracks: (Partial<Track> & { clips: Clip[] })[], vtt?: string): FilmNow {
  const value = { stage: { w: 1920, h: 1080 }, tracks } as Film;
  const cues = vtt ? withIds(readVtt(vtt)) : null;
  return filmNow({
    film: value, vttOf: () => cues,
    spans: value.tracks.flatMap((t) => t.clips.map((c): ClipSpan => ({ id: c.id, src: c.src, at: c.at ?? 0, end: (c.at ?? 0) + lengthOf(c), native: /\.mp3$/.test(c.src) ? 8 : 60 }))),
  });
}
const shot = (id: string, at: number, secs: number, more: Partial<Clip> = {}): Clip => ({ id, src: `assets/${id}.mp4`, ...(at ? { at } : {}), time: [2, 2 + secs], ...more });
const three = (over: Track[] = [], under: Track[] = [], vtt?: string) => film([...over, { clips: [shot('a', 0, 4), shot('b', 4, 5), shot('c', 9, 3)] }, ...under], vtt);
const FILTER = { src: 'saved/openfilm/community-v1-filter-dusk-v1-aa/layer.html', style: 'backdrop-filter: sepia(1)' };
const OLD_FILTER = { ...FILTER, id: 'old', src: 'saved/openfilm/community-v1-filter-noon-v1-aa/layer.html', time: [0, 12] } as Clip;
const SONG = 'assets/community-music-morning-1a.mp3';
const thing = (name: string, of: Partial<HandThing> = {}): HandThing => ({ of: 'item', item: {}, name, ...of }) as HandThing;

/** The film's timeline with a thing tried on it at `head`, a line for each row. */
function seen(now: FilmNow, kind: HandKind, it: Brought, head: number, ms = 3000) {
  const where = whereOf(now, { kind, ms }, head);
  const shown = tryIn(now, it, where);
  assert.ok(!('error' in shown), JSON.stringify(shown));
  const place = triedPlace(now, { thing: thing('New'), kind, where, shown: kind === 'sound' ? null : shown });
  assert.ok(place);
  const rows = withTried(now.rows, now.film, place);
  return rows.map((row) => `${row.triedAt ? `|${Math.round(row.triedAt.ms)}| ` : ''}${row.blocks.map((b) => `${b.tried === 'new' ? '+' : b.tried === 'lit' ? '*' : ''}${b.tried === 'new' ? b.title : b.clipId}@${b.startMs}-${b.endMs}`).join(' ')}`);
}
const SHOTS = 'a@0-4000 b@4000-9000 c@9000-12000';

test('a filter stands on a row of its own over the pictures, and in the place of the one there was', () => {
  assert.deepEqual(seen(three(), 'filter', { kind: 'filter', clip: FILTER }, 0), ['+New@0-12000', SHOTS]);
  assert.deepEqual(seen(three([{ clips: [OLD_FILTER] } as Track]), 'filter', { kind: 'filter', clip: FILTER }, 0), ['+New@0-12000', SHOTS]);
});

test('a sticker joins the row it would go on, and is over the shot in sight', () => {
  const heart = { id: 'h', src: 'saved/openfilm/community-v1-sticker-heart-v1-aa/heart.html', time: [0, 4] } as Clip;
  const it: Brought = { kind: 'sticker', clip: { src: 'saved/openfilm/community-v1-sticker-star-v1-aa/star.html', box: { x: 1, y: 1, w: 9, h: 9 } } };
  assert.deepEqual(seen(three([{ clips: [heart] } as Track]), 'sticker', it, 5000), ['h@0-4000 +New@4000-9000', SHOTS]);
  assert.deepEqual(seen(three(), 'sticker', it, 5000), ['+New@4000-9000', SHOTS]);
});

test('music again and again to the end of the film, in the place of the film’s own', () => {
  const song = { kind: 'music', sound: { src: SONG, ms: 5000 } } as Brought;
  assert.deepEqual(seen(three(), 'music', song, 0), [SHOTS, '+New@0-5000 +New@5000-10000 +New@10000-12000']);
  const own = { id: 'm', src: 'assets/community-music-evening-2b.mp3', time: [0, 8] } as Clip;
  assert.deepEqual(seen(three([], [{ clips: [own] } as Track]), 'music', song, 0), [SHOTS, '+New@0-5000 +New@5000-10000 +New@10000-12000']);
});

test('a sound, heard by itself, has its place all the same', () => {
  assert.deepEqual(seen(three(), 'sound', { kind: 'sound', sound: { src: 'assets/community-sound-pop-3c.mp3', ms: 2000 } }, 4500, 2000), [SHOTS, '+New@4500-6500']);
});

test('a transition is a mark where the two shots meet, however it is made', () => {
  assert.deepEqual(seen(three(), 'transition', { kind: 'transition', crossing: { kind: 'dissolve', ms: 500 } }, 8000), [`|9000| ${SHOTS}`]);
  assert.deepEqual(
    seen(three(), 'transition', { kind: 'transition', crossing: { kind: 'page', clip: { src: 'saved/openfilm/community-v1-transition-flash-v1-aa/flash.html' }, ms: 800 } }, 3000),
    [`|4000| ${SHOTS}`]);
});

test('what comes after a shot, seen by itself, is a mark after it', () => {
  const now = three();
  const where = whereOf(now, { kind: 'picture', ms: 6000 }, 5000);
  const place = triedPlace(now, { thing: thing('New'), kind: 'picture', where, shown: null });
  assert.ok(place);
  assert.equal(withTried(now.rows, now.film, place)[0]!.triedAt?.ms, 9000);
});

test('a look for the captions lights every one of them', () => {
  const now = three([{ clips: [], captions: { src: 'captions/en.vtt', kind: 'captions' } } as unknown as Track], [], 'WEBVTT\n\n00:01.000 --> 00:02.000\nOne\n\n00:03.000 --> 00:04.000\nTwo\n');
  const place = triedPlace(now, { thing: thing('New'), kind: 'captions', where: { on: 'captions', from: 0, to: 12_000 }, shown: null });
  assert.ok(place);
  const rows = withTried(withCueBlocks(now.rows, now.vttOf), now.film, place);
  assert.deepEqual(rows.map((row) => row.blocks.map((b) => b.tried ?? '-').join('')), ['litlit', '---']);
});

test('nothing tried, or nowhere to put it: no place', () => {
  assert.equal(triedPlace(three(), { thing: null, kind: null, where: null, shown: null }), null);
  assert.equal(triedPlace(three(), { thing: thing('New'), kind: 'transition', where: { on: 'none', why: 'no-joint' }, shown: null }), null);
});
