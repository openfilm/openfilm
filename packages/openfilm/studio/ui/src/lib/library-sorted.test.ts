import test from 'node:test';
import assert from 'node:assert/strict';
import { asOne, movesInto, movesNamed, nameKey, placeKey, sortedNow, type Sorted } from './library-sorted.ts';
import type { OwnFile } from './library-wall.ts';

const file = (path: string): OwnFile => ({ path, name: path.split('/').at(-1)!, dir: path.split('/').slice(1, -1).join('/') }) as OwnFile;
const wall = (...paths: string[]) => new Map(paths.map((path) => [path, file(path)]));
const found: Sorted = {
  homes: [
    { to: 'saved/Beach', name: 'Beach', files: ['saved/a.jpg', 'saved/a.dng', 'saved/b.jpg'], why: [{ is: 'shoot' }] },
    { to: 'saved/Gone', name: 'Gone', files: ['saved/c.jpg'], why: [{ is: 'like' }] },
    { to: null, name: '12 December', files: ['saved/d.jpg', 'saved/e.jpg', 'saved/f.jpg'], why: [{ is: 'day' }] },
  ],
  names: [{ path: 'saved/IMG_1.jpg', name: 'Beach.jpg', and: [['saved/IMG_1.dng', 'Beach.dng']] }, { path: 'saved/IMG_2.jpg', name: 'Dog.jpg' }],
  later: 3, left: 5,
};
const all = { loose: (one: OwnFile) => !one.dir, there: (path: string) => path !== 'saved/Gone', left: new Set<string>() };

test('only what is still there, in no folder yet, and not said no to', () => {
  const byPath = wall('saved/a.jpg', 'saved/a.dng', 'saved/b.jpg', 'saved/c.jpg', 'saved/d.jpg', 'saved/IMG_1.jpg', 'saved/IMG_2.jpg');
  const now = sortedNow(found, { ...all, byPath });
  assert.deepEqual(now.homes.map(({ name, files }) => [name, files]), [['Beach', ['saved/a.jpg', 'saved/a.dng', 'saved/b.jpg']], ['12 December', ['saved/d.jpg']]]);
  assert.deepEqual([now.names.length, now.later, now.left], [2, 3, 5]);

  const less = sortedNow(found, { ...all, byPath: new Map([...byPath, ['saved/a.jpg', { ...file('saved/a.jpg'), dir: 'Else' }]]), left: new Set([placeKey('saved/b.jpg'), placeKey('saved/d.jpg'), nameKey('saved/IMG_2.jpg')]) });
  assert.deepEqual(less.homes.map(({ name, files }) => [name, files]), [['Beach', ['saved/a.dng']]]);
  assert.deepEqual(less.names.map(({ path }) => path), ['saved/IMG_1.jpg']);
});

test('what goes by one name is one thing', () => {
  assert.deepEqual(asOne(['saved/a.jpg', 'saved/b.v2.jpg', 'saved/A.dng', 'saved/b.v3.jpg']), [['saved/a.jpg', 'saved/A.dng'], ['saved/b.v2.jpg'], ['saved/b.v3.jpg']]);
});

test('each into its folder, a new one by the name it is given', () => {
  assert.deepEqual(movesInto([found.homes[0]!, { ...found.homes[2]!, files: ['saved/d.jpg'] }], (home) => home.to ?? 'saved/By the sea', []),
    [['saved/a.jpg', 'saved/Beach/a.jpg'], ['saved/a.dng', 'saved/Beach/a.dng'], ['saved/b.jpg', 'saved/Beach/b.jpg'], ['saved/d.jpg', 'saved/By the sea/d.jpg']]);
});

test('each by its new name, its raw file with it, the ending kept', () => {
  assert.deepEqual(movesNamed(found.names, new Map(), []), [['saved/IMG_1.jpg', 'saved/Beach.jpg'], ['saved/IMG_1.dng', 'saved/Beach.dng'], ['saved/IMG_2.jpg', 'saved/Dog.jpg']]);
  assert.deepEqual(movesNamed(found.names, new Map([['saved/IMG_1.jpg', 'v1.2 by the sea'], ['saved/IMG_2.jpg', 'IMG_2']]), ['saved/IMG_1.jpg', 'saved/IMG_1.dng', 'saved/IMG_2.jpg']), [['saved/IMG_1.jpg', 'saved/v1.2 by the sea.jpg'], ['saved/IMG_1.dng', 'saved/v1.2 by the sea.dng']]);
});

test('where something goes by that name already, the next number, for all that goes by one name', () => {
  const there = ['saved/a.jpg', 'saved/a.dng', 'saved/b.jpg', 'saved/Beach/A.JPG', 'saved/Beach/a 2.dng', 'saved/Dog.jpg', 'saved/IMG_1.jpg', 'saved/IMG_1.dng', 'saved/IMG_2.jpg'];
  assert.deepEqual(movesInto([found.homes[0]!], () => 'saved/Beach', there), [['saved/a.jpg', 'saved/Beach/a 3.jpg'], ['saved/a.dng', 'saved/Beach/a 3.dng'], ['saved/b.jpg', 'saved/Beach/b.jpg']]);
  /* written over with one name for both, and one that is there */
  assert.deepEqual(movesNamed(found.names, new Map([['saved/IMG_1.jpg', 'dog'], ['saved/IMG_2.jpg', 'Dog']]), there).map(([, to]) => to), ['saved/dog 2.jpg', 'saved/dog 2.dng', 'saved/Dog 3.jpg']);
  /* only the letters' size is new */
  assert.deepEqual(movesNamed([found.names[1]!], new Map([['saved/IMG_2.jpg', 'img_2']]), there), [['saved/IMG_2.jpg', 'saved/img_2.jpg']]);
});
