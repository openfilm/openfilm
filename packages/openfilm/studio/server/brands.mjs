// @ts-check
/**
 * The person's brands (品牌 in the Library): what every film of theirs, or of a client's, has in common. Its logo, colors
 * and letters are kept once, and from these come its opening, its ending, its mark in a corner, its captions and name
 * straps (openfilm/src brand-pages.mjs draws them); besides, it may have a voice and a piece of music. One of them is
 * worn by every new film: an agent is told of it (apps/desktop agent-context.mjs) and puts it in with
 * `openfilm media get my-media --take brand:<id>` (media-library-get.mjs).
 *
 * One is made of the address of its web site (brand-site.mjs reads what is there), of a logo, or of a name alone; what
 * is missing is drawn from what there is. How a logo looks (clear or on a ground of its own, dark or light) and the
 * colors in it are seen by the page that shows it and told here (`seen`).
 *
 *   GET    /api/library/brands                    → { brands: [Brand], worn }, the first made first; `worn`, the id of the
 *          one new films wear, or null
 *   POST   /api/library/brands { name?, path?, site?, inks? } → { brand, found?, trouble? }: of a picture of this
 *          computer, or of an address; `found`, the colors its site has, to be put together with its logo's
 *          (400 `not-an-address`; 502 `cannot-read`, the site does not answer, or not with a page)
 *          `of`: the ready-made one it is added from, with its `line`, `title`, `text`, and `item`, its logo in the library
 *   GET    /api/library/brands/:id/files/:file    → its logo, or its own opening or ending
 *   PATCH  /api/library/brands/:id { name?, line?, inks?, title?, text?, ways?, voice?, music?, mark?, films?, seen? } → { brand }:
 *          null takes one out; `mark` and `films` name files of its own that are there still
 *   POST   /api/library/brands/:id/file { of: 'mark' | 'opening' | 'ending', path } → { brand }
 *   POST   /api/library/brands/worn { id }        → { worn }; null: new films wear none
 *   DELETE /api/library/brands/:id                → {}: put aside; it goes to the system's trash later
 *   POST   /api/library/brands/:id/back           → { brand }: as it was
 *   POST   /api/library/brands/:id/share { picture? } → { path }: its logo in the library, where what is shared with the
 *          Community is read from; `picture` (a `data:` address), in place of one that is a drawing, or of none
 *   POST   /api/library/brands/:id/into { project, parts?, says? } → { files, fresh }: put in that project, all of it or
 *          these parts; `fresh`, the files put there now
 */
import { randomBytes } from 'node:crypto';
import { constants, createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, isAbsolute, join } from 'node:path';
import { Readable } from 'node:stream';
import { brandPage, gatherInks } from '../../src/brand-pages.mjs';
import { BRAND_FILE, BRAND_FILMS, BRAND_ID, brandNote, brandsFolder, keptBrands, keptInks, keptLetters, keptMark, keptMusic, keptWays, readKeptBrand, wornBrand } from '../../src/brands.mjs';
import { roleOf, roleVoice } from '../../src/roles.mjs';
import { existingLibraryAsset, sourceLine } from './asset-library.mjs';
import { writeAtomic } from './atomic.mjs';
import { siteAddress, siteBrand } from './brand-site.mjs';
import { addCredits } from './credits.mjs';
import { cleanName, importFile } from './files.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { bringPicture, cleanText, keptThings, nextNumber, slug } from './kept-things.mjs';
import { projectById } from './projects.mjs';
import { fetchLibrary } from './library.mjs';
import { sentWhole, SHARING, sharingFolder } from './roles.mjs';
import { LIBRARY, libraryRoot, takeSaved } from './saved.mjs';

/**
 * @typedef {import('../../src/brands.mjs').KeptBrand} Kept @typedef {Kept & { id: string }} Brand
 * @typedef {import('../../src/brands.mjs').BrandFiles} BrandFiles
 * @typedef {'mark' | 'opening' | 'ending' | 'corner' | 'strap' | 'music'} Part
 */

const BRANDS_MAX = 100;
const FILM = /\.(mp4|mov|m4v|webm)$/i;
const PARTS = /** @type {readonly Part[]} */ (['mark', 'opening', 'ending', 'corner', 'strap', 'music']);

export const brandsDir = () => brandsFolder();
const filesOf = (/** @type {Kept} */ kept) => [kept.mark?.file, kept.films?.opening, kept.films?.ending].filter((file) => file !== undefined);
const { inTurn, drop, back, sweepLater } = keptThings({ dir: brandsDir, id: BRAND_ID, file: BRAND_FILE, what: 'brand', named: async (dir) => { const kept = await readKeptBrand(dir); return kept && filesOf(kept); } });
const write = (/** @type {string} */ dir, /** @type {Kept} */ kept) => writeAtomic(join(dir, 'brand.json'), `${JSON.stringify(kept, null, 1)}\n`);
async function theBrand(/** @type {string} */ id) {
  const dir = join(brandsDir(), id);
  const kept = BRAND_ID.test(id) ? await readKeptBrand(dir) : null;
  if (!kept) throw new HttpError(404, 'no such brand');
  return { dir, kept };
}
/** @param {unknown} v @returns {Record<string, unknown>} */
const fields = (v) => /** @type {Record<string, unknown>} */ (v && typeof v === 'object' ? v : {});

/** Every one kept, and which one new films wear. */
export async function listBrands() {
  const brands = await keptBrands();
  const worn = await wornBrand();
  return { brands, worn: brands.some(({ id }) => id === worn) ? worn : null };
}
/** @param {unknown} id @returns {Promise<string | null>} */
export async function wearBrand(id) {
  if (id !== null) await theBrand(String(id));
  await mkdir(brandsDir(), { recursive: true });
  await writeAtomic(join(brandsDir(), 'worn.json'), `${JSON.stringify({ id })}\n`);
  return /** @type {string | null} */ (id);
}

/**
 * One kept: of a web address, a logo or a name. The first of all is worn by new films from then on.
 * @param {unknown} body @param {{ read?: typeof siteBrand }} [how]
 */
export async function keepBrand(body, { read = siteBrand } = {}) {
  const b = fields(body);
  const typed = cleanText(b.site, 2000);
  const address = typed ? siteAddress(typed) : null;
  if (typed && !address) throw new HttpError(400, 'that is not a web address', { code: 'not-an-address' });
  const [had, of] = [await listBrands(), roleOf(b.of)];
  if (had.brands.length >= BRANDS_MAX) throw new HttpError(409, `there are ${BRANDS_MAX} brands: remove some first`);
  const site = address ? await read(address).catch((/** @type {unknown} */ e) => { throw new HttpError(502, e instanceof Error ? e.message : 'it cannot be read', { code: 'cannot-read' }); }) : null;
  const name = cleanText(b.name, 60) || site?.name || '';
  if (!name) throw new HttpError(400, 'a brand has a name');
  const id = `${slug(name) || 'brand'}-${randomBytes(3).toString('hex')}`;
  const dir = join(brandsDir(), id);
  const files = join(dir, 'files');
  await mkdir(files, { recursive: true });
  /** @type {string | null} */
  let mark = null;
  const item = b.item === undefined ? null : await fetchLibrary(b.item).catch(() => null);
  if (b.item !== undefined && !item) { await rm(dir, { recursive: true, force: true }); throw new HttpError(502, 'its logo cannot be fetched now', { code: 'offline' }); }
  if (item || typeof b.path === 'string') {
    mark = await bringPicture(item ?? String(b.path), files, 'mark-1', { svg: true }).catch(() => null);
    if (!mark) { await rm(dir, { recursive: true, force: true }); throw new HttpError(415, 'that picture cannot be read'); }
  } else if (site?.mark) { mark = `mark-1${site.mark.ext}`; await writeFile(join(files, mark), site.mark.bytes); }
  const found = site && { said: site.said, often: site.often, ...(site.ground ? { ground: site.ground } : {}), ...(site.words ? { words: site.words } : {}) };
  const given = keptInks(b.inks);
  const [line, title, letters] = [cleanText(b.line, 200), keptLetters(b.title), keptLetters(b.text)];
  /** @type {Kept} */
  const kept = {
    name, inks: given.length ? given : keptInks((found ? gatherInks(found) : []).map((hex) => ({ hex }))),
    ...(line || site?.line ? { line: line || site?.line } : {}), ...(title ? { title } : {}), ...(letters ? { text: letters } : {}), ...(of ? { of } : {}), ...(site ? { site: site.site } : {}), ...(mark ? { mark: { file: mark } } : {}),
    ...(site?.title ? { title: { family: site.title.family, weight: site.title.weight ?? 700 } } : {}), ...(site?.text ? { text: { family: site.text.family, weight: site.text.weight ?? 400 } } : {}),
    created: Date.now(),
  };
  await write(dir, kept);
  /* one made here is worn; one only added is there to be chosen */
  if (!had.brands.length && !of) await wearBrand(id);
  return { brand: /** @type {Brand} */ ({ ...kept, id }), ...(found ? { found } : {}) };
}

/** What it is changed to; null takes a thing out. @param {string} id @param {unknown} body @returns {Promise<Brand>} */
export const changeBrand = (id, body) => inTurn(id, async () => {
  const { dir, kept } = await theBrand(id);
  const b = fields(body);
  const there = new Set(await readdir(join(dir, 'files')).catch(() => /** @type {string[]} */ ([])));
  /** @type {Kept} */
  const next = { ...kept };
  /** @template {keyof Kept} K @param {K} key @param {Kept[K] | undefined | ''} value */
  const set = (key, value) => { if (value) next[key] = value; else delete next[key]; };
  if (b.name !== undefined) { next.name = cleanText(b.name, 60); if (!next.name) throw new HttpError(400, 'a brand has a name'); }
  if (b.line !== undefined) set('line', cleanText(b.line, 200));
  if (b.inks !== undefined) next.inks = keptInks(b.inks);
  if (b.title !== undefined) set('title', keptLetters(b.title));
  if (b.text !== undefined) set('text', keptLetters(b.text));
  if (b.ways !== undefined) next.ways = { ...kept.ways, ...keptWays(b.ways) };
  if (b.voice !== undefined) set('voice', roleVoice(b.voice));
  if (b.music !== undefined) set('music', keptMusic(b.music));
  /* one taken out a moment ago can be put back: its file is there still */
  if (b.mark !== undefined) { const mark = keptMark(b.mark); set('mark', mark && there.has(mark.file) ? mark : undefined); }
  if (b.films !== undefined) {
    const films = { ...kept.films };
    for (const part of BRAND_FILMS) {
      const file = fields(b.films)[part];
      if (file === null) delete films[part];
      else if (typeof file === 'string' && BRAND_FILE.test(file) && there.has(file)) films[part] = file;
    }
    set('films', Object.keys(films).length ? films : undefined);
  }
  /* how its logo looks, when it is still the one that was looked at */
  if (b.seen !== undefined && next.mark && fields(b.seen).file === next.mark.file) next.mark = keptMark(b.seen) ?? next.mark;
  await write(dir, next);
  sweepLater(id);
  return { ...next, id };
});

/** Its logo, or an opening or ending of the person's own, from a file of this computer. @param {string} id @param {unknown} body @returns {Promise<Brand>} */
export const addBrandFile = (id, body) => inTurn(id, async () => {
  const { dir, kept } = await theBrand(id);
  const { of, path } = fields(body);
  const from = typeof path === 'string' ? path : '';
  const files = join(dir, 'files');
  const n = await nextNumber(files);
  /** @type {Kept} */
  let next;
  if (of === 'mark') {
    const file = await bringPicture(from, files, `mark-${n}`, { svg: true }).catch(() => null);
    if (!file) throw new HttpError(415, 'that picture cannot be read');
    next = { ...kept, mark: { file } };
  } else if (of === 'opening' || of === 'ending') {
    const ext = FILM.test(from) && isAbsolute(from) && (await stat(from).catch(() => null))?.isFile() ? extname(from).toLowerCase() : null;
    if (!ext) throw new HttpError(415, 'that video cannot be read');
    const file = `${of}-${n}${ext}`;
    await copyFile(from, join(files, file), constants.COPYFILE_FICLONE);
    next = { ...kept, films: { ...kept.films, [of]: file } };
  } else throw new HttpError(400, 'a logo, an opening or an ending');
  await write(dir, next);
  sweepLater(id);
  return { ...next, id };
});

/** One put aside, with a way back. @param {string} id */
export const dropBrand = drop;
/** @param {string} id @returns {Promise<Brand>} */
export async function bringBrandBack(id) {
  await back(id);
  return { ...(await theBrand(id)).kept, id };
}

/* ── in a film ── */

/**
 * Put in the project at `root`, in assets/brand/<its name>/: its logo, a page for each part that is drawn, its music, and
 * a note of all a film of it keeps to. What is there already is not written again, and what is there otherwise (put in
 * before the brand changed, or changed there) stays beside it. `fresh`: put there now, what a way back takes out.
 * @param {string} root @param {string} id
 * @param {{ parts?: readonly string[], says?: { person?: string, role?: string } }} [how] these parts, else all; the words its name strap has until it is given a name
 */
export async function brandInto(root, id, { parts, says = {} } = {}) {
  const { dir, kept } = await theBrand(id);
  const wants = new Set(parts?.length ? PARTS.filter((part) => parts.includes(part)) : PARTS);
  const into = `assets/brand/${cleanName(kept.name) || 'brand'}`;
  /** @type {string[]} */
  const fresh = [];
  const put = async (/** @type {string} */ name, /** @type {NodeJS.ReadableStream} */ body) => { const { path, reused } = await importFile(root, `${into}/${name}`, body); if (!reused) fresh.push(path); return path; };
  const own = (/** @type {string} */ file) => createReadStream(join(dir, 'files', file));
  const page = (/** @type {'opening' | 'ending' | 'corner' | 'strap'} */ part, /** @type {string | undefined} */ logo) => Readable.from([Buffer.from(brandPage(part, kept, { ...(logo ? { mark: basename(logo) } : {}), person: cleanText(says.person, 60) || 'Name', role: cleanText(says.role, 60) }))]);
  /** @type {BrandFiles} */
  const files = {};
  const drawn = /** @type {const} */ ([['opening', 'opening'], ['ending', 'ending'], ['corner', 'corner'], ['strap', 'name']]).filter(([part]) => wants.has(part));
  if (kept.mark && (wants.has('mark') || drawn.length)) files.logo = await put(`logo${extname(kept.mark.file)}`, own(kept.mark.file));
  for (const [part, name] of drawn) {
    const film = part === 'opening' || part === 'ending' ? kept.films?.[part] : undefined;
    files[part] = film ? await put(`${name}${extname(film)}`, own(film)) : await put(`${name}.html`, page(part, files.logo));
  }
  if (kept.music && wants.has('music')) {
    const before = new Set(await readdir(join(root, 'assets')).catch(() => /** @type {string[]} */ ([])));
    const taken = await (async () => await existingLibraryAsset(root, kept.music?.path) ?? await takeSaved(root, kept.music?.path))().catch(() => null);
    /* its music may be gone, or not to be had without a network: the rest is there all the same */
    if (taken && 'path' in taken && typeof taken.path === 'string') {
      files.music = taken.path;
      if (!before.has(basename(taken.path))) { fresh.push(taken.path); await addCredits(root, await sourceLine(kept.music.path, taken.path)); }
    }
  }
  const note = brandNote(kept, files);
  if (!parts?.length) await put('BRAND.md', Readable.from([Buffer.from(note)]));
  return { brand: /** @type {Brand} */ ({ ...kept, id }), files, fresh, note };
}

/* ── the routes ── */

/** Its logo put where a share is read from: its file, or `picture` where that is a drawing the Community does not take, or there is none. @param {string} id @param {string} library @param {unknown} [picture] */
export async function shareBrand(id, library, picture) {
  const { dir, kept } = await theBrand(id);
  const file = kept.mark && !kept.mark.file.endsWith('.svg') ? kept.mark.file : null;
  const sent = file ? null : await sentWhole([picture]);
  if (!file && !sent) throw new HttpError(400, 'a brand is shared with a picture of it');
  const at = await sharingFolder(library, id);
  const from = file ? join(dir, 'files', file) : sent?.paths[0] ?? '';
  const name = `01${extname(from)}`;
  await copyFile(from, join(at, name));
  if (sent) await rm(sent.dir, { recursive: true, force: true });
  return `${LIBRARY}/${SHARING}/${id}/${name}`;
}

/**
 * `/api/library/brands…` (the list at the top). `made`: told of a project one was put in; `send`: answers with a file,
 * a part of it when a part is asked for.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts
 * @param {{ made?: (root: string) => void, send?: (path: string) => unknown }} [on]
 */
export async function brandsRoute(req, res, parts, { made, send } = {}) {
  const [id, what, file, more] = parts;
  const none = () => new HttpError(404, 'no such API');
  if (id === undefined) {
    if (req.method === 'GET') return json(res, 200, await listBrands());
    if (req.method === 'POST') return json(res, 200, await keepBrand(await readJson(req)));
    throw none();
  }
  if (id === 'worn') {
    if (what !== undefined || req.method !== 'POST') throw none();
    return json(res, 200, { worn: await wearBrand(fields(await readJson(req)).id ?? null) });
  }
  if (!BRAND_ID.test(id) || more !== undefined) throw none();
  if (what === 'files' && file !== undefined && req.method === 'GET') {
    const path = BRAND_FILE.test(file) ? join(brandsDir(), id, 'files', file) : null;
    if (!path || !(await stat(path).catch(() => null))?.isFile()) throw none();
    /* a drawing is a picture here, never a page that runs anything, wherever it is opened */
    if (file.endsWith('.svg')) res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
    if (send) return send(path);
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(await readFile(path));
    return undefined;
  }
  if (file !== undefined) throw none();
  if (what === undefined) {
    if (req.method === 'PATCH') return json(res, 200, { brand: await changeBrand(id, await readJson(req)) });
    if (req.method === 'DELETE') { await dropBrand(id); return json(res, 200, {}); }
    throw none();
  }
  if (req.method !== 'POST') throw none();
  switch (what) {
    case 'file': return json(res, 200, { brand: await addBrandFile(id, await readJson(req)) });
    case 'back': return json(res, 200, { brand: await bringBrandBack(id) });
    case 'share': return json(res, 200, { path: await shareBrand(id, await libraryRoot(), fields(await readJson(req)).picture) });
    case 'into': {
      const b = fields(await readJson(req));
      const project = await projectById(String(b.project ?? ''));
      if (!project) throw new HttpError(404, 'no such project');
      const { files, fresh } = await brandInto(project.path, id, { ...(Array.isArray(b.parts) ? { parts: b.parts.map(String) } : {}), says: /** @type {{ person?: string, role?: string }} */ (fields(b.says)) });
      if (fresh.length) made?.(project.path);
      return json(res, 200, { files, fresh });
    }
    default: throw none();
  }
}
