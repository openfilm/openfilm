// @ts-check
/* What the person does to files of their library, where each is kept (library-files.mjs): folders added from the
   computer stay where they are and are kept in order like the library's own. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const home = await realpath(await mkdtemp(join(tmpdir(), 'openfilm-library-files-')));
for (const [name, dir] of [['HOME', 'shared'], ['SHARED_HOME', 'shared'], ['LIBRARY', 'films/projects'], ['SAVED', 'saved'], ['TRASH_DIR', 'trash']]) process.env[`OPENFILM_${name}`] = join(home, dir);
for (const dir of ['shared', 'films/projects', 'saved/Mine', 'disk/Shoot/Day 2', 'trash']) await mkdir(join(home, dir), { recursive: true });
const { bringIn } = await import('./files.mjs');
const { bringIntoLibrary, dropEmptyFolder, importLibraryFile, keepFrame, moveLibraryFile, moveLibraryFiles, shownAt, trashLibraryFile } = await import('./library-files.mjs');
const { createProject } = await import('./projects.mjs');
/* what is kept beside the files may be written a moment longer */
test.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const lib = join(home, 'saved'), disk = join(home, 'disk');
const put = async (/** @type {string} */ path, text = path) => { await writeFile(join(home, path), text); };
const makeLink = (/** @type {string} */ source, /** @type {string} */ to, /** @type {string} */ kind) => symlink(source, to, kind === 'dir' && process.platform === 'win32' ? 'junction' : kind);
assert.deepEqual(await bringIn(lib, '', [join(disk, 'Shoot')], 'link', { anywhere: true, makeLink: /** @type {any} */ (makeLink) }), ['Shoot']);
/** As from one disk to another: nothing can be renamed across. */
const anotherDisk = async () => { throw Object.assign(new Error('another disk'), { code: 'EXDEV' }); };

test('in a folder kept elsewhere a file is renamed where it is, its words with it', async () => {
  await put('disk/Shoot/talk.mp4'); await put('disk/Shoot/talk.vtt'); await put('disk/Shoot/talk.en.vtt'); await put('disk/Shoot/page.html', '<img src="talk.mp4">');
  assert.deepEqual(await moveLibraryFile(lib, 'Shoot/talk.mp4', 'Shoot/Day 2/owner.mp4'), { path: 'Shoot/Day 2/owner.mp4', copied: false });
  assert.deepEqual((await readdir(join(disk, 'Shoot', 'Day 2'))).sort(), ['owner.en.vtt', 'owner.mp4', 'owner.vtt']);
  /* the person's own pages are not written again */
  assert.equal(await readFile(join(disk, 'Shoot', 'page.html'), 'utf8'), '<img src="talk.mp4">');
  await put('disk/Shoot/a.jpg'); await put('disk/Shoot/b.jpg');
  await assert.rejects(moveLibraryFile(lib, 'Shoot/a.jpg', 'Shoot/b.jpg'), { status: 409 });
  assert.equal(await readFile(join(disk, 'Shoot', 'b.jpg'), 'utf8'), 'disk/Shoot/b.jpg');
});

test('from the library into it and back, on one disk, a file moves', async () => {
  await put('saved/Mine/cup.jpg');
  assert.deepEqual(await moveLibraryFile(lib, 'Mine/cup.jpg', 'Shoot/cup.jpg'), { path: 'Shoot/cup.jpg', copied: false });
  assert.ok(existsSync(join(disk, 'Shoot', 'cup.jpg')) && !existsSync(join(lib, 'Mine', 'cup.jpg')));
  assert.deepEqual(await moveLibraryFile(lib, 'Shoot/cup.jpg', 'Mine/cup.jpg'), { path: 'Mine/cup.jpg', copied: false });
  assert.ok(existsSync(join(lib, 'Mine', 'cup.jpg')) && !existsSync(join(disk, 'Shoot', 'cup.jpg')));
});

test('to another disk it is copied, dated as it was, and the original stays', async () => {
  await put('disk/Shoot/walk.mp4'); await put('disk/Shoot/walk.vtt');
  const shot = new Date('2026-05-04T10:00:00Z');
  await utimes(join(disk, 'Shoot', 'walk.mp4'), shot, shot);
  assert.deepEqual(await moveLibraryFile(lib, 'Shoot/walk.mp4', 'Mine/walk.mp4', { move: anotherDisk }), { path: 'Mine/walk.mp4', copied: true });
  assert.ok(existsSync(join(disk, 'Shoot', 'walk.mp4')) && existsSync(join(lib, 'Mine', 'walk.vtt')));
  assert.equal((await stat(join(lib, 'Mine', 'walk.mp4'))).mtime.getTime(), shot.getTime());
  await assert.rejects(moveLibraryFile(lib, 'Shoot/walk.mp4', 'Mine/walk.mp4', { move: anotherDisk }), { status: 409 });
});

test('a film that links to it follows it, and has its own before it is thrown away', async () => {
  /* the films are looked through anew after a pause in what is done */
  await new Promise((done) => { setTimeout(done, 300); });
  const film = await createProject('City');
  assert.ok(film.path.startsWith(home), 'the project is the test\'s own');
  await put('disk/Shoot/long.mp4', 'footage');
  const [rel] = await bringIn(film.path, 'assets', [join(disk, 'Shoot', 'long.mp4')], 'link');
  await moveLibraryFile(lib, 'Shoot/long.mp4', 'Shoot/Day 2/river.mp4');
  assert.equal(await readlink(join(film.path, rel)), join(disk, 'Shoot', 'Day 2', 'river.mp4'));
  assert.equal(await readFile(join(film.path, rel), 'utf8'), 'footage');
  await trashLibraryFile(lib, 'Shoot/Day 2/river.mp4');
  assert.equal(existsSync(join(disk, 'Shoot', 'Day 2', 'river.mp4')), false);
  assert.ok((await readdir(join(home, 'trash'))).includes('river.mp4'));
  assert.equal((await lstat(join(film.path, rel))).isSymbolicLink(), false);
  assert.equal(await readFile(join(film.path, rel), 'utf8'), 'footage');
});

test('what is brought into it is kept there, as files', async () => {
  let there = 0;
  const drop = () => importLibraryFile(lib, 'Shoot/dropped.jpg', Readable.from('dropped'), () => { there += 1; });
  assert.equal(await drop(), 'Shoot/dropped.jpg');
  assert.equal(there, 0);
  assert.equal(await drop(), 'Shoot/dropped.jpg');
  assert.equal(there, 1, 'the same once more was there');
  await put('outside.jpg');
  assert.deepEqual(await bringIntoLibrary(lib, 'Shoot', [join(home, 'outside.jpg')], 'auto', { anywhere: true }), ['Shoot/outside.jpg']);
  for (const name of ['dropped.jpg', 'outside.jpg']) assert.ok((await lstat(join(disk, 'Shoot', name))).isFile());
  await assert.rejects(bringIntoLibrary(lib, 'Shoot', [join(home, 'outside.jpg')], 'link', { anywhere: true }), /not links/);
  assert.equal(shownAt(lib, 'Shoot/dropped.jpg'), join(disk, 'Shoot', 'dropped.jpg'));
  assert.equal(shownAt(lib, 'Shoot'), join(disk, 'Shoot'));
});

test('a frame of a clip is kept beside it as a picture, dated as its moment was; where nothing can be written, in the folder said', { skip: spawnSync('ffmpeg', ['-version']).status === 0 ? false : 'no ffmpeg' }, async () => {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25:duration=3', '-pix_fmt', 'yuv420p', join(disk, 'Shoot', 'waves.mp4')]);
  const taken = Date.UTC(2026, 9, 3, 8, 30);
  assert.equal(await keepFrame(lib, 'Shoot/waves.mp4', 2100, { taken }), 'Shoot/waves 0′02″.png');
  const kept = join(disk, 'Shoot', 'waves 0′02″.png');
  assert.equal((await stat(kept)).mtime.getTime(), taken + 2100);
  assert.equal(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', kept], { encoding: 'utf8' }).trim(), '320,180');
  assert.equal(await keepFrame(lib, 'Shoot/waves.mp4', 2900), 'Shoot/waves 0′02″ 2.png', 'another of the same second has a number');
  if (process.platform === 'win32' || process.getuid?.() === 0) return;
  await chmod(join(disk, 'Shoot'), 0o555);
  try {
    await assert.rejects(keepFrame(lib, 'Shoot/waves.mp4', 500), { code: 'EACCES' });
    assert.equal(await keepFrame(lib, 'Shoot/waves.mp4', 500, { otherwise: 'Mine' }), 'Mine/waves 0′00″.png');
  } finally { await chmod(join(disk, 'Shoot'), 0o755); }
  assert.equal((await readdir(join(disk, 'Shoot'))).some((name) => name.startsWith('.openfilm')), false);
});

test('a folder nobody added is not followed, one whose disk is away is said to be, and the library itself stays', async () => {
  await mkdir(join(home, 'private'));
  await put('private/letter.txt'); await put('saved/Mine/note.txt');
  await symlink(join(home, 'private'), join(lib, 'Odd'));
  await assert.rejects(moveLibraryFile(lib, 'Odd/letter.txt', 'Mine/letter.txt'), /not a folder you added/);
  await assert.rejects(trashLibraryFile(lib, 'Odd/letter.txt'), /not a folder you added/);
  await assert.rejects(moveLibraryFile(lib, 'Shoot/../../private/letter.txt', 'Mine/letter.txt'));
  assert.ok(existsSync(join(home, 'private', 'letter.txt')));
  await bringIn(lib, '', [join(home, 'films')], 'link', { anywhere: true, makeLink: /** @type {any} */ (makeLink) });
  await assert.rejects(trashLibraryFile(lib, 'films/projects'), /cannot be thrown away/);
  assert.ok(existsSync(join(home, 'films', 'projects', 'City')));
  await rename(disk, join(home, 'unplugged'));
  await assert.rejects(moveLibraryFile(lib, 'Mine/note.txt', 'Shoot/note.txt'), { status: 404 });
  assert.ok(existsSync(join(lib, 'Mine', 'note.txt')));
  /* the folder itself can still be let go of */
  await trashLibraryFile(lib, 'Shoot');
  assert.equal((await readdir(lib)).includes('Shoot'), false);
  assert.ok(existsSync(join(home, 'unplugged', 'Shoot', 'Day 2')));
});

test('many go at once, each for itself, into a folder that is made for them; it goes again when nothing is left in it', async () => {
  for (const name of ['m1.jpg', 'm2.jpg', 'm3.jpg']) await put(`saved/Mine/${name}`);
  await mkdir(join(lib, 'Trip')); await put('saved/Trip/m2.jpg');
  const { moved, failed } = await moveLibraryFiles(lib, [['Mine/m1.jpg', 'New/m1.jpg'], ['Mine/m2.jpg', 'Trip/m2.jpg'], ['Mine/none.jpg', 'New/none.jpg'], ['Mine/m3.jpg', 'New/three.jpg']]);
  assert.deepEqual(moved, [{ from: 'Mine/m1.jpg', path: 'New/m1.jpg', copied: false }, { from: 'Mine/m3.jpg', path: 'New/three.jpg', copied: false }]);
  assert.deepEqual(failed, [{ from: 'Mine/m2.jpg', taken: true }, { from: 'Mine/none.jpg', taken: false }]);
  assert.equal(await dropEmptyFolder(lib, 'New'), false, 'something of the person is in it');
  await moveLibraryFiles(lib, [['New/m1.jpg', 'Mine/m1.jpg'], ['New/three.jpg', 'Mine/m3.jpg']]);
  await put('saved/New/.DS_Store');
  assert.equal(await dropEmptyFolder(lib, 'New'), true);
  assert.equal(existsSync(join(lib, 'New')), false);
  for (const path of ['New', 'Mine/m1.jpg', '']) assert.equal(await dropEmptyFolder(lib, path), false);
  assert.ok(existsSync(join(lib, 'Mine/m1.jpg')));
});

test('a page that shows what is moved still shows it, itself moved among them or not', async () => {
  await put('saved/Mine/p1.jpg'); await put('saved/Mine/p2.jpg');
  await put('saved/Mine/one.html', '<img src="p1.jpg"><img src="p2.jpg">'); await put('saved/Mine/two.html', '<img src="p2.jpg">');
  const { failed } = await moveLibraryFiles(lib, [['Mine/p1.jpg', 'Shown/a.jpg'], ['Mine/one.html', 'Pages/one.html'], ['Mine/p2.jpg', 'Shown/b.jpg'], ['Shown/a.jpg', 'Shown/c.jpg']]);
  assert.deepEqual(failed, []);
  assert.equal(await readFile(join(lib, 'Pages/one.html'), 'utf8'), '<img src="../Shown/c.jpg"><img src="../Shown/b.jpg">');
  assert.equal(await readFile(join(lib, 'Mine/two.html'), 'utf8'), '<img src="../Shown/b.jpg">');
});
