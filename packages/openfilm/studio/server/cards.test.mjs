// @ts-check
/* A camera's card is always copied, never pointed at (cards.mjs, files.mjs bringIn), and what lies in a folder kept
   elsewhere can be taken out of the library and left on its disk (asset-library.mjs leaveOut). */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { lstat, mkdir, mkdtemp, readdir, readFile, realpath, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const home = await realpath(await mkdtemp(join(tmpdir(), 'openfilm-cards-')));
for (const [name, dir] of [['HOME', 'shared'], ['SHARED_HOME', 'shared'], ['LIBRARY', 'films/projects'], ['SAVED', 'saved'], ['TRASH_DIR', 'trash']]) process.env[`OPENFILM_${name}`] = join(home, dir);
for (const dir of ['shared', 'films/projects', 'saved', 'trash']) await mkdir(join(home, dir), { recursive: true });
const { cardOf, copyFromCard, diskTop, nameFromCard } = await import('./cards.mjs');
const { bringIn } = await import('./files.mjs');
const { catalogListing, leaveOut, libraryKnown, registerLibraryLinks } = await import('./asset-library.mjs');
test.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const lib = join(home, 'saved');
const put = async (/** @type {string} */ path, text = path) => { await mkdir(dirname(join(home, path)), { recursive: true }); await writeFile(join(home, path), text); };
/** The disks of this test are the folders in `disks`. */
const top = (/** @type {string} */ path) => { const at = join(home, 'disks'); return path.startsWith(`${at}/`) ? join(at, path.slice(at.length + 1).split('/')[0] ?? '') : ''; };
const card = (/** @type {string} */ path) => cardOf(path, { top });
const makeLink = /** @type {any} */ ((/** @type {string} */ from, /** @type {string} */ to, /** @type {string} */ kind) => symlink(from, to, kind === 'dir' && process.platform === 'win32' ? 'junction' : kind));
const linked = async (/** @type {string} */ rel) => (await lstat(join(lib, rel))).isSymbolicLink();
const o = { anywhere: true, card, makeLink, big: 1, clone: async () => { throw new Error('another disk'); }, sameFile: async () => { throw new Error('another disk'); } };

for (const path of ['disks/EOS/DCIM/100CANON/A.MOV', 'disks/EOS/DCIM/100CANON/B.MOV', 'disks/EOS/DCIM/.Trashes/x', 'disks/EOS/MISC/index', 'disks/EOS/loose.mov', 'disks/T7/DCIM/C.MOV', 'disks/T7/Films/wedding.mov']) await put(path);
const shot = new Date('2026-05-04T10:00:00Z');
await utimes(join(home, 'disks/EOS/DCIM/100CANON/A.MOV'), shot, shot);

test('a card is known by the folders a camera makes at its top; on a drive that holds other things only those are a card\'s', async () => {
  for (const path of ['disks/EOS', 'disks/EOS/DCIM/100CANON', 'disks/EOS/loose.mov', 'disks/T7/DCIM/C.MOV']) assert.ok(await card(join(home, path)), path);
  for (const path of ['disks/T7', 'disks/T7/Films', 'disks/T7/Films/wedding.mov', 'saved']) assert.equal(await card(join(home, path)), null, path);
  assert.deepEqual(['/Volumes/EOS/DCIM', '/run/media/me/EOS/x', 'E:\\DCIM\\x', '/Users/me/DCIM', 'C:\\DCIM'].map(diskTop), ['/Volumes/EOS', '/run/media/me/EOS', 'E:\\', '', '']);
  const eos = { name: 'EOS', top: join(home, 'disks/EOS') };
  assert.deepEqual(['disks/EOS', 'disks/EOS/DCIM', 'disks/EOS/DCIM/100CANON', 'disks/EOS/Beach'].map((path) => nameFromCard(join(home, path), eos)), ['EOS', 'EOS', 'EOS', 'Beach']);
});

test('what is on a card is copied though it was to be linked, dated as it was shot, and stays when the card is wiped', async () => {
  /** @type {[string, string][]} */ const from = [];
  /** @type {string[]} */ const far = [];
  const told = { ...o, onCard: (/** @type {string} */ rel, /** @type {string} */ name) => from.push([rel, name]), onCopied: (/** @type {number} */ done, /** @type {number} */ all) => far.push(`${done}/${all}`) };
  assert.deepEqual(await bringIn(lib, '', [join(home, 'disks/EOS/DCIM')], 'link', told), ['EOS']);
  assert.deepEqual(await bringIn(lib, '', [join(home, 'disks/EOS/loose.mov')], 'auto', told), ['loose.mov']);
  assert.deepEqual(from, [['EOS', 'EOS'], ['loose.mov', 'EOS']]);
  assert.deepEqual(far, ['0/2', '1/2', '2/2', '0/1', '1/1']);
  assert.equal(await linked('EOS'), false);
  assert.equal(await linked('loose.mov'), false);
  assert.deepEqual((await readdir(join(lib, 'EOS', '100CANON'))).sort(), ['A.MOV', 'B.MOV']);
  assert.equal((await stat(join(lib, 'EOS', '100CANON', 'A.MOV'))).mtimeMs, shot.getTime());
  await rm(join(home, 'disks/EOS'), { recursive: true });
  assert.equal(await readFile(join(lib, 'EOS', '100CANON', 'B.MOV'), 'utf8'), 'disks/EOS/DCIM/100CANON/B.MOV');
});

test('a folder and a big file on a drive stay where they are', async () => {
  assert.deepEqual(await bringIn(lib, '', [join(home, 'disks/T7/Films')], 'link', o), ['Films']);
  assert.deepEqual(await bringIn(lib, '', [join(home, 'disks/T7/Films/wedding.mov')], 'auto', o), ['wedding.mov']);
  assert.ok(await linked('Films') && await linked('wedding.mov'));
});

test('nothing is written when a card holds more than there is room for', async () => {
  await assert.rejects(copyFromCard(join(home, 'disks/T7/DCIM'), join(lib, 'full'), { free: async () => 3 }), { code: 'ENOSPC' });
  assert.equal(existsSync(join(lib, 'full')), false);
});

test('taken out of the library, a file of a folder kept elsewhere stays on its disk; it is back when undone, and when the folder is connected again', async () => {
  await put('disks/T7/Films/party.mov');
  await registerLibraryLinks(['saved/Films']);
  const files = async () => (await catalogListing('saved/Films', 'all')).files.map(({ path }) => path).filter((path) => path.startsWith('saved/Films/')).sort();
  assert.deepEqual(await files(), ['saved/Films/party.mov', 'saved/Films/wedding.mov']);
  assert.deepEqual(await leaveOut(['saved/Films/party.mov', 'saved/loose.mov', 'saved/Films'], true), { left: ['saved/Films/party.mov'] });
  assert.deepEqual(await files(), ['saved/Films/wedding.mov']);
  assert.ok(existsSync(join(home, 'disks/T7/Films/party.mov')));
  await leaveOut(['saved/Films/party.mov'], false);
  assert.equal((await files()).length, 2);
  await mkdir(join(home, 'disks/T7/Films/Raw')); await put('disks/T7/Films/Raw/r.mov');
  await files();
  await leaveOut(['saved/Films/Raw'], true);
  assert.equal((await libraryKnown()).folders.includes('saved/Films/Raw'), false);
  assert.equal((await files()).includes('saved/Films/Raw/r.mov'), false);
  await registerLibraryLinks(['saved/Films']);
  assert.ok((await files()).includes('saved/Films/Raw/r.mov'));
});
