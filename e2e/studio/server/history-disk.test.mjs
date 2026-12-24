// What versions cost on the disk (history-store.mjs), on every kind of one: footage is never written twice where that can
// be helped, a version comes back byte for byte or says what it cannot, and nothing outside the project is ever touched.
import { test, before, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { appendFileSync, chmodSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import './own-temp.mjs';
import { addLinkedPlaces } from '../../../packages/openfilm/src/media-links.mjs';
import { checkoutVersion, copyVersion, discardChanges, restoreFiles, saveVersion, status } from '../../../packages/openfilm/studio/server/history.mjs';
import { createHistoryPreviews } from '../../../packages/openfilm/studio/server/history-previews.mjs';
import { disk, openRepo, safePath } from '../../../packages/openfilm/studio/server/history-store.mjs';

let trash;
const own = { ...disk };
before(() => {
  trash = mkdtempSync(join(tmpdir(), 'of-disk-trash-'));
  process.env.OPENFILM_TRASH_DIR = trash;
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'of-disk-home-'));
  process.env.OPENFILM_LIBRARY = mkdtempSync(join(tmpdir(), 'of-disk-library-'));
});
afterEach(() => { Object.assign(disk, own); });

const BIG = 200_000;
/** A disk that makes no clones, as Windows' and Linux's usual ones; big from so few bytes that a test can write some. */
const noClones = () => Object.assign(disk, { clone: async () => { throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }); }, clones: async () => false, big: BIG });
/** `files` are on another disk. */
const apart = (...files) => { const inodes = new Set(files.map((f) => statSync(f, { bigint: true }).ino)); disk.apart = (st) => inodes.has(st.ino); };

const film = (...clips) => `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=1920, height=1080">\n</head>\n<body>\n<section>\n${clips.join('\n')}\n</section>\n</body>\n</html>\n`;
const video = (src, at = 0) => `  <video src="${src}" at="${at}"></video>`;
function project(...clips) {
  const root = mkdtempSync(join(tmpdir(), 'of-disk-'));
  mkdirSync(join(root, '.openfilm'));
  mkdirSync(join(root, 'assets'));
  writeFileSync(join(root, 'film.html'), film(...clips.map((src, i) => video(src, i * 3))));
  return root;
}
const store = (root) => join(root, '.openfilm', 'history', 'media');
const stored = (root) => { try { return readdirSync(store(root)).map((n) => join(store(root), n)); } catch { return []; } };
const ino = (path) => statSync(path, { bigint: true }).ino;

test('where the disk makes no clones, big footage takes no more room: it is the same file under a second name; small footage is copied', async () => {
  noClones();
  const root = project('assets/big.mp4', 'assets/small.mp4');
  const big = randomBytes(BIG + 1), small = randomBytes(5_000);
  writeFileSync(join(root, 'assets', 'big.mp4'), big);
  writeFileSync(join(root, 'assets', 'small.mp4'), small);
  const unkept = [];
  const first = await saveVersion(root, { message: 'One', unkept: (path) => unkept.push(path) });
  assert.deepEqual(unkept, []);
  assert.deepEqual(stored(root).map((f) => [statSync(f).size, statSync(f).nlink, readFileSync(f).equals(statSync(f).size > BIG ? big : small)]).sort((a, b) => a[0] - b[0]),
    [[5_000, 1, true], [BIG + 1, 2, true]]);
  /* its footage deleted: the version still has it, and gives the same file back */
  const was = ino(join(root, 'assets', 'big.mp4'));
  rmSync(join(root, 'assets', 'big.mp4'));
  rmSync(join(root, 'assets', 'small.mp4'));
  const done = await discardChanges(root);
  assert.deepEqual([done.missing, done.failed], [[], []]);
  assert.ok(readFileSync(join(root, 'assets', 'big.mp4')).equals(big) && readFileSync(join(root, 'assets', 'small.mp4')).equals(small));
  assert.equal(ino(join(root, 'assets', 'big.mp4')), was, 'no byte of it written again');
  assert.ok(statSync(join(root, 'assets', 'big.mp4')).mode & 0o200, 'and it can be written to');
  assert.equal((await status(root)).changes, null);
  /* another take in its place, as programs save one (a new file under the name): both versions come back */
  const take2 = randomBytes(BIG + 2);
  writeFileSync(join(root, 'assets', 'new.tmp'), take2);
  renameSync(join(root, 'assets', 'new.tmp'), join(root, 'assets', 'big.mp4'));
  const second = await saveVersion(root, { message: 'Two' });
  await checkoutVersion(root, first);
  assert.ok(readFileSync(join(root, 'assets', 'big.mp4')).equals(big));
  await checkoutVersion(root, second);
  assert.ok(readFileSync(join(root, 'assets', 'big.mp4')).equals(take2));
});

test('a program that writes over big footage in its own place changes the version\'s too: the version says it is missing, never hands it over as what it was', async () => {
  noClones();
  const root = project('assets/big.mp4');
  const take = randomBytes(BIG + 1), at = join(root, 'assets', 'big.mp4');
  writeFileSync(at, take);
  const first = await saveVersion(root, { message: 'One' });
  /* in place, the same size, and its old time given back to it: nothing but the disk's own word says so */
  const { atime, mtime } = statSync(at);
  const over = Buffer.from(take);
  over.fill(1, 0, 100);
  writeFileSync(at, over, { flag: 'r+' });
  utimesSync(at, atime, mtime);
  writeFileSync(join(root, 'film.html'), film());
  rmSync(at);
  const done = await checkoutVersion(root, first);
  assert.deepEqual(done.missing, ['assets/big.mp4']);
  assert.equal(existsSync(at), false, 'not written as if it were that take');
});

test('a disk that gives a file no second name either (exFAT): big footage is known by its content alone, named as not kept, and never taken away', async () => {
  noClones();
  disk.link = async () => { throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }); };
  const root = project('assets/big.mp4');
  const take = randomBytes(BIG + 1);
  writeFileSync(join(root, 'assets', 'big.mp4'), take);
  const unkept = [];
  const first = await saveVersion(root, { message: 'One', unkept: (path) => unkept.push(path) });
  assert.deepEqual([unkept, stored(root)], [['assets/big.mp4'], []]);
  assert.equal((await status(root)).changes, null);
  /* moved in the folder: found there by its content */
  mkdirSync(join(root, 'assets', 'day1'));
  renameSync(join(root, 'assets', 'big.mp4'), join(root, 'assets', 'day1', 'shot.mp4'));
  writeFileSync(join(root, 'film.html'), film(video('assets/day1/shot.mp4')));
  const second = await saveVersion(root, { message: 'Two' });
  assert.deepEqual((await checkoutVersion(root, first)).missing, []);
  assert.ok(readFileSync(join(root, 'assets', 'big.mp4')).equals(take));
  assert.ok(!existsSync(join(root, 'assets', 'day1')));
  assert.deepEqual((await checkoutVersion(root, second)).missing, []);
  assert.ok(readFileSync(join(root, 'assets', 'day1', 'shot.mp4')).equals(take), 'and back');
  /* not named by the version gone back to: the only one there is stays */
  writeFileSync(join(root, 'film.html'), film());
  rmSync(join(root, 'assets', 'day1', 'shot.mp4'));
  const third = await saveVersion(root, { message: 'Three' });
  writeFileSync(join(root, 'assets', 'last.mp4'), take);
  writeFileSync(join(root, 'film.html'), film(video('assets/last.mp4')));
  assert.deepEqual((await checkoutVersion(root, third)).kept, []);
  assert.ok(readFileSync(join(root, 'assets', 'last.mp4')).equals(take) && !readdirSync(trash).some((n) => n.startsWith('last')));
});

test('big footage linked from another disk: a version says where it is, brings back the link, and never reads, copies or removes the file', { skip: process.platform === 'win32' && 'links need rights there' }, async () => {
  noClones();
  const nas = mkdtempSync(join(tmpdir(), 'of-disk-nas-'));
  mkdirSync(join(nas, 'day1'));
  const shot = join(nas, 'day1', 'shot.mp4'), one = join(nas, 'one.mp4');
  writeFileSync(shot, randomBytes(BIG + 1));
  writeFileSync(one, randomBytes(BIG + 2));
  addLinkedPlaces([join(nas, 'day1'), one]);
  apart(shot, one);
  const root = project('assets/day1/shot.mp4', 'assets/one.mp4');
  symlinkSync(join(nas, 'day1'), join(root, 'assets', 'day1'));
  symlinkSync(one, join(root, 'assets', 'one.mp4'));
  const linked = await saveVersion(root, { message: 'Linked' });
  assert.deepEqual(stored(root), [], 'nothing of it is kept');
  assert.equal((await status(root)).changes, null);
  /* the links gone, the version brings them back */
  writeFileSync(join(root, 'film.html'), film());
  rmSync(join(root, 'assets', 'day1'));
  rmSync(join(root, 'assets', 'one.mp4'));
  const without = await saveVersion(root, { message: 'Without' });
  const back = await checkoutVersion(root, linked);
  assert.deepEqual([back.missing, back.failed], [[], []]);
  assert.ok(lstatSync(join(root, 'assets', 'day1')).isSymbolicLink() && existsSync(join(root, 'assets', 'day1', 'shot.mp4')));
  assert.equal((await status(root)).changes, null);
  /* to the version without: the link goes, the footage stays where it is */
  await checkoutVersion(root, without);
  assert.ok(!existsSync(join(root, 'assets', 'one.mp4')) && existsSync(one) && existsSync(shot));
  /* the disk not there now: the link leads to it all the same, nothing looks changed, and a version made meanwhile keeps it */
  await checkoutVersion(root, linked);
  renameSync(nas, `${nas}-away`);
  assert.equal((await status(root)).changes, null, 'a disk not plugged in changes nothing');
  writeFileSync(join(root, 'notes.md'), 'on the train');
  const away = await saveVersion(root, { message: 'On the train' });
  renameSync(`${nas}-away`, nas);
  assert.equal((await status(root)).changes, null, 'and there again, all is as that version has it');
  /* written over since: said to be missing from the older version, and left */
  appendFileSync(one, 'more');
  const older = await checkoutVersion(root, away);
  assert.deepEqual(older.missing, ['assets/one.mp4']);
  assert.equal(statSync(one).size, BIG + 6);
  assert.ok(!readdirSync(trash).some((n) => /^(shot|one|day1)/.test(n)), 'nothing of the other disk in the trash');
});

test('a take replaced by a link to a newer one of the same size, on another disk: the newer is not taken for it', { skip: process.platform === 'win32' && 'links need rights there' }, async () => {
  noClones();
  /* the same length of sound, uncompressed, is the same size */
  const first = randomBytes(BIG + 1), newer = randomBytes(BIG + 1);
  const mix = join(mkdtempSync(join(tmpdir(), 'of-disk-nas-')), 'mix.wav');
  writeFileSync(mix, newer);
  addLinkedPlaces([mix]);
  apart(mix);
  const root = project('assets/mix.wav');
  const at = join(root, 'assets', 'mix.wav');
  writeFileSync(at, first);
  const one = await saveVersion(root, { message: 'The first mix' });
  rmSync(at);
  symlinkSync(mix, at);
  assert.deepEqual((await status(root)).changes.files, [{ path: 'assets/mix.wav', change: 'modified' }]);
  await saveVersion(root, { message: 'The newer mix' });
  const back = await checkoutVersion(root, one);
  assert.deepEqual([back.missing, back.failed], [[], []]);
  assert.ok(!lstatSync(at).isSymbolicLink() && readFileSync(at).equals(first), 'the first mix, not the link to the newer');
  assert.ok(readFileSync(mix).equals(newer), 'the other disk is as it was');
});

test('footage in a folder linked from elsewhere on the same disk is kept by its content; what changed there is never written, nor removed', { skip: process.platform === 'win32' && 'links need rights there' }, async () => {
  const elsewhere = mkdtempSync(join(tmpdir(), 'of-disk-elsewhere-'));
  writeFileSync(join(elsewhere, 'a.mp4'), 'first take');
  writeFileSync(join(elsewhere, 'b.mp4'), 'b');
  addLinkedPlaces([elsewhere]);
  const root = project('assets/shots/a.mp4', 'assets/shots/b.mp4');
  symlinkSync(elsewhere, join(root, 'assets', 'shots'));
  const first = await saveVersion(root, { message: 'One' });
  assert.equal(stored(root).length, 2);
  /* the person, in that folder, with another program */
  writeFileSync(join(elsewhere, 'a.mp4'), 'second take');
  writeFileSync(join(root, 'film.html'), film(video('assets/shots/a.mp4')));
  await saveVersion(root, { message: 'Two' });
  const done = await checkoutVersion(root, first);
  assert.deepEqual(done.failed.map((f) => [f.path, f.why]), [['assets/shots/a.mp4', 'linked']]);
  assert.equal(readFileSync(join(elsewhere, 'a.mp4'), 'utf8'), 'second take', 'the person\'s own file, as they left it');
  assert.equal(readFileSync(join(elsewhere, 'b.mp4'), 'utf8'), 'b');
  /* a copy of the version has it, in a folder of its own */
  const into = mkdtempSync(join(tmpdir(), 'of-disk-copy-'));
  await copyVersion(root, first, into);
  assert.equal(readFileSync(join(into, 'assets', 'shots', 'a.mp4'), 'utf8'), 'first take');
});

test('a version is only put where it may be: a link back to a place nobody linked on this computer is not made', { skip: process.platform === 'win32' && 'links need rights there' }, async () => {
  noClones();
  const secret = mkdtempSync(join(tmpdir(), 'of-disk-secret-'));
  const file = join(secret, 'private.mp4');
  writeFileSync(file, randomBytes(BIG + 1));
  addLinkedPlaces([file]);
  apart(file);
  const root = project('assets/x.mp4');
  symlinkSync(file, join(root, 'assets', 'x.mp4'));
  const linked = await saveVersion(root, { message: 'Linked' });
  rmSync(join(root, 'assets', 'x.mp4'));
  /* as on a computer whose person never linked it: a project got from someone else */
  const home = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = mkdtempSync(join(tmpdir(), 'of-disk-other-home-'));
  try {
    const done = await checkoutVersion(root, linked);
    assert.deepEqual(done.missing, ['assets/x.mp4']);
    assert.throws(() => lstatSync(join(root, 'assets', 'x.mp4')));
  } finally { process.env.OPENFILM_HOME = home; }
  for (const bad of ['../x', '/x', 'a/../../x', '.git/config', 'a/.GIT/x', '.openfilm/history/HEAD', '.openfilm/history-next/x', '.openfilm/cache/x', '.openfilm/id', '.openfilm/media-links.json', 'a//b', 'a/./b', '.g\u200cit/config', '']) assert.equal(safePath(bad), false, bad);
  for (const ok of ['film.html', 'assets/a b.mp4', '.openfilm/settings.json', '.openfilm/canvases/a.json', '.gitignore', 'timelines/短片/film.html']) assert.equal(safePath(ok), true, ok);
});

test('looking at a version writes none of its footage again, and leaves the project as it is', async () => {
  noClones();
  const root = project('assets/small.mp4', 'assets/big.mp4');
  writeFileSync(join(root, 'assets', 'small.mp4'), randomBytes(5_000));
  writeFileSync(join(root, 'assets', 'big.mp4'), randomBytes(BIG + 1));
  const first = await saveVersion(root, { message: 'One' });
  const previews = createHistoryPreviews();
  try {
    const { path, missing } = await previews.get(root, first);
    assert.deepEqual(missing, []);
    assert.ok(path.startsWith(join(root, '.openfilm', 'cache')), 'on the project\'s own disk');
    const inodes = new Set(stored(root).map(ino));
    for (const f of ['small.mp4', 'big.mp4']) assert.ok(inodes.has(ino(join(path, 'assets', f))), `${f} is the store's own file`);
    assert.equal((await status(root)).changes, null);
  } finally { await previews.close(); }
  assert.deepEqual([readdirSync(join(root, '.openfilm', 'cache', 'version-previews')), stored(root).length], [[], 2], 'gone after, and the store keeps its own');
  rmSync(join(root, 'assets', 'big.mp4'));
  assert.deepEqual((await discardChanges(root)).missing, []);
});

test('a disk that would be full is said before anything is written, with what is needed and what there is', async () => {
  noClones();
  disk.big = Infinity;
  const root = project('assets/a.mp4');
  writeFileSync(join(root, 'assets', 'a.mp4'), Buffer.alloc(70 << 20, 7));
  disk.free = async () => 100e6;
  await assert.rejects(saveVersion(root, { message: 'One' }), (e) => e.code === 'room' && e.status === 507 && e.extra.needs === (70 << 20) + 500e6 && e.extra.free === 100e6);
  assert.deepEqual([stored(root), (await status(root)).head], [[], null]);
  disk.free = async () => 10e9;
  assert.ok(await saveVersion(root, { message: 'One' }));
});

test('room is counted for footage the disk can neither clone nor give a second name, a version only looked at too', async () => {
  noClones();
  /* an earlier Studio copied it whole into the history */
  disk.big = Infinity;
  const root = project('assets/a.mp4');
  const take = Buffer.alloc(70 << 20, 7);
  writeFileSync(join(root, 'assets', 'a.mp4'), take);
  const one = await saveVersion(root, { message: 'One' });
  rmSync(join(root, 'assets', 'a.mp4'));
  writeFileSync(join(root, 'film.html'), film());
  const two = await saveVersion(root, { message: 'Two' });
  disk.big = 60 << 20;
  disk.free = async () => 100e6;
  const previews = createHistoryPreviews();
  const link = disk.link;
  try {
    disk.link = async () => { throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }); };
    const room = (e) => e.code === 'room' && e.extra.needs >= (70 << 20) + 500e6;
    await assert.rejects(checkoutVersion(root, one), room);
    await assert.rejects(previews.get(root, one), room);
    assert.deepEqual([(await status(root)).head, existsSync(join(root, 'assets', 'a.mp4'))], [two, false], 'nothing was begun');
    /* one that gives it a second name needs none */
    disk.link = link;
    assert.equal(statSync(join((await previews.get(root, one)).path, 'assets', 'a.mp4')).size, take.length);
    assert.deepEqual((await checkoutVersion(root, one)).missing, []);
    assert.ok(readFileSync(join(root, 'assets', 'a.mp4')).equals(take));
  } finally { await previews.close(); }
});

test('footage written to while it is kept is never kept as what it was not, whatever its time says', async () => {
  noClones();
  const root = project('assets/a.mp4');
  const at = join(root, 'assets', 'a.mp4'), one = Buffer.alloc(2 << 20, 1), other = Buffer.alloc(2 << 20, 2);
  writeFileSync(at, one);
  const { atime, mtime } = statSync(at);
  /* another program writes to it, the time staying as it was, right before it is copied */
  disk.big = 1 << 20;
  disk.link = async () => { writeFileSync(at, other); utimesSync(at, atime, mtime); throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }); };
  const kept = () => stored(root).map((f) => createHash('sha256').update(readFileSync(f)).digest('hex') === basename(f));
  await saveVersion(root, { message: 'One' }).catch((e) => assert.equal(e.code, 'changed'));
  disk.big = Infinity;
  disk.clone = async () => { if (readFileSync(at).equals(other)) writeFileSync(at, one); else writeFileSync(at, other); utimesSync(at, atime, mtime); throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }); };
  await saveVersion(root, { message: 'Two' }).catch((e) => assert.equal(e.code, 'changed'));
  assert.ok(kept().every(Boolean), 'each file of the store is what its name says');
});

test('a file that cannot be written does not stop the rest, and is named; the next try puts it right', { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'by the rights of a folder' }, async () => {
  const root = project();
  mkdirSync(join(root, 'locked'));
  writeFileSync(join(root, 'locked', 'a.js'), 'a1');
  writeFileSync(join(root, 'b.js'), 'b1');
  const first = await saveVersion(root, { message: 'One' });
  writeFileSync(join(root, 'locked', 'a.js'), 'a2');
  writeFileSync(join(root, 'b.js'), 'b2');
  await saveVersion(root, { message: 'Two' });
  chmodSync(join(root, 'locked'), 0o555);
  try {
    const done = await checkoutVersion(root, first);
    assert.deepEqual(done.failed.map((f) => f.path), ['locked/a.js']);
    assert.equal(readFileSync(join(root, 'b.js'), 'utf8'), 'b1');
    const now = await status(root);
    assert.deepEqual([now.head, now.changes.files], [first, [{ path: 'locked/a.js', change: 'modified' }]], 'what could not be written shows as a change');
  } finally { chmodSync(join(root, 'locked'), 0o755); }
  assert.deepEqual((await discardChanges(root)).failed, []);
  assert.equal(readFileSync(join(root, 'locked', 'a.js'), 'utf8'), 'a1');
});

test('files that only differ by their case, a file where a folder was and the other way round, all come back', async () => {
  const root = project();
  writeFileSync(join(root, 'Logo.js'), 'logo');
  writeFileSync(join(root, 'data'), 'a file');
  mkdirSync(join(root, 'lib'));
  writeFileSync(join(root, 'lib', 'x.js'), 'x');
  const first = await saveVersion(root, { message: 'One' });
  renameSync(join(root, 'Logo.js'), join(root, 'logo.js'));
  rmSync(join(root, 'data'));
  mkdirSync(join(root, 'data'));
  writeFileSync(join(root, 'data', 'x.json'), '{}');
  rmSync(join(root, 'lib'), { recursive: true });
  writeFileSync(join(root, 'lib'), 'now a file');
  const second = await saveVersion(root, { message: 'Two' });
  const names = () => readdirSync(root).filter((n) => !n.startsWith('.')).sort();
  for (const [commit, list] of [[first, ['Logo.js', 'assets', 'data', 'film.html', 'lib']], [second, ['assets', 'data', 'film.html', 'lib', 'logo.js']]]) {
    const done = await checkoutVersion(root, commit);
    assert.deepEqual([done.failed, done.missing, done.kept], [[], [], []]);
    assert.deepEqual(names(), list.filter((n) => n !== 'assets' || existsSync(join(root, 'assets'))));
    assert.equal((await status(root)).changes, null);
  }
  assert.equal(readFileSync(join(root, 'lib'), 'utf8'), 'now a file');
});

test('a link of the person\'s in the project is not followed out of it', { skip: process.platform === 'win32' && 'links need rights there' }, async () => {
  const root = project();
  writeFileSync(join(root, 'title.html'), 'one');
  const first = await saveVersion(root, { message: 'One' });
  const elsewhere = mkdtempSync(join(tmpdir(), 'of-disk-out-'));
  writeFileSync(join(elsewhere, 'title.html'), 'theirs');
  rmSync(join(root, 'title.html'));
  symlinkSync(join(elsewhere, 'title.html'), join(root, 'title.html'));
  const done = await checkoutVersion(root, first);
  assert.equal(readFileSync(join(elsewhere, 'title.html'), 'utf8'), 'theirs', 'nothing written through it');
  assert.deepEqual(done.failed, []);
  assert.equal(readFileSync(join(root, 'title.html'), 'utf8'), 'one');
  assert.ok(!lstatSync(join(root, 'title.html')).isSymbolicLink() || readlinkSync(join(root, 'title.html')));
});

test('a mere new name of footage has nothing read again; before it is handed over as what it was, it is', async () => {
  noClones();
  const root = project('assets/a.mp4');
  const shot = join(root, 'assets', 'a.mp4');
  const bytes = randomBytes(BIG + 1);
  writeFileSync(shot, bytes);
  utimesSync(shot, 1_600_000_000, 1_600_000_000);
  await saveVersion(root, { message: 'One' });
  const media = { sha256: basename(stored(root)[0]), size: BIG + 1 };
  const repo = () => openRepo(root, join(root, '.openfilm', 'history')).media;
  /* an agent's turn names every file of the project for as long as it runs: only the ctime of them moves */
  linkSync(shot, join(root, 'held'));
  rmSync(join(root, 'held'));
  /* written over in place under its old time: what reading it would tell, and only that */
  writeFileSync(shot, Buffer.concat([Buffer.from('?'), bytes.subarray(1)]), { flag: 'r+' });
  utimesSync(shot, 1_600_000_000, 1_600_000_000);
  assert.equal(await repo().sound(media), true, 'not read');
  assert.equal(await repo().sound(media, { exact: true }), false, 'read');
});

test('footage written over in its place: the next version with the first take keeps that again', async () => {
  noClones();
  const root = project('assets/a.mp4');
  const shot = join(root, 'assets', 'a.mp4');
  const one = randomBytes(BIG + 1), two = randomBytes(BIG + 1);
  writeFileSync(shot, one);
  await saveVersion(root, { message: 'One' });
  writeFileSync(shot, two, { flag: 'r+' });
  await saveVersion(root, { message: 'Two' });
  /* the first take put back from a backup, a file of its own */
  rmSync(shot);
  writeFileSync(shot, one);
  const third = await saveVersion(root, { message: 'Three' });
  for (const path of stored(root)) assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), basename(path));
  rmSync(shot);
  writeFileSync(join(root, 'film.html'), film());
  await saveVersion(root, { message: 'Four' });
  assert.deepEqual((await checkoutVersion(root, third)).missing, []);
  assert.ok(readFileSync(shot).equals(one));
});

test('a project made from a version has footage of its own, and so has each file of a project: a change to one never reaches another', async () => {
  noClones();
  const root = project('assets/a.mp4', 'assets/b.mp4');
  const bytes = randomBytes(BIG + 1);
  for (const name of ['a', 'b']) writeFileSync(join(root, 'assets', `${name}.mp4`), bytes);
  const first = await saveVersion(root, { message: 'One' });
  const into = mkdtempSync(join(tmpdir(), 'of-disk-into-'));
  assert.deepEqual(await copyVersion(root, first, into), { missing: [], failed: [] });
  const files = [root, into].flatMap((dir) => ['a', 'b'].map((name) => join(dir, 'assets', `${name}.mp4`)));
  assert.equal(new Set(files.map(ino)).size, 4);
  /* taken away and brought back: two files again, one of them the version's own under a second name */
  for (const path of files.slice(0, 2)) rmSync(path);
  assert.deepEqual((await discardChanges(root)).missing, []);
  assert.equal(new Set(files.map(ino)).size, 4);
  assert.equal(files.slice(0, 2).filter((path) => statSync(path).nlink === 2).length, 1);
  writeFileSync(files[0], 'cut', { flag: 'r+' });
  for (const path of files.slice(1)) assert.ok(readFileSync(path).equals(bytes));
  /* what is written a second time has to fit */
  const other = mkdtempSync(join(tmpdir(), 'of-disk-into-'));
  writeFileSync(files[0], bytes);
  disk.free = async () => 1e6;
  const large = project('assets/large.mp4');
  writeFileSync(join(large, 'assets', 'large.mp4'), Buffer.alloc(70 << 20, 7));
  const version = await saveVersion(large, { message: 'No room needed: a second name' });
  await assert.rejects(copyVersion(large, version, other), { code: 'room' });
  assert.deepEqual(readdirSync(other), []);
});

test('where the disk keeps no footage twice (exFAT), takes that changed names, or share one, all come back', async () => {
  noClones();
  disk.link = async () => { throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' }); };
  const read = (root, name) => readFileSync(join(root, 'assets', `${name}.mp4`));
  const x = randomBytes(BIG + 1), y = randomBytes(BIG + 1);
  const root = project('assets/a.mp4', 'assets/b.mp4');
  writeFileSync(join(root, 'assets', 'a.mp4'), x);
  writeFileSync(join(root, 'assets', 'b.mp4'), y);
  const first = await saveVersion(root, { message: 'One' });
  /* each has the other's name now */
  writeFileSync(join(root, 'assets', 'a.mp4'), y);
  writeFileSync(join(root, 'assets', 'b.mp4'), x);
  await saveVersion(root, { message: 'Two' });
  const back = await checkoutVersion(root, first);
  assert.deepEqual([back.missing, back.failed, back.kept], [[], [], []]);
  assert.ok(read(root, 'a').equals(x) && read(root, 'b').equals(y));
  /* one take under two names, of which one is left, and that by a third */
  const two = project('assets/a.mp4', 'assets/b.mp4');
  for (const name of ['a', 'b']) writeFileSync(join(two, 'assets', `${name}.mp4`), x);
  const both = await saveVersion(two, { message: 'One' });
  rmSync(join(two, 'assets', 'b.mp4'));
  renameSync(join(two, 'assets', 'a.mp4'), join(two, 'assets', 'c.mp4'));
  writeFileSync(join(two, 'film.html'), film(video('assets/c.mp4')));
  await saveVersion(two, { message: 'Two' });
  const again = await checkoutVersion(two, both);
  assert.deepEqual([again.missing, again.failed, again.kept, readdirSync(join(two, 'assets')).sort()], [[], [], [], ['a.mp4', 'b.mp4']]);
  assert.ok(read(two, 'a').equals(x) && read(two, 'b').equals(x));
});

test('a take of the same name the film does not use is in the way: kept too, so going back is taken back whole', async () => {
  const root = project('assets/a.mp4');
  const used = randomBytes(5_000), other = randomBytes(5_000);
  writeFileSync(join(root, 'assets', 'a.mp4'), used);
  const first = await saveVersion(root, { message: 'One' });
  writeFileSync(join(root, 'film.html'), film());
  writeFileSync(join(root, 'assets', 'a.mp4'), other);
  const second = await saveVersion(root, { message: 'Two' });
  assert.equal((await status(root)).changes, null, 'no version holds it');
  const had = readdirSync(trash).length;
  const back = await checkoutVersion(root, first);
  assert.ok(back.before && readFileSync(join(root, 'assets', 'a.mp4')).equals(used));
  await checkoutVersion(root, back.before);
  assert.ok(readFileSync(join(root, 'assets', 'a.mp4')).equals(other));
  assert.deepEqual([(await status(root)).changes, readdirSync(trash).length], [null, had]);
  /* one file of a version put back over it, the same */
  await checkoutVersion(root, second);
  mkdirSync(join(root, 'assets'), { recursive: true });
  writeFileSync(join(root, 'assets', 'a.mp4'), other);
  const one = await restoreFiles(root, first, ['assets/a.mp4']);
  assert.ok(one.before && readFileSync(join(root, 'assets', 'a.mp4')).equals(used));
  await restoreFiles(root, one.before, ['assets/a.mp4'], { exact: true });
  assert.ok(readFileSync(join(root, 'assets', 'a.mp4')).equals(other));
});

test('a file of the person\'s where a version has a link to footage elsewhere is kept before the link is there again', { skip: process.platform === 'win32' && 'links need rights there' }, async () => {
  noClones();
  const nas = mkdtempSync(join(tmpdir(), 'of-disk-nas-'));
  const shot = join(nas, 'one.mp4'), mine = randomBytes(BIG + 7);
  writeFileSync(shot, randomBytes(BIG + 1));
  addLinkedPlaces([shot]);
  apart(shot);
  const root = project('assets/one.mp4');
  symlinkSync(shot, join(root, 'assets', 'one.mp4'));
  const linked = await saveVersion(root, { message: 'Linked' });
  writeFileSync(join(root, 'film.html'), film());
  rmSync(join(root, 'assets', 'one.mp4'));
  await saveVersion(root, { message: 'Without' });
  writeFileSync(join(root, 'assets', 'one.mp4'), mine);
  const back = await checkoutVersion(root, linked);
  assert.ok(lstatSync(join(root, 'assets', 'one.mp4')).isSymbolicLink());
  await checkoutVersion(root, back.before);
  assert.ok(!lstatSync(join(root, 'assets', 'one.mp4')).isSymbolicLink() && readFileSync(join(root, 'assets', 'one.mp4')).equals(mine));
  assert.equal(statSync(shot).size, BIG + 1);
});

test('a name as long as the disk allows comes back too', async () => {
  const root = project();
  const long = [`${'n'.repeat(251)}.js`, `${'影'.repeat(84)}.js`];
  for (const name of long) writeFileSync(join(root, name), 'one');
  const first = await saveVersion(root, { message: 'One' });
  for (const name of long) writeFileSync(join(root, name), 'two');
  await saveVersion(root, { message: 'Two' });
  assert.deepEqual((await checkoutVersion(root, first)).failed, []);
  for (const name of long) assert.equal(readFileSync(join(root, name), 'utf8'), 'one');
});
