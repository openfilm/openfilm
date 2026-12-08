// The app's own agent never writes a whole file over a change it has not seen (stale-writes.mjs; River, 2026-12-05:
// "我们各个情况都能做好吗": two conversations, or the person and an agent, on one project at once).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { staleWrites, toolPath } from './stale-writes.mjs';

test('a whole write goes over a file only as the agent last read or wrote it; a new file freely', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-stale-'));
  try {
    const guard = staleWrites();
    writeFileSync(join(dir, 'page.html'), '<h1>one</h1>\n');
    assert.equal(await guard.refuse('new.html', dir), null, 'a new file');
    assert.match(await guard.refuse('page.html', dir), /not read it in this conversation\. Here it is as it is now;[^]*\n\n<h1>one<\/h1>\n$/, 'never read: refused, with the file as it is');
    assert.equal(await guard.refuse('page.html', dir), null, 'the refusal gave it whole: its next write goes');
    await guard.saw('page.html', dir);
    assert.equal(await guard.refuse('page.html', dir), null, 'read, unchanged');
    /* another conversation's agent (or the person) changes it */
    writeFileSync(join(dir, 'page.html'), '<h1>one</h1>\n<p>theirs</p>\n');
    assert.match(await guard.refuse(join(dir, 'page.html'), dir), /changed since you last read it[^]*so their change stays:\n\n<h1>one<\/h1>\n<p>theirs<\/p>\n$/);
    await guard.saw('@page.html', dir);
    assert.equal(await guard.refuse('./page.html', dir), null, 'read again: it may');
    /* its own write is what it has */
    writeFileSync(join(dir, 'page.html'), '<h1>mine</h1>\n');
    await guard.saw('page.html', dir);
    assert.equal(await guard.refuse('page.html', dir), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a refused write gives a file only as a read would: past 50 KB, or not text, it is to be read', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-stale-'));
  try {
    const guard = staleWrites();
    writeFileSync(join(dir, 'big.html'), 'x'.repeat(50 * 1024 + 1));
    writeFileSync(join(dir, 'pic.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1]));
    for (const name of ['big.html', 'pic.png']) {
      const why = await guard.refuse(name, dir);
      assert.match(why, /not read it in this conversation\. Read it first, then change it with edit/);
      assert.ok(why.length < 300, name);
      assert.ok(await guard.refuse(name, dir), `${name}: still to be read`);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a path as a tool names it', () => {
  /* as this system writes it: on Windows /p is on the drive of the folder the app runs in (D:\p) */
  assert.equal(toolPath('@a/b.html', '/p'), resolve('/p', 'a', 'b.html'));
  assert.equal(toolPath('~/x', '/p'), join(homedir(), 'x'));
  assert.equal(toolPath('/abs/../q', '/p'), resolve('/q'));
});
