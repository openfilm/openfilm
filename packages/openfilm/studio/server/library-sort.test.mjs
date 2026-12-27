// @ts-check
/* where what lies in no folder would go, and what the numbered ones could be called (library-sort.mjs): what was seen in
   the pictures is made up, so that nothing has to be looked at */
import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { mkdir, mkdtemp, realpath, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const home = await realpath(await mkdtemp(join(tmpdir(), 'openfilm-sort-')));
for (const [name, dir] of [['HOME', 'home'], ['SHARED_HOME', 'home'], ['LIBRARY', 'films'], ['SAVED', 'saved'], ['TRASH_DIR', 'trash'], ['LIBRARY_CACHE', 'cache']]) process.env[`OPENFILM_${name}`] = join(home, dir);
for (const dir of ['home', 'films', 'saved/Mine', 'saved/Cats', 'saved/第一天', 'saved/Kyoto/Day 2', 'disk/Shoot']) await mkdir(join(home, dir), { recursive: true });
const { librarySorted } = await import('./library-sort.mjs');
const { addLibraryAsset, catalogListing } = await import('./asset-library.mjs');
const { bringIn } = await import('./files.mjs');
const { libraryFacts } = await import('./library-facts.mjs');
const { createProject } = await import('./projects.mjs');
/* what is kept beside the files may be written a moment longer */
test.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const print = (/** @type {number[]} */ ...numbers) => Buffer.from(new Int8Array(numbers)).toString('base64');
/** On a day of 2024, by one's own clock. */
const at = (/** @type {number} */ month, /** @type {number} */ day, /** @type {number} */ hour, minute = 0) => new Date(2024, month - 1, day, hour, minute);
/** @type {Record<string, any>} */
const seen = {};
/** A file taken at `when`, with what is seen in it. */
const put = async (/** @type {string} */ path, /** @type {Date} */ when, /** @type {object} */ is = {}, /** @type {string} */ p = '') => {
  const file = join(home, path.startsWith('disk/') ? path : `saved/${path}`);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, path);
  await utimes(file, when, when);
  const { size, mtimeMs } = await stat(file);
  seen[`saved/${path.replace('disk/', '')}`] = { s: size, m: mtimeMs, is, ...(p ? { p } : {}) };
};
const SEA = print(100, 0, 0, 0), CAT = print(0, 100, 0, 0), ODD = print(0, 0, 100, 0);
await put('Beach/IMG_0001.jpg', at(7, 12, 10), { beach: 92, ocean: 85, outdoor: 95 }, SEA);
await put('Beach/IMG_0002.jpg', at(7, 12, 10, 5), { beach: 88, outdoor: 90 }, SEA);
await put('Beach/IMG_0003.jpg', at(7, 12, 10, 10), { umbrella: 69, storm: 40 }, print(90, 0, 40, 0));
await put('Beach/beach 2.jpg', at(7, 12, 10, 12), { beach: 90 }, SEA);
await put('Kyoto/Day 1/IMG_0010.jpg', at(5, 3, 9), { ramen: 94, food: 94 }, ODD);
await put('Kyoto/Day 1/DSC_0012-Edit.jpg', at(5, 3, 9, 10), { bridge: 94 }, ODD);
await put('Kyoto/Day 1/1.jpg', at(5, 3, 9, 12), { bridge: 94 }, ODD);
await put('Pets/Tom.jpg', at(1, 1, 8), { sofa: 90 }, CAT);
await put('disk/Shoot/IMG_0500.jpg', at(2, 2, 8), { beach: 92 }, print(0, 0, 0, 100));
/* in no folder yet */
await put('Mine/IMG_0004.jpg', at(7, 12, 10, 25), { food: 90 }, ODD);
await put('Mine/IMG_0004.dng', at(7, 12, 10, 25));
await put('Mine/IMG_0011.jpg', at(5, 3, 9, 20), { street: 60 }, print(0, 0, 0, -100));
await put('Mine/IMG_0100.jpg', at(3, 3, 12), { cat: 90, adult_cat: 88, animal: 93 }, print(0, -100, 0, 0));
await put('Mine/IMG_0101.jpg', at(3, 5, 12), { sky: 99, blue_sky: 99 }, print(-100, 0, 0, 0));
await put('Mine/IMG_0300.jpg', at(1, 2, 12), { sofa: 80 }, print(20, 98, 0, 0));
await put('Mine/IMG_0301.jpg', at(11, 5, 12), { boat: 50 }, print(98, 10, 0, 0));
for (const [i, minutes] of [0, 10, 40, 160].entries()) await put(`Mine/IMG_020${i}.jpg`, at(9, 20, 14, minutes), i < 3 ? { waterfall: 90, river: 85 } : { cliff: 50 }, i < 3 ? print(-50, -50, 40 * i, 10) : print(-90, 50, -20, 80));
await put('Mine/IMG_0210.jpg', at(9, 20, 21), { waterfall: 40 }, print(-50, 50, -50, 0));
await put('Mine/voice.m4a', at(4, 1, 9));
await put('Mine/logo.png', at(4, 2, 9), {}, print(50, -50, 50, 50));
await put('Mine/plan.txt', at(9, 20, 14, 5));
await bringIn(join(home, 'saved'), '', [join(home, 'disk/Shoot')], 'link', { anywhere: true });
writeFileSync(join(home, 'saved', '.openfilm-seen.json'), JSON.stringify({ version: 1, files: seen }));

const film = await createProject('Launch');
for (const name of ['voice.m4a', 'logo.png']) await addLibraryAsset(film.path, `saved/Mine/${name}`, 'copy');

const sorted = async (lang = 'en') => {
  const { homes, names } = await librarySorted({ lang, inbox: 'saved/Mine', look: false });
  const short = (/** @type {string} */ path) => path.replace(/^saved\/(Mine\/)?/, '');
  return { homes: homes.map(({ to, name, files, why }) => [to === null ? `+${name}` : short(to), files.map(short).sort(), why.map(({ is, word }) => [is, word].filter(Boolean).join(' ')).join()]), names: Object.fromEntries(names.map((one) => [short(one.path), [one.name, ...(one.and ?? []).map(([, name]) => name)].join()])) };
};

test('each goes where it is sure to belong, with why; about the rest it is silent', async () => {
  /* among those: one that looks like what was taken on one day, months later (IMG_0301) */
  const { homes } = await sorted();
  assert.deepEqual(homes.sort((a, b) => String(a[0]).localeCompare(String(b[0]))), [
    ['+Launch', ['logo.png', 'voice.m4a'], 'film Launch'],
    ['+September 20, 2024 waterfall', ['IMG_0200.jpg', 'IMG_0201.jpg', 'IMG_0202.jpg', 'IMG_0203.jpg'], 'day'],
    ['Beach', ['IMG_0004.dng', 'IMG_0004.jpg'], 'shoot'],
    ['Cats', ['IMG_0100.jpg'], 'named cat'],
    ['Kyoto/Day 1', ['IMG_0011.jpg'], 'shoot'],
    ['Pets', ['IMG_0300.jpg'], 'like'],
  ]);
});

test('what only has a number is called what it shows, its raw file with it: no name twice, nothing someone named, none of a folder that is only pointed at', async () => {
  assert.deepEqual((await sorted()).names, {
    'Kyoto/Day 1/IMG_0010.jpg': 'Ramen.jpg', 'Beach/IMG_0001.jpg': 'Beach.jpg', 'Beach/IMG_0002.jpg': 'Beach 3.jpg', 'Beach/IMG_0003.jpg': 'Umbrella.jpg', 'IMG_0100.jpg': 'Cat.jpg',
    'IMG_0200.jpg': 'Waterfall.jpg', 'IMG_0201.jpg': 'Waterfall 2.jpg', 'IMG_0202.jpg': 'Waterfall 3.jpg',
  });
  const { names, homes } = await sorted('zh-CN');
  assert.deepEqual([names['Beach/IMG_0001.jpg'], names['Beach/IMG_0002.jpg'], names['IMG_0201.jpg'], names['IMG_0100.jpg']], ['海边.jpg', '海边 2.jpg', '瀑布 2.jpg', '猫.jpg']);
  assert.ok(homes.some(([to]) => to === '+2024年9月20日 瀑布'), JSON.stringify(homes));
});

test('one that was given a name goes where it would have gone by its number', async () => {
  await libraryFacts((await catalogListing('saved', 'all')).files, 5000);
  await sorted();
  for (const [was, now] of [['Mine/IMG_0011.jpg', 'Mine/Street.jpg'], ['Mine/Street.jpg', 'Mine/IMG_0011.jpg']]) {
    await rename(join(home, 'saved', was), join(home, 'saved', now));
    await libraryFacts((await catalogListing('saved', 'all')).files, 5000);
    assert.deepEqual((await sorted()).homes.find(([to]) => to === 'Kyoto/Day 1'), ['Kyoto/Day 1', [now.slice(5)], 'shoot']);
  }
});

test('a folder made since is one of those they go to; what is put away is thought of no more', async () => {
  await mkdir(join(home, 'saved/Waterfalls'));
  assert.deepEqual((await sorted()).homes.find(([to]) => to === 'Waterfalls'), ['Waterfalls', ['IMG_0200.jpg', 'IMG_0201.jpg', 'IMG_0202.jpg'], 'named waterfall']);
  for (const name of ['IMG_0200.jpg', 'IMG_0201.jpg', 'IMG_0202.jpg']) await rename(join(home, 'saved/Mine', name), join(home, 'saved/Waterfalls', name));
  /* and with them there, the one taken two hours later is of the same day and yet not sure to be of it */
  const { homes } = await sorted();
  assert.ok(!homes.some(([, files]) => String(files).includes('IMG_02')), JSON.stringify(homes));
});

test('sort suggestions stay in the selected file space, including an empty one', async () => {
  const { editFileSpaces } = await import('./file-spaces.mjs');
  const root = join(home, 'saved');
  const before = await sorted();
  assert.ok(before.homes.length && Object.keys(before.names).length);
  await editFileSpaces(root, { action: 'create', name: 'Fresh' });
  try { assert.deepEqual(await sorted(), { homes: [], names: {} }); }
  finally { await editFileSpaces(root, { action: 'switch', id: 'default' }); }
  assert.deepEqual(await sorted(), before);
});
