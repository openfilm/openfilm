import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { setImmediate } from 'node:timers/promises';
import { probeInstalledShell, watchShellInstallation } from './installed-shell.mjs';

function fixture() {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough() });
  const start = Promise.withResolvers();
  const events = [];
  probeInstalledShell(child, async () => {
    events.push('launch');
    await start.promise;
    return { async close() { events.push('close'); } };
  }, () => events.push('ready'));
  return { child, start, events };
}
test('one verified launch releases the waiting queue before recording tools finish', async () => {
  const { child, start, events } = fixture();
  child.stdout.write('Chrome downloa');
  child.stdout.write('ded to /fixture\n');
  child.stdout.write('FFmpeg downloaded to /other\n');
  assert.deepEqual(events, ['launch']);
  start.resolve();
  await setImmediate();
  assert.deepEqual(events, ['launch', 'ready', 'close']);
  child.emit('exit', 0);
});
test('a message without a usable shell never releases the queue', async () => {
  const { child, start, events } = fixture();
  child.stdout.write('Chrome downloaded to /fixture\n');
  start.reject(new Error('not executable'));
  await setImmediate();
  assert.deepEqual(events, ['launch']);
  child.emit('exit', 1);
});
for (const end of ['exit', 'error']) {
  test('late launch after installer ' + end + ' is closed without overriding the result', async () => {
    const { child, start, events } = fixture();
    child.stdout.write('Chrome downloaded to /fixture\n');
    child.emit(end, 1);
    start.resolve();
    await setImmediate();
    assert.deepEqual(events, ['launch', 'close']);
  });
}
test('silent or interrupted output falls back to the installer exit', async () => {
  const { child, events } = fixture();
  child.stdout.write('Downloading Chrome');
  child.stdout.emit('error', new Error('stream closed'));
  child.stdout.end('Chrome downloaded to /fixture\n');
  child.emit('exit', 0);
  await setImmediate();
  assert.deepEqual(events, []);
});

function monitored() {
  const child = Object.assign(new EventEmitter(), { stdout: new PassThrough() });
  const start = Promise.withResolvers();
  const results = [];
  watchShellInstallation(child, () => start.promise, (message) => results.push(message));
  child.stdout.write('Chrome downloaded to /fixture\n');
  return { child, start, results };
}
test('a recording helper failure cannot undo a verified shell or send a second notice', async () => {
  const { child, start, results } = monitored();
  start.resolve({ async close() { throw new Error('already closed'); } });
  await setImmediate();
  assert.deepEqual(results, [null]);
  child.emit('exit', 1);
  assert.deepEqual(results, [null]);
});
test('a helper that fails during launch accepts the shell proof without waiting for cleanup', async () => {
  const { child, start, results } = monitored();
  let closes = 0;
  child.emit('exit', 1);
  assert.deepEqual(results, []);
  start.resolve({ close() { closes++; return new Promise(() => {}); } });
  await setImmediate();
  assert.equal(closes, 1);
  assert.deepEqual(results, [null]);
});
test('a rejected launch preserves the real installer failure', async () => {
  const { child, start, results } = monitored();
  child.emit('exit', 1);
  start.reject(new Error('not executable'));
  await setImmediate();
  assert.deepEqual(results, ['the download stopped (1)']);
});
test('a late browser closes without overriding an expired grace period', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { child, start, results } = monitored();
  child.emit('exit', 1);
  t.mock.timers.tick(2000);
  assert.deepEqual(results, ['the download stopped (1)']);
  let closes = 0;
  start.resolve({ async close() { closes++; } });
  await setImmediate();
  assert.equal(closes, 1);
  assert.deepEqual(results, ['the download stopped (1)']);
});
test('a process error followed by an exit settles exactly once', async () => {
  const { child, start, results } = monitored();
  child.emit('error', new Error('installer failed'));
  child.emit('exit', 0);
  start.reject(new Error('launch failed'));
  await setImmediate();
  assert.deepEqual(results, ['installer failed']);
});
