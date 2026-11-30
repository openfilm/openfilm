import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encoderWait } from './encoder-wait.mjs';

test('an encoder operation that never settles fails with the hardware fallback error', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const wait = encoderWait(new Promise(() => {}), { timeoutMs: 60_000 });
  const failure = assert.rejects(wait, error => error.code === 'ENCODER_STALLED' && /^ffmpeg: encoder stopped responding for 60 s$/.test(error.message));
  t.mock.timers.tick(60_000);
  await failure;
});

test('successful writes and encoder failures clear their deadlines', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  assert.equal(await encoderWait(Promise.resolve(7)), 7);
  const error = new Error('ffmpeg: driver failed');
  await assert.rejects(encoderWait(Promise.reject(error)), e => e === error);
  t.mock.timers.tick(120_000);
});

test('cancellation interrupts a blocked write or final encoder flush immediately', async () => {
  const stop = new AbortController();
  const wait = encoderWait(new Promise(() => {}), { signal: stop.signal });
  const failure = assert.rejects(wait, /cancelled/);
  stop.abort();
  await failure;
  await assert.rejects(encoderWait(Promise.resolve(), { signal: stop.signal }), /cancelled/);
});

test('an encoder still writing frames out is waited for however long it takes; one that stops is not', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
  const alive = { at: 0 };
  let failed = null, done = false;
  const flushed = encoderWait(new Promise(() => {}), { timeoutMs: 60_000, alive }).then(() => { done = true; }, (e) => { failed = e; });
  /* a frame out every 10 s for three minutes: x264 at master quality flushing a 4K part of a film in grain */
  for (let s = 10; s <= 180; s += 10) { t.mock.timers.tick(10_000); alive.at = Date.now(); await Promise.resolve(); }
  assert.equal(failed, null, 'working: not stopped');
  assert.equal(done, false);
  t.mock.timers.tick(59_000);
  await Promise.resolve();
  assert.equal(failed, null);
  t.mock.timers.tick(1_000);
  await flushed;
  assert.equal(failed?.code, 'ENCODER_STALLED', 'a minute without a frame: stopped');
});
