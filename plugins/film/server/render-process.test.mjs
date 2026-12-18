import assert from 'node:assert/strict';
import { EventEmitter, getEventListeners, once } from 'node:events';
import test from 'node:test';
import { prepareRenderWorker, RendererStoppedError, rendererStopped, sampleRenderProgress, startRenderWorker } from './render-process.mjs';

test('fast workers sample progress but preserve rate starts, retries and the last frame', () => {
  let now = 0;
  const seen = [];
  const report = sampleRenderProgress((done, total) => seen.push([done, total]), () => now);
  for (let i = 1; i <= 100; i++) { report(i, 100); now++; }
  assert.deepEqual(seen.splice(0), [[1, 100], [2, 100], [52, 100], [100, 100]]);
  for (const n of [0, 1, 2, 10, 9, 10, 11]) report(n, 100);
  report(12, 120);
  report(13, 120);
  assert.deepEqual(seen, [[0, 100], [1, 100], [9, 100], [10, 100], [12, 120], [13, 120]]);
});

test('only a live idle renderer can be taken, exactly once', () => {
  const stop = new AbortController();
  const worker = Object.assign(new EventEmitter(), { connected: true, kill: () => assert.fail('already in use') });
  const ready = prepareRenderWorker(stop.signal, () => worker);
  assert.equal(ready.take(), worker);
  assert.equal(ready.take(), undefined);
  assert.equal(getEventListeners(stop.signal, 'abort').length, 0);
  assert.equal(worker.listenerCount('error'), 0);
  stop.abort();
  ready.discard();
});

test('an unused renderer is released on cancellation, shutdown or failed preparation', () => {
  for (const reason of ['cancel', 'shutdown', 'discard', 'disconnected']) {
    const stop = new AbortController();
    const kills = [];
    const worker = Object.assign(new EventEmitter(), { connected: true, kill: signal => kills.push(signal) });
    const ready = prepareRenderWorker(stop.signal, () => worker);
    if (reason === 'disconnected') worker.connected = false;
    else if (reason === 'discard') ready.discard();
    else stop.abort(reason);
    assert.equal(ready.take(), undefined);
    ready.discard();
    assert.deepEqual(kills, ['SIGKILL']);
    assert.equal(getEventListeners(stop.signal, 'abort').length, 0);
  }
});

test('a failed or cancelled prelaunch leaves no worker to dispatch', () => {
  const stop = new AbortController();
  assert.equal(prepareRenderWorker(stop.signal, () => { throw new Error('spawn'); }), undefined);
  const worker = Object.assign(new EventEmitter(), { connected: true, kill: () => assert.fail('already closed') });
  const ready = prepareRenderWorker(stop.signal, () => worker);
  worker.emit('close', 1);
  assert.equal(ready.take(), undefined);
  assert.equal(getEventListeners(stop.signal, 'abort').length, 0);
  let launched = false;
  stop.abort();
  assert.equal(prepareRenderWorker(stop.signal, () => { launched = true; }), undefined);
  assert.equal(launched, false);
});

test('the tray keeps the worker exception when Node appends a stack and version', () => {
  const stderr = 'file:///renderer.mjs:25\nthrow error;\n^\nTypeError [ERR_INVALID_ARG_TYPE]: invalid frame\n    at render (renderer.mjs:25:5)\nNode.js v26.0.0\n';
  assert.equal(rendererStopped(stderr, 1, null).message, 'the renderer stopped (exit 1): TypeError [ERR_INVALID_ARG_TYPE]: invalid frame');
});

test('a signalled worker keeps its encoder message when available', () => {
  assert.equal(rendererStopped('encoder closed the pipe\n', null, 'SIGABRT').message, 'the renderer stopped (SIGABRT): encoder closed the pipe');
  assert.ok(rendererStopped('', null, 'SIGKILL') instanceof RendererStoppedError);
  assert.equal(rendererStopped('', null, 'SIGKILL').message, 'the renderer stopped (SIGKILL)');
});

test('a worker that ended says what it ended for', () => {
  assert.equal(rendererStopped('', null, 'SIGKILL').failure, 'passing');
  assert.equal(rendererStopped('', null, 'SIGSEGV').failure, 'passing');
  assert.equal(rendererStopped('', 3221225477, null).failure, 'passing', 'an access violation, as Windows says it');
  assert.equal(rendererStopped('encoder closed the pipe\n', 1, null).failure, 'passing', 'ended from Task Manager, with no error of its own');
  assert.equal(rendererStopped('TypeError: invalid frame\n    at render (renderer.mjs:25:5)\n', 1, null).failure, 'other');
  assert.equal(rendererStopped('', null, 'SIGTERM').failure, 'other');
  assert.equal(rendererStopped('Error: spawn ENOMEM\n', 1, null).failure, 'memory');
  assert.equal(rendererStopped('', 3221225495, null).failure, 'memory', 'STATUS_NO_MEMORY');
  assert.equal(rendererStopped('FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory\n', 134, null).failure, 'passing');
});

test('a worker is told what can still be allocated before it is told what to render', { timeout: 60_000 }, async () => {
  let commit = 5 * 2 ** 30;
  const child = startRenderWorker([], ['ignore', 'ignore', 'ignore', 'ipc'], () => commit);
  try {
    /** @type {any[]} */
    const said = [];
    const send = child.send.bind(child);
    child.send = /** @type {any} */ ((/** @type {any} */ m, /** @type {any} */ ...rest) => { said.push(m); return send(m, ...rest); });
    commit = 2 ** 30;
    while (!said.length) await new Promise((r) => setTimeout(r, 50));
    assert.deepEqual(said[0], { type: 'memory', commit: 2 ** 30 }, 'and again as it changes');
    /* a film that is not there: the worker answers, whatever came before the ask */
    child.send({ args: ['/no/such/film'], opts: { out: '/no/such/film.mp4' } });
    /** @type {any} */
    let answer;
    child.on('message', (/** @type {any} */ m) => { if (m.type === 'failed') answer = m; });
    await once(child, 'exit');
    assert.equal(answer?.failure, 'other');
  } finally { child.kill('SIGKILL'); }
});
