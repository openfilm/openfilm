import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';

const home = await fs.realpath(await fs.mkdtemp(join(tmpdir(), 'openfilm-refresh-')));
process.env.OPENFILM_HOME = process.env.OPENFILM_SHARED_HOME = join(home, 'shared');
process.env.OPENFILM_LIBRARY = join(home, 'projects');
process.env.OPENFILM_SAVED = join(home, 'saved');
process.env.OPENFILM_TRASH_DIR = join(home, 'trash');
const { catalogListing, editAssets, forgetLibraryPath, registerLibraryLinks, seenUnder } = await import('./asset-library.mjs');
const { libraryWall } = await import('./library-wall.mjs');
const { bringIn } = await import('./files.mjs');

test.after(() => fs.rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

async function connect(root, folder) {
  await bringIn(root, '', [folder], 'link', { anywhere: true, makeLink: (source, to) => fs.symlink(source, to, process.platform === 'win32' ? 'junction' : 'dir') });
}

/* Stop a real readdir after it has seen its entries, without assuming how fast the disk is. */
async function fixture(t) {
  const root = await fs.mkdtemp(join(home, 'store-'));
  process.env.OPENFILM_SAVED = root;
  await fs.writeFile(join(root, 'local.txt'), 'local');
  const name = basename(root).slice('store-'.length);
  const folder = join(home, name);
  await fs.mkdir(folder);
  await fs.writeFile(join(folder, 'old.txt'), 'old');
  const link = join(root, name);
  const rel = 'saved/' + name;
  await connect(root, folder);
  await registerLibraryLinks([rel]);
  const entered = Promise.withResolvers(), held = Promise.withResolvers();
  const read = fs.readdir;
  let top = 0, linked = 0;
  t.mock.method(fs, 'readdir', async (path, ...args) => {
    const entries = await read(path, ...args);
    if (path === root) top++;
    if (path === link && ++linked === 1) { entered.resolve(); await held.promise; }
    return entries;
  });
  syncBuiltinESMExports();
  t.after(() => { held.resolve(); t.mock.restoreAll(); syncBuiltinESMExports(); });
  return { root, rel, link, entered: entered.promise, release: held.resolve, counts: () => [top, linked] };
}

test('a blocked linked folder does not hold up local edits, refreshes or the next wall snapshot', { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const first = await libraryWall();
  assert.equal(first.busy, true);
  await f.entered;
  await fs.writeFile(join(f.root, 'new.txt'), 'new');
  const listings = await Promise.all(Array.from({ length: 5 }, () => catalogListing('saved', 'all')));
  assert.ok(listings.every(listing => listing.files.some(file => file.path === 'saved/new.txt')));
  assert.deepEqual(f.counts(), [2, 1], 'one recursive walk for five simultaneous readers');
  await editAssets({ paths: ['saved/local.txt'], note: 'during scan' });
  f.release();
  const refreshed = await libraryWall({ wait: true });
  assert.ok(refreshed.files.some(file => file.path === f.rel + '/old.txt'));
  assert.equal(refreshed.catalog.items['saved/local.txt'].note, 'during scan');
  assert.deepEqual(f.counts(), [2, 1], 'a busy poll uses the newly published snapshot');
});

test('a forgotten link cannot be recreated by an earlier scan finishing late', { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const scan = catalogListing(f.rel, 'all');
  await f.entered;
  await fs.unlink(f.link);
  await forgetLibraryPath(f.rel);
  f.release();
  await scan;
  assert.deepEqual(await seenUnder(f.rel), []);
  assert.ok(!(await catalogListing('saved', 'all')).folders.includes(f.rel));
});

test('a replacement link is scanned immediately and the retired scan cannot remove its files', { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const scan = catalogListing(f.rel, 'all');
  await f.entered;
  const replacement = join(home, 'alternate', basename(f.link));
  await fs.mkdir(replacement, { recursive: true });
  await fs.writeFile(join(replacement, 'new.txt'), 'new');
  await fs.unlink(f.link);
  await connect(f.root, replacement);
  await registerLibraryLinks([f.rel]);
  const current = await catalogListing(f.rel, 'all');
  assert.deepEqual(current.files.map(file => file.path), [f.rel + '/new.txt']);
  f.release();
  await scan;
  assert.deepEqual((await catalogListing('saved', 'all')).files.filter(file => file.path.startsWith(f.rel + '/')).map(file => file.path), [f.rel + '/new.txt']);
});

test('a rejected walk is not reused on retry', async t => {
  const root = process.env.OPENFILM_SAVED = await fs.mkdtemp(join(home, 'store-'));
  const read = fs.readdir;
  let calls = 0;
  t.mock.method(fs, 'readdir', async (path, ...args) => {
    if (path === root && ++calls === 1) throw new Error('read test');
    return read(path, ...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  await assert.rejects(catalogListing('saved', 'all'), /read test/);
  await catalogListing('saved', 'all');
  assert.equal(calls, 2);
});

test('switching libraries cannot publish a pending walk to the new location', { timeout: 10000 }, async t => {
  const f = await fixture(t);
  const scan = catalogListing(f.rel, 'all');
  await f.entered;
  process.env.OPENFILM_SAVED = await fs.mkdtemp(join(home, 'store-'));
  f.release();
  await assert.rejects(scan, /library location changed/);
  assert.deepEqual(await seenUnder(f.rel), []);
});

test('a cold poll reads the full local library and linked walks progress two at a time', { timeout: 10000 }, async t => {
  const root = process.env.OPENFILM_SAVED = await fs.mkdtemp(join(home, 'store-'));
  await fs.writeFile(join(root, 'local.txt'), 'local');
  const disks = ['disk1', 'disk2', 'disk3'];
  for (const name of disks) {
    const folder = join(home, name);
    await fs.mkdir(folder);
    await fs.writeFile(join(folder, 'linked.txt'), name);
    await connect(root, folder);
  }
  await registerLibraryLinks(disks.map(name => 'saved/' + name));
  const gate = Promise.withResolvers(), firstTwo = Promise.withResolvers();
  const read = fs.readdir;
  let active = 0, peak = 0, walks = 0;
  t.mock.method(fs, 'readdir', async (path, ...args) => {
    if (!disks.some(name => path === join(root, name))) return read(path, ...args);
    walks++;
    peak = Math.max(peak, ++active);
    if (active === 2) firstTwo.resolve();
    await gate.promise;
    active--;
    return read(path, ...args);
  });
  syncBuiltinESMExports();
  t.after(() => { gate.resolve(); t.mock.restoreAll(); syncBuiltinESMExports(); });
  let listing = await libraryWall({ wait: true });
  assert.deepEqual(listing.files.map(file => file.path), ['saved/local.txt']);
  await firstTwo.promise;
  assert.equal(walks, 2);
  gate.resolve();
  for (let i = 0; i < 5 && listing.busy; i++) listing = await libraryWall({ wait: true });
  assert.deepEqual([peak, walks, listing.busy, listing.files.length], [2, 3, false, 4]);
});

test('browsing a read-only library refreshes a private snapshot, metadata edits still fail', async (t) => {
  const root = process.env.OPENFILM_SAVED = await fs.mkdtemp(join(home, 'store-'));
  const file = join(root, '.openfilm-library.json');
  await fs.writeFile(join(root, 'note.png'), 'first');
  await catalogListing();
  await editAssets({ paths: ['saved/note.png'], tags: { add: ['first'] } });
  const before = await fs.readFile(file, 'utf8');
  await fs.writeFile(join(root, 'new.png'), 'second');
  const { open } = fs;
  let code;
  t.mock.method(fs, 'open', async (path, ...args) => {
    if (path === `${file}.000000000000.tmp`) throw Object.assign(new Error('read only'), { code });
    return open(path, ...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  for (code of ['EACCES', 'EROFS', 'EPERM']) {
    const list = await catalogListing();
    assert.deepEqual(list.files.map(f => f.path).sort(), ['saved/new.png', 'saved/note.png']);
    await assert.rejects(editAssets({ paths: ['saved/note.png'], tags: { add: ['new'] } }), { code });
    assert.equal(await fs.readFile(file, 'utf8'), before);
  }
  code = 'ENOSPC';
  await assert.rejects(catalogListing(), { code });
});
