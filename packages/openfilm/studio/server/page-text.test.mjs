import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readdirSync } from 'node:fs';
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

test('film.html (and timelines/*/film.html) cannot be written through writePage unless it parses, and writes are atomic', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-page-film-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const goodFilm = '<!doctype html>\n<html>\n<body>\n<section>\n  <video id="v" src="assets/a.mp4" at="0"></video>\n</section>\n</body>\n</html>\n';
  writeFileSync(join(root, 'film.html'), goodFilm);
  mkdirSync(join(root, 'timelines/T'), { recursive: true });
  writeFileSync(join(root, 'timelines/T/film.html'), goodFilm);

  for (const rel of ['film.html', 'timelines/T/film.html']) {
    const before = readFileSync(join(root, rel));
    const { rev } = await readPage(root, rel);
    const bad = '<!doctype html>\n<html>\n<body>\n<section>\n  <clip src="assets/a.mp4"></clip>\n</section>\n</body>\n</html>';
    await assert.rejects(writePage(root, rel, bad, rev), (e) => e.status === 422 && /film\.html:5:/.test(e.message));
    assert.deepEqual(readFileSync(join(root, rel)), before, `${rel} untouched after refused write`);
    await assert.rejects(writePage(root, rel, '', rev), (e) => e.status === 422);
    assert.deepEqual(readFileSync(join(root, rel)), before, `${rel} not emptied`);
  }

  // Non-UTF-8 (latin1 bytewise) film.html is refused too.
  const latinPath = join(root, 'timelines/L/film.html');
  mkdirSync(join(root, 'timelines/L'), { recursive: true });
  writeFileSync(latinPath, Buffer.from('<meta charset="windows-1252">\n<section><video src="caf\xe9.mp4"></video></section>', 'latin1'));
  const latinBefore = readFileSync(latinPath);
  const latin = await readPage(root, 'timelines/L/film.html');
  await assert.rejects(writePage(root, 'timelines/L/film.html', latin.text, latin.rev), (e) => e.status === 415);
  assert.deepEqual(readFileSync(latinPath), latinBefore);

  // A failure before the atomic rename leaves the old file whole and no temp files behind.
  const { rev } = await readPage(root, 'film.html');
  tellWrites({
    wants: (p) => p.endsWith('film.html'),
    wrote: () => { throw new Error('injected failure before rename'); },
  });
  try {
    await assert.rejects(writePage(root, 'film.html', goodFilm.replace('at="0"', 'at="1"'), rev), /injected failure/);
  } finally {
    tellWrites(null);
  }
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), goodFilm, 'old film.html intact when atomic replace fails');
  assert.deepEqual(readdirSync(root).filter((n) => n.endsWith('.tmp')), [], 'no leftover temp files');

  // A valid film.html can still be written and stays valid.
  const again = await readPage(root, 'film.html');
  const next = goodFilm.replace('id="v"', 'id="v2"');
  await writePage(root, 'film.html', next, again.rev);
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), next);
});
