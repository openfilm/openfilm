// One program at a time in a project's versions (history-lock.mjs): what waits, what is passed over, what is told.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir, uptime } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { lockPath, withHistoryLock } from './history-lock.mjs';

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const busy = () => Object.assign(new Error('busy'), { code: 'busy' });
const folder = (t) => { const root = mkdtempSync(join(tmpdir(), 'of-lock-')); t.after(() => rmSync(root, { recursive: true, force: true })); return root; };
const MODULE = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'history-lock.mjs')).href;
/** A value as it is written into code. */
const inCode = (value) => JSON.stringify(value).replace(/[<>\u2028\u2029]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`);
/** Another program: `code` with the lock's functions, its first line of output awaited. */
async function program(t, code) {
  const child = spawn(process.execPath, ['--input-type=module', '-e', `import { lockPath, withHistoryLock } from ${inCode(MODULE)}; const busy = () => new Error('busy'); ${code}`], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => child.kill('SIGKILL'));
  let said = '';
  child.stdout.on('data', (d) => { said += d; });
  const ended = new Promise((done) => child.on('close', done));
  while (!said.includes('\n')) await Promise.race([wait(10), ended]);
  return { child, ended, said: () => said };
}

test('one at a time, whoever asks; the file goes when the work is done, or fails', async (t) => {
  const root = folder(t);
  const order = [];
  const work = (name, ms) => withHistoryLock(root, async () => { order.push(`${name} in`); await wait(ms); order.push(`${name} out`); return name; }, { busy });
  assert.deepEqual(await Promise.all([work('a', 60), wait(10).then(() => work('b', 1))]), ['a', 'b']);
  assert.deepEqual(order, ['a in', 'a out', 'b in', 'b out']);
  await assert.rejects(withHistoryLock(root, async () => { throw new Error('mine'); }, { busy }), /mine/);
  assert.equal(existsSync(lockPath(root)), false);
});

test('another program at work is waited for, and told after `wait`', async (t) => {
  const root = folder(t);
  const other = await program(t, `await withHistoryLock(${inCode(root)}, async () => { console.log('in'); await new Promise((r) => setTimeout(r, 700)); }, { busy });`);
  await assert.rejects(withHistoryLock(root, async () => {}, { wait: 200, busy }), { code: 'busy' });
  assert.equal(await withHistoryLock(root, async () => 'after', { busy }), 'after');
  await other.ended;
  assert.deepEqual(readdirSync(dirname(lockPath(root))), []);
});

test('a program that stopped leaves its lock: passed over at once', async (t) => {
  const root = folder(t);
  const other = await program(t, `await withHistoryLock(${inCode(root)}, async () => { console.log('in'); await new Promise((r) => setTimeout(r, 60_000)); }, { busy });`);
  assert.equal(JSON.parse(readFileSync(lockPath(root), 'utf8')).pid, other.child.pid);
  other.child.kill('SIGKILL');
  await other.ended;
  const from = Date.now();
  assert.equal(await withHistoryLock(root, async () => 'mine', { busy }), 'mine');
  assert.ok(Date.now() - from < 3_000);
});

test('a lock of another computer, or one cut short, is passed over once nobody touches it; one that is touched is not', async (t) => {
  const root = folder(t);
  mkdirSync(dirname(lockPath(root)), { recursive: true });
  /* an hour old by its date: a clock that differs says nothing, only that it changes does */
  for (const text of [JSON.stringify({ pid: 1, host: `${hostname()}-other`, token: 'x' }), '']) {
    writeFileSync(lockPath(root), text);
    utimesSync(lockPath(root), new Date(Date.now() - 3_600_000), new Date(Date.now() - 3_600_000));
    await assert.rejects(withHistoryLock(root, async () => {}, { wait: 400, busy }), { code: 'busy' });
    assert.equal(readFileSync(lockPath(root), 'utf8'), text, 'left as it was');
  }
});

test('whose a lock is: one cut short goes after a moment, one from before this computer started at once, one of a program this computer cannot know stays', async (t) => {
  const root = folder(t);
  const path = lockPath(root);
  mkdirSync(dirname(path), { recursive: true });
  const took = async (o) => { const from = Date.now(); await withHistoryLock(root, async () => {}, { busy, ...o }); return Date.now() - from; };
  /* killed after it made the file and before it wrote in it */
  writeFileSync(path, '');
  const ms = await took();
  assert.ok(ms > 2_000 && ms < 12_000, `${ms} ms`);
  const here = `${hostname()} ${process.platform}`, started = Date.now() - uptime() * 1000;
  /* the power went: its number is another program's by now */
  writeFileSync(path, JSON.stringify({ pid: process.pid, host: here, started: started - 9e6, token: 'before' }));
  utimesSync(path, new Date(started - 3_600_000), new Date(started - 3_600_000));
  assert.ok(await took() < 2_000);
  /* another system on this computer, and another computer of the same name: at work, though no program here has the number */
  for (const holder of [{ host: `${hostname()} another`, started }, { host: here, started: started - 9e6 }]) {
    writeFileSync(path, JSON.stringify({ pid: 3_999_999, token: 'other', ...holder }));
    const touch = setInterval(() => { const now = new Date(); utimesSync(path, now, now); }, 200);
    await assert.rejects(withHistoryLock(root, async () => {}, { wait: 1_500, busy }), { code: 'busy' });
    clearInterval(touch);
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).token, 'other');
  }
});

test('a lock that cannot be written is said, and none is left for the next to wait for', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'by the rights of a folder' }, async (t) => {
  const root = folder(t);
  mkdirSync(dirname(lockPath(root)), { recursive: true });
  chmodSync(dirname(lockPath(root)), 0o500);
  await assert.rejects(withHistoryLock(root, async () => {}, { busy }), { code: 'EACCES' });
  chmodSync(dirname(lockPath(root)), 0o700);
  assert.deepEqual(readdirSync(dirname(lockPath(root))), []);
});

test('programs stopped again and again while they hold it: the next takes it over, never two at once', async (t) => {
  const root = folder(t);
  const log = join(root, 'log');
  const dead = await program(t, "console.log(process.pid);");
  await dead.ended;
  /* each now and then leaves a lock of a program that is gone behind, as one killed does */
  const code = `import { appendFileSync, closeSync, openSync, unlinkSync, writeFileSync } from 'node:fs'; import { hostname, uptime } from 'node:os'; console.log('up');
    const root = ${inCode(root)}, log = ${inCode(log)}, until = Date.now() + 4000;
    while (Date.now() < until) {
      await withHistoryLock(root, async () => {
        let fd; try { fd = openSync(log + '.in', 'wx'); } catch { appendFileSync(log, 'TWO\\n'); return; }
        await new Promise((r) => setTimeout(r, 2 + Math.random() * 8)); closeSync(fd); unlinkSync(log + '.in'); appendFileSync(log, 'one\\n');
      }, { busy });
      if (Math.random() < 0.5) try { writeFileSync(lockPath(root), JSON.stringify({ pid: ${dead.said().trim()}, host: hostname() + ' ' + process.platform, started: Date.now() - uptime() * 1000, token: 'dead' + Math.random() }), { flag: 'wx' }); } catch {}
    }`;
  const all = await Promise.all(Array.from({ length: 5 }, () => program(t, code)));
  assert.deepEqual(await Promise.all(all.map((p) => p.ended)), [0, 0, 0, 0, 0]);
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(lines.filter((l) => l === 'TWO').length, 0);
  assert.ok(lines.length > 20, `${lines.length} times`);
});

test('six programs at once: none is inside with another, none is refused', async (t) => {
  const root = folder(t);
  const log = join(root, 'log');
  const code = `import { appendFileSync } from 'node:fs'; console.log('up');
    for (let i = 0; i < 8; i++) await withHistoryLock(${inCode(root)}, async () => { appendFileSync(${inCode(log)}, 'in ' + process.pid + '\\n'); await new Promise((r) => setTimeout(r, 4)); appendFileSync(${inCode(log)}, 'out ' + process.pid + '\\n'); }, { busy });`;
  const all = await Promise.all(Array.from({ length: 6 }, () => program(t, code)));
  assert.deepEqual(await Promise.all(all.map((p) => p.ended)), [0, 0, 0, 0, 0, 0]);
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  assert.equal(lines.length, 96);
  for (let i = 0; i < lines.length; i += 2) assert.deepEqual([lines[i].split(' ')[0], lines[i + 1]], ['in', lines[i].replace('in', 'out')]);
});
