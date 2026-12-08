// A message written while a turn of its conversation runs waits for it, and is not sent into it nor stops it
// (chat/src/lib/queued-messages): a person, 2026-12-05, "我让openfilm修改A内容，后面继续让它修改B内容，但执行B的时候A就停止了".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messageQueue, queuedWords } from '../chat/src/lib/queued-messages.ts';

test('each waits for its conversation\'s turn, in order; another conversation\'s goes as soon as it is free', () => {
  const q = messageQueue();
  q.add('p', 'c1', 'm1', 'B');
  q.add('p', 'c1', 'm2', 'C');
  q.add('p', 'c2', 'm3', 'X');
  q.add('other', 'c1', 'm4', 'elsewhere');
  assert.deepEqual(q.takeReady('p', new Set(['c1', 'c2'])), [], 'both running: none goes');
  assert.deepEqual(q.takeReady('p', new Set(['c1'])).map((x) => x.item), ['X'], 'c2 free');
  assert.deepEqual(q.takeReady('p', new Set()).map((x) => x.item), ['B'], 'one at a time, the first');
  assert.deepEqual(q.takeReady('p', new Set(['c1'])), [], 'B runs now');
  assert.deepEqual(q.takeReady('p', new Set()).map((x) => x.item), ['C']);
  assert.deepEqual(q.list('p'), []);
  assert.deepEqual(q.list('other').map((x) => x.item), ['elsewhere'], 'another project\'s waits for it');
});

test('a turn stopped or failed holds what waits, until the person sends there again; sent at once in its place, not', () => {
  const q = messageQueue();
  q.add('p', 'c1', 'm1', 'B');
  q.ended('p', 'c1', 'done', false);
  assert.equal(q.held('p', 'c1'), false, 'done: it goes on');
  q.ended('p', 'c1', 'stopped', false);
  assert.equal(q.held('p', 'c1'), true);
  assert.deepEqual(q.takeReady('p', new Set()), [], 'held');
  q.release('p', 'c1');
  assert.deepEqual(q.takeReady('p', new Set()).map((x) => x.item), ['B']);
  q.add('p', 'c1', 'm2', 'C');
  q.ended('p', 'c1', 'failed', true);
  assert.equal(q.held('p', 'c1'), false, 'another of it runs already (one sent at once): not held');
  q.ended('p', 'c2', 'stopped', false);
  assert.equal(q.held('p', 'c2'), false, 'nothing waits there: nothing held');
});

test('one taken out goes once; every change is told', () => {
  const q = messageQueue();
  let told = 0;
  const stop = q.subscribe(() => { told += 1; });
  q.add('p', 'c1', 'm1', 'B');
  const v = q.version();
  assert.equal(q.remove('p', 'm1')?.item, 'B');
  assert.equal(q.remove('p', 'm1'), null);
  assert.ok(q.version() > v);
  stop();
  q.add('p', 'c1', 'm2', 'C');
  assert.equal(told, 2);
});

test('its words: a reference by its name', () => {
  assert.equal(queuedWords('make [1: Intro clip](openfilm://x)  faster\nand [2: logo.png] bigger'), 'make Intro clip faster and logo.png bigger');
});
