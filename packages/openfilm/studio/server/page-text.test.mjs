import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tellWrites } from './atomic.mjs';
import { readPage, revOf, writePage } from './page-text.mjs';

test('a page is written only over the text it was made from, a new one only where there is none, and taken away only as it was', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-page-text-'));
  writeFileSync(join(root, 'title.html'), '<h1>Hi</h1>');
  const { text, rev } = await readPage(root, 'title.html');
  assert.deepEqual([text, rev], ['<h1>Hi</h1>', revOf(Buffer.from('<h1>Hi</h1>'))]);
  const made = await writePage(root, 'title.html', '<h1>Hi</h1><h1>Hi</h1>', rev);
  assert.equal(made.rev, revOf(Buffer.from('<h1>Hi</h1><h1>Hi</h1>')));
  await assert.rejects(writePage(root, 'title.html', '<p>late</p>', rev), /changed since/, 'written meanwhile: refused');
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), '<h1>Hi</h1><h1>Hi</h1>');
  await assert.rejects(writePage(root, 'title.html', 'x', null), /there already/);
  await writePage(root, 'scenes/title-2.html', '<p>own</p>', null);
  assert.equal(readFileSync(join(root, 'scenes/title-2.html'), 'utf8'), '<p>own</p>');
  await assert.rejects(readPage(root, 'notes.txt'), /a page \(\.html\), a color file/);
  /* the film's description, its README.md at the top (as Publish writes it); one in a folder is not it */
  const readme = await writePage(root, 'README.md', '# Rain\n\nHow it was made.', null);
  assert.equal((await readPage(root, 'README.md')).rev, readme.rev);
  await assert.rejects(writePage(root, 'docs/README.md', 'x', null), /README\.md of the project/);
  /* a color file, as the inspector writes a clip's grade */
  const color = await writePage(root, 'looks/shot-s1.ctf', '<ProcessList version="2.5" id="shot-s1"/>', null);
  assert.equal((await readPage(root, 'looks/shot-s1.ctf')).rev, color.rev);
  await assert.rejects(readPage(root, '../title.html'), /not a path inside/);
  await assert.rejects(writePage(root, 'scenes/title-2.html', null, revOf(Buffer.from('<p>other</p>'))), /changed since/, 'taken away only as it was written');
  assert.ok(existsSync(join(root, 'scenes/title-2.html')));
});

test('only one writer can replace a revision, including through another spelling of the path', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-page-race-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (let i = 0; i < 10; i++) {
    const path = `shot-${i}.ctf`;
    writeFileSync(join(root, path), 'original');
    const { rev } = await readPage(root, path);
    const [first, second] = await Promise.allSettled([
      writePage(root, path, 'first', rev),
      writePage(root, `./looks/../${path}`, 'second', rev),
    ]);
    assert.equal(first.status, 'fulfilled');
    assert.equal(second.reason?.status, 409);
    await assert.rejects(writePage(root, path, 'late', rev), { status: 409 });
    assert.deepEqual(await readPage(root, path), { text: 'first', rev: first.value.rev });
  }
});

test('creation and deletion share the queue through linked directories, even for a new subfolder', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-page-create-'));
  const trash = process.env.OPENFILM_TRASH_DIR;
  process.env.OPENFILM_TRASH_DIR = join(root, 'trash');
  t.after(() => {
    if (trash === undefined) delete process.env.OPENFILM_TRASH_DIR;
    else process.env.OPENFILM_TRASH_DIR = trash;
    rmSync(root, { recursive: true, force: true });
  });
  mkdirSync(join(root, 'looks'));
  symlinkSync(join(root, 'looks'), join(root, 'alias'), 'junction');
  const path = 'looks/new/shot.ctf', alias = 'alias/new/shot.ctf';
  const [created] = await Promise.all([
    writePage(root, path, 'first', null),
    assert.rejects(writePage(root, alias, 'second', null), { status: 409 }),
  ]);
  await Promise.all([
    writePage(root, alias, null, created.rev),
    assert.rejects(writePage(root, path, 'late', created.rev), { status: 409 }),
  ]);
  assert.equal(existsSync(join(root, path)), false);
  await writePage(root, path, 'again', null);
  assert.equal(readFileSync(join(root, alias), 'utf8'), 'again');
});

test('a failed replacement releases queued writers and does not hold up another file', { timeout: 10000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-page-queue-'));
  const started = Promise.withResolvers(), release = Promise.withResolvers();
  t.after(() => {
    release.resolve();
    tellWrites(null);
    rmSync(root, { recursive: true, force: true });
  });
  tellWrites({
    wants: (path) => path.endsWith('held.html'),
    wrote: async (_, bytes) => {
      if (bytes.toString() !== 'fail') return;
      started.resolve();
      await release.promise;
      throw new Error('injected failure');
    },
  });
  const failed = assert.rejects(writePage(root, 'held.html', 'fail', null), /injected failure/);
  await started.promise;
  const retry = writePage(root, 'held.html', 'retry', null);
  await writePage(root, 'other.html', 'independent', null);
  assert.equal(readFileSync(join(root, 'other.html'), 'utf8'), 'independent');
  release.resolve();
  await Promise.all([failed, retry]);
  assert.equal(readFileSync(join(root, 'held.html'), 'utf8'), 'retry');
});

test('a page not in UTF-8 is written back byte for byte, its own bytes kept; a mark at the start of one in UTF-8 too', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-page-bytes-'));
  writeFileSync(join(root, 'p.html'), Buffer.from('<meta charset="windows-1252"><h1 id="t">Caf\xe9 \x93q\x94</h1>', 'latin1'));
  const { text, rev } = await readPage(root, 'p.html');
  await writePage(root, 'p.html', text.replace('</h1>', '</h1><h1 id="t-copy">x</h1>'), rev);
  assert.deepEqual(readFileSync(join(root, 'p.html')), Buffer.from('<meta charset="windows-1252"><h1 id="t">Caf\xe9 \x93q\x94</h1><h1 id="t-copy">x</h1>', 'latin1'));
  const again = await readPage(root, 'p.html');
  await assert.rejects(writePage(root, 'p.html', `${again.text}<p>\u2713</p>`, again.rev), /not written in UTF-8/);
  writeFileSync(join(root, 'u.html'), Buffer.from('\ufeff<h1>é</h1>', 'utf8'));
  const u = await readPage(root, 'u.html');
  await writePage(root, 'u.html', `${u.text}<p>✓</p>`, u.rev);
  assert.deepEqual(readFileSync(join(root, 'u.html')), Buffer.from('\ufeff<h1>é</h1><p>✓</p>', 'utf8'));
});

test('writePage replaces the file atomically: a failure before rename leaves the old bytes whole and no temp files behind', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-page-atomic-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const original = '<h1>Original</h1>\n';
  writeFileSync(join(root, 'title.html'), original);
  const { rev } = await readPage(root, 'title.html');
  tellWrites({
    wants: (p) => p.endsWith('title.html'),
    wrote: () => { throw new Error('injected failure before rename'); },
  });
  try {
    await assert.rejects(writePage(root, 'title.html', '<h1>Half</h1>', rev), /injected failure/);
  } finally {
    tellWrites(null);
  }
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), original, 'old page intact when atomic replace fails');
  assert.deepEqual(readdirSync(root).filter((n) => n.endsWith('.tmp')), [], 'no leftover temp files');
  const again = await readPage(root, 'title.html');
  await writePage(root, 'title.html', '<h1>Updated</h1>\n', again.rev);
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), '<h1>Updated</h1>\n');
});

for (const mode of ['replace', 'create', 'undo', 'remove', 'placed']) {
  test(`color conflict: ${mode} preserves another writer and refuses a stale receipt`, async (t) => {
    const root = mkdtempSync(join(tmpdir(), 'of-color-race-'));
    const file = 'shot.ctf', path = join(root, file);
    const trash = process.env.OPENFILM_TRASH_DIR;
    process.env.OPENFILM_TRASH_DIR = join(root, 'trash');
    t.after(() => {
      tellWrites(null);
      if (trash === undefined) delete process.env.OPENFILM_TRASH_DIR;
      else process.env.OPENFILM_TRASH_DIR = trash;
      rmSync(root, { recursive: true, force: true });
    });
    if (mode !== 'create') writeFileSync(path, '0.3');
    const external = () => writeFileSync(path, '-1');
    tellWrites({ wants: p => p === path, wrote: mode === 'placed' ? () => {} : external,
      placed: mode === 'placed' ? external : () => assert.fail('must refuse before placement') });
    const result = await writePage(root, file, mode === 'remove' ? null : '1.25', mode === 'create' ? null : revOf('0.3'),
      { undo: mode === 'undo' || mode === 'remove' }).catch(e => e);
    assert.equal(readFileSync(path, 'utf8'), '-1');
    assert.equal(result.status, 409);
    assert.deepEqual(readdirSync(root), [file]);
    tellWrites(null);
    assert.deepEqual(await writePage(root, file, 'retry', revOf('-1')), { rev: revOf('retry') });
  });
}
