import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LIBRARY_GROUPS, LIBRARY_KINDS } from './library-kinds.ts';
import { arranged, AS_IT_COMES, asItComes, carried, folded, orderOf, parseRows, putAway } from './library-rows.ts';

const shownIn = (rows = AS_IT_COMES) => LIBRARY_KINDS.filter((kind) => !rows.away.includes(kind));

test('it begins with all of them, as they come', () => {
  assert.deepEqual(shownIn(), LIBRARY_KINDS);
  assert.equal(arranged(AS_IT_COMES), false);
});

test('a row is carried before or after another of its class, and of no other', () => {
  const rows = carried(AS_IT_COMES, 'filter', 'template', 'before');
  assert.deepEqual(orderOf(rows, 'ready').slice(0, 3), ['filter', 'template', 'music']);
  assert.deepEqual(orderOf(carried(rows, 'filter', 'music', 'after'), 'ready').slice(0, 3), ['template', 'music', 'filter']);
  assert.equal(orderOf(rows, 'ready').length, 8);
  assert.equal(carried(AS_IT_COMES, 'filter', 'files', 'before'), AS_IT_COMES);
  assert.equal(carried(AS_IT_COMES, 'filter', 'filter', 'before'), AS_IT_COMES);
  assert.ok(arranged(rows));
});

test('what is put away is taken out again, one by one or all at once', () => {
  const rows = putAway(putAway(putAway(AS_IT_COMES, 'sound', true), 'sticker', true), 'sound', true);
  assert.deepEqual(rows.away, ['sticker', 'sound']);
  assert.deepEqual(shownIn(rows), LIBRARY_KINDS.filter((kind) => kind !== 'sound' && kind !== 'sticker'));
  assert.ok(arranged(rows));
  assert.deepEqual(shownIn(asItComes(rows)), LIBRARY_KINDS);
  assert.equal(arranged(putAway(putAway(rows, 'sound', false), 'sticker', false)), false, 'put back by hand is as it comes');
});

test('what storage holds is read back; a kind that came since is last in its class, one that is gone is left out', () => {
  const rows = folded(putAway(carried(AS_IT_COMES, 'music', 'template', 'before'), 'role', true), 'ready', true);
  assert.deepEqual(parseRows(JSON.stringify(rows)), rows);
  assert.deepEqual(folded(rows, 'ready', false).shut, []);
  const old = parseRows('{"order":{"help":["connector","skill"],"mine":["brand","tags","role","role"],"other":["files"]},"away":["tags","voice","sound",3],"shut":["mine","help","nothing"]}');
  assert.deepEqual(old.order, { mine: ['brand', 'role'] });
  assert.deepEqual(orderOf(old, 'mine'), ['brand', 'role', 'files', 'fav']);
  assert.deepEqual(old.away, ['sound']);
  assert.deepEqual(old.shut, ['mine']);
  for (const raw of [null, 'not json', '3', '[]']) assert.deepEqual(orderOf(parseRows(raw), 'mine'), LIBRARY_GROUPS[0].kinds);
});
