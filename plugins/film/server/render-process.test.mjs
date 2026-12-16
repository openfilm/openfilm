import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { RendererStoppedError, rendererStopped, startRenderWorker } from './render-process.mjs';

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
