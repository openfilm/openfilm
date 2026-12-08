import { test } from 'node:test';
import assert from 'node:assert/strict';
import { partsNote, shownPartNote } from '../chat/src/lib/shown-part.ts';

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

test('a message for the conversation\'s own timeline while another is looked at says both; once, and back when they agree', () => {
  const into = partsNote({}, ['timelines/Short/'], 'timelines/Vertical/');
  assert.deepEqual(into.keep, { shown: 'timelines/Vertical/', meant: ['timelines/Short/'] });
  assert.match(into.note, /^\n\n<studio_note>This message is for `timelines\/Short\/` \(a part of the project in a folder of its own/);
  assert.match(into.note, /`\.\.\/\.\.\/assets\/a\.mp4` in it/);
  assert.match(into.note, /the part this conversation works on: make its changes there\. Studio shows `timelines\/Vertical\/`, which the person is looking at; change that one instead only if this message asks for it/);
  assert.match(into.note, /links Studio gives into it start `timelines\/Vertical\/`/);
  assert.equal(partsNote(into.keep, ['timelines/Short/'], 'timelines/Vertical/').note, '', 'told once');
  assert.match(partsNote(into.keep, ['timelines/Short/'], '').note, /Studio shows the project's own folder, which the person is looking at/);
  /* the project's own, while a timeline is looked at */
  assert.match(partsNote({ shown: 'timelines/Vertical/' }, [''], 'timelines/Vertical/').note, /for the project's own folder, the part this conversation works on/);
  /* back to what is shown: said so */
  const back = partsNote(into.keep, ['timelines/Vertical/'], 'timelines/Vertical/');
  assert.deepEqual(back.keep, { shown: 'timelines/Vertical/' });
  assert.equal(back.note, '\n\n<studio_note>This message is about `timelines/Vertical/`, the part Studio shows, no longer `timelines/Short/`.</studio_note>');
  /* none named, nothing held: what is shown, as before */
  assert.deepEqual(partsNote({ shown: 'timelines/Vertical/' }, [], 'timelines/Vertical/'), { note: '', keep: { shown: 'timelines/Vertical/' } });
  assert.match(partsNote({}, [], 'timelines/Teaser/').note, /Studio now shows `timelines\/Teaser\/`/);
  /* two at once */
  assert.match(partsNote({}, ['', 'timelines/Short/'], '').note, /for the project's own folder and `timelines\/Short\/` \(a part/);
});
