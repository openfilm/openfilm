import assert from 'node:assert/strict';
import { test } from 'node:test';
import { latestOnly } from './latest-only.ts';

const rest = () => new Promise((done) => setTimeout(done, 5));

test('one at a time, those asked meanwhile but the last skipped, one that fails no end of it', async () => {
  const done: number[] = [];
  let go: () => void = () => {};
  const queue = latestOnly(async (n: number) => {
    done.push(n);
    await new Promise<void>((resolve) => { go = resolve; });
    if (n === 1) throw new Error('not shown');
  });
  for (const n of [1, 2, 3, 4]) queue.ask(n);
  await rest();
  assert.deepEqual(done, [1]);
  go();
  await rest();
  assert.deepEqual(done, [1, 4]);
  queue.ask(5);
  queue.drop();
  go();
  await rest();
  assert.deepEqual(done, [1, 4], 'dropped before its turn');
  queue.ask(6);
  await rest();
  assert.deepEqual(done, [1, 4, 6]);
});
