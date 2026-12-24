import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearPicked, isPicked, letGo, NOTHING, pickedNow, pressed, renewPicked, setPicked, together, type Pickable } from './library-picked.ts';

const thing = (key: string, single?: string): Pickable => ({ key, ...(single ? { single } : {}) });
const order = ['a', 'b', 'c', 'd', 'e'].map((key) => thing(key));
const keysOf = (list: readonly Pickable[]) => list.map((one) => one.key).join('');

test('Studio: the next one takes its place, ⌘ one more or let go, ⇧ all from the last one pressed', () => {
  let now = pressed(NOTHING, order[1]!, 'one');
  assert.equal(keysOf(now.list), 'b');
  now = pressed(now, order[3]!, 'more');
  assert.equal(keysOf(now.list), 'bd');
  now = pressed(now, order[1]!, 'more');
  assert.equal(keysOf(now.list), 'd');
  now = pressed(pressed(now, order[3]!, 'one'), order[1]!, 'to', order);
  assert.equal(keysOf(now.list), 'bcd');
  now = pressed(now, order[4]!, 'to', order);
  assert.equal(keysOf(now.list), 'de');
  /* from one that is not on this page: as a press alone */
  assert.equal(keysOf(pressed({ list: [thing('x')], anchor: 'x' }, order[2]!, 'to', order).list), 'c');
});

test('one voice, one piece of music at a time among several', () => {
  const music = [thing('m1', 'music'), thing('m2', 'music')];
  let now = pressed(NOTHING, order[0]!, 'more');
  now = pressed(now, music[0]!, 'more');
  now = pressed(now, music[1]!, 'more');
  assert.deepEqual(now.list.map((one) => one.key), ['a', 'm2']);
  assert.deepEqual(together([music[0]!, order[0]!, music[1]!]).map((one) => one.key), ['a', 'm2']);
});

test('the page\'s: let go, told anew, cleared', () => {
  setPicked({ list: [order[0]!, order[1]!], anchor: 'b' });
  assert.equal(isPicked('a'), true);
  letGo(new Set(['a']));
  assert.equal(isPicked('a'), false);
  renewPicked((one) => ({ ...one, single: 'x' }));
  assert.equal(pickedNow().list[0]!.single, 'x');
  /* one given another name goes on being the one ⇧ and the arrows go from */
  renewPicked((one) => ({ ...one, key: `${one.key}2` }));
  assert.deepEqual([pickedNow().list.map((one) => one.key), pickedNow().anchor], [['b2'], 'b2']);
  clearPicked();
  assert.equal(pickedNow().list.length, 0);
});
