import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PreviewCopies } from './preview-copies.mjs';

test('twenty projects share a single copy slot and requested frames go before the next card', async () => {
  const queue = new PreviewCopies();
  const order = [];
  let active = 0, peak = 0;
  const copy = (id) => async () => {
    peak = Math.max(peak, ++active);
    order.push(id);
    await new Promise(resolve => setImmediate(resolve));
    active--;
  };
  const cards = Array.from({ length: 20 }, (_, i) => queue.run(true, copy(i)));
  await Promise.all([...cards, queue.run(false, copy('frame'))]);
  assert.equal(peak, 1);
  assert.deepEqual(order, [0, 'frame', ...Array.from({ length: 19 }, (_, i) => i + 1)]);
  await queue.close();
});

test('shutdown cancels the active copy, waits for cleanup and discards both queues', async () => {
  const queue = new PreviewCopies();
  const started = Promise.withResolvers();
  let cleaned = false;
  const copy = queue.run(true, async signal => {
    started.resolve();
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
    await new Promise(resolve => setImmediate(resolve));
    cleaned = true;
  });
  await started.promise;
  const checks = [copy, queue.run(true, () => assert.fail()), queue.run(false, () => assert.fail())]
    .map(p => assert.rejects(p, { name: 'AbortError' }));
  await queue.close();
  assert.ok(cleaned);
  await Promise.all(checks);
  await assert.rejects(queue.run(false, () => assert.fail()), { name: 'AbortError' });
});

test('a failed copy does not stop the next project', async () => {
  const queue = new PreviewCopies();
  const refused = queue.run(true, async () => { throw new Error('offline'); });
  let ran = false;
  const next = queue.run(true, async () => { ran = true; });
  await assert.rejects(refused, /offline/);
  await next;
  assert.ok(ran);
  await queue.close();
});
