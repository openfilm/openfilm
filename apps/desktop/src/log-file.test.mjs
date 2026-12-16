import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { logFile } from './log-file.mjs';

const folder = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-log-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');

test('what the app says waits a moment and goes in one write, in the order said (#680)', async (t) => {
  const file = join(folder(t), 'logs', 'studio.log');
  const log = logFile(file, { wait: 40 });
  /* a burst, as a Studio failing each request says it: none of it written as it comes */
  for (let i = 0; i < 500; i += 1) log.write(`Error: no frame ${i}\n    at frame (derived.mjs:1:1)\n`);
  assert.equal(read(file), '');
  await new Promise((r) => setTimeout(r, 120));
  const text = read(file);
  assert.equal(text.split('\n').filter(Boolean).length, 1000);
  assert.ok(text.startsWith('Error: no frame 0\n') && text.endsWith('Error: no frame 499\n    at frame (derived.mjs:1:1)\n'));
  log.close();
});

test('the log goes on from what it had; flush writes what waits at once, and so does what is more than waits', (t) => {
  const file = join(folder(t), 'studio.log');
  writeFileSync(file, 'before\n');
  const log = logFile(file, { wait: 60_000, most: 100 });
  log.write('launch: ready\n');
  assert.equal(read(file), 'before\n');
  log.flush();
  assert.equal(read(file), 'before\nlaunch: ready\n');
  log.write('x'.repeat(150));
  assert.equal(read(file).length, 'before\nlaunch: ready\n'.length + 150, 'more than may wait: written without waiting');
  log.write('the last line\n');
  log.close();
  assert.ok(read(file).endsWith('the last line\n'), 'closing writes what waited');
});

test('a log larger than it may be starts again, the one before kept beside it once', (t) => {
  const dir = folder(t);
  const file = join(dir, 'studio.log');
  const log = logFile(file, { max: 1000 });
  const write = (n) => { log.write(`${String(n).padStart(3, '0')} ${'x'.repeat(95)}\n`); log.flush(); };
  for (let i = 0; i < 25; i += 1) write(i);
  log.close();
  const now = read(file), before = read(join(dir, 'studio.1.log'));
  assert.ok(now.length <= 1000 && now.length > 0);
  assert.ok(before.length <= 1000 && before.length > 0);
  assert.ok(now.startsWith('020 ') && now.endsWith(`024 ${'x'.repeat(95)}\n`), 'the newest in the log');
  assert.ok(before.startsWith('010 ') && before.endsWith(`019 ${'x'.repeat(95)}\n`), 'the ten before in the one before; older ones gone');
});

test('a log that cannot be written says nothing and stops nothing', (t) => {
  const dir = folder(t);
  writeFileSync(join(dir, 'a file'), '');
  const log = logFile(join(dir, 'a file', 'studio.log'), { wait: 10 });
  assert.doesNotThrow(() => { log.write('lost\n'); log.flush(); log.close(); });
});
