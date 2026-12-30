// @ts-check
/* The person's mood boards (boards.mjs): kept whole, never written over by a page that knows an older one, and their
   pictures found again wherever the library has them now. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';

const home = await realpath(await mkdtemp(join(tmpdir(), 'openfilm-boards-')));
for (const [name, dir] of [['HOME', 'shared'], ['SHARED_HOME', 'shared'], ['LIBRARY', 'films/projects'], ['SAVED', 'saved'], ['TRASH_DIR', 'trash']]) process.env[`OPENFILM_${name}`] = join(home, dir);
for (const dir of ['shared', 'films/projects', 'saved/Mine', 'saved/Sea', 'trash']) await mkdir(join(home, dir), { recursive: true });
const { boardsDir, boardsRoute, bringBoardBack, changeBoard, copyBoard, dropBoard, listBoards, newBoard, readBoard } = await import('./boards.mjs');
const { moveLibraryFile } = await import('./library-files.mjs');
const { catalogListing, moveAssetCatalog } = await import('./asset-library.mjs');
const { putBack, throwAway } = await import('./library-bin.mjs');
test.after(() => rm(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));

const lib = join(home, 'saved');
for (const name of ['Mine/cup.jpg', 'Mine/plate.jpg', 'Sea/wave.jpg', 'Sea/foam.jpg']) await writeFile(join(lib, name), name);
await catalogListing('saved', 'all');
const picture = (/** @type {string} */ id, /** @type {string} */ path, more = {}) => ({ id, kind: 'picture', x: 0, y: 0, w: 320, h: 240, path: `saved/${path}`, ...more });
const pathsOf = (/** @type {{ things: readonly any[] }} */ board) => board.things.map((thing) => thing.path);

/** @param {string} method @param {string[]} parts @param {unknown} [body] */
async function call(method, parts, body) {
  const req = Object.assign(Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))]), { method });
  const res = { status: 0, body: /** @type {any} */ (null), writeHead(/** @type {number} */ s) { res.status = s; }, end(/** @type {any} */ b) { res.body = JSON.parse(b); } };
  await boardsRoute(/** @type {any} */ (req), /** @type {any} */ (res), parts);
  return res;
}

test('concurrent library openings create only one starter board and leave existing boards alone', async () => {
  const start = () => call('POST', [], { name: 'Inspiration', ifEmpty: true });
  const made = (await Promise.all([start(), start()])).map(result => result.body.board).filter(Boolean);
  assert.equal(made.length, 1);
  await changeBoard(made[0].id, { rev: 1, name: 'Reference' });
  assert.equal((await start()).body.board, null);
  assert.deepEqual((await listBoards()).map(one => one.name), ['Reference']);
  await dropBoard(made[0].id);
});

test('two web captures append in order without duplicating a picture or replacing existing items', async () => {
  const board = await newBoard({ name: 'Web', things: [picture('cup', 'Mine/cup.jpg')] });
  const add = (/** @type {string[]} */ paths) => call('POST', [board.id, 'pictures'], { paths });
  const plate = 'saved/Mine/plate.jpg', wave = 'saved/Sea/wave.jpg', foam = 'saved/Sea/foam.jpg';
  const results = await Promise.all([add([plate, wave, plate]), add([wave, foam])]);
  assert.equal(results[0].body.added + results[1].body.added, 3);
  const now = await readBoard(board.id);
  assert.equal(now.rev, board.rev + 2);
  assert.deepEqual(now.things[0], board.things[0]);
  assert.deepEqual(new Set(pathsOf(now)), new Set(['saved/Mine/cup.jpg', plate, wave, foam]));
  assert.ok(now.things.slice(1).every(one => one.y > 240));
  assert.equal((await add([plate, wave])).body.added, 0);
  await assert.rejects(add(['saved/../missing.jpg']), /library picture/);
  assert.deepEqual(await readBoard(board.id), now);
  await dropBoard(board.id);
  await assert.rejects(add([wave]), /no such board/);
});

test('one is made, holds pictures, words and colours, and says what stands for it', async () => {
  await assert.rejects(newBoard({ name: '  ' }), /has a name/);
  assert.deepEqual(await listBoards(), []);
  const { board } = (await call('POST', [], { name: ' 雨夜 ' })).body;
  assert.equal(board.name, '雨夜');
  assert.match(board.id, /^board-[0-9a-f]{6}$/);
  assert.deepEqual(board.things, []);
  const things = [
    picture('a', 'Mine/cup.jpg', { crop: { x: 0.1, y: 0, w: 0.5, h: 1 }, flip: true }),
    picture('b', 'Sea/wave.jpg', { x: 400, w: 800, h: 600, grey: true }),
    { id: 'c', kind: 'text', x: 0, y: -80, w: 300, h: 40, text: '灯光\r\n冷一点', size: 32 },
    { id: 'd', kind: 'colour', x: 0, y: 300, w: 120, h: 150, colour: '#1A2B3C' },
    picture('e', 'Sea/wave.jpg', { x: 0, y: 700 }),
  ];
  const next = await changeBoard(board.id, { rev: 1, things });
  assert.equal(next.rev, 2);
  assert.deepEqual(next.things[2], { id: 'c', kind: 'text', x: 0, y: -80, w: 300, h: 40, text: '灯光\n冷一点', size: 32 });
  assert.equal(/** @type {any} */ (next.things[3]).colour, '#1a2b3c');
  assert.ok(!JSON.stringify(next).includes('"file"'), 'who a picture is stays with the server');
  const [told] = await listBoards();
  assert.deepEqual([told.pictures, told.words, told.paths], [3, '灯光\n冷一点', ['saved/Mine/cup.jpg', 'saved/Sea/wave.jpg']]);
  assert.deepEqual(told.covers, [{ path: 'saved/Sea/wave.jpg', grey: true }, { path: 'saved/Mine/cup.jpg', crop: { x: 0.1, y: 0, w: 0.5, h: 1 }, flip: true }], 'the largest first, each once');
  assert.deepEqual((await changeBoard(board.id, { rev: 2, cover: 'a' })).cover, 'a');
  assert.equal((await listBoards())[0].covers[0].path, 'saved/Mine/cup.jpg');
  assert.equal((await changeBoard(board.id, { rev: 3, things: things.slice(1) })).cover, undefined, 'a cover taken off the board is none');
  await dropBoard(board.id);
});

test('its parts and arrows, and words on a card, are kept as they are drawn', async () => {
  const { id } = await newBoard({ name: 'Parts' });
  const things = [
    { id: 'p', kind: 'part', x: -20, y: -20, w: 700, h: 300, name: ' 光线\n', size: 16 },
    { id: 'n', kind: 'text', x: 0, y: 0, w: 100, h: 60, text: 'cold', size: 16, note: true },
    /* one that is quite level has no height */
    { id: 'v', kind: 'arrow', x: 100, y: 30, w: 200, h: 0, turn: 'se', size: 2, tail: 'n', head: 'no such thing!' },
  ];
  const next = await changeBoard(id, { rev: 1, things });
  assert.deepEqual(next.things, [{ ...things[0], name: '光线' }, things[1], { id: 'v', kind: 'arrow', x: 100, y: 30, w: 200, h: 0, turn: 'se', size: 2, tail: 'n' }]);
  assert.deepEqual([(await listBoards())[0].words, (await listBoards())[0].pictures], ['光线\ncold', 0]);
  await dropBoard(id);
});

test('what is no thing of a board is refused, and nothing of it is kept', async () => {
  const { id } = await newBoard({ name: 'Checks' });
  for (const thing of [
    picture('a', '../../etc/passwd'), { ...picture('a', 'x.jpg'), path: '/etc/passwd' }, picture('A B', 'Mine/cup.jpg'), picture('a', 'Mine/cup.jpg', { w: 0 }), picture('a', 'Mine/cup.jpg', { x: '4' }),
    picture('a', 'Mine/cup.jpg', { crop: { x: 0.6, y: 0, w: 0.6, h: 1 } }), { id: 'a', kind: 'colour', x: 0, y: 0, w: 9, h: 9, colour: 'red' }, { id: 'a', kind: 'sticker', x: 0, y: 0, w: 9, h: 9 }, null,
    { id: 'a', kind: 'arrow', x: 0, y: 0, w: 9, h: 9, turn: 'up', size: 2 }, { id: 'a', kind: 'part', x: 0, y: 0, w: 9, h: 9, name: 'x' },
  ]) await assert.rejects(changeBoard(id, { rev: 1, things: [thing] }), (/** @type {any} */ e) => e.status === 400, JSON.stringify(thing));
  await assert.rejects(changeBoard(id, { rev: 1, things: [picture('a', 'Mine/cup.jpg'), picture('a', 'Mine/cup.jpg')] }), /its own/);
  await assert.rejects(changeBoard(id, { rev: 1, things: Array.from({ length: 2001 }, (_, i) => picture(`a${i}`, 'Mine/cup.jpg')) }), (/** @type {any} */ e) => e.status === 409);
  assert.deepEqual([(await readBoard(id)).rev, (await readBoard(id)).things.length], [1, 0]);
  await assert.rejects(readBoard('..'), (/** @type {any} */ e) => e.status === 404);
  await assert.rejects(call('GET', ['..%2F']), (/** @type {any} */ e) => e.status === 404);
  await dropBoard(id);
});

test('a page that knows an older one does not write over the newer', async () => {
  const { id } = await newBoard({ name: 'Two windows', things: [picture('a', 'Mine/cup.jpg')] });
  await changeBoard(id, { rev: 1, name: 'Renamed' });
  await assert.rejects(changeBoard(id, { rev: 1, things: [] }), (/** @type {any} */ e) => e.status === 409 && e.extra.board.rev === 2 && e.extra.board.name === 'Renamed' && e.extra.board.things.length === 1);
  /* at the same moment: one of them is the older */
  const both = await Promise.allSettled([changeBoard(id, { rev: 2, name: 'One' }), changeBoard(id, { rev: 2, name: 'Other' })]);
  assert.deepEqual(both.map((one) => one.status), ['fulfilled', 'rejected']);
  await dropBoard(id);
});

test('its pictures are found where they are now: renamed, moved, thrown away and had back', async () => {
  const { id } = await newBoard({ name: 'Follows', things: [picture('a', 'Mine/cup.jpg'), picture('b', 'Mine/plate.jpg')] });
  const move = async (/** @type {string} */ from, /** @type {string} */ to) => { await moveLibraryFile(lib, from, to); await moveAssetCatalog(`saved/${from}`, `saved/${to}`); };
  await move('Mine/cup.jpg', 'Sea/blue cup.jpg');
  assert.deepEqual(pathsOf(await readBoard(id)), ['saved/Sea/blue cup.jpg', 'saved/Mine/plate.jpg']);
  await move('Sea/blue cup.jpg', 'Mine/cup two.jpg');
  /* the page still believes it to be where it was: it is the same picture for all that, also its copy */
  const said = [picture('a', 'Sea/blue cup.jpg', { x: 50 }), picture('b', 'Mine/plate.jpg'), picture('n', 'Sea/blue cup.jpg', { x: 90 })];
  assert.deepEqual(pathsOf(await changeBoard(id, { rev: 1, things: said })), ['saved/Mine/cup two.jpg', 'saved/Mine/plate.jpg', 'saved/Mine/cup two.jpg']);
  const { thrown } = await throwAway(lib, ['Mine/plate.jpg']);
  const gone = pathsOf(await readBoard(id))[1];
  assert.notEqual(gone, 'saved/Mine/plate.jpg', 'it is in the bin, where no listing has it');
  assert.equal((await readBoard(id)).things.length, 3, 'and keeps its place');
  await putBack(lib, thrown.map((one) => one.id));
  assert.equal(pathsOf(await readBoard(id))[1], 'saved/Mine/plate.jpg');
  await dropBoard(id);
});

test('a copy is its own, and one deleted has a way back', async () => {
  const board = await newBoard({ name: 'Colour script', things: [picture('a', 'Sea/foam.jpg')] });
  assert.match(board.id, /^colour-script-[0-9a-f]{6}$/);
  const copy = await copyBoard(board.id, { name: 'Colour script copy' });
  await changeBoard(copy.id, { rev: 1, things: [] });
  assert.equal((await readBoard(board.id)).things.length, 1);
  assert.deepEqual((await call('DELETE', [board.id])).body, {});
  assert.ok(!existsSync(join(boardsDir(), board.id)));
  await assert.rejects(readBoard(board.id), (/** @type {any} */ e) => e.status === 404);
  assert.deepEqual((await listBoards()).map(({ name }) => name), ['Colour script copy']);
  assert.equal((await call('POST', [board.id, 'back'])).body.board.name, 'Colour script');
  assert.deepEqual(pathsOf(await bringBoardBack(board.id).catch(() => readBoard(board.id))), ['saved/Sea/foam.jpg']);
  const kept = JSON.parse(await readFile(join(boardsDir(), board.id, 'board.json'), 'utf8'));
  assert.equal(typeof kept.things[0].file, 'string');
});
