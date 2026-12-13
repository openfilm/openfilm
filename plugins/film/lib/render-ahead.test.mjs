import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareInOrder } from './render-ahead.mjs';

test('copies follow first use and a draw and a preload share the same result', async () => {
  const a = Promise.withResolvers(), b = Promise.withResolvers();
  const calls = [];
  const q = prepareInOrder(new Map([['last', 8], ['second', 1], ['first', 0.3], ['alsoLast', 8]]), async files => {
    calls.push(files);
    await (calls.length === 1 ? a : b).promise;
  });
  await Promise.resolve();
  assert.deepEqual(calls, [['first', 'second']]);
  assert.equal(q.at(0.299), undefined);
  assert.equal(q.at(0.3), q.at(1));
  assert.equal(q.file('first'), q.file('second'));
  assert.notEqual(q.at(8), q.at(1));
  assert.equal(q.file('unknown'), undefined);
  a.resolve();
  await q.at(7.99);
  assert.deepEqual(calls[1], ['last', 'alsoLast']);
  b.resolve();
  await q.at(8);
  await q.close();
});

test('cancel and close stop pending copies and release every waiter', async () => {
  for (const close of [false, true]) {
    const controller = new AbortController();
    let started = 0;
    const q = prepareInOrder(new Map([['a', 1], ['b', 2], ['c', 3]]), (_, signal) => {
      started++;
      return new Promise((_, fail) => signal.addEventListener('abort', () => fail(signal.reason), { once: true }));
    }, controller.signal);
    await Promise.resolve();
    if (!close) controller.abort();
    await q.close();
    await assert.rejects(q.file('a'), { name: 'AbortError' });
    await assert.rejects(q.at(3), { name: 'AbortError' });
    assert.equal(started, 1);
  }
});

test('an unreadable copy cannot let a later chunk draw from a different source', async () => {
  const q = prepareInOrder(new Map([['a', 2], ['b', 2], ['c', 3]]), async () => { throw new Error('cannot prepare'); });
  await assert.rejects(q.file('a'), /cannot prepare/);
  await assert.rejects(q.at(3), /cannot prepare/);
  await q.close();
});

test('a nested page can read a later clip without waiting behind the rest of the film', async () => {
  const start = Promise.withResolvers(), middle = Promise.withResolvers();
  const calls = [];
  const q = prepareInOrder(new Map([['a', 1], ['b', 2], ['c', 3], ['d', 4], ['e', 5]]), async files => {
    calls.push(files);
    if (files.includes('a')) await start.promise;
    if (files.includes('c')) await middle.promise;
  });
  const requested = q.file('e');
  start.resolve();
  await requested;
  assert.deepEqual(calls, [['a', 'b'], ['e'], ['c', 'd']]);
  let ready = false;
  q.at(5).then(() => { ready = true; });
  await new Promise(setImmediate);
  assert.equal(ready, false);
  middle.resolve();
  await q.at(5);
  await q.close();
});
