import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onFreePort } from './studio-port.mjs';

const taken = (/** @type {number[]} */ ...ports) => async (/** @type {number} */ port) => {
  if (ports.includes(port)) throw Object.assign(new Error('in use'), { code: 'EADDRINUSE' });
  return port;
};
const quiet = () => {};

test('Studio takes its own port, the same spare one each time that is in use, and any only when both are', async () => {
  assert.equal(await onFreePort([4747, 4787], taken(), quiet), 4747);
  for (let i = 0; i < 2; i++) assert.equal(await onFreePort([4747, 4787], taken(4747), quiet), 4787);
  assert.equal(await onFreePort([4747, 4787], taken(4747, 4787), quiet), 0);
  assert.equal(await onFreePort([4747, null], taken(4747), quiet), 0);
  const told = [];
  await onFreePort([4747, 4747], taken(4747), (line) => told.push(line));
  assert.equal(told.length, 1, 'one port is tried once');
});

test('what is no matter of a port is said, not tried elsewhere', async () => {
  await assert.rejects(onFreePort([4747, 4787], async () => { throw new Error('broken'); }, quiet), /broken/);
});
