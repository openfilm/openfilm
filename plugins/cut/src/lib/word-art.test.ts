import { test } from 'node:test';
import assert from 'node:assert/strict';
import { wordArt } from './word-art.ts';

/* as the Community's packs come: a look's group is its pack, whatever its name (OpenFilm's own is openfilm/word-art) */
const items = [
  { id: 'title', kind: 'textstyle', group: 'openfilm/word-art', tags: ['title', 'confident'] },
  { id: 'under', kind: 'textstyle', group: 'openfilm/word-art', tags: ['subtitle', 'minimal'] },
  { id: 'both', kind: 'textstyle', group: 'openfilm/word-art', tags: ['title', 'subtitle', 'comic'] },
  { id: 'rise', kind: 'textmotion', group: 'openfilm/text-motions', tags: ['title'] },
  { id: 'gold', kind: 'textstyle', group: 'someone/word-art', tags: ['epic'] },
  { id: 'plain', kind: 'textstyle', group: 'someone/word-art' },
];

test('every pack\'s word art is listed, whatever its pack is called; a motion is none', () => {
  assert.deepEqual(wordArt(items, false).map((i) => i.id).sort(), ['both', 'gold', 'plain', 'title', 'under']);
});

test('those for what is in hand come first, each pack\'s order kept', () => {
  assert.deepEqual(wordArt(items, false).map((i) => i.id), ['title', 'both', 'gold', 'plain', 'under']);
  assert.deepEqual(wordArt(items, true).map((i) => i.id), ['under', 'both', 'title', 'gold', 'plain']);
});
