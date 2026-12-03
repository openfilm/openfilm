import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filmOf, holdsTimeline } from './timeline-nesting.ts';

test('a timeline goes into another only when it does not hold it, at any depth', () => {
  /* the main film holds Intro; Teaser holds Intro and the main film; Intro holds nothing; a loop an agent wrote */
  const list = [
    { folder: '', nests: ['timelines/Intro'] },
    { folder: 'timelines/Intro', nests: [] },
    { folder: 'timelines/Teaser', nests: ['timelines/Intro', ''] },
    { folder: 'timelines/A', nests: ['timelines/B'] },
    { folder: 'timelines/B', nests: ['timelines/A'] },
  ];
  assert.equal(holdsTimeline(list, 'timelines/Intro', ''), false, 'Intro can go in the main film');
  assert.equal(holdsTimeline(list, 'timelines/Teaser', ''), true, 'Teaser holds the main film: not in it');
  assert.equal(holdsTimeline(list, '', 'timelines/Intro'), true, 'nor the main film in Intro, which it holds');
  assert.equal(holdsTimeline(list, 'timelines/Teaser', 'timelines/Teaser'), true, 'none in itself');
  assert.equal(holdsTimeline(list, 'timelines/A', 'timelines/Intro'), false, 'a loop is walked once');
  assert.equal(filmOf(''), 'film.html');
  assert.equal(filmOf('timelines/Intro'), 'timelines/Intro/film.html');
});
