import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { classifyUpdateError } from './update-controller.mjs';
import { DEFAULT_REQUEST_TIMEOUT_MS, installRequestTimeout } from './updater-timeout.mjs';

function fakeRequest({ emitAbortedOnAbort = false } = {}) {
  const req = new EventEmitter();
  req.aborted = 0;
  req.abort = () => {
    req.aborted += 1;
    if (emitAbortedOnAbort) req.emit('aborted');
  };
  return req;
}

test('stalled Electron ClientRequest (no socket event) aborts with ETIMEDOUT classified as offline', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const executor = { addTimeOutHandler() {} };
  assert.equal(installRequestTimeout(executor, { timeoutMs: 5_000 }), true);

  const req = fakeRequest({ emitAbortedOnAbort: true });
  const errors = [];
  /* Mirror HttpExecutor.addErrorAndTimeoutHandlers: reject on both timeout and 'aborted' */
  executor.addTimeOutHandler(req, (e) => errors.push(e), 60_000);
  req.on('aborted', () => errors.push(new Error('Request has been aborted by the server')));
  /* Electron's ClientRequest emits 'close' right after end(), before any response arrives */
  req.emit('close');

  t.mock.timers.tick(4_999);
  assert.equal(errors.length, 0);
  assert.equal(req.aborted, 0);

  t.mock.timers.tick(1);
  assert.equal(req.aborted, 1);
  assert.equal(errors[0]?.code, 'ETIMEDOUT', 'first rejection carries ETIMEDOUT before synchronous aborted event');
  assert.equal(classifyUpdateError(errors[0]), 'offline');
});

test('active streaming response resets inactivity timeout on data chunks and completes cleanly', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const executor = { addTimeOutHandler() {} };
  installRequestTimeout(executor, { timeoutMs: 5_000 });

  const req = fakeRequest();
  const res = new EventEmitter();
  const errors = [];
  executor.addTimeOutHandler(req, (e) => errors.push(e), 60_000);
  req.emit('close');

  t.mock.timers.tick(4_000);
  req.emit('response', res);

  for (let i = 0; i < 4; i++) {
    t.mock.timers.tick(4_000);
    res.emit('data', Buffer.from('chunk'));
  }
  res.emit('end');
  t.mock.timers.tick(60_000);

  assert.equal(errors.length, 0);
  assert.equal(req.aborted, 0);
});

test('response that stalls mid-stream times out after inactivity window', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const executor = { addTimeOutHandler() {} };
  installRequestTimeout(executor, { timeoutMs: 5_000 });

  const req = fakeRequest();
  const res = new EventEmitter();
  const errors = [];
  executor.addTimeOutHandler(req, (e) => errors.push(e));
  req.emit('close');

  t.mock.timers.tick(2_000);
  req.emit('response', res);
  t.mock.timers.tick(3_000);
  res.emit('data', Buffer.from('part-1'));
  t.mock.timers.tick(4_999);
  assert.equal(errors.length, 0);

  t.mock.timers.tick(1);
  assert.equal(req.aborted, 1);
  assert.equal(errors[0]?.code, 'ETIMEDOUT');
});

test('redirect, error, or smaller caller timeout are respected and clean up timers', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const executor = { addTimeOutHandler() {} };
  installRequestTimeout(executor);

  /* Smaller caller timeout is honored instead of being raised to DEFAULT_REQUEST_TIMEOUT_MS */
  const shortReq = fakeRequest();
  const shortErrors = [];
  executor.addTimeOutHandler(shortReq, (e) => shortErrors.push(e), 2_000);
  shortReq.emit('close');
  t.mock.timers.tick(2_000);
  assert.equal(shortErrors[0]?.code, 'ETIMEDOUT');
  assert.equal(shortReq.aborted, 1);

  /* Redirect clears the timer cleanly */
  const redirReq = fakeRequest();
  const redirErrors = [];
  executor.addTimeOutHandler(redirReq, (e) => redirErrors.push(e));
  redirReq.emit('redirect');
  t.mock.timers.tick(DEFAULT_REQUEST_TIMEOUT_MS + 10_000);
  assert.equal(redirErrors.length, 0);
  assert.equal(redirReq.aborted, 0);

  assert.equal(installRequestTimeout(null), false);
});
