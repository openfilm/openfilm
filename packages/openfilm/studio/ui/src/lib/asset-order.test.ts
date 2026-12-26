import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAssetOrder, placed, stepped } from './asset-order.ts';

test('what was placed comes first in its order, what came since after it, what is gone is left out', () => {
  assert.deepEqual(placed(['a', 'b', 'c'], undefined), ['a', 'b', 'c']);
  assert.deepEqual(placed(['a', 'b', 'c', 'new'], ['c', 'gone', 'a', 'b']), ['c', 'a', 'b', 'new']);
});

test('a step up or down, and none past the ends', () => {
  assert.deepEqual(stepped(['a', 'b', 'c'], 'b', -1), ['b', 'a', 'c']);
  assert.deepEqual(stepped(['a', 'b', 'c'], 'b', 1), ['a', 'c', 'b']);
  assert.equal(stepped(['a', 'b', 'c'], 'a', -1), null);
  assert.equal(stepped(['a', 'b', 'c'], 'c', 1), null);
});

test('storage: only lists of names it knows, each name once', () => {
  assert.deepEqual(parseAssetOrder(null), {});
  assert.deepEqual(parseAssetOrder('{"materials":["music",3,"music","text"],"other":["x"],"files":"no"}'), { materials: ['music', 'text'] });
  assert.deepEqual(parseAssetOrder('not json'), {});
});
