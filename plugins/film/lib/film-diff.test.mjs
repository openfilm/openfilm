import { test } from 'node:test';
import assert from 'node:assert/strict';
import { history } from '../history.mjs';
import { filmHtml } from './film-doc.mjs';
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

test('a clip\'s keyframes are its own: one dragged is that clip edited (the longest id they start with); keyframes of the film\'s own, or of a clip added or removed, edit no clip', () => {
  const kf = (end) => `0% { opacity: 0 } 100% { opacity: ${end} }`;
  const moving = (keyframes, tracks = [[clip('a'), clip('a--b')]]) => ({ ...film(tracks), keyframes });
  assert.deepEqual(filmDiff(moving({ 'a--b--opacity': kf(1) }), moving({ 'a--b--opacity': kf(0.5) })), { added: [], removed: [], edited: ['a--b'], stage: false });
  assert.deepEqual(filmDiff(moving({ 'a--opacity': kf(1) }), moving({})), { added: [], removed: [], edited: ['a'], stage: false });
  assert.deepEqual(filmDiff(moving({ rise: kf(1) }), moving({ rise: kf(0.5) })), { added: [], removed: [], edited: [], stage: false });
  assert.deepEqual(filmDiff(moving({ 'a--opacity': kf(1) }), moving({}, [[clip('a--b')]])), { added: [], removed: ['a'], edited: [], stage: false });
});

test('the clips of a film by id, with their track', () => {
  assert.deepEqual([...clipsById(film([[clip('a')], [clip('b'), clip('c')]]))].map(([id, { t }]) => [id, t]), [['a', 0], ['b', 1], ['c', 1]]);
});

test('a timed grade alone counts as a picture change for automatic versions', async () => {
  const base = film([[clip('a', { src: 'a.mp4', at: 0, time: [0, 4] })]]);
  const layer = { id: 'day', startMs: 0, endMs: 4000, steps: [{ id: 'one', key: 'exposure', value: 1, origin: 'user' }] };
  const summary = await history.summary({
    paths: ['film.html'],
    before: async () => filmHtml(base),
    after: async () => filmHtml({ ...base, colorLayers: [layer] }),
  });
  assert.equal(summary.changed, true, 'the changed picture must qualify for an automatic history snapshot');
});
