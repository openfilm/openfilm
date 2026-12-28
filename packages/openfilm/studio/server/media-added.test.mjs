import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bringIn, listFiles, moveFile } from './files.mjs';
import { addedRecord } from './media-added.mjs';

let before, temp;
beforeEach(() => {
  before = process.env.OPENFILM_HOME;
  temp = realpathSync.native(mkdtempSync(join(tmpdir(), 'of-added-')));
  process.env.OPENFILM_HOME = join(temp, 'home');
});
afterEach(() => {
  if (before === undefined) delete process.env.OPENFILM_HOME; else process.env.OPENFILM_HOME = before;
  rmSync(temp, { recursive: true, force: true });
});

/* a disk that makes no clones, as Windows' own: what is on it comes in as a second name, which shares the date */
const auto = { clone: async () => { throw Object.assign(new Error('no clones here'), { code: 'ENOTSUP' }); } };
const project = () => { const root = join(temp, 'project'); mkdirSync(join(root, 'assets'), { recursive: true }); return root; };
/** A sound filmed or saved on `day` of last January. */
const sound = (name, day, size = 100) => {
  const path = join(temp, 'from', name), at = new Date(Date.UTC(2026, 0, day));
  mkdirSync(join(temp, 'from'), { recursive: true });
  writeFileSync(path, Buffer.alloc(size, day));
  utimesSync(path, at, at);
  return path;
};
/** The files as the media pane lists them: by when they were added, then by name (studio/ui workspace-resources.ts). */
const shown = async (root) => (await listFiles(root)).files.sort((a, b) => a.added - b.added || a.path.localeCompare(b.path, undefined, { numeric: true })).map((f) => f.path);
const second = (root, rel) => assert.equal(statSync(join(root, rel)).nlink > 1, true, `${rel} is a second name`);

test('files that came in as second names are listed in the order they came, not by the dates of the originals', async () => {
  const root = project();
  const from = [sound('1.mp3', 9), sound('2.mp3', 3), sound('3.mp3', 6), sound('10.mp3', 1)];
  const dates = from.map((path) => statSync(path).mtimeMs);
  const start = Date.now();
  const landed = await bringIn(root, 'assets', from, 'auto', auto);
  landed.forEach((rel) => second(root, rel));
  assert.deepEqual(await shown(root), ['assets/1.mp3', 'assets/2.mp3', 'assets/3.mp3', 'assets/10.mp3']);
  /* one brought in later, though older than them all, comes after them */
  await new Promise((done) => setTimeout(done, 5));
  await bringIn(root, 'assets', [sound('0.mp3', 1, 50)], 'auto', auto);
  assert.equal((await shown(root)).at(-1), 'assets/0.mp3');
  /* the date the two names share is the original's, and is left as it was */
  assert.deepEqual(from.map((path) => statSync(path).mtimeMs), dates);
  const { files } = await listFiles(root);
  assert.equal(files.every((f) => f.added >= start && f.mtime < start), true);
});

test('renamed or moved, alone or with its folder, it keeps its place', async () => {
  const root = project();
  await bringIn(root, 'assets', [sound('1.mp3', 9), sound('2.mp3', 3)], 'auto', auto);
  await new Promise((done) => setTimeout(done, 5));
  await bringIn(root, 'assets', [sound('3.mp3', 1)], 'auto', auto);
  const added = async () => (await listFiles(root)).files.map((f) => f.added).sort();
  const was = await added();
  await moveFile(root, 'assets/1.mp3', 'assets/z.mp3');
  await moveFile(root, 'assets/3.mp3', 'assets/voice/a.mp3');
  await moveFile(root, 'assets/voice', 'assets/speech');
  assert.deepEqual(await added(), was);
  assert.equal((await shown(root)).at(-1), 'assets/speech/a.mp3');
});

test('another file at the same path is dated by itself', async () => {
  const root = project();
  await bringIn(root, 'assets', [sound('1.mp3', 9)], 'auto', auto);
  rmSync(join(root, 'assets', '1.mp3'));
  writeFileSync(join(root, 'assets', '1.mp3'), 'made by something else');
  const [file] = (await listFiles(root)).files;
  assert.equal(file.added, file.mtime);
});

test('a copy of the project lists them the same', async () => {
  const root = project();
  await bringIn(root, 'assets', [sound('1.mp3', 9), sound('2.mp3', 3)], 'auto', auto);
  const copy = join(temp, 'copy');
  cpSync(root, copy, { recursive: true, preserveTimestamps: true });
  assert.deepEqual((await listFiles(copy)).files, (await listFiles(root)).files);
});

test('an import that stops midway, and two at once, note all that landed', async () => {
  const root = project();
  await assert.rejects(bringIn(root, 'assets', [sound('1.mp3', 9), join(temp, 'gone.mp3'), sound('2.mp3', 3)], 'auto', auto));
  assert.deepEqual([...addedRecord(root).values()].map((e) => e.path), ['assets/1.mp3']);
  await Promise.all([bringIn(root, 'assets', [sound('4.mp3', 2)], 'auto', auto), bringIn(root, 'assets/b', [sound('5.mp3', 2)], 'auto', auto)]);
  assert.deepEqual([...addedRecord(root).values()].map((e) => e.path).sort(), ['assets/1.mp3', 'assets/4.mp3', 'assets/b/5.mp3']);
});

test('nothing is noted where the file\'s own date can say it, and a record that can\'t be read is none', async () => {
  const root = project();
  await bringIn(root, 'assets', [sound('1.mp3', 9)], 'copy', auto);
  assert.equal(existsSync(join(root, '.openfilm', 'media-added.json')), false);
  await bringIn(root, 'assets', [sound('2.mp3', 3)], 'auto', auto);
  writeFileSync(join(root, '.openfilm', 'media-added.json'), '{ not json');
  const two = (await listFiles(root)).files.find((f) => f.path === 'assets/2.mp3');
  assert.equal(two.added, two.mtime);
  await bringIn(root, 'assets', [sound('3.mp3', 1)], 'auto', auto);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(root, '.openfilm', 'media-added.json'), 'utf8')).files), ['assets/3.mp3']);
});
