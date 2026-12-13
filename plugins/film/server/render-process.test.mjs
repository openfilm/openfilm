import assert from 'node:assert/strict';
import test from 'node:test';
import { RendererStoppedError, rendererStopped } from './render-process.mjs';

test('the tray keeps the worker exception when Node appends a stack and version', () => {
  const stderr = 'file:///renderer.mjs:25\nthrow error;\n^\nTypeError [ERR_INVALID_ARG_TYPE]: invalid frame\n    at render (renderer.mjs:25:5)\nNode.js v26.0.0\n';
  assert.equal(rendererStopped(stderr, 1, null).message, 'the renderer stopped (exit 1): TypeError [ERR_INVALID_ARG_TYPE]: invalid frame');
});

test('a signalled worker keeps its encoder message when available', () => {
  assert.equal(rendererStopped('encoder closed the pipe\n', null, 'SIGABRT').message, 'the renderer stopped (SIGABRT): encoder closed the pipe');
  assert.ok(rendererStopped('', null, 'SIGKILL') instanceof RendererStoppedError);
  assert.equal(rendererStopped('', null, 'SIGKILL').message, 'the renderer stopped (SIGKILL)');
});

test('normal worker failures and requests to stop do not qualify for crash recovery', () => {
  assert.equal(rendererStopped('SIGKILL', 1, null).crashed, false);
  assert.equal(rendererStopped('', null, 'SIGTERM').crashed, false);
  assert.equal(rendererStopped('', null, 'SIGKILL').crashed, true);
  assert.equal(rendererStopped('', null, 'SIGSEGV').crashed, true);
});
