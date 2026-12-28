import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { totalmem } from 'node:os';
import test from 'node:test';
import { graphicsMax, MEMORY_MAX_MB, sharedMemory } from './browser-memory.mjs';

test('a graphics process that draws for several browsers may hold as much as theirs, and no more than half the memory', () => {
  assert.equal(graphicsMax(1), MEMORY_MAX_MB);
  for (let windows = 1; windows < 16; windows += 1) {
    assert.ok(graphicsMax(windows + 1) >= graphicsMax(windows));
    assert.ok(graphicsMax(windows) <= Math.max(MEMORY_MAX_MB, totalmem() / 1048576 / 2));
  }
});

test('what a browser holds is told apart: its graphics process, and the others', { skip: process.platform !== 'darwin' }, async (t) => {
  const marker = `--openfilm-browser=${randomUUID()}`;
  const hold = (/** @type {number} */ mb) => `const held = Buffer.alloc(${mb} * 1048576, 1); setInterval(() => held.length, 1000);`;
  /* its own command line may not say what the child's does */
  const child = `require('node:child_process').spawn(process.execPath, ['-e', ${JSON.stringify(hold(300))}, '--', '--type=' + 'gpu-process'], { stdio: 'ignore' })`;
  const tree = spawn(process.execPath, ['-e', `const gpu = ${child}; process.on('SIGTERM', () => { gpu.kill('SIGKILL'); process.exit(); }); ${hold(60)}`, '--', marker], { stdio: 'ignore' });
  t.after(() => tree.kill());
  let read = await sharedMemory(marker);
  for (const until = Date.now() + 10_000; read.graphics < 300 && Date.now() < until;) read = await sharedMemory(marker);
  assert.ok(read.graphics >= 300 && read.graphics < 500, JSON.stringify(read));
  assert.ok(read.others.length === 1 && read.others[0] >= 60 && read.others[0] < 300, JSON.stringify(read));
  assert.deepEqual(await sharedMemory(`--openfilm-browser=${randomUUID()}`), { graphics: 0, others: [] });
});
