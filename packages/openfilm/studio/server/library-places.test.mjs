// @ts-check
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await realpath(await mkdtemp(join(tmpdir(), 'openfilm-places-')));
process.env.OPENFILM_HOME = join(home, 'shared');
process.env.OPENFILM_SHARED_HOME = join(home, 'shared');
process.env.OPENFILM_LIBRARY = join(home, 'projects');
process.env.OPENFILM_SAVED = join(home, 'saved');
process.env.OPENFILM_TRASH_DIR = join(home, 'trash');
for (const dir of ['shared', 'projects', 'saved/Trip/Day 2', 'saved/Trips']) await mkdir(join(home, dir), { recursive: true });
const { ensureShelf, readColors, readHidden, readNotes, readShelf, readSites, readSmart, shelfMoved, shelfRemoved, writeColors, writeNotes, writeShelf, writeSites, writeSmart } = await import('./library-places.mjs');
const { libraryWall } = await import('./library-wall.mjs');
/* what is kept beside the files may be written a moment longer */
test.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const kept = async () => JSON.parse(await readFile(join(home, 'saved', '.openfilm-shelf.json'), 'utf8'));
const sea = { id: 'a1', name: 'Sea, not used', conditions: ['video', 'unused'], words: 'sea' };

test('a colour or a folder that fills itself can be kept before there is an order, and does not make one', async () => {
  writeColors({ 'saved/Trip': 'blue' });
  assert.equal(readShelf(), null);
  assert.deepEqual(readColors(), { 'saved/Trip': 'blue' });
  assert.deepEqual(await ensureShelf('My files'), ['saved/My files']);
  assert.deepEqual(readColors(), { 'saved/Trip': 'blue' });
});

test('each is written by itself: the rest stays, what another version keeps there too', async () => {
  await writeFile(join(home, 'saved', '.openfilm-shelf.json'), JSON.stringify({ ...await kept(), later: { of: 'another version' } }));
  writeShelf(['saved/Trip', 'saved/My files', 'pack:one'], ['pack:two']);
  assert.deepEqual(writeSmart([sea]), [sea]);
  writeColors({ 'saved/Trip/Day 2': 'red', 'saved/Trips': 'green' });
  assert.deepEqual(await kept(), {
    version: 1, later: { of: 'another version' }, shelf: ['saved/Trip', 'saved/My files', 'pack:one'], hidden: ['pack:two'], smart: [sea],
    colors: { 'saved/Trip': 'blue', 'saved/Trip/Day 2': 'red', 'saved/Trips': 'green' },
  });
  writeShelf(['saved/Trip', 'pack:one']);
  assert.deepEqual([readHidden(), readSmart(), Object.keys(readColors()).length], [['pack:two'], [sea], 3]);
  writeColors({ 'saved/Trips': null });
  assert.deepEqual(readColors(), { 'saved/Trip': 'blue', 'saved/Trip/Day 2': 'red' });
});

test('a folder that goes elsewhere takes its colour with it, and those of the folders in it; one taken away has none', () => {
  const day = { ...sea, id: 'day', name: 'Day two, tall', conditions: ['tall'], words: '', within: 'saved/Trip/Day 2' };
  writeSmart([sea, day]);
  shelfMoved('saved/Trip', 'saved/Japan');
  assert.deepEqual(readShelf(), ['saved/Japan', 'pack:one']);
  assert.deepEqual(readColors(), { 'saved/Japan': 'blue', 'saved/Japan/Day 2': 'red' });
  /* what fills itself from one follows it too */
  assert.deepEqual(readSmart(), [sea, { ...day, within: 'saved/Japan/Day 2' }]);
  assert.deepEqual(writeSmart([sea, { ...day, within: '../elsewhere' }]), [sea, { id: 'day', name: 'Day two, tall', conditions: ['tall'], words: '' }]);
  writeSmart([sea]);
  shelfRemoved('saved/Japan/Day 2');
  assert.deepEqual([readShelf(), readColors()], [['saved/Japan', 'pack:one'], { 'saved/Japan': 'blue' }]);
  shelfRemoved('saved/Japan');
  assert.deepEqual([readShelf(), readColors()], [['pack:one'], {}]);
});

test('what can not be one is refused, and nothing of it is written', async () => {
  const before = await kept();
  assert.throws(() => writeSmart([{ id: 'x', name: '  ', conditions: ['video'], words: '' }]), { status: 400 });
  assert.throws(() => writeSmart([{ id: 'x', name: 'All', conditions: [], words: ' ' }]), { status: 400 });
  assert.throws(() => writeSmart('all'), { status: 400 });
  assert.throws(() => writeColors({ 'saved/../x': 'red' }), { status: 400 });
  assert.throws(() => writeColors({ 'saved/Trip': 'plaid' }), { status: 400 });
  assert.deepEqual(await kept(), before);
  /* and what was written by hand is read as far as it can be */
  await writeFile(join(home, 'saved', '.openfilm-shelf.json'), JSON.stringify({ ...before, smart: [sea, { ...sea, name: 'Again' }, null, { id: 'b' }], colors: { 'saved/Trip': 'plaid', nowhere: 'red', 'saved/Trips': 'pink' } }));
  assert.deepEqual([readSmart(), readColors()], [[sea], { 'saved/Trips': 'pink' }]);
});

test('every folder is known, however deep, the empty ones too', async () => {
  assert.deepEqual((await libraryWall()).dirs?.sort(), ['saved/My files', 'saved/Trip', 'saved/Trip/Day 2', 'saved/Trips']);
});

test('what is written of a folder goes where it goes, and with it when it is taken away', () => {
  writeNotes({ 'saved/Notes': ' Shot in May ', 'saved/Notes/Day 2': 'Rain' });
  assert.deepEqual(readNotes(), { 'saved/Notes': 'Shot in May', 'saved/Notes/Day 2': 'Rain' });
  shelfMoved('saved/Notes', 'saved/Japan notes');
  assert.deepEqual(readNotes(), { 'saved/Japan notes': 'Shot in May', 'saved/Japan notes/Day 2': 'Rain' });
  writeNotes({ 'saved/Japan notes/Day 2': '' });
  assert.deepEqual(readNotes(), { 'saved/Japan notes': 'Shot in May' });
  assert.throws(() => writeNotes({ 'saved/../x': 'no' }), { status: 400 });
  shelfRemoved('saved/Japan notes');
  assert.deepEqual(readNotes(), {});
});

test('websites: those of the person once they changed them, of the web only, each once', () => {
  assert.equal(readSites(), null);
  writeSites([{ url: 'https://example.com', name: ' Example ' }, { url: 'https://example.com/', name: 'Again' }, { url: 'https://me:secret@pictures.example/a', name: '', icon: 'data:image/png;base64,AAAA' }, { url: 'https://b.example/', name: 'B', icon: 'https://b.example/icon.png' }]);
  assert.deepEqual(readSites(), [{ url: 'https://example.com/', name: 'Example' }, { url: 'https://pictures.example/a', name: 'pictures.example', icon: 'data:image/png;base64,AAAA' }, { url: 'https://b.example/', name: 'B' }]);
  assert.throws(() => writeSites([{ url: 'file:///etc/passwd', name: 'x' }]), { status: 400 });
  writeSites([]);
  assert.deepEqual(readSites(), []);
});
