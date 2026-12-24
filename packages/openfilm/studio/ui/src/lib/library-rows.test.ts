import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIBRARY_GROUPS, LIBRARY_KINDS } from './library-kinds.ts';
import { arranged, AS_IT_COMES, asItComes, carried, folded, isAway, orderOf, parseRows, putAway } from './library-rows.ts';

const shownIn = (mode: 'chat' | 'studio', rows = AS_IT_COMES) => LIBRARY_KINDS.filter((kind) => !isAway(rows, mode, kind));

test('Studio begins with all of them, Chat with the eight most people reach for, some of each class', () => {
  assert.deepEqual(shownIn('studio'), LIBRARY_KINDS);
  assert.deepEqual(shownIn('chat'), ['files', 'role', 'fav', 'template', 'music', 'text', 'skill', 'voice']);
  for (const { kinds } of LIBRARY_GROUPS) assert.ok(kinds.some((kind) => !isAway(AS_IT_COMES, 'chat', kind)));
  assert.equal(arranged(AS_IT_COMES, 'chat') || arranged(AS_IT_COMES, 'studio'), false);
});

test('a row is carried before or after another of its class, and of no other', () => {
  const rows = carried(AS_IT_COMES, 'filter', 'template', 'before');
  assert.deepEqual(orderOf(rows, 'ready').slice(0, 3), ['filter', 'template', 'music']);
  assert.deepEqual(orderOf(carried(rows, 'filter', 'music', 'after'), 'ready').slice(0, 3), ['template', 'music', 'filter']);
  assert.equal(orderOf(rows, 'ready').length, 8);
  assert.equal(carried(AS_IT_COMES, 'filter', 'files', 'before'), AS_IT_COMES);
  assert.equal(carried(AS_IT_COMES, 'filter', 'filter', 'before'), AS_IT_COMES);
  assert.ok(arranged(rows, 'chat') && arranged(rows, 'studio'), 'the order is one for both');
});

test('what is put away is each mode\'s own, and is taken out again', () => {
  const rows = putAway(putAway(AS_IT_COMES, 'studio', 'sound', true), 'chat', 'sticker', false);
  assert.equal(shownIn('studio', rows).includes('sound'), false);
  assert.equal(shownIn('chat', rows).includes('sticker'), true);
  assert.equal(isAway(rows, 'studio', 'sticker'), false);
  assert.ok(arranged(rows, 'studio') && arranged(rows, 'chat'));
  const again = asItComes(rows, 'studio');
  assert.deepEqual(shownIn('studio', again), LIBRARY_KINDS);
  assert.equal(shownIn('chat', again).includes('sticker'), true, 'the other mode is left as it is');
  assert.equal(arranged(putAway(rows, 'studio', 'sound', false), 'studio'), false, 'put back by hand is as it comes');
});

test('what storage holds is read back; a kind that came since is last in its class, one that is gone is left out', () => {
  const rows = folded(putAway(carried(AS_IT_COMES, 'voice', 'skill', 'before'), 'chat', 'role', true), 'help', true);
  assert.deepEqual(parseRows(JSON.stringify(rows)), rows);
  assert.deepEqual(folded(rows, 'help', false).shut, []);
  const old = parseRows('{"order":{"help":["connector","tags","skill","skill"],"other":["files"]},"away":{"studio":{"tags":true,"music":"yes","sound":true}},"shut":["mine","nothing"]}');
  assert.deepEqual(orderOf(old, 'help'), ['connector', 'skill', 'voice', 'plugin']);
  assert.deepEqual(old.away, { chat: {}, studio: { sound: true } });
  assert.deepEqual(old.shut, ['mine']);
  for (const raw of [null, 'not json', '3', '[]']) assert.deepEqual(orderOf(parseRows(raw), 'mine'), LIBRARY_GROUPS[0].kinds);
});
