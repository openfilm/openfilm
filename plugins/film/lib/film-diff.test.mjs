import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipsById, filmDiff } from './film-diff.mjs';

const clip = (id, extra = {}) => ({ id, src: `${id}.html`, ...extra });
const film = (tracks, stage = { w: 1920, h: 1080 }) => ({ stage, tracks: tracks.map((clips) => ({ clips })) });

test('what changed between two films, by clip: added, removed, edited in any of its units, and the stage', () => {
  assert.deepEqual(filmDiff(film([[clip('a'), clip('b')]]), film([[clip('a', { at: 0 }), clip('b', { at: 2 }), clip('c')]])),
    { added: ['c'], removed: [], edited: ['b'], stage: false }, 'a field written as its default is no change');
  assert.deepEqual(filmDiff(film([[clip('a', { box: { x: 0, y: 0, w: 10, h: 10 } })]]), film([[clip('a', { box: { x: 0, y: 0, w: 10, h: 10.0000000000001 } })]])),
    { added: [], removed: [], edited: [], stage: false }, 'float noise is no change');
  assert.deepEqual(filmDiff(film([[clip('a')], [clip('b')]]), film([[clip('a'), clip('b')]])),
    { added: [], removed: [], edited: [], stage: false }, 'where a clip is follows from the others: a track change alone is no edit');
  assert.deepEqual(filmDiff(film([[clip('a')]]), film([], { w: 1080, h: 1920 })), { added: [], removed: ['a'], edited: [], stage: true });
  assert.deepEqual(filmDiff(null, film([[clip('a')]])), { added: ['a'], removed: [], edited: [], stage: false }, 'from nothing: all added, no stage change');
});

test('the clips of a film by id, with their track', () => {
  assert.deepEqual([...clipsById(film([[clip('a')], [clip('b'), clip('c')]]))].map(([id, { t }]) => [id, t]), [['a', 0], ['b', 1], ['c', 1]]);
});
