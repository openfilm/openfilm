// @ts-check
/**
 * The person's mood boards (情绪板 in the Library): pictures of their library laid out by hand on a sheet without edges,
 * with a few words, colours and arrows among them, and named parts to keep them apart. A board only names its pictures: none is copied, one picture is on as many
 * boards as one likes, and it is followed by its identity in the library (asset-library.mjs) as it is renamed or moved.
 * One in the bin, on a disk that is away or gone for good keeps its place on the board, empty.
 *
 * Each is a folder in the person's Assets (src/locations.mjs assetFolder), `<id>/board.json`, so that one deleted has a way back as
 * other things of the person's have (kept-things.mjs). It is saved whole, some moments after each change; `rev` counts
 * those, and a page that knows an older one is told so instead of writing over the newer.
 *
 *   GET    /api/library/boards                  → { boards: [Told] }, the one changed last first
 *   POST   /api/library/boards { name, things?, ifEmpty? } → { board } (null when an initial board isn't needed)
 *   GET    /api/library/boards/:id              → { board }
 *   PUT    /api/library/boards/:id { rev, name?, things?, cover? } → { board }; 409 { board }: it was changed meanwhile
 *   POST   /api/library/boards/:id/copy { name } → { board }: another with the same things on it
 *   POST   /api/library/boards/:id/pictures { paths, shapes? } → { added, ids }: append pictures and videos once, in order
 *   DELETE /api/library/boards/:id              → {}: put aside; it goes to the system's trash later
 *   POST   /api/library/boards/:id/back         → { board }: as it was
 */
import { randomBytes } from 'node:crypto';
import { mkdir, open, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { assetFolder } from '../../src/locations.mjs';
import { placeNew } from '../../src/board-rows.mjs';
import { assetCatalog, identitiesOf, placesOf } from './asset-library.mjs';
import { kindOf, readable } from './files.mjs';
import { libraryRel, libraryRoot } from './saved.mjs';
import { imageSize } from './providers/common.mjs';
import { writeAtomic } from './atomic.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { cleanText, keptThings, slug } from './kept-things.mjs';

/**
 * Where its upper left corner stands on the sheet, which goes on in every direction, and how large it is. Later ones lie over earlier ones.
 * @typedef {{ id: string, x: number, y: number, w: number, h: number }} Placed
 * @typedef {{ x: number, y: number, w: number, h: number }} Crop the part of a picture that is shown, in parts of it
 * @typedef {Placed & { kind: 'picture', path: string, crop?: Crop, flip?: true, grey?: true }} Picture `path`: where it is now
 * @typedef {Placed & { kind: 'text', text: string, size: number, note?: true }} Words `size`: how large its letters are; `note`: on a card of its own
 * @typedef {Placed & { kind: 'colour', colour: string }} Colour
 * @typedef {Placed & { kind: 'part', name: string, size: number }} Part a part of the board, under what stands in it
 * @typedef {Placed & { kind: 'arrow', turn: string, size: number, tail?: string, head?: string }} Arrow `turn`: the corner of its box it points at; `tail`, `head`: the things it holds on to
 * @typedef {Picture | Words | Colour | Part | Arrow} Thing
 * @typedef {(Picture & { file?: string }) | Words | Colour | Part | Arrow} KeptThing `file`: the picture's identity in the library
 * @typedef {{ version: 1, rev: number, name: string, created: number, edited: number, cover?: string, things: KeptThing[] }} Kept
 * @typedef {{ id: string, rev: number, name: string, created: number, edited: number, cover?: string, things: Thing[] }} Board
 * @typedef {{ id: string, name: string, created: number, edited: number, pictures: number, covers: { path: string, crop?: Crop, flip?: true, grey?: true }[], words: string, paths: string[] }} Told
 *   `covers`: what stands for it in the list, the first the largest; `words`: those on it, for the search; `paths`: its pictures
 */

const NAME_MAX = 60;
const TEXT_MAX = 5000;
const THINGS_MAX = 2000;
const BOARDS_MAX = 1000;
const FAR = 1_000_000;
const LARGE = 50_000;
/** What stands for a board in the list: one picture and two smaller ones. */
const COVERS = 3;
const ID = /^[a-z0-9-]{1,80}$/;
const THING_ID = /^[a-z0-9]{1,24}$/;

export const boardsDir = () => assetFolder('boards');
const { inTurn, drop, back } = keptThings({ dir: boardsDir, id: ID, file: /^$/, what: 'board', named: async (dir) => ((await readKept(dir)) ? [] : null) });
const clean = (/** @type {unknown} */ v) => cleanText(v, NAME_MAX).replace(/\n/g, ' ');

/** @param {string} dir @returns {Promise<Kept | null>} */
async function readKept(dir) {
  try {
    const kept = JSON.parse(await readFile(join(dir, 'board.json'), 'utf8'));
    return kept?.version === 1 && Array.isArray(kept.things) ? kept : null;
  } catch { return null; }
}
const write = (/** @type {string} */ id, /** @type {Kept} */ kept) => writeAtomic(join(boardsDir(), id, 'board.json'), JSON.stringify(kept));
async function theBoard(/** @type {string} */ id) {
  const kept = ID.test(id) ? await readKept(join(boardsDir(), id)) : null;
  if (!kept) throw new HttpError(404, 'no such board');
  return kept;
}

/* ── what is on one, as it may be kept ── */

const wrong = (/** @type {string} */ what) => new HttpError(400, `a board's things: ${what}`);
/** @param {unknown} v @param {number} least @param {number} most */
function number(v, least, most) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < least || v > most) throw wrong(`${String(v)} is not a measure`);
  return Math.round(v * 1000) / 1000;
}
/** @param {unknown} v @returns {Crop | undefined} */
function cropOf(v) {
  if (v === undefined || v === null) return undefined;
  const c = /** @type {Record<string, unknown>} */ (v);
  const part = (/** @type {unknown} */ n) => { if (typeof n !== 'number' || !(n >= 0 && n <= 1)) throw wrong('a crop is in parts of its picture'); return Math.round(n * 1e5) / 1e5; };
  const crop = { x: part(c.x), y: part(c.y), w: part(c.w), h: part(c.h) };
  if (crop.w < 0.01 || crop.h < 0.01 || crop.x + crop.w > 1.0001 || crop.y + crop.h > 1.0001) throw wrong('a crop lies within its picture');
  return crop.w > 0.9999 && crop.h > 0.9999 ? undefined : crop;
}
/** @param {unknown} v @returns {Thing} */
function thingOf(v) {
  const b = /** @type {Record<string, unknown>} */ (v ?? {});
  if (typeof b.id !== 'string' || !THING_ID.test(b.id)) throw wrong('each has an id');
  const least = b.kind === 'arrow' ? 0 : 1;
  const at = { id: b.id, x: number(b.x, -FAR, FAR), y: number(b.y, -FAR, FAR), w: number(b.w, least, LARGE), h: number(b.h, least, LARGE) };
  if (b.kind === 'picture') {
    if (typeof b.path !== 'string' || !b.path.startsWith('saved/') || b.path.length > 4000 || b.path.split('/').includes('..')) throw wrong('a picture is one of the library');
    const crop = cropOf(b.crop);
    return { ...at, kind: 'picture', path: b.path, ...(crop ? { crop } : {}), ...(b.flip === true ? { flip: true } : {}), ...(b.grey === true ? { grey: true } : {}) };
  }
  if (b.kind === 'text') return { ...at, kind: 'text', text: String(b.text ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').slice(0, TEXT_MAX), size: number(b.size, 1, 4000), ...(b.note === true ? { note: true } : {}) };
  if (b.kind === 'part') return { ...at, kind: 'part', name: clean(b.name), size: number(b.size, 1, 4000) };
  if (b.kind === 'arrow') {
    if (typeof b.turn !== 'string' || !/^[ns][we]$/.test(b.turn)) throw wrong('an arrow points at a corner of its box');
    const holds = (/** @type {unknown} */ id) => (typeof id === 'string' && THING_ID.test(id) ? id : undefined);
    const tail = holds(b.tail), head = holds(b.head);
    return { ...at, kind: 'arrow', turn: b.turn, size: number(b.size, 0.1, 400), ...(tail ? { tail } : {}), ...(head ? { head } : {}) };
  }
  if (b.kind === 'colour') {
    if (typeof b.colour !== 'string' || !/^#[0-9a-f]{6}$/i.test(b.colour)) throw wrong('a colour is said as #rrggbb');
    return { ...at, kind: 'colour', colour: b.colour.toLowerCase() };
  }
  throw wrong(`${String(b.kind)} is none of its kinds`);
}
/**
 * Those said, each picture with its identity: the one it has on the board already (`known`), wherever the page believes
 * it to be; one that is new there, as another of the same picture, else as the library knows it.
 * @param {unknown} v @param {readonly KeptThing[]} [known] @returns {Promise<KeptThing[]>}
 */
async function thingsOf(v, known = []) {
  if (!Array.isArray(v)) throw wrong('a list');
  if (v.length > THINGS_MAX) throw new HttpError(409, `a board holds ${THINGS_MAX} things at the most`);
  const things = v.map(thingOf);
  if (new Set(things.map((thing) => thing.id)).size !== things.length) throw wrong('each has an id of its own');
  const its = new Map(known.flatMap((thing) => (thing.kind === 'picture' && thing.file ? [[thing.id, thing.file]] : [])));
  /** @type {Map<string, string>} where one there already was said to be → who it is */
  const had = new Map();
  for (const thing of things) { const file = thing.kind === 'picture' ? its.get(thing.id) : undefined; if (file && thing.kind === 'picture') had.set(thing.path, file); }
  const asked = [...new Set(things.flatMap((thing) => (thing.kind === 'picture' && !had.has(thing.path) ? [thing.path] : [])))];
  const found = asked.length ? await identitiesOf(asked) : new Map();
  return things.map((thing) => {
    if (thing.kind !== 'picture') return thing;
    const file = its.get(thing.id) ?? had.get(thing.path) ?? found.get(thing.path);
    return { ...thing, ...(file ? { file } : {}) };
  });
}

/* ── as they are told ── */

/** Each picture where it is now; one nobody knows any more, where it was. @param {readonly KeptThing[]} things @param {ReadonlyMap<string, string>} places @returns {Thing[]} */
const placed = (things, places) => things.map((thing) => {
  if (thing.kind !== 'picture') return thing;
  const { file, ...rest } = thing;
  return { ...rest, path: (file && places.get(file)) || rest.path };
});
const filesOf = (/** @type {Kept} */ kept) => kept.things.flatMap((thing) => (thing.kind === 'picture' && thing.file ? [thing.file] : []));
/** @param {string} id @param {Kept} kept @returns {Promise<Board>} */
async function shown(id, kept) {
  const { version, things, ...rest } = kept;
  return { id, ...rest, things: placed(things, await placesOf(filesOf(kept))) };
}
/** @param {string} id @param {Kept} kept @param {ReadonlyMap<string, string>} places @returns {Told} */
function told(id, kept, places) {
  const things = placed(kept.things, places);
  const pictures = things.flatMap((thing) => (thing.kind === 'picture' ? [thing] : []));
  /* the one chosen, else the largest; then the next ones by their size. The same picture stands there once */
  const order = [...pictures].sort((a, b) => Number(b.id === kept.cover) - Number(a.id === kept.cover) || b.w * b.h - a.w * a.h);
  const seen = new Set();
  const covers = order.filter(({ path }) => !seen.has(path) && seen.add(path)).slice(0, COVERS).map(({ path, crop, flip, grey }) => ({ path, ...(crop ? { crop } : {}), ...(flip ? { flip } : {}), ...(grey ? { grey } : {}) }));
  return { id, name: kept.name, created: kept.created, edited: kept.edited, pictures: pictures.length, covers, words: things.flatMap((thing) => (thing.kind === 'text' ? [thing.text] : thing.kind === 'part' ? [thing.name] : [])).join('\n').slice(0, TEXT_MAX), paths: [...new Set(pictures.map(({ path }) => path))] };
}

/** Every one kept, the one changed last first. @returns {Promise<Told[]>} */
export async function listBoards() {
  const ids = (await readdir(boardsDir()).catch(() => /** @type {string[]} */ ([]))).filter((id) => ID.test(id));
  const all = (await Promise.all(ids.map(async (id) => ({ id, kept: await readKept(join(boardsDir(), id)) })))).flatMap(({ id, kept }) => (kept ? [{ id, kept }] : []));
  const places = await placesOf(all.flatMap(({ kept }) => filesOf(kept)));
  return all.sort((a, b) => b.kept.edited - a.kept.edited || a.id.localeCompare(b.id)).map(({ id, kept }) => told(id, kept, places));
}
/** @param {string} id */
export const readBoard = async (id) => shown(id, await theBoard(id));

/* ── made, changed, put aside ── */

/** @param {Omit<Kept, 'version' | 'rev' | 'created' | 'edited'>} board */
async function make(board) {
  if ((await readdir(boardsDir()).catch(() => [])).length >= BOARDS_MAX) throw new HttpError(409, `there are ${BOARDS_MAX} boards: delete some first`);
  const id = `${slug(board.name) || 'board'}-${randomBytes(3).toString('hex')}`;
  const now = Date.now();
  /** @type {Kept} */
  const kept = { version: 1, rev: 1, created: now, edited: now, ...board };
  await mkdir(join(boardsDir(), id), { recursive: true });
  await write(id, kept);
  return shown(id, kept);
}
/** @param {unknown} body */
export async function newBoard(body) {
  const b = /** @type {{ name?: unknown, things?: unknown }} */ (body ?? {});
  const name = clean(b.name);
  if (!name) throw new HttpError(400, 'a board has a name');
  return make({ name, things: b.things === undefined ? [] : await thingsOf(b.things) });
}
/** @param {string} id @param {unknown} body */
export async function copyBoard(id, body) {
  const kept = await theBoard(id);
  const name = clean(/** @type {{ name?: unknown }} */ (body ?? {}).name) || kept.name;
  return make({ name, things: kept.things, ...(kept.cover ? { cover: kept.cover } : {}) });
}

/** Append to the latest revision, including when two browser tabs save to the same board.
 * @param {string} id @param {unknown} body */
export const addBoardPictures = (id, body) => inTurn(id, async () => {
  const { paths, shapes: ratios } = /** @type {{ paths?: unknown, shapes?: unknown }} */ (body ?? {});
  if (!Array.isArray(paths) || !paths.length || paths.length > THINGS_MAX) throw wrong('expected picture paths');
  const kept = await theBoard(id);
  const { items } = await assetCatalog();
  const known = new Set(filesOf(kept));
  // Two windows can have saved separate copies of the same pack item.
  const community = new Set();
  if (known.size && paths.some(path => typeof path === 'string' && items[path]?.communityItem)) {
    for (const item of Object.values(items)) {
      if (item.communityItem && known.has(item.id) && !item.path.includes('/.openfilm-bin/')) community.add(item.communityItem);
    }
  }
  const added = [];
  for (const [i, path] of paths.entries()) {
    if (typeof path !== 'string' || !path.startsWith('saved/') || !items[path] || !['image', 'video'].includes(kindOf(path))) throw wrong('expected a library picture');
    const { id: file, communityItem } = items[path];
    if (known.has(file) || (communityItem && community.has(communityItem))) continue;
    known.add(file);
    if (communityItem) community.add(communityItem);
    const shape = Array.isArray(ratios) ? ratios[i] : undefined;
    added.push({ path, file, shape });
  }
  if (!added.length) return { added: 0, ids: [] };
  if (kept.things.length + added.length > THINGS_MAX) throw wrong('too many things');
  const root = await libraryRoot();
  const header = Buffer.alloc(128 << 10);
  const shapes = [];
  for (const { path, shape } of added) {
    const handle = await open(readable(root, libraryRel(path)), 'r');
    try {
      if (Number.isFinite(shape) && shape > 0) { shapes.push(Math.max(0.01, Math.min(100, shape))); continue; }
      if (kindOf(path) === 'video') { shapes.push(16 / 9); continue; }
      const { bytesRead } = await handle.read(header);
      const size = imageSize(header.subarray(0, bytesRead));
      shapes.push(size?.w && size.h ? Math.max(0.01, Math.min(100, size.w / size.h)) : 1);
    } finally { await handle.close(); }
  }
  const heights = kept.things.flatMap(one => one.kind === 'picture' ? [one.h] : []);
  const boxes = placeNew(shapes, kept.things, { heights });
  const pictures = added.map(({ path, file }, i) => ({
    ...thingOf({ ...boxes[i], kind: 'picture', id: randomBytes(8).toString('hex'), path }), file,
  }));
  await write(id, { ...kept, rev: kept.rev + 1, edited: Date.now(), things: [...kept.things, ...pictures] });
  return { added: pictures.length, ids: pictures.map(one => one.id) };
});

/** Another name, other things, another cover (null: the largest again). `rev`: the one it is a change of. @param {string} id @param {unknown} body */
export const changeBoard = (id, body) => inTurn(id, async () => {
  const kept = await theBoard(id);
  const b = /** @type {Record<string, unknown>} */ (body ?? {});
  if (b.rev !== kept.rev) throw new HttpError(409, 'this board was changed meanwhile', { board: await shown(id, kept) });
  /** @type {Kept} */
  const next = { ...kept, rev: kept.rev + 1 };
  if (b.name !== undefined) { next.name = clean(b.name); if (!next.name) throw new HttpError(400, 'a board has a name'); }
  if (b.things !== undefined) { next.things = await thingsOf(b.things, kept.things); next.edited = Date.now(); }
  if (b.cover !== undefined) { if (typeof b.cover === 'string' && THING_ID.test(b.cover)) next.cover = b.cover; else delete next.cover; }
  if (next.cover && !next.things.some((thing) => thing.kind === 'picture' && thing.id === next.cover)) delete next.cover;
  await write(id, next);
  return shown(id, next);
});
/** One put aside, with a way back. @param {string} id */
export const dropBoard = drop;
/** @param {string} id */
export async function bringBoardBack(id) { await back(id); return readBoard(id); }

/* ── the routes ── */

/** `/api/library/boards…` (the list at the top). @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts */
export async function boardsRoute(req, res, parts) {
  const [id, what, more] = parts;
  const none = () => new HttpError(404, 'no such API');
  if (more !== undefined) throw none();
  if (id === undefined) {
    if (req.method === 'GET') return json(res, 200, { boards: await listBoards() });
    if (req.method === 'POST') {
      const body = await readJson(req);
      // Two windows may have seen the same empty list. Check on disk inside the creation queue.
      const board = await inTurn('create', async () => {
        if (/** @type {{ ifEmpty?: boolean } | null} */ (body)?.ifEmpty === true) {
          await mkdir(boardsDir(), { recursive: true });
          if ((await readdir(boardsDir())).some(name => ID.test(name))) return null;
        }
        return newBoard(body);
      });
      return json(res, 200, { board });
    }
    throw none();
  }
  if (!ID.test(id)) throw none();
  if (what === undefined) {
    if (req.method === 'GET') return json(res, 200, { board: await readBoard(id) });
    if (req.method === 'PUT') return json(res, 200, { board: await changeBoard(id, await readJson(req, 16 << 20)) });
    if (req.method === 'DELETE') { await dropBoard(id); return json(res, 200, {}); }
    throw none();
  }
  if (req.method !== 'POST') throw none();
  if (what === 'pictures') return json(res, 200, await addBoardPictures(id, await readJson(req)));
  if (what === 'copy') return json(res, 200, { board: await copyBoard(id, await readJson(req)) });
  if (what === 'back') return json(res, 200, { board: await bringBoardBack(id) });
  throw none();
}
