import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { revOf } from '../../../plugins/film/server/film.mjs';
import { createWatchers, fileStamps, watchFolder, watchTree } from '../../../packages/openfilm/studio/server/watch.mjs';
import { addLinkedPlaces, changeMediaReferences } from '../../../packages/openfilm/src/media-links.mjs';
/* the film library follows film.html (plugins/film/watch.mjs), as Studio's watch of a project is given it */
import { watch as filmFollow } from '../../../plugins/film/watch.mjs';

const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));
const until = async (ready, said = 'the presence change was reported', ms = 4000) => {
  for (const end = Date.now() + ms; !ready() && Date.now() < end;) await settle(25);
  assert.ok(ready(), said);
};
/**
 * Once the watch has started and told what the test's own setup did, `seen` is emptied for the events a test counts.
 * Both come some time after the watch is asked for: macOS starts its native watch a moment later (a file written at once
 * was never reported, 1 run in 10 here), and reports a folder made just before it started after that (some 10 ms later
 * here; on a busy runner after the 600 ms waited before, which then counted it with the test's writes: "several files
 * settle into one event", 2 !== 1). A file is written until one is reported: it was written once the watch was
 * running, and everything before it is reported first. A file of its own each time, so none still to come is mistaken
 * for one the test made. (A read of the files is kept out of the way, `scanMs`: one between such a write and its report
 * would tell it twice.)
 */
const caughtUp = async (root, seen) => {
  const told = (name) => seen.some((e) => e.type === 'files' && (!e.paths || e.paths.includes(name)));
  for (let n = 0, end = Date.now() + 15000; ; n++) {
    const name = `caught-up-${n}.txt`;
    writeFileSync(join(root, name), '');
    for (const wait = Date.now() + 500; !told(name) && Date.now() < wait;) await settle(25);
    if (told(name)) break;
    assert.ok(Date.now() < end, 'the watch reported a file written once it had started');
  }
  seen.length = 0;
};

test('a deleted film is said missing once, never gone, while its folder remains; no empty film is published', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-watch-film-gone-'));
  writeFileSync(join(root, 'film.html'), 'original');
  mkdirSync(join(root, '.openfilm'));
  const seen = [];
  const stop = watchFolder(root, (event) => seen.push(event), { follows: [filmFollow], scanMs: 600_000 });
  try {
    await caughtUp(root, seen);
    rmSync(join(root, 'film.html'));
    await until(() => seen.some((e) => (e.type === 'followed' && e.missing)));
    writeFileSync(join(root, '.openfilm', 'cache'), 'cache written after deletion');
    await settle(2200);
    assert.deepEqual(seen, [{ type: 'followed', file: 'film.html', missing: true }]);
  } finally {
    stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a film deleted and written again seconds later (an agent replacing it whole) comes back as a film, the same text too', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-watch-film-back-'));
  writeFileSync(join(root, 'film.html'), 'original');
  const seen = [];
  const stop = watchFolder(root, (event) => seen.push(event), { follows: [filmFollow], scanMs: 600_000 });
  try {
    await caughtUp(root, seen);
    rmSync(join(root, 'film.html'));
    await until(() => seen.some((e) => (e.type === 'followed' && e.missing)));
    await settle(1500);
    writeFileSync(join(root, 'film.html'), 'original');
    await until(() => seen.some((e) => e.type === 'followed' && !e.missing));
    assert.deepEqual(seen, [{ type: 'followed', file: 'film.html', missing: true }, { type: 'followed', file: 'film.html', rev: revOf('original') }]);
    /* gone again, then for good with its folder: gone */
    rmSync(root, { recursive: true, force: true });
    await until(() => seen.some((e) => e.type === 'gone'));
  } finally {
    stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a film briefly removed during a save is refreshed, without closing its editor', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-watch-save-'));
  writeFileSync(join(root, 'film.html'), 'before');
  const seen = [];
  const stop = watchFolder(root, (event) => seen.push(event), { follows: [filmFollow] });
  try {
    await settle(600);
    seen.length = 0;
    rmSync(join(root, 'film.html'));
    await settle(200);
    writeFileSync(join(root, 'film.html'), 'after');
    await until(() => seen.some((e) => e.type === 'followed' && !e.missing && e.rev === revOf('after')));
    assert.ok(!seen.some((e) => e.type === 'gone' || (e.type === 'followed' && !e.missing && e.rev === revOf(''))));
  } finally {
    stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('presence is checked even when no native watcher could start, and stops on unsubscribe', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-watch-missing-'));
  const seen = [];
  const stop = watchFolder(join(scratch, 'gone-before-subscribe'), (event) => seen.push(event));
  try {
    await until(() => seen.some((e) => e.type === 'gone'));
  } finally { stop(); }
  const cancelled = [];
  const cancel = watchFolder(join(scratch, 'also-gone'), (event) => cancelled.push(event));
  cancel();
  await settle(1600);
  assert.deepEqual(cancelled, []);
  rmSync(scratch, { recursive: true, force: true });
});

test('an open film picks up in-place and atomic writes even with no filesystem events', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-watch-no-events-'));
  const film = join(root, 'film.html');
  writeFileSync(film, 'old');
  const seen = [];
  const stop = watchFolder(root, (event) => seen.push(event), { follows: [filmFollow], watch: () => () => {} });
  try {
    await settle(100);
    writeFileSync(film, 'new'); // Same byte length as the original.
    await until(() => seen.some((e) => e.type === 'followed' && !e.missing && e.rev === revOf('new')));
    const replacement = join(root, 'replacement.tmp');
    writeFileSync(replacement, 'old');
    renameSync(replacement, film);
    await until(() => seen.some((e) => e.type === 'followed' && !e.missing && e.rev === revOf('old')));
    assert.deepEqual(seen, [{ type: 'followed', file: 'film.html', rev: revOf('new') }, { type: 'followed', file: 'film.html', rev: revOf('old') }]);
  } finally {
    stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a page the native watcher never reported is told after a read of the files: changed, new, gone; not Studio\'s own', async () => {
  /* Windows drops events now and then: a page an agent outside the app rewrote stayed as it was in the preview */
  const root = mkdtempSync(join(tmpdir(), 'of-watch-missed-'));
  writeFileSync(join(root, 'film.html'), 'film');
  writeFileSync(join(root, 's1.html'), '<p>one</p>');
  mkdirSync(join(root, '.openfilm'));
  mkdirSync(join(root, 'node_modules'));
  const seen = [];
  const stop = watchFolder(root, (event) => seen.push(event), { follows: [filmFollow], watch: () => () => {}, scanMs: 150 });
  const told = () => seen.filter((e) => e.type === 'files').flatMap((e) => e.paths ?? ['(all)']);
  try {
    await settle(400);
    seen.length = 0;
    writeFileSync(join(root, 's1.html'), '<p>one, rewritten</p>');
    await until(() => told().includes('s1.html'));
    mkdirSync(join(root, 'scenes'));
    writeFileSync(join(root, 'scenes', 's2.html'), '<p>two</p>');
    await until(() => told().includes('scenes/s2.html'));
    rmSync(join(root, 's1.html'));
    await until(() => told().filter((p) => p === 's1.html').length === 2);
    seen.length = 0;
    writeFileSync(join(root, '.openfilm', 'cache'), 'z');
    writeFileSync(join(root, 'node_modules', 'x.js'), 'z');
    await settle(700);
    assert.deepEqual(told(), [], 'Studio\'s own folder and dependencies are no change');
  } finally {
    stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('what the native watcher reported is not told again by the read of the files', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-watch-heard-'));
  writeFileSync(join(root, 's1.html'), '<p>one</p>');
  /** @type {(name: string | null) => void} */
  let report = () => {};
  const seen = [];
  const stop = watchFolder(root, (event) => seen.push(event), { watch: (_root, onChange) => { report = onChange; return () => {}; }, scanMs: 150 });
  try {
    await settle(400);
    seen.length = 0;
    writeFileSync(join(root, 's1.html'), '<p>one, rewritten</p>');
    report('s1.html');
    await settle(900);
    assert.deepEqual(seen, [{ type: 'files', paths: ['s1.html'] }], 'once, as the watcher said it');
  } finally {
    stop();
    rmSync(root, { recursive: true, force: true });
  }
});

test('the read of the files stops at its limit and skips what the watch does not watch', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-watch-stamps-'));
  for (let i = 0; i < 5; i++) writeFileSync(join(root, `p${i}.html`), String(i));
  mkdirSync(join(root, '.git'));
  writeFileSync(join(root, '.git', 'HEAD'), 'x');
  mkdirSync(join(root, 'dist'));
  writeFileSync(join(root, 'dist', 'out.js'), 'x');
  writeFileSync(join(root, 'film.html.0123456789ab.tmp'), 'x');
  try {
    assert.deepEqual([...(await fileStamps(root)).keys()].sort(), ['p0.html', 'p1.html', 'p2.html', 'p3.html', 'p4.html']);
    assert.equal((await fileStamps(root, 3)).size, 3);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('a video put in a linked folder is told, by a link or a reference; a link to a place never linked is not read (#674)', async (t) => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'of-watch-linked-')));
  const home = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(dir, 'home');
  t.after(() => {
    if (home === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = home;
    rmSync(dir, { recursive: true, force: true });
  });
  const root = join(dir, 'project'), shoot = join(dir, 'nas', 'shoot'), drive = join(dir, 'drive'), elsewhere = join(dir, 'elsewhere');
  for (const folder of [join(root, 'assets'), shoot, drive, elsewhere]) mkdirSync(folder, { recursive: true });
  writeFileSync(join(root, 'film.html'), 'film');
  writeFileSync(join(shoot, 'a.mp4'), 'a');
  writeFileSync(join(drive, 'b.mp4'), 'b');
  writeFileSync(join(elsewhere, 'secret.txt'), 's');
  const kind = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(shoot, join(root, 'assets', 'shoot'), kind);
  symlinkSync(elsewhere, join(root, 'assets', 'elsewhere'), kind);
  addLinkedPlaces([shoot, drive]);
  changeMediaReferences(root, () => [{ name: 'assets/drive', to: drive, directory: true, added: Date.now() }]);
  assert.deepEqual([...(await fileStamps(root)).keys()].sort(), ['assets/drive/b.mp4', 'assets/shoot/a.mp4', 'film.html']);
  /* the project's own files first: a linked shoot does not crowd them out of the limit */
  assert.deepEqual([...(await fileStamps(root, 1)).keys()], ['film.html']);
  const seen = [];
  const stop = watchFolder(root, (event) => seen.push(event), { watch: () => () => {}, scanMs: 150 });
  const told = () => seen.filter((e) => e.type === 'files').flatMap((e) => e.paths ?? ['(all)']);
  try {
    await settle(400);
    seen.length = 0;
    mkdirSync(join(shoot, 'day2'));
    writeFileSync(join(shoot, 'day2', 'c.mp4'), 'c');
    await until(() => told().includes('assets/shoot/day2/c.mp4'), 'a video in a linked folder is told');
    writeFileSync(join(drive, 'd.mp4'), 'd');
    await until(() => told().includes('assets/drive/d.mp4'), 'a video in a referenced folder is told');
    writeFileSync(join(elsewhere, 'more.txt'), 'm');
    await settle(500);
    assert.ok(!told().some((p) => p.startsWith('assets/elsewhere')), 'a place never linked is not read');
  } finally {
    stop();
  }
});

test('film.html changes come with their revision, other files as one files event; .openfilm/ is not watched', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-watch-'));
  writeFileSync(join(root, 'film.html'), '{"stage":{"w":1,"h":1},"tracks":[]}');
  mkdirSync(join(root, '.openfilm'));
  mkdirSync(join(root, 'assets'));
  /* the native watcher's events alone: a read of the files that came between the writes and their report would tell
     them too (that read is tested on its own above) */
  const watchers = createWatchers({ follows: () => [filmFollow], scanMs: 600_000 });
  const seen = [];
  const stop = watchers.subscribe(root, (e) => seen.push(e));
  try {
  await caughtUp(root, seen);

  const text = '{"stage":{"w":2,"h":2},"tracks":[]}';
  writeFileSync(join(root, 'film.html'), text);
  writeFileSync(join(root, 'assets', 'a.wav'), 'x');
  writeFileSync(join(root, 'assets', 'b.wav'), 'y');
  await settle();
  assert.deepEqual(seen.find((e) => e.type === 'followed' && !e.missing), { type: 'followed', file: 'film.html', rev: revOf(text) });
  assert.equal(seen.filter((e) => e.type === 'files').length, 1, 'several files settle into one event');

  seen.length = 0;
  writeFileSync(join(root, 'film.html'), text);
  writeFileSync(join(root, '.openfilm', 'cache'), 'z');
  await settle();
  assert.deepEqual(seen, [], 'the same text again, and Studio\'s own folder, are no change');

  /* Studio's own half-written siblings (atomic.mjs, the asset index) */
  writeFileSync(join(root, 'film.html.0123456789ab.tmp'), text);
  writeFileSync(join(root, 'assets', 'index.jsonl.123e4567-e89b-12d3-a456-426614174000.tmp'), '');
  await settle();
  assert.deepEqual(seen, [], 'Studio\'s own half-written files are no change');
  } finally {
    stop();
    watchers.closeAll();
  }
});

test('watching folder by folder (Linux): a file replaced by a rename is seen every time, and new folders are taken in', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-tree-'));
  writeFileSync(join(root, 'film.html'), '{}');
  mkdirSync(join(root, 'node_modules'));
  const names = new Set();
  const close = watchTree(root, (name) => names.add(name), false);
  try {
    for (const n of [1, 2]) {
      writeFileSync(join(root, `film.html.${n}.tmp`), `{"n":${n}}`);
      renameSync(join(root, `film.html.${n}.tmp`), join(root, 'film.html'));
      await settle(150);
      assert.ok(names.has('film.html'), `replacement ${n} seen`);
      names.clear();
    }
    mkdirSync(join(root, 'scenes'));
    await settle(150);
    writeFileSync(join(root, 'scenes', 'a.html'), '<p>');
    writeFileSync(join(root, 'node_modules', 'x.js'), '');
    await settle(150);
    assert.ok(names.has('scenes/a.html'), 'a file in a folder made while watching');
    assert.ok(![...names].some((n) => n?.startsWith('node_modules/')), 'ignored folders are not watched');
  } finally {
    close();
  }
});


test('renamed folders keep their listeners and original unsubscribe functions through repeated moves', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-watch-rename-'));
  const from = join(scratch, 'Untitled');
  const to = join(scratch, 'Named film');
  const again = join(scratch, 'Final film');
  mkdirSync(from);
  writeFileSync(join(from, 'film.html'), 'initial');
  const watchers = createWatchers({ follows: () => [filmFollow] });
  const first = [], second = [];
  const stopFirst = watchers.subscribe(from, (event) => first.push(event));
  const stopSecond = watchers.subscribe(from, (event) => second.push(event));
  try {
    await settle(600);
    renameSync(from, to);
    watchers.move(from, to);
    assert.deepEqual(watchers.roots(), [to]);
    await settle(600);
    first.length = second.length = 0;
    writeFileSync(join(to, 'film.html'), 'renamed');
    writeFileSync(join(to, 'scene.html'), '<p>new scene</p>');
    await settle();
    for (const seen of [first, second]) {
      assert.deepEqual(seen.filter((e) => e.type === 'followed' && !e.missing), [{ type: 'followed', file: 'film.html', rev: revOf('renamed') }]);
      assert.ok(seen.some((e) => e.type === 'files' && e.paths?.includes('scene.html')));
    }
    const history = { type: 'history' };
    watchers.emit(to, history);
    assert.equal(first.at(-1), history);
    assert.equal(second.at(-1), history);
    stopFirst();
    stopFirst(); // closing the same page twice must not stop the other one
    first.length = second.length = 0;
    renameSync(to, again);
    watchers.move(to, again);
    await settle(600);
    second.length = 0;
    writeFileSync(join(again, 'film.html'), 'renamed again');
    await settle();
    assert.deepEqual(first, [], 'the first page stays unsubscribed after another rename');
    assert.deepEqual(second.filter((e) => e.type === 'followed' && !e.missing), [{ type: 'followed', file: 'film.html', rev: revOf('renamed again') }]);
    watchers.emit(from, history);
    watchers.emit(to, history);
    assert.ok(!second.some((e) => e.type === 'history'), 'old paths no longer route events');
    stopSecond();
    assert.deepEqual(watchers.roots(), [], 'the original final unsubscribe closes the moved watcher');
  } finally {
    watchers.closeAll();
    rmSync(scratch, { recursive: true, force: true });
  }
});

if (process.platform === 'win32') test('a blocked parent rename restores the timeline watcher and notices edits during the pause', async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-watch-parts-'));
  const part = join(root, 'timelines', 'alternate');
  mkdirSync(part, { recursive: true });
  const film = join(part, 'film.html');
  writeFileSync(film, 'initial');
  const watchers = createWatchers({ follows: () => [filmFollow], scanMs: 600_000 });
  const seen = [];
  const stop = watchers.subscribe(part, e => seen.push(e));
  try {
    await caughtUp(part, seen);
    const restore = watchers.pause([part]);
    writeFileSync(film, 'during rename');
    restore();
    restore();
    await until(() => seen.some(e => e.type === 'followed' && e.rev === revOf('during rename')));
    writeFileSync(join(part, 'later.html'), 'after rename');
    await until(() => seen.some(e => e.type === 'files' && e.paths?.includes('later.html')));
    const cancelled = watchers.pause([part]);
    stop();
    cancelled();
    assert.deepEqual(watchers.roots(), []);
  } finally {
    watchers.closeAll();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('moving into an already watched path preserves both subscriptions', () => {
  const scratch = mkdtempSync(join(tmpdir(), 'of-watch-merge-'));
  const from = join(scratch, 'before'), to = join(scratch, 'after');
  mkdirSync(from);
  mkdirSync(to);
  const watchers = createWatchers({ follows: () => [filmFollow] });
  const first = [], second = [];
  const stopFirst = watchers.subscribe(from, (event) => first.push(event));
  const stopSecond = watchers.subscribe(to, (event) => second.push(event));
  try {
    watchers.move(from, to);
    watchers.move(to, to);
    watchers.move(join(scratch, 'not watched'), to);
    assert.deepEqual(watchers.roots(), [to]);
    watchers.emit(to, { type: 'history' });
    assert.equal(first.length, 1);
    assert.equal(second.length, 1);
    stopFirst();
    watchers.emit(to, { type: 'history' });
    assert.equal(first.length, 1);
    assert.equal(second.length, 2);
    stopSecond();
    assert.deepEqual(watchers.roots(), []);
  } finally {
    watchers.closeAll();
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("a watched project's folder that goes is said gone; one renamed in Studio (moved) is not", async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-watch-gone-'));
  writeFileSync(join(root, 'film.html'), '{"stage":{"w":1,"h":1},"tracks":[]}');
  const watchers = createWatchers({ follows: () => [filmFollow] });
  const seen = [];
  const stop = watchers.subscribe(root, (e) => seen.push(e));
  try {
    await settle(600);
    /* renamed by Studio: the watch follows it, and nothing is gone */
    const renamed = `${root}-renamed`;
    renameSync(root, renamed);
    watchers.move(root, renamed);
    await settle(900);
    assert.ok(!seen.some((e) => e.type === 'gone'), JSON.stringify(seen));
    /* deleted (or moved away outside Studio) */
    rmSync(renamed, { recursive: true, force: true });
    await settle(1200);
    assert.ok(seen.some((e) => e.type === 'gone'), JSON.stringify(seen));
  } finally {
    stop();
  }
});
