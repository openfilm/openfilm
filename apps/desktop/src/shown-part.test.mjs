import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shownPartNote } from '../chat/src/lib/shown-part.ts';

test('a timeline shown in Studio is told to the agent once, and the project\'s own again when it is back', () => {
  assert.deepEqual(shownPartNote(undefined, ''), { note: '', keep: '' }, 'the project itself, as ever: nothing said');
  const into = shownPartNote(undefined, 'timelines/竖版 9-16/');
  assert.equal(into.keep, 'timelines/竖版 9-16/');
  assert.match(into.note, /^\n\n<studio_note>Studio now shows `timelines\/竖版 9-16\/` of this project/);
  assert.match(into.note, /`\.\.\/\.\.\/assets\/a\.mp4` in it/, 'how its files name the project\'s');
  assert.match(into.note, /links Studio gives into it start `timelines\/竖版 9-16\/`/);
  assert.deepEqual(shownPartNote('timelines/竖版 9-16/', 'timelines/竖版 9-16/'), { note: '', keep: 'timelines/竖版 9-16/' }, 'told once');
  assert.match(shownPartNote('timelines/竖版 9-16/', 'timelines/Teaser/').note, /shows `timelines\/Teaser\/`/);
  const back = shownPartNote('timelines/Teaser/', '');
  assert.equal(back.keep, '');
  assert.equal(back.note, '\n\n<studio_note>Studio now shows the project\'s own folder again, no longer `timelines/Teaser/`.</studio_note>');
});
