import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { zipFiles } from 'openfilm/kernel/server/zip';
import { filmHtml } from '../lib/film-doc.mjs';
import { projectFiles } from './exports.mjs';
import { exportedIn, isProjectZip, noteExported } from './exported.mjs';

test('project scans bound metadata reads and preserve depth-first order across batches and missing files', async (t) => {
  const root = await fs.mkdtemp(join(tmpdir(), 'of-project-files-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const skip = join(root, 'output');
  await fs.mkdir(skip);
  await fs.writeFile(join(skip, 'partial.zip'), 'unpublished');
  const expected = [];
  for (let i = 0; i < 25; i++) {
    const name = 'asset-' + String(i).padStart(2, '0');
    if (i === 3) await fs.mkdir(join(root, name));
    const relative = i === 3 ? name + '/nested.html' : name;
    const file = join(root, relative);
    await fs.writeFile(file, 'x'.repeat(i + 1));
    if (i !== 6) expected.push({ name: relative, file, size: i + 1 });
  }

  const stat = fs.stat;
  let pending = 0, peak = 0;
  const mocked = t.mock.method(fs, 'stat', async (file, ...args) => {
    peak = Math.max(peak, ++pending);
    try {
      // Simulate an entry removed between readdir and stat.
      if (file === join(root, 'asset-06')) throw Object.assign(new Error('gone'), { code: 'ENOENT' });
      return await stat(file, ...args);
    } finally {
      pending--;
    }
  });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(await projectFiles(root, [], skip), expected);
    if (process.platform === 'win32') assert.ok(peak > 1 && peak <= 8, `peak reads: ${peak}`);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

/** A project whose film plays clips/used.mp4 (written by the test), with footage it does not use. */
async function projectWithExports(/** @type {import('node:test').TestContext} */ t) {
  const dir = join(await fs.mkdtemp(join(tmpdir(), 'of-project-exports-')), '037 Desk');
  t.after(() => fs.rm(dirname(dir), { recursive: true, force: true }));
  const put = async (/** @type {string} */ rel, text = rel) => {
    await fs.mkdir(dirname(join(dir, rel)), { recursive: true });
    await fs.writeFile(join(dir, rel), text);
    return join(dir, rel);
  };
  await put('.openfilm/id', 'abc123\n');
  await put('film.html', filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [{ src: 'clips/used.mp4', id: 'used' }] }] }));
  await put('footage/b-roll.mp4');
  return { dir, put };
}

const names = async (/** @type {string} */ dir) => (await projectFiles(dir, [])).map((f) => f.name).sort();

test('what was exported into a project is left out of its next export, unless the film uses it (#707)', async (t) => {
  const { dir, put } = await projectWithExports(t);
  /* the film's render, as Publish exports it into the project for the Community to play: the project's */
  const render = await put('037 Desk.mp4', 'the film, rendered for the Community');
  const film = await put('037 Desk 2.mp4', 'the film, exported');
  const used = await put('clips/used.mp4', 'a clip exported and put back on the timeline');
  const replaced = await put('Stills.zip', 'exported');
  await put('Editing project/Timeline.fcpxml');
  await put('Editing project/Media/a.mov');
  /* a timeline's render, beside its film, stays as the film's does; another export of it goes */
  await put('timelines/Cut/film.html', filmHtml({ stage: { w: 320, h: 180 }, tracks: [] }));
  const timeline = [await put('timelines/Cut/Cut.mp4', 'the timeline, rendered'), await put('timelines/Cut/Cut 2.mp4', 'the timeline, exported')];
  await noteExported(dir, [render, film, used, replaced, join(dir, 'Editing project'), ...timeline, join(dirname(dir), 'Elsewhere.mp4')]);
  assert.deepEqual((await exportedIn(dir)).map((e) => e.path).sort(),
    ['037 Desk 2.mp4', '037 Desk.mp4', 'Editing project', 'Stills.zip', 'clips/used.mp4', 'timelines/Cut/Cut 2.mp4', 'timelines/Cut/Cut.mp4']);
  /* the person's own file, put where an export was: theirs, so it goes */
  await fs.writeFile(replaced, 'a zip of the person\'s own');
  const kept = ['037 Desk.mp4', 'Stills.zip', 'clips/used.mp4', 'film.html', 'footage/b-roll.mp4', 'timelines/Cut/Cut.mp4', 'timelines/Cut/film.html'];
  assert.deepEqual(await names(dir), kept);

  /* noted again, the note keeps what is still there as it was written, and drops what is gone or replaced */
  await fs.rm(film);
  await noteExported(dir, [await put('037 Desk 3.mp4', 'the film, again')]);
  assert.deepEqual((await exportedIn(dir)).map((e) => e.path).sort(),
    ['037 Desk 3.mp4', '037 Desk.mp4', 'Editing project', 'clips/used.mp4', 'timelines/Cut/Cut 2.mp4', 'timelines/Cut/Cut.mp4']);
  assert.deepEqual(await names(dir), kept);

  /* a folder that is no project is not made one by a note */
  const plain = await fs.mkdtemp(join(tmpdir(), 'of-plain-'));
  t.after(() => fs.rm(plain, { recursive: true, force: true }));
  await fs.writeFile(join(plain, 'Film.mp4'), 'film');
  await noteExported(plain, [join(plain, 'Film.mp4')]);
  assert.equal(existsSync(join(plain, '.openfilm')), false);
});

/** The zip at `file` with the end zip64 gives it (past 65,535 entries or 4 GB): its own end record and a locator first. */
async function asZip64(/** @type {string} */ file) {
  const zip = await fs.readFile(file);
  const end = zip.length - 22;
  const count = BigInt(zip.readUInt16LE(end + 10));
  const record = Buffer.alloc(56);
  record.writeUInt32LE(0x06064b50, 0);
  record.writeBigUInt64LE(44n, 4);
  record.writeUInt16LE(45, 12);
  record.writeUInt16LE(45, 14);
  record.writeBigUInt64LE(count, 24);
  record.writeBigUInt64LE(count, 32);
  record.writeBigUInt64LE(BigInt(zip.readUInt32LE(end + 12)), 40);
  record.writeBigUInt64LE(BigInt(zip.readUInt32LE(end + 16)), 48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeBigUInt64LE(BigInt(end), 8);
  locator.writeUInt32LE(1, 16);
  const last = Buffer.from(zip.subarray(end));
  last.writeUInt16LE(0xffff, 8);
  last.writeUInt16LE(0xffff, 10);
  last.writeUInt32LE(0xffffffff, 12);
  last.writeUInt32LE(0xffffffff, 16);
  await fs.writeFile(file, Buffer.concat([zip.subarray(0, end), record, locator, last]));
}

test('a project zip exported before exports were noted is left out of the export; any other zip goes (#707)', async (t) => {
  const { dir, put } = await projectWithExports(t);
  await put('clips/used.mp4', 'clip');
  const zip = (/** @type {string} */ name, /** @type {[string, string][]} */ entries) =>
    zipFiles(join(dir, name), entries.map(([entry, text]) => ({ name: entry, data: Buffer.from(text) })));
  await zip('037 Desk.zip', [['037 Desk/film.html', 'film'], ['037 Desk/footage/b-roll.mp4', 'b-roll'], ['037 Desk/.openfilm/subtitles.json', '{}']]);
  await zip('037 Desk 2.zip', [['037 Desk/footage/b-roll.mp4', 'b-roll'], ['037 Desk/film.html', 'film']]);
  await asZip64(join(dir, '037 Desk 2.zip'));
  await zip('Fonts.zip', [['Fonts/Title.ttf', 'font']]);
  await zip('Two projects.zip', [['A/film.html', 'a'], ['B/film.html', 'b']]);
  await zip('Loose.zip', [['film.html', 'film']]);
  await put('Broken.zip', 'PK, and no zip after it');
  assert.equal(await isProjectZip(join(dir, '037 Desk.zip')), true);
  assert.equal(await isProjectZip(join(dir, '037 Desk 2.zip')), true);
  assert.equal(await isProjectZip(join(dir, 'Fonts.zip')), false);
  assert.equal(await isProjectZip(join(dir, 'Gone.zip')), false);
  assert.deepEqual(await names(dir), ['Broken.zip', 'Fonts.zip', 'Loose.zip', 'Two projects.zip', 'clips/used.mp4', 'film.html', 'footage/b-roll.mp4']);
});
