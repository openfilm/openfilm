import { test } from 'node:test';
import assert from 'node:assert/strict';
import { switchesNote } from '../chat/src/lib/plugin-switches.ts';

const skill = (name, title) => ({ name, ...(title ? { shown: { title: { en: title } } } : {}) });

test('what the person turned on and off since the last message is told with the next one, once', () => {
  /* the first message: the agent's own list says what it has */
  assert.deepEqual(switchesNote(undefined, [skill('film'), skill('media')]), { note: '', keep: ['film', 'media'] });
  assert.deepEqual(switchesNote(['film', 'media'], [skill('media'), skill('film')]), { note: '', keep: ['film', 'media'] }, 'nothing changed');
  /* a title that is its name says nothing more */
  const { note, keep } = switchesNote(['color', 'film', 'media'], [skill('film'), skill('media'), skill('motion', 'Motion')]);
  assert.deepEqual(keep, ['film', 'media', 'motion']);
  assert.equal(note, '\n\n<studio_note>Since your last message the person turned on `motion`: its skill is yours now, read it before you use what it teaches; and turned off `color`: what that skill taught is not yours to use any more.</studio_note>');
  assert.match(switchesNote(['film'], [skill('film'), skill('stage', '3D'), skill('canvas', 'Canvas')]).note, /turned on `canvas`, 3D \(skill `stage`\): their skills are yours now, read them/);
});
