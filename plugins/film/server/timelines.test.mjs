import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { readFilmFile } from '../lib/film-doc.mjs';
import { compoundOuter } from './parts.mjs';
import { patchProjectSettings, PROJECT_SETTINGS_FILE, readProjectSettings } from './project-settings.mjs';
import { locate } from '../lib/shared.mjs';
import { tellWrites } from 'openfilm/kernel/server/atomic';
import {
  TimelineError, createTimeline, deleteTimeline, listTimelines, makeMainTimeline, movedFilmText, nestedTimelines, orderTimelines, publishTimeline, renameTimeline, swappedFilms, timelineEntries, timelineName, timelineOuter,
} from './timelines.mjs';

const FILM = `<!doctype html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=1920, height=1080">
<link rel="stylesheet" href="fonts/own.css">
<style>.card { background: url(assets/paper.png); }</style>
</head>
<body>
<section>
  <video id="a" src="assets/a.mp4#t=2,8" at="0"></video>
  <iframe id="t" src="scenes/title.html#t=0,3" at="1"></iframe>
</section>
<section>
  <audio id="m" src="assets/bed.mp3" volume="0.5"></audio>
</section>
</body>
</html>
`;

let root, trash, saved;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'of-timelines-'));
  trash = mkdtempSync(join(tmpdir(), 'of-timelines-trash-'));
  saved = process.env.OPENFILM_TRASH_DIR;
  process.env.OPENFILM_TRASH_DIR = trash;
  writeFileSync(join(root, 'film.html'), FILM);
  mkdirSync(join(root, '.openfilm'));
  writeFileSync(join(root, '.openfilm', 'settings.json'), '{"fps":30}\n');
});
afterEach(() => {
  if (saved === undefined) delete process.env.OPENFILM_TRASH_DIR; else process.env.OPENFILM_TRASH_DIR = saved;
  rmSync(root, { recursive: true, force: true });
  rmSync(trash, { recursive: true, force: true });
});

const srcs = (text) => readFilmFile(text).value.tracks.flatMap((t) => t.clips.map((c) => c.src));

test('export selection lists the same timelines in tab order without reading their films', async (t) => {
  const a = await createTimeline(root, { name: 'A' });
  const b = await createTimeline(root, { name: 'B' });
  await orderTimelines(root, [b, '', a]);
  writeFileSync(join(root, 'film.html'), FILM.replace('scenes/title.html', a + '/film.html'));
  const reads = [];
  const read = fs.readFile;
  const spy = t.mock.method(fs, 'readFile', (file, ...options) => {
    if (typeof file === 'string' && basename(file) === 'film.html') reads.push(relative(root, file));
    return read(file, ...options);
  });
  syncBuiltinESMExports();
  try {
    const entries = await timelineEntries(root, 'Main');
    assert.deepEqual(entries.map(({ folder }) => folder), [b, '', a]);
    assert.deepEqual(reads, []);
    const detailed = await listTimelines(root, 'Main');
    assert.deepEqual(detailed.map(({ nests, ...entry }) => entry), entries);
    assert.deepEqual(detailed.map(({ nests }) => nests), [[], [a], []]);
    assert.deepEqual(reads.sort(), ['film.html', join(a, 'film.html'), join(b, 'film.html')].sort());
  } finally {
    spy.mock.restore();
    syncBuiltinESMExports();
  }
});

test('a film moved into a timeline names its files from there, and back out as they were', () => {
  const into = movedFilmText(FILM, '', 'timelines/Vertical');
  assert.deepEqual(srcs(into), ['../../assets/a.mp4', '../../scenes/title.html', '../../assets/bed.mp3']);
  assert.match(into, /src="\.\.\/\.\.\/assets\/a\.mp4#t=2,8"/, 'the part of the file it plays kept');
  assert.match(into, /href="\.\.\/\.\.\/fonts\/own\.css"/);
  assert.match(into, /url\(\.\.\/\.\.\/assets\/paper\.png\)/);
  assert.equal(movedFilmText(into, 'timelines/Vertical', ''), FILM);
  /* between two timelines, at the same depth: as it was */
  assert.equal(movedFilmText(into, 'timelines/Vertical', 'timelines/Teaser'), into);
  /* addresses with a scheme, from the root or within the page stay */
  const kept = '<img src="https://openfilm.dev/a.png"><img src="/abs.png"><a href="#x"></a><img src="data:image/png;base64,AA">';
  assert.equal(movedFilmText(kept, '', 'timelines/x'), kept);
});

test('the main timeline first, named as the person named it; a new one blank on the main film\'s stage, or a copy', async () => {
  assert.deepEqual(await listTimelines(root, 'Main'), [{ folder: '', name: 'Main', main: true, nests: [] }]);
  const blank = await createTimeline(root, { name: '竖版 9:16' });
  assert.equal(blank, 'timelines/竖版 9-16', 'a folder every disk takes');
  const made = readFilmFile(readFileSync(join(root, blank, 'film.html'), 'utf8'));
  assert.ok(made.doc, made.problems.join('\n'));
  assert.deepEqual(made.value.tracks.flatMap((t) => t.clips), [], 'no clips');
  assert.match(readFileSync(join(root, blank, 'film.html'), 'utf8'), /href="\.\.\/\.\.\/fonts\/own\.css"/, 'the main film\'s head, its files named from there');
  assert.equal(existsSync(join(root, blank, '.openfilm', 'settings.json')), false, 'a blank one starts with the editor\'s own settings');

  const copy = await createTimeline(root, { name: '15 秒预告', from: '' });
  assert.deepEqual(srcs(readFileSync(join(root, copy, 'film.html'), 'utf8')), ['../../assets/a.mp4', '../../scenes/title.html', '../../assets/bed.mp3']);
  assert.equal(readFileSync(join(root, copy, '.openfilm', 'settings.json'), 'utf8'), '{"fps":30}\n', 'a copy keeps its settings');
  const again = await createTimeline(root, { name: '15 秒预告', from: copy });
  assert.equal(again, 'timelines/15 秒预告-2');
  assert.deepEqual(srcs(readFileSync(join(root, again, 'film.html'), 'utf8')), srcs(readFileSync(join(root, copy, 'film.html'), 'utf8')));

  assert.deepEqual((await listTimelines(root, 'Main')).map((t) => [t.folder, t.name, t.main]), [
    ['', 'Main', true], [blank, '竖版 9:16', false], [copy, '15 秒预告', false], [again, '15 秒预告', false],
  ]);
  /* the project they are part of: theirs, for media and the projects list */
  assert.equal(timelineOuter(join(root, blank)), root);
  assert.equal(compoundOuter(join(root, blank)), root);
  assert.equal(timelineOuter(root), root);
});

test("a new timeline's files are told to Studio as written, so its journal never takes them for an agent's turn running meanwhile", async () => {
  const told = [];
  /* by the project's path, in /s on every system */
  tellWrites({ wants: () => true, wrote: (path, _bytes, o) => { told.push([path.slice(root.length + 1).split(sep).join('/'), o.follows, o.session ?? null]); } });
  try {
    const folder = await createTimeline(root, { name: 'Copy', from: '' });
    assert.deepEqual(told.filter(([path]) => path.startsWith(folder)).sort(), [
      [`${folder}/.openfilm/settings.json`, false, null],
      [`${folder}/film.html`, false, null],
    ]);
  } finally { tellWrites(null); }
});

test('renamed, reordered and deleted; a folder an agent made is shown after the kept ones; refusals say why', async () => {
  const a = await createTimeline(root, { name: 'A' });
  const b = await createTimeline(root, { name: 'B' });
  mkdirSync(join(root, 'timelines', 'agent cut'));
  writeFileSync(join(root, 'timelines', 'agent cut', 'film.html'), FILM);
  await renameTimeline(root, a, 'Rough cut');
  await renameTimeline(root, '', 'Final');
  await orderTimelines(root, [b, a]);
  assert.deepEqual((await listTimelines(root)).map((t) => t.name), ['Final', 'B', 'Rough cut', 'agent cut']);
  mkdirSync(join(root, b, '.openfilm'), { recursive: true });
  writeFileSync(join(root, b, '.openfilm', 'id'), 'b-id\n');
  assert.equal(await deleteTimeline(root, b), 'b-id', 'the id Studio knew it by, to forget it');
  assert.equal(existsSync(join(root, b)), false);
  assert.deepEqual(readdirSync(trash), [], 'deleted, not put in the recycle bin as a project');
  assert.deepEqual((await listTimelines(root)).map((t) => t.name), ['Final', 'Rough cut', 'agent cut']);
  await assert.rejects(deleteTimeline(root, ''), TimelineError, 'the main one is never deleted');
  await assert.rejects(deleteTimeline(root, '../elsewhere'), TimelineError);
  await assert.rejects(renameTimeline(root, a, '   '), TimelineError);
  assert.equal(timelineName('  a\nb  '), 'a b');
  /* the main one moved among them too; pinned again (made the main one), it is first */
  await orderTimelines(root, [a, '', 'timelines/agent cut']);
  assert.deepEqual((await listTimelines(root)).map((t) => t.name), ['Rough cut', 'Final', 'agent cut']);
  await makeMainTimeline(root, a);
  assert.deepEqual((await listTimelines(root)).map((t) => [t.name, t.main]), [['Rough cut', true], ['Final', false], ['agent cut', false]]);
  /* made the main one, the last tab stays last, under its name; the one that was the main one stays first */
  await makeMainTimeline(root, 'timelines/agent cut');
  assert.deepEqual((await listTimelines(root)).map((t) => [t.name, t.main]), [['Rough cut', false], ['Final', false], ['agent cut', true]]);
});

test('made the main one: the two films swap places, files named from where each is now, with their settings and names', async () => {
  const v = await createTimeline(root, { name: 'Vertical', from: '' });
  /* the vertical cut changed: its own clip and its own frame rate */
  const vertical = readFileSync(join(root, v, 'film.html'), 'utf8').replace('assets/bed.mp3', 'assets/other.mp3');
  writeFileSync(join(root, v, 'film.html'), vertical);
  writeFileSync(join(root, v, '.openfilm', 'settings.json'), '{"fps":25}\n');
  await renameTimeline(root, '', 'Wide');
  await makeMainTimeline(root, v);
  assert.deepEqual(srcs(readFileSync(join(root, 'film.html'), 'utf8')), ['assets/a.mp4', 'scenes/title.html', 'assets/other.mp3']);
  assert.equal(readFileSync(join(root, v, 'film.html'), 'utf8'), movedFilmText(FILM, '', v));
  assert.equal(readFileSync(join(root, '.openfilm', 'settings.json'), 'utf8'), '{"fps":25}\n');
  assert.equal(readFileSync(join(root, v, '.openfilm', 'settings.json'), 'utf8'), '{"fps":30}\n');
  assert.deepEqual((await listTimelines(root)).map((t) => [t.folder, t.name, t.main]), [[v, 'Wide', false], ['', 'Vertical', true]], 'each tab where it was, under its name');
});

for (const mode of ['commit', 'rollback', 'rollback on a blank timeline']) {
  test(`both timelines keep concurrent settings edits through a swap ${mode}`, { timeout: 10000 }, async (t) => {
    const fail = mode !== 'commit';
    const blank = mode === 'rollback on a blank timeline';
    const folder = await createTimeline(root, { name: 'Other', from: blank ? null : '' });
    const other = join(root, folder);
    if (!blank) await patchProjectSettings(other, { fps: 24 });
    const trackNames = [{ name: 'Voice', index: 0, clips: [] }];
    const trackHeights = [{ height: 70, index: 1, clips: [] }];
    let edits;
    // An unlocked PATCH can finish during the swap. A locked one must wait until we let the swap continue.
    const editBoth = async () => {
      edits = Promise.all([patchProjectSettings(root, { trackNames }), patchProjectSettings(other, { trackHeights })]);
      let timer;
      try { await Promise.race([edits, new Promise((done) => { timer = setTimeout(done, 200); })]); }
      finally { clearTimeout(timer); }
    };
    if (fail) {
      const rename = fs.rename;
      t.mock.method(fs, 'rename', async (from, to) => {
        if (to === join(root, '.openfilm/timelines.json')) {
          await editBoth();
          throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
        }
        return rename(from, to);
      });
    } else {
      const read = fs.readFile;
      t.mock.method(fs, 'readFile', async (file, ...rest) => {
        const bytes = await read(file, ...rest);
        if (!edits && file === join(root, PROJECT_SETTINGS_FILE)) await editBoth();
        return bytes;
      });
    }
    syncBuiltinESMExports();
    try {
      const swap = makeMainTimeline(root, folder);
      if (fail) await assert.rejects(swap, { code: 'ENOSPC' });
      else await swap;
      assert.ok(edits);
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      await edits;
    }
    assert.deepEqual(await readProjectSettings(root), { fps: fail ? 30 : 24, trackNames });
    assert.deepEqual(await readProjectSettings(other), blank ? { trackHeights } : { fps: fail ? 24 : 30, trackHeights });
  });
}

test('a swap refuses to lock the same settings folder twice through a link', async () => {
  const folder = await createTimeline(root, { name: 'Link' });
  await fs.symlink(join(root, '.openfilm'), join(root, folder, '.openfilm'), 'junction');
  await assert.rejects(makeMainTimeline(root, folder), { status: 409 });
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), FILM);
});

test('a timeline drawn alone (look, render, its export) is served from the project, whose files it names', async () => {
  const v = await createTimeline(root, { name: 'Vertical', from: '' });
  const at = locate(join(root, v));
  assert.equal(at.root, root, 'the project served: ../../assets/a.mp4 is in it');
  assert.equal(decodeURI(at.entry), `${v}/film.html`);
  assert.equal(at.dir, join(root, v), 'its own folder, for what it writes');
  assert.ok(at.isFilm);
  const main = locate(root);
  assert.deepEqual([main.root, main.entry], [root, 'film.html'], 'the project\'s own film as ever');
});

/** A film whose one clip plays `src`. */
const holding = (src) => FILM.replace('<video id="a" src="assets/a.mp4#t=2,8" at="0"></video>', `<iframe id="n" src="${src}" at="0"></iframe>`);

test('a timeline held as a clip of another: each says which it holds, from wherever it is', async () => {
  const intro = await createTimeline(root, { name: 'Intro' });
  const teaser = await createTimeline(root, { name: 'Teaser' });
  writeFileSync(join(root, 'film.html'), holding('timelines/Intro/film.html#t=0,8'));
  writeFileSync(join(root, teaser, 'film.html'), holding('../Intro/film.html#t=0,8').replace('<audio id="m" src="assets/bed.mp3" volume="0.5"></audio>', '<iframe id="w" src="../../film.html#t=0,4" at="8"></iframe>'));
  const nests = Object.fromEntries((await listTimelines(root)).map((t) => [t.folder, t.nests]));
  assert.deepEqual(nests, { '': [intro], [intro]: [], [teaser]: [intro, ''] });
  assert.deepEqual(nestedTimelines(holding('parts/x/film.html'), ''), [], 'a compound clip is none');
  assert.deepEqual(nestedTimelines(holding('timelines/A%20B/film.html'), ''), ['timelines/A B'], 'read as written in a link');
});

test('made the main one, the films that held either hold what was there, where it is now', async () => {
  const v = await createTimeline(root, { name: 'Vertical' });
  const w = await createTimeline(root, { name: 'Wide' });
  /* the main film holds Vertical; Wide holds the main film */
  writeFileSync(join(root, 'film.html'), holding('timelines/Vertical/film.html#t=0,8'));
  writeFileSync(join(root, w, 'film.html'), holding('../../film.html#t=0,4'));
  const vertical = readFileSync(join(root, v, 'film.html'), 'utf8');
  await makeMainTimeline(root, v);
  /* the film that was the main one is in Vertical's folder now, and still holds what was Vertical: the main film */
  assert.match(readFileSync(join(root, v, 'film.html'), 'utf8'), /src="\.\.\/\.\.\/film\.html#t=0,8"/);
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), movedFilmText(vertical, v, ''), 'Vertical\'s film, held nothing');
  /* Wide held the film that was the main one: it is in Vertical's folder now */
  assert.match(readFileSync(join(root, w, 'film.html'), 'utf8'), /src="\.\.\/\.\.\/timelines\/Vertical\/film\.html#t=0,4"/);
  assert.equal(swappedFilms('<img src="assets/a.png"><iframe src="https://x.dev/film.html">', '', 'film.html', 'timelines/V/film.html'),
    '<img src="assets/a.png"><iframe src="https://x.dev/film.html">', 'nothing else touched');
});

test('a main timeline never named keeps the name the editor gives it as another is made the main one', async () => {
  const v = await createTimeline(root, { name: 'Timeline 02' });
  await makeMainTimeline(root, v, 'Timeline 01');
  assert.deepEqual((await listTimelines(root)).map((t) => [t.name, t.main]), [['Timeline 01', false], ['Timeline 02', true]]);
});

/** `path` cannot be read the first `times` times, as while another program has it open on Windows. */
function heldFor(t, path, times, platform = 'win32') {
  const { readFile: read } = fs;
  const was = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { ...was, value: platform });
  t.mock.method(fs, 'readFile', async (file, ...rest) => {
    if (String(file) === path && times-- > 0) throw Object.assign(new Error('the file is held'), { code: 'EBUSY' });
    return read(file, ...rest);
  });
  syncBuiltinESMExports();
  const letGo = () => { t.mock.restoreAll(); syncBuiltinESMExports(); Object.defineProperty(process, 'platform', was); };
  t.after(letGo);
  return letGo;
}

test('a timeline renamed while another program holds the names keeps the others\'; held for good, nothing is written', async (t) => {
  const at = join(root, '.openfilm', 'timelines.json');
  const a = await createTimeline(root, { name: 'Trailer' });
  const b = await createTimeline(root, { name: 'Short' });
  /* a name its folder does not have */
  await renameTimeline(root, a, 'Promo');
  let letGo = heldFor(t, at, 2);
  await renameTimeline(root, b, 'Vertical');
  letGo();
  const names = async () => (await timelineEntries(root, 'Main')).map((e) => e.name);
  assert.deepEqual(await names(), ['Main', 'Promo', 'Vertical']);
  letGo = heldFor(t, at, Infinity, 'linux');
  await assert.rejects(renameTimeline(root, a, 'Teaser'), { code: 'EBUSY' });
  assert.equal((await timelineEntries(root, 'Main')).length, 3, 'still listed');
  await assert.rejects(createTimeline(root, { name: 'Late' }), { code: 'EBUSY' });
  await assert.rejects(deleteTimeline(root, a), { code: 'EBUSY' });
  letGo();
  assert.deepEqual(await names(), ['Main', 'Promo', 'Vertical']);
  await orderTimelines(root, [b, '', a]);
  letGo = heldFor(t, at, 1, 'linux');
  const film = readFileSync(join(root, 'film.html'), 'utf8');
  await assert.rejects(makeMainTimeline(root, b, 'Main'), { code: 'EBUSY' }, 'refused before the films swap, or the tabs would lose their places');
  letGo();
  const marks = join(root, b, '.openfilm', 'markers.json');
  mkdirSync(join(root, b, '.openfilm'), { recursive: true });
  writeFileSync(marks, '[{"id":"m1","t":1}]');
  letGo = heldFor(t, marks, 1, 'linux');
  await assert.rejects(makeMainTimeline(root, b, 'Main'), { code: 'EBUSY' }, 'its markers would be lost');
  letGo();
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), film);
  letGo = heldFor(t, at, 1, 'linux');
  await assert.rejects(publishTimeline(root, 'Copied', root, film), { code: 'EBUSY' });
  letGo();
  assert.deepEqual(await names(), ['Vertical', 'Main', 'Promo']);
});

for (const operation of ['create', 'publish', 'delete', 'swap']) {
  test(`${operation} uses the index read before changing any timeline files`, async (t) => {
    const folder = await createTimeline(root, { name: 'Other' });
    const at = join(root, '.openfilm', 'timelines.json');
    const read = fs.readFile;
    let reads = 0;
    t.mock.method(fs, 'readFile', async (file, ...rest) => {
      if (String(file) === at && ++reads > 1) throw Object.assign(new Error('held after preflight'), { code: 'EBUSY' });
      return read(file, ...rest);
    });
    syncBuiltinESMExports();
    try {
      if (operation === 'create') await createTimeline(root, { name: 'New' });
      if (operation === 'publish') await publishTimeline(root, 'New', root, FILM);
      if (operation === 'delete') await deleteTimeline(root, folder);
      if (operation === 'swap') await makeMainTimeline(root, folder, 'Main');
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
    }
    assert.equal(reads, 1);
    const index = JSON.parse(readFileSync(at, 'utf8'));
    if (operation === 'delete') {
      assert.equal(existsSync(join(root, folder)), false);
      assert.deepEqual(index.names, {});
    } else if (operation === 'swap') {
      assert.notEqual(readFileSync(join(root, 'film.html'), 'utf8'), FILM);
      assert.deepEqual([index.main, index.names[folder], index.order], ['Other', 'Main', [folder, '']]);
    } else {
      assert.ok(existsSync(join(root, 'timelines/New/film.html')));
      assert.deepEqual(index.names, { [folder]: 'Other', 'timelines/New': 'New' });
    }
  });
}

test('concurrent timeline edits preserve both new tabs and the existing tab name', async () => {
  const folder = await createTimeline(root, { name: 'Old' });
  const [a, b] = await Promise.all([
    createTimeline(root, { name: 'Copy' }), createTimeline(root, { name: 'Copy' }), renameTimeline(root, folder, 'Renamed'),
  ]);
  assert.notEqual(a, b);
  const index = JSON.parse(readFileSync(join(root, '.openfilm', 'timelines.json'), 'utf8'));
  assert.deepEqual(index.names, { [folder]: 'Renamed', [a]: 'Copy', [b]: 'Copy' });
  assert.deepEqual(index.order, [folder, a, b]);
});

test('a held source record leaves no half-made copy or partially swapped reference', async (t) => {
  const a = await createTimeline(root, { name: 'Other' });
  const b = await createTimeline(root, { name: 'Reference' });
  const ref = join(root, b, 'film.html');
  writeFileSync(ref, holding('../../film.html#t=0,4'));
  let letGo = heldFor(t, join(root, '.openfilm/settings.json'), 1, 'linux');
  await assert.rejects(createTimeline(root, { name: 'Copy', from: '' }), { code: 'EBUSY' });
  letGo();
  assert.equal(existsSync(join(root, 'timelines/Copy')), false);
  letGo = heldFor(t, ref, 1, 'linux');
  await assert.rejects(makeMainTimeline(root, a, 'Main'), { code: 'EBUSY' });
  letGo();
  assert.equal(readFileSync(join(root, 'film.html'), 'utf8'), FILM);
  assert.equal(readFileSync(ref, 'utf8'), holding('../../film.html#t=0,4'));
});

/** Include empty directories and staging files as well as the original bytes. */
function snapshot(dir) {
  return Object.fromEntries(readdirSync(dir, { withFileTypes: true }).map((entry) => {
    const path = join(dir, entry.name);
    return [entry.name, entry.isDirectory() ? snapshot(path) : readFileSync(path)];
  }));
}

for (const operation of ['create', 'publish', 'delete', 'swap', 'swap second film']) {
  test(`${operation} restores the whole project when the atomic rename fails`, async (t) => {
    const other = await createTimeline(root, { name: 'Other', from: '' });
    const ref = await createTimeline(root, { name: 'Reference' });
    writeFileSync(join(root, ref, 'film.html'), holding('../../film.html#t=0,4'));
    writeFileSync(join(root, other, 'film.html'), FILM.replace('bed.mp3', 'other.mp3'));
    writeFileSync(join(root, other, '.openfilm/settings.json'), '{"fps":25}\n');
    writeFileSync(join(root, other, '.openfilm/markers.json'), '[{"id":"intro","t":1}]\n');
    const before = snapshot(root);
    const target = join(root, operation === 'swap second film' ? other + '/film.html' : '.openfilm/timelines.json');
    const rename = fs.rename;
    let failed = false;
    const spy = t.mock.method(fs, 'rename', async (from, to) => {
      if (!failed && to === target) {
        failed = true;
        throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
      }
      return rename(from, to);
    });
    syncBuiltinESMExports();
    try {
      const edit = operation === 'create' ? createTimeline(root, { name: 'New', from: other })
        : operation === 'publish' ? publishTimeline(root, 'New', join(root, other), FILM)
        : operation === 'delete' ? deleteTimeline(root, other)
        : makeMainTimeline(root, other, 'Main');
      await assert.rejects(edit, { code: 'ENOSPC' });
    } finally {
      spy.mock.restore();
      syncBuiltinESMExports();
    }
    assert.ok(failed, 'the intended rename was intercepted');
    assert.deepEqual(snapshot(root), before);
  });
}
