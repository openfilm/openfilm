import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const serverDir = fileURLToPath(new URL('.', import.meta.url));
const repoRoot = join(serverDir, '..', '..', '..');
const u = (rel) => pathToFileURL(join(repoRoot, rel)).href;

const base = mkdtempSync(join(tmpdir(), 'of-film-review-reg-'));
process.env.OPENFILM_HOME = join(base, 'home');
process.env.OPENFILM_SHARED_HOME = join(base, 'shared');
process.env.OPENFILM_LIBRARY = join(base, 'library');
mkdirSync(process.env.OPENFILM_HOME, { recursive: true });

test.after(() => { rmSync(base, { recursive: true, force: true }); });

const { filmHtml, readFilmFile } = await import(u('plugins/film/lib/film-doc.mjs'));
const { writePage, readPage } = await import(u('packages/openfilm/studio/server/page-text.mjs'));
const { tellWrites } = await import(u('packages/openfilm/studio/server/atomic.mjs'));
const { readProjectFilm, restoreLastGoodFilm, changeProjectFilm, revOf, settleProjectFilm, lastGoodInfo } = await import(u('plugins/film/server/film.mjs'));
const { validateTextFile } = await import(u('plugins/film/server.mjs'));
const { restoreCover } = await import(u('plugins/film/server/covers.mjs'));
const { createTimeline } = await import(u('plugins/film/server/timelines.mjs'));
const { configure, noteFor } = await import(u('plugins/film/server/person-edits.mjs'));

const GOOD = filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'c1', src: 'assets/a.mp4', time: [0, 5] }] }] });
const BROKEN = '<!doctype html>\n<html>\n<body>\n<section>\n  <clip src="assets/a.mp4" id="bad"></clip>\n</section>\n</body>\n</html>\n';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const scratchRoot = (name) => {
  const r = join(base, name);
  mkdirSync(join(r, 'assets'), { recursive: true });
  writeFileSync(join(r, 'assets/a.mp4'), 'fake');
  return r;
};
const waitFor = async (fn, ms = 3000) => {
  for (let t = 0; t < ms; t += 20) {
    if (await fn()) return true;
    await sleep(20);
  }
  return Boolean(await fn());
};

test('writePage refuses dot-dot .openfilm bypass and backslash paths; real .openfilm files stay out of film checks', async () => {
  const root = scratchRoot('t1-root');
  writeFileSync(join(root, 'film.html'), GOOD);
  mkdirSync(join(root, 'timelines/T'), { recursive: true });
  writeFileSync(join(root, 'timelines/T/film.html'), GOOD);
  const { rev } = await readPage(root, 'film.html');
  await assert.rejects(writePage(root, './.openfilm/../film.html', BROKEN, rev), (e) => e.status === 422);
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), GOOD, 'root film.html untouched by bypass path');

  const subRev = (await readPage(root, 'timelines/T/film.html')).rev;
  await assert.rejects(writePage(root, 'timelines\\T\\film.html', BROKEN, subRev), (e) => e.status === 422 || e.status === 409 || e.status === 404, 'backslash path refused (422 on Windows, 409 CAS on POSIX) — never written broken');
  assert.equal(readFileSync(join(root, 'timelines/T/film.html'), 'utf8'), GOOD);
  assert.equal(readdirSync(root).some((name) => name.includes('\\')), false, 'no literal-backslash file created');
  await assert.rejects(writePage(root, 'timelines/T/sub/../../film.html', BROKEN, null), (e) => e.status === 422);
  assert.equal(existsSync(join(root, 'timelines/film.html')), false);

  assert.equal(validateTextFile('timelines\\T\\film.html', BROKEN)?.status, 422);
  assert.equal(validateTextFile('./.openfilm/../film.html', BROKEN)?.status, 422);
  assert.equal(validateTextFile('timelines/T/.openfilm/../film.html', BROKEN)?.status, 422);
  assert.equal(validateTextFile('.openfilm/cache/backup/film.html', 'scratch'), null, 'genuine .openfilm cache file not treated as a film');
});

test('snapshot write failure once is retried on later reads of the same good rev', async () => {
  const root = scratchRoot('t2-snap');
  const filmPath = join(root, 'film.html');
  const lgPath = join(root, '.openfilm/cache/film-last-good.json');
  writeFileSync(filmPath, GOOD);
  await readProjectFilm(root);
  assert.ok(await waitFor(() => existsSync(lgPath)), 'first snapshot written');

  try {
    tellWrites({
      wants: (p) => p.endsWith('film-last-good.json'),
      wrote: () => { throw new Error('injected disk write failure'); },
    });
    const G2 = GOOD.replace('</body>', '<!-- good v2 -->\n</body>');
    writeFileSync(filmPath, G2);
    await readProjectFilm(root);
    await sleep(200);
  } finally {
    tellWrites(null);
  }
  const G2 = readFileSync(filmPath, 'utf8');
  await readProjectFilm(root);
  const ok = await waitFor(() => JSON.parse(readFileSync(lgPath, 'utf8')).rev === revOf(G2));
  assert.ok(ok, 'snapshot advances to G2 once disk writes succeed again');
});

test('a project renamed or taken away right after its film was read is not made anew where it was', async () => {
  for (let i = 0; i < 10; i++) {
    const root = scratchRoot(`gone-${i}`);
    writeFileSync(join(root, 'film.html'), GOOD);
    await readProjectFilm(root);
    renameSync(root, `${root}-renamed`);
    await sleep(30);
    assert.equal(existsSync(root), false);
  }
});

test('restore syncs person-edits and studioWrote; following settle/opened does not merge later edits back', async () => {
  const root = scratchRoot('t3-merge');
  const filmPath = join(root, 'film.html');
  writeFileSync(filmPath, GOOD);
  await readProjectFilm(root);
  assert.ok(await waitFor(() => existsSync(join(root, '.openfilm/cache/film-last-good.json'))));

  const editDone = await changeProjectFilm(root, (v) => { v.tracks[0].clips[0].volume = 0.25; return { value: v }; });
  assert.ok(editDone && editDone.text !== GOOD, 'Studio edit written');
  assert.equal(JSON.parse(readFileSync(join(root, '.openfilm/cache/film-last-good.json'), 'utf8')).text, GOOD, 'snapshot on disk still G1');

  writeFileSync(filmPath, BROKEN);
  await settleProjectFilm(root, { stable: true });
  const restored = await restoreLastGoodFilm(root);
  assert.ok(restored && readFileSync(filmPath, 'utf8') === GOOD, 'restore returned G1 on disk');

  let asideCount = 0;
  configure({ keep: async () => { asideCount++; } });
  try {
    await settleProjectFilm(root);
  } finally {
    configure({ keep: async () => {} });
  }
  assert.equal(readFileSync(filmPath, 'utf8'), GOOD, 'post-restore settle leaves restored bytes untouched');
  assert.equal(asideCount, 0, 'no spurious merge keepAside archive written');
  assert.ok(noteFor(root, 'codex')?.line.includes('Restored the last readable film.html'), 'agent is told via studioWrote to read the file again');
});

test('studio.log receives one line per broken rev under real stdio file redirection', () => {
  const home = join(base, 't4-home');
  const logFile = join(home, 'logs', 'studio.log');
  mkdirSync(join(home, 'logs'), { recursive: true });
  const root = join(base, 't4-proj');
  mkdirSync(root, { recursive: true });
  const childCode = [
    "const fs = await import('node:fs');",
    "const { join } = await import('node:path');",
    `const m = await import(${JSON.stringify(u('plugins/film/server/film.mjs'))});`,
    `const p = ${JSON.stringify(join(root, 'film.html'))};`,
    `fs.writeFileSync(p, ${JSON.stringify(BROKEN)});`,
    `await m.readProjectFilm(${JSON.stringify(root)});`,
    `await m.readProjectFilm(${JSON.stringify(root)});`,
  ].join('\n');
  const childFile = join(base, 't4-child.mjs');
  writeFileSync(childFile, childCode);
  const fd = openSync(logFile, 'a');
  try {
    const r = spawnSync(process.execPath, [childFile], {
      env: { ...process.env, OPENFILM_HOME: home },
      stdio: ['ignore', fd, fd],
    });
    assert.equal(r.status, 0);
  } finally { closeSync(fd); }
  const lines = readFileSync(logFile, 'utf8').split('\n').filter((l) => l.includes('film unreadable:'));
  assert.equal(lines.length, 1, 'same broken rev appears once in studio.log');
  assert.equal((lines[0].match(/film unreadable:/g) || []).length, 1);
});

test('a film.html in other letters than UTF-8 still opens, and is never written over, snapshotted or copied', async () => {
  const root = scratchRoot('t5-latin');
  const realMedia = join(root, 'assets', 'café.mp4');
  writeFileSync(realMedia, 'fake');
  const tmpl = filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'c1', src: 'assets/café.mp4', time: [0, 5] }] }] });
  writeFileSync(join(root, 'film.html'), Buffer.from(tmpl, 'latin1'));

  const res = await readProjectFilm(root);
  assert.ok(res.doc, 'its tags read, so the film is shown');
  assert.equal(res.utf8, false);
  const bytes = readFileSync(join(root, 'film.html'));
  await assert.rejects(changeProjectFilm(root, (v) => { v.tracks[0].clips[0].volume = 0.5; return { value: v }; }), /save it as UTF-8/);
  assert.deepEqual(readFileSync(join(root, 'film.html')), bytes, 'not written over');
  await sleep(150);
  assert.equal(existsSync(join(root, '.openfilm/cache/film-last-good.json')), false, 'no snapshot saved from non-UTF-8 file');
  assert.ok((await lastGoodInfo(root)) === null, 'lastGoodInfo reports none');

  await assert.rejects(createTimeline(root, { name: 'LatinCopy', from: '' }), (e) => e.status === 422, 'createTimeline refuses Latin-1 source with 422');
  assert.equal(existsSync(join(root, 'timelines/LatinCopy')), false, 'no LatinCopy folder created');
  assert.equal(await restoreLastGoodFilm(root), null, 'no snapshot to restore, nothing written');
});

test('restore over a current non-UTF-8 (Latin-1) film.html still compares raw bytes and writes back valid UTF-8 snapshot', async () => {
  const root = scratchRoot('t5b-latin-current');
  const filmPath = join(root, 'film.html');
  writeFileSync(filmPath, GOOD);
  await readProjectFilm(root);
  const lg = join(root, '.openfilm/cache/film-last-good.json');
  assert.ok(await waitFor(() => existsSync(lg)), 'UTF-8 good snapshot saved first');

  const latin = Buffer.from(BROKEN.replace('assets/a.mp4', 'assets/café.mp4'), 'latin1');
  writeFileSync(filmPath, latin);
  assert.match((await readProjectFilm(root)).problems.join(' '), /save it as UTF-8/);

  const restored = await restoreLastGoodFilm(root);
  assert.ok(restored?.doc, 'restore succeeded over non-UTF-8 current file');
  assert.equal(readFileSync(filmPath, 'utf8'), GOOD, 'disk is exact UTF-8 snapshot, no mojibake');
});

test('UTF-8 BOM film.html round-trips exact bytes: changeProjectFilm edits without CAS conflict and restoreLastGoodFilm restores BOM bytes', async () => {
  const root = scratchRoot('bom-film');
  const filmPath = join(root, 'film.html');
  const bom = Buffer.from([0xef, 0xbb, 0xbf]);
  const goodBomBuf = Buffer.concat([bom, Buffer.from(GOOD, 'utf8')]);
  writeFileSync(filmPath, goodBomBuf);

  const first = await readProjectFilm(root);
  assert.ok(first.doc, 'BOM film.html parses to a film');
  assert.equal(first.text, '\uFEFF' + GOOD, 'text keeps leading BOM so UTF-8 re-encoding matches disk bytes');
  assert.equal(first.rev, revOf(goodBomBuf), 'rev equals hash of BOM-containing disk bytes');
  assert.equal(first.rev, revOf(first.text), 'rev(text) === rev(bytes) self-consistency holds with BOM');

  assert.ok(await waitFor(() => existsSync(join(root, '.openfilm/cache/film-last-good.json'))), 'BOM snapshot saved');
  assert.equal(JSON.parse(readFileSync(join(root, '.openfilm/cache/film-last-good.json'), 'utf8')).rev, revOf(goodBomBuf));

  // Edit via changeProjectFilm must succeed (not throw conflict after 10 retries) and keep the BOM on disk.
  const edited = await changeProjectFilm(root, (v) => { v.tracks[0].clips[0].volume = 0.5; return { value: v }; });
  assert.ok(edited, 'changeProjectFilm succeeded on BOM file');
  const afterEditBuf = readFileSync(filmPath);
  assert.ok(afterEditBuf[0] === 0xef && afterEditBuf[1] === 0xbb && afterEditBuf[2] === 0xbf, 'BOM bytes preserved on disk after edit');
  assert.equal(afterEditBuf.toString('utf8'), edited.text, 'disk bytes are exact UTF-8 of edited text');
  assert.ok(readFilmFile(afterEditBuf.toString('utf8')).doc, 'edited BOM film still parses');

  // Break externally and restore from the snapshot: exact BOM bytes come back.
  writeFileSync(filmPath, BROKEN);
  const restored = await restoreLastGoodFilm(root);
  assert.ok(restored?.doc, 'restore succeeded for BOM snapshot');
  assert.deepEqual(readFileSync(filmPath), goodBomBuf, 'restored disk bytes equal exact original BOM bytes');
  await settleProjectFilm(root);
  assert.deepEqual(readFileSync(filmPath), goodBomBuf, 'settle after BOM restore does not change bytes');
});

test('cover design Cancel (restoreCover) works when cover film.html is broken, without 500', async () => {
  const root = scratchRoot('t6-cover');
  const coverFolder = join(root, 'covers', 'C');
  mkdirSync(coverFolder, { recursive: true });
  writeFileSync(join(coverFolder, 'film.html'), BROKEN);
  await restoreCover(root, 'covers/C', GOOD);
  assert.equal(readFileSync(join(coverFolder, 'film.html'), 'utf8'), GOOD);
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
