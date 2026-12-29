import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keywordAsks, keywordsNamed, LINES_AT_ONCE } from './auto-keywords.ts';

test('a track\'s lines are asked about by number, a long one in parts, its numbers going on', () => {
  const [one, none] = keywordAsks(['五官看着\n都更立体', '好']);
  assert.equal(none, undefined);
  assert.deepEqual(one!.inputs, ['1. 五官看着 都更立体\n2. 好']);
  const two = keywordAsks(Array.from({ length: LINES_AT_ONCE + 1 }, () => 'x'));
  assert.equal(two.length, 2);
  assert.deepEqual(two[1]!.inputs, [`${LINES_AT_ONCE + 1}. x`]);
});

test('an answer is read however it is wrapped; what is no list of words is passed over, no JSON is null', () => {
  assert.deepEqual([...keywordsNamed('Here:\n```json\n{"1": ["五官", 3, ""], "2": "算了", "x": ["a"], "4": []}\n```')!], [[1, ['五官']], [2, ['算了']]]);
  assert.equal(keywordsNamed('no keywords'), null);
  assert.equal(keywordsNamed('{"1": ['), null);
});
