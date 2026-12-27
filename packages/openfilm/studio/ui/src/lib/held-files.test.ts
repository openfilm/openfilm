import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addModeOf, drawsHere, heldAs, heldKind, holdFolder, keepNew, placed, type HeldFile } from './held-files.ts';

test('a file is what its ending says, else what the system says', () => {
  assert.equal(heldKind('IMG_1.HEIC'), 'image');
  assert.equal(heldKind('clip.MOV', 'video/quicktime'), 'video');
  assert.equal(heldKind('song.m4a', 'audio/x-m4a'), 'audio');
  assert.equal(heldKind('pasted', 'image/png'), 'image');
  assert.equal(heldKind('brief.pdf', 'application/pdf'), 'file');
  assert.equal(heldKind('README'), 'file');
});

test('of those picked with +, a picture comes as a file and the rest by their address', () => {
  assert.deepEqual(['a.png', 'a.HEIC', 'a.mp4', 'a.wav', 'a.pdf', 'a.zip'].map((name) => addModeOf(heldKind(name))), ['copy', 'copy', 'link', 'link', 'link', 'link']);
});

test('a page draws the pictures it can itself, and Studio the rest: a HEIC photo, a TIFF', () => {
  for (const name of ['a.jpg', 'b.PNG', 'c.webp', 'd.gif', 'e.avif', 'heic.jpg']) assert.equal(drawsHere(name), true, name);
  for (const name of ['IMG_1.HEIC', 'shot.heif', 'scan.tif', 'scan.TIFF', 'raw.dng']) assert.equal(drawsHere(name), false, name);
});

test('a file picked again is the one already held', () => {
  const held = [{ key: '/a.jpg' }];
  assert.deepEqual(keepNew(held, [{ key: '/a.jpg' }, { key: '/b.jpg' }, { key: '/b.jpg' }]), [{ key: '/b.jpg' }]);
});

test('what is held is offered what suits it: pictures before a sound, a sound before something to read', () => {
  const as = (...names: string[]) => heldAs(names.map((name) => ({ kind: heldKind(name) })));
  assert.equal(as(), 'nothing');
  assert.equal(as('a.jpg'), 'photo');
  assert.equal(as('a.jpg', 'song.mp3'), 'photo');
  assert.equal(as('a.jpg', 'b.jpg'), 'pictures');
  assert.equal(as('a.jpg', 'clip.mp4'), 'pictures');
  assert.equal(as('clip.mp4'), 'footage');
  assert.equal(as('clip.mp4', 'other.mov', 'brief.pdf'), 'footage');
  assert.equal(as('brief.pdf', 'song.mp3'), 'sound');
  assert.equal(as('brief.pdf'), 'file');
  assert.equal(heldAs([holdFolder('/Users/me/Trip to Rome')]), 'pictures');
});

test('a card is given each file where it asks for its kind, and nothing it does not ask for', () => {
  const file = (name: string): HeldFile => ({ key: `/${name}`, name, kind: heldKind(name), path: `/${name}`, file: null, url: null });
  const names = (given: ReturnType<typeof placed>) => Object.fromEntries(Object.entries(given).map(([blank, files]) => [blank, files.map((f) => f.name)]));
  const [a, b, clip, song, brief] = ['a.jpg', 'b.jpg', 'clip.mp4', 'song.mp3', 'brief.pdf'].map(file) as [HeldFile, HeldFile, HeldFile, HeldFile, HeldFile];
  const some = placed(['pictures', 'song', 'line'], {}, [a, song, clip, brief]);
  assert.deepEqual(names(some), { pictures: ['a.jpg', 'clip.mp4'], song: ['song.mp3'] });
  /* more pictures join them, one held already does not come twice; one song takes the place of the other */
  assert.deepEqual(names(placed(['pictures', 'song'], some, [a, b, file('other.mp3')])), { pictures: ['a.jpg', 'clip.mp4', 'b.jpg'], song: ['other.mp3'] });
  assert.deepEqual(names(placed(['photo', 'line'], {}, [a, b])), { photo: ['b.jpg'] });
  /* a folder is of pictures, or of videos to work on; a card for one photo has no place for it */
  const folder = holdFolder('/Users/me/Trip to Rome');
  assert.deepEqual(names(placed(['line', 'pictures'], {}, [folder])), { pictures: ['Trip to Rome'] });
  assert.deepEqual(names(placed(['footage'], {}, [folder])), { footage: ['Trip to Rome'] });
  assert.deepEqual(placed(['photo', 'file'], {}, [folder]), {});
});

test('a folder is held by its name, where it is', () => {
  const held = holdFolder('/Users/me/Trip to Rome/');
  assert.deepEqual([held.name, held.kind, held.folder, held.path], ['Trip to Rome', 'file', true, '/Users/me/Trip to Rome/']);
});
