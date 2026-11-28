import { test } from 'node:test';
import assert from 'node:assert/strict';
import { letterOf } from './key-press.ts';

test('a letter is read by what it types, or where it sits when it types no Latin letter', () => {
  assert.equal(letterOf({ key: 'J', code: 'KeyJ' }), 'j');
  /* a French keyboard's A is where Q is on a US one: the letter it types counts */
  assert.equal(letterOf({ key: 'a', code: 'KeyQ' }), 'a');
  /* Korean: ㅓ is on J */
  assert.equal(letterOf({ key: 'ㅓ', code: 'KeyJ' }), 'j');
});
