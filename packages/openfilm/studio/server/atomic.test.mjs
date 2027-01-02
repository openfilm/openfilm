import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { holding } from './atomic.mjs';

async function fixture(t) {
  const root = await fs.mkdtemp(join(tmpdir(), 'of-atomic-'));
  t.after(() => fs.rm(root, { recursive: true, force: true, maxRetries: 5 }));
  const file = join(root, 'data.json');
  return { root, file, lock: file + '.000000000000.tmp', guard: file + '.000000000001.tmp' };
}

test('a live writer still owns a lock older than ten seconds', async t => {
  const { root, file, lock } = await fixture(t);
  const order = [];
  let second;
  await holding(file, async () => {
    const old = new Date(Date.now() - 60_000);
    await fs.utimes(lock, old, old);
    const owner = await fs.readFile(lock, 'utf8');
    second = holding(file, async () => { order.push('second'); });
    await wait(100);
    assert.equal(await fs.readFile(lock, 'utf8'), owner);
    order.push('first');
  });
  await second;
  assert.deepEqual(order, ['first', 'second']);
  assert.deepEqual(await fs.readdir(root), []);
});

test('a writer does not release a successor’s lock even if its own work fails', async t => {
  const { file, lock } = await fixture(t);
  await assert.rejects(holding(file, async () => {
    await fs.writeFile(lock, 'new owner');
    throw new Error('failed');
  }), /failed/);
  assert.equal(await fs.readFile(lock, 'utf8'), 'new owner');
});

test('competing writers recover a dead process and its abandoned recovery guard exactly once', async t => {
  const { file, lock, guard, root } = await fixture(t);
  const module = new URL('./atomic.mjs', import.meta.url).href;
  execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { holding } from ${JSON.stringify(module)};
    await holding(process.argv[1], async () => process.exit(0));
  `, file]);
  await fs.copyFile(lock, guard);
  let active = 0, done = 0;
  await Promise.all(Array.from({ length: 5 }, () => holding(file, async () => {
    assert.equal(++active, 1);
    await wait(10);
    active--;
    done++;
  })));
  assert.equal(done, 5);
  assert.deepEqual(await fs.readdir(root), []);
});

test('a temporary cleanup failure does not strand the lock while this process is alive', async t => {
  const { file, lock, root } = await fixture(t);
  const { rm } = fs;
  let blocked = true;
  t.mock.method(fs, 'rm', async (path, ...args) => {
    if (path === lock && blocked) throw Object.assign(new Error('busy'), { code: 'EIO' });
    return rm(path, ...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  await holding(file, async () => {});
  assert.deepEqual(await fs.readdir(root), ['data.json.000000000000.tmp']);
  blocked = false;
  assert.equal(await holding(file, async () => 'saved'), 'saved');
  assert.deepEqual(await fs.readdir(root), []);
});

test('a lock left by a crash never blocks a file for good: its process number in use again, another name of the computer, nonsense, a guard left too', { timeout: 60_000 }, async t => {
  const here = `${hostname()} ${process.platform}`;
  const left = [
    [JSON.stringify({ host: here, pid: process.ppid, token: 'x' })],
    [JSON.stringify({ host: 'another-name.local ' + process.platform, pid: 1, token: 'x' })],
    ['{"host":'],
    [JSON.stringify({ host: here, pid: process.ppid, token: 'x' }), JSON.stringify({ host: here, pid: process.ppid, token: 'y' })],
  ];
  await Promise.all(left.map(async ([owner, guarding]) => {
    const { root, file, lock, guard } = await fixture(t);
    const old = new Date(Date.now() - 60_000);
    await fs.writeFile(lock, owner);
    if (guarding) { await fs.writeFile(guard, guarding); await fs.utimes(guard, old, old); }
    const began = performance.now();
    assert.equal(await holding(file, async () => 'saved'), 'saved');
    const took = performance.now() - began;
    assert.ok(took > 11_000 && took < 25_000, `${took}`);
    assert.deepEqual(await fs.readdir(root), []);
  }));
});

test('an owner at work longer than that is still waited for', { timeout: 60_000 }, async t => {
  const { file } = await fixture(t);
  const order = [];
  const first = holding(file, async () => { await wait(15_000); order.push('first'); });
  await wait(50);
  await Promise.all([first, holding(file, async () => { order.push('second'); })]);
  assert.deepEqual(order, ['first', 'second']);
});
