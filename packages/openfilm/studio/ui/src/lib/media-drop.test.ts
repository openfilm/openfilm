import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inNameOrder } from './media-drop.ts';

test('files let go of together go by name, their numbers as numbers', () => {
  const given = ['3.wav', '10.wav', '1.wav', '4.wav', '2.wav'].map((name) => ({ name }));
  assert.deepEqual(inNameOrder(given).map((file) => file.name), ['1.wav', '2.wav', '3.wav', '4.wav', '10.wav']);
  assert.equal(given[0]!.name, '3.wav', 'what was given is left as it is');
  assert.deepEqual(inNameOrder(['/v/旁白 12.mp3', '/v/旁白 2.mp3', '/v/旁白 1.mp3']), ['/v/旁白 1.mp3', '/v/旁白 2.mp3', '/v/旁白 12.mp3']);
});
