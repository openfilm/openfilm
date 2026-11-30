import { test } from 'node:test';
import assert from 'node:assert/strict';
import { links } from 'openfilm/studio';
import { filmCommandOf, filmLinkOfCommand, filmRefOfLink, type FilmCommand } from './film-links.ts';
import type { FilmRef } from './film-references.ts';

const parseLink = links.parse;
const clip: FilmRef = { kind: 'clip', id: 's3', loc: 'film.html#0.2', label: 'Title', clipKind: 'mg', src: 's3.html', start: 13.6, end: 18.2, track: 0, in: 2, speed: 1 };

test('the edit shows a link to the film as the command it stands for', () => {
  assert.deepEqual(filmCommandOf('s3'), { type: 'select-clip', id: 's3', loc: 'film.html#s3', seek: true });
  assert.deepEqual(filmCommandOf('0.2'), { type: 'select-clip', id: '0.2', loc: 'film.html#0.2', seek: true });
  assert.deepEqual(filmCommandOf('t=12.5'), { type: 'seek', time: 12.5 });
  assert.deepEqual(filmCommandOf('t=3,6'), { type: 'show-range', start: 3, end: 6 });
  /* a part of the picture at a moment, as a media fragment writes it, either part first */
  assert.deepEqual(filmCommandOf('t=12.5&xywh=640,200,320,180'), { type: 'show-box', time: 12.5, box: { x: 640, y: 200, w: 320, h: 180 } });
  assert.deepEqual(filmCommandOf('xywh=pixel:0,0,10.5,20&t=3,6'), { type: 'show-box', time: 3, box: { x: 0, y: 0, w: 10.5, h: 20 } });
  assert.deepEqual(filmCommandOf('t=4&xywh=1,2,0,5'), { type: 'seek', time: 4 }, 'a box of no size is the moment');
  assert.equal(filmCommandOf('xywh=1,2,3,4'), null, 'a box with no moment is no place on the film');
  assert.equal(filmCommandOf('t=6,3'), null);
  assert.equal(filmCommandOf(null), null);
});

test('the film\'s commands that name a thing of it are the links they stand for, and come back as the same command', () => {
  const pairs: Array<[FilmCommand, string]> = [
    [{ type: 'select-clip', id: 's3', loc: 'film.html#1.0', seek: true }, 'film.html#s3'],
    [{ type: 'select-clip', id: null, loc: 'film.html#1.0', seek: true }, 'film.html#1.0'],
    [{ type: 'seek', time: 12.5 }, 'film.html#t=12.5'],
    [{ type: 'show-range', start: 3, end: 6 }, 'film.html#t=3,6'],
    [{ type: 'show-box', time: 12.5, box: { x: 640, y: 200, w: 320, h: 180 } }, 'film.html#t=12.5&xywh=640,200,320,180'],
  ];
  for (const [command, link] of pairs) assert.equal(filmLinkOfCommand(command), link, command.type);
  assert.deepEqual(filmCommandOf(parseLink('film.html#t=12.5&xywh=640,200,320,180')!.fragment), pairs[4]![0]);
  assert.deepEqual(filmCommandOf(parseLink(filmLinkOfCommand({ type: 'seek', time: 1 / 3 })!)!.fragment), { type: 'seek', time: 0.333333 });
  /* a stretch given end first is the same stretch; one of no length is its moment, as the edit shows it */
  assert.equal(filmLinkOfCommand({ type: 'show-range', start: 6, end: 3 }), 'film.html#t=3,6');
  assert.equal(filmLinkOfCommand({ type: 'show-range', start: 4, end: 4 }), 'film.html#t=4');
  /* the others are the edit's as they were */
  for (const command of [
    { type: 'select-clip', id: 's3', seek: false },
    { type: 'select-clip', id: null, loc: null, seek: true },
    { type: 'show-track', track: 1 },
    { type: 'highlight', ref: null },
    { type: 'seek', time: Number.NaN },
  ] as Array<{ type: string }>) assert.equal(filmLinkOfCommand(command), null, JSON.stringify(command));
});

test('what a link to the film names, as the agent points back at it', () => {
  assert.deepEqual(filmRefOfLink('film.html#t=12.5'), { kind: 'time', time: 12.5 });
  assert.deepEqual(filmRefOfLink('film.html#t=12,16'), { kind: 'range', start: 12, end: 16, clipIds: [] });
  assert.deepEqual(filmRefOfLink('film.html#t=12.5&xywh=640,200,320,180'), { kind: 'region', time: 12.5, box: { x: 640, y: 200, w: 320, h: 180 }, clipIds: [], texts: [] });
  assert.equal((filmRefOfLink('film.html#s3', (id) => (id === 's3' ? clip : null)) as { label?: string })?.label, 'Title');
  assert.deepEqual(filmRefOfLink('film.html#s9'), { kind: 'clip', id: 's9', loc: null, label: 's9', clipKind: 'mg', src: null, start: 0, end: 0 });
  assert.equal(filmRefOfLink('film.html'), null);
  assert.equal(filmRefOfLink('assets/a.mp4#t=1'), null);
});
