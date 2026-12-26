// @ts-check
/**
 * The person's roles (角色 in the Library): the people, things and places that come back in their films. Each is kept
 * once, with a name, a few words of how it looks, its pictures and, a person's, a voice; named in a conversation, it
 * comes along the same into any film (`openfilm media get my-media --take role:<id>`, media-library-get.mjs, and what an
 * agent is told, apps/desktop agent-context.mjs).
 *
 * They are the canvas's subjects (plugins/canvas characters.mjs), in the same folder of the shared Studio home,
 * `canvas-characters/<id>/`: `character.json` and `files/`. Kept on the canvas, one is here, and the other way round;
 * what is said here besides (a voice, whether its pictures are photos of someone real or were drawn) that plugin keeps
 * as it is.
 *
 * A picture is given as a file of this computer (a photo is turned the right way up, a phone's made one a page and a
 * service can read), or it is drawn: by the picture service the person chose, from the words, four to choose one from;
 * or a few more views of one kept already, with its own pictures to go by. What is drawn waits in a folder of the
 * system's own until one is kept.
 *
 *   GET    /api/library/roles                       → { roles: [Role] }, the latest first
 *   POST   /api/library/roles { name, kind, about?, real?, paths? , drawn?: { id, at } } → { role }
 *   GET    /api/library/roles/:id/files/:file[?w=]  → the picture (`w`: a photo made that wide)
 *          `images` in place of `paths`: sent whole, as `data:` addresses (the app's own ready-made ones); `items`: the
 *          Community's, by their library ids; `says`: of each what it shows, the look it is of, its name; `looks`, `inks`,
 *          `of`: the ready-made one it is added from
 *   PATCH  /api/library/roles/:id { name?, kind?, about?, note?, voice?, real?, looks?, inks?, facts?, files?, pictures? }
 *          → { role }: `files`, its pictures in this order; one left out is gone. `pictures`: the same, each with what is
 *          said of it (what it shows, the look it is of, its name)
 *   POST   /api/library/roles/:id/pictures { paths | drawn, view?, look?, name? } → { role }: more of them
 *   POST   /api/library/roles/:id/cut { file } → { role }: what that picture is of taken out of its ground
 *   DELETE /api/library/roles/:id                   → {}: put aside; it goes to the system's trash later
 *   POST   /api/library/roles/:id/back              → { role }: as it was
 *   GET    /api/library/roles/:id/films             → { films: [{ id, name }] }: those with a picture of it
 *   POST   /api/library/roles/:id/into { project }  → { paths, fresh }: its pictures in that project; `fresh`, those put there now
 *   POST   /api/library/roles/draw { kind, subtype?, look }  → { id }: four being drawn
 *   POST   /api/library/roles/:id/draw { views?, look?, name?, words? } → { id }: the views it lacks (or those asked for)
 *          being drawn, each added as it comes (409, `no-service`: none is connected that draws)
 *   POST   /api/library/roles/:id/try { words, look? } → { id }: one picture of what the words say, with it, or in this style
 *   POST   /api/library/roles/:id/share             → { pictures: [{ file, path }] }: copies of its pictures in the library, where
 *          what is shared with the Community is read from (403: `real`, a real person's; `own-voice`, it speaks with one's own)
 *   POST   /api/library/roles/:id/say { words, via?, model? } → { url }: a line said by the voice it has
 *   GET    /api/library/roles/draw/:id              → { pictures: [{ url } | { failed, why } | null], left }
 *   GET    /api/library/roles/draw/:id/:at          → that picture
 */
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { lacks, looksOf, subjectOf, viewOf } from '../../src/role-parts.mjs';
import { keptRoles, PICTURE_ROLES, pictureSays, readKeptRole, ROLE_FILE, ROLE_ID, roleFacts, roleInks, roleKind, roleLooks, roleOf, rolesFolder, roleSubtype, roleVoice } from '../../src/roles.mjs';
import { writeAtomic } from './atomic.mjs';
import { frame } from './derived.mjs';
import { coloursOf, lookAt } from './figure.mjs';
import { cleanName } from './files.mjs';
import { GetError, quoteGet, runGet } from './get.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { fetchLibrary } from './library.mjs';
import { bringPicture, cleanText, keptThings, nextNumber, PICTURE_TYPES, sameFile, slug } from './kept-things.mjs';
import { listProjects, projectById } from './projects.mjs';
import { LIBRARY, libraryRoot } from './saved.mjs';

/**
 * @typedef {import('../../src/roles.mjs').RoleKind} RoleKind @typedef {import('../../src/roles.mjs').PictureRole} PictureRole
 * @typedef {import('../../src/roles.mjs').KeptRole} Kept @typedef {import('../../src/roles.mjs').KeptPicture} Picture
 * @typedef {Omit<Kept, 'pictures'> & { id: string, pictures: (Picture & { url: string, cutUrl?: string })[] }} Role
 */

const NAME_MAX = 60;
const ABOUT_MAX = 2000;
/* a role in a few looks, each seen from every side */
const PICTURES_MAX = 80;
const AT_ONCE = 12;
/* what the Community takes of one picture */
const SHARED_MAX = 10 * 1024 * 1024;
const ROLES_MAX = 500;
const ID = ROLE_ID;
const FILE = ROLE_FILE;

export const rolesDir = () => rolesFolder();
const { inTurn, drop, back, sweepLater } = keptThings({ dir: rolesDir, id: ID, file: FILE, what: 'role', named: async (dir) => (await readKeptRole(dir))?.pictures.flatMap((p) => [p.file, ...(p.cut ? [p.cut] : [])]) ?? null });
/** @param {unknown} v @param {number} [max] */
const clean = (v, max = NAME_MAX) => cleanText(v, max);
const write = (/** @type {string} */ dir, /** @type {Kept} */ kept) => writeAtomic(join(dir, 'character.json'), `${JSON.stringify(kept, null, 1)}\n`);
/** @param {string} id @param {Kept} kept @returns {Role} */
const shown = (id, kept) => ({ ...kept, id, pictures: kept.pictures.map((p) => ({ ...p, url: `/api/library/roles/${id}/files/${p.file}`, ...(p.cut ? { cutUrl: `/api/library/roles/${id}/files/${p.cut}` } : {}) })) });

/** @param {string} id @returns {Promise<Role | null>} */
export async function readRole(id) {
  const kept = ID.test(id) ? await readKeptRole(join(rolesDir(), id)) : null;
  return kept && shown(id, kept);
}
/** Every one kept, the latest first. @returns {Promise<Role[]>} */
export const listRoles = async () => (await keptRoles()).map(({ id, ...kept }) => shown(id, kept));
async function theRole(/** @type {string} */ id) {
  const dir = join(rolesDir(), id);
  const kept = ID.test(id) ? await readKeptRole(dir) : null;
  if (!kept) throw new HttpError(404, 'no such role');
  return { dir, kept };
}

/* ── its pictures ── */

/** @param {unknown} v */
const pathsOf = (v) => (Array.isArray(v) ? v : []).filter((path) => typeof path === 'string').slice(0, AT_ONCE);

/** Pictures sent whole (`data:` addresses; the app's own examples, which lie in its page), written where they are brought from. @param {unknown} images */
export async function sentWhole(images) {
  const each = (Array.isArray(images) ? images : []).slice(0, AT_ONCE).flatMap((image) => { const [, ext, data] = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(image)) ?? []; return ext && data ? [{ ext, data }] : []; });
  if (!each.length) return null;
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openfilm-role-')));
  return { dir, paths: await Promise.all(each.map(async ({ ext, data }, i) => { const path = join(dir, `${i}.${ext}`); await writeFile(path, Buffer.from(data, 'base64')); return path; })) };
}

/** Pictures of the Community's library, fetched when they are not here yet; '' where one cannot be. @param {readonly unknown[]} items */
const itemsHere = async (items) => {
  const here = await Promise.all(items.slice(0, PICTURES_MAX).map((item) => fetchLibrary(item).catch(() => null)));
  if (!here.some(Boolean)) throw new HttpError(502, 'its pictures cannot be fetched now', { code: 'offline' });
  return here.map((path) => path ?? '');
};

/** What a picture of it is, looked at once it is there: how wide it is by its height, and what it is of on its own. @param {string} files @param {string} file */
async function seenIn(files, file) {
  const seen = await lookAt(join(files, file)).catch(() => null);
  if (!seen) return { ratio: 0 };
  if (!seen.figure) return { ratio: seen.ratio };
  const cut = `${file.slice(0, file.lastIndexOf('.'))}-cut.png`;
  await writeFile(join(files, cut), seen.figure.png);
  return { ratio: seen.ratio, cut, ...(seen.figure.half ? { half: true } : {}) };
}
/** One of this computer's brought in, and looked at. @param {string} path @param {string} files @param {PictureRole} role @param {number} n @param {object} [says] @returns {Promise<Picture | null>} */
async function bring(path, files, role, n, says = {}) {
  const file = await bringPicture(path, files, `${role}-${n}`).catch(() => null);
  return file ? { role, file, ...pictureSays(says), ...await seenIn(files, file) } : null;
}
/** The colors it is made of: a style's of all its pictures, anything else's of what it is known by, without the ground behind it. @param {string} files @param {Kept} kept */
async function inksOf(files, kept) {
  const of = subjectOf(kept) === 'style' ? kept.pictures.slice(0, 6) : kept.pictures.slice(0, 1);
  return coloursOf(of.map((p) => join(files, p.cut ?? p.file))).catch(() => []);
}

/* those kept before a picture was looked at: one after another, once */
const looking = new Set();
/** @param {readonly (Kept & { id: string })[]} roles whether some are being looked at now */
function lookLater(roles) {
  for (const { id, pictures } of roles) {
    if (looking.has(id) || pictures.every((p) => p.ratio !== undefined)) continue;
    looking.add(id);
    void inTurn(id, async () => {
      const { dir, kept } = await theRole(id);
      const files = join(dir, 'files');
      const seen = [];
      for (const p of kept.pictures) seen.push(p.ratio === undefined ? { ...p, ...await seenIn(files, p.file) } : p);
      const next = { ...kept, pictures: seen };
      const inks = next.inks ?? await inksOf(files, next);
      await write(dir, { ...next, ...(inks.length ? { inks } : {}) });
    }).catch(() => {}).finally(() => looking.delete(id));
  }
  return roles.some(({ id }) => looking.has(id));
}

/**
 * One kept: its name, its look, and its pictures, from files of this computer or one drawn for it.
 * @param {unknown} body
 */
export async function keepRole(body) {
  const b = /** @type {{ name?: unknown, kind?: unknown, subtype?: unknown, about?: unknown, note?: unknown, facts?: unknown, looks?: unknown, inks?: unknown, of?: unknown, real?: unknown, voice?: unknown, paths?: unknown, images?: unknown, items?: unknown, views?: unknown, says?: unknown, drawn?: { id?: unknown, at?: unknown } }} */ (body ?? {});
  const name = clean(b.name);
  if (!name) throw new HttpError(400, 'a role has a name');
  if ((await listRoles()).length >= ROLES_MAX) throw new HttpError(409, `there are ${ROLES_MAX} roles: remove some first`);
  const drawn = b.drawn ? drawnFile(String(b.drawn.id), Number(b.drawn.at)) : null;
  if (b.drawn && !drawn) throw new HttpError(410, 'that picture is gone');
  const sent = drawn ? null : await sentWhole(b.images);
  const paths = drawn ? [drawn] : sent?.paths ?? (Array.isArray(b.items) ? await itemsHere(b.items) : pathsOf(b.paths));
  if (!paths.length) throw new HttpError(400, 'a role has a picture');
  const id = `${slug(name) || 'role'}-${randomBytes(3).toString('hex')}`;
  const dir = join(rolesDir(), id);
  const files = join(dir, 'files');
  await mkdir(files, { recursive: true });
  /** @type {Kept['pictures']} */
  const pictures = [];
  const [views, says] = [Array.isArray(b.views) ? b.views : [], Array.isArray(b.says) ? b.says : []];
  for (const [i, path] of paths.entries()) {
    const one = path && await bring(path, files, pictures.length ? 'other' : 'face', i + 1, says[i] ?? { view: views[i] });
    if (one) pictures.push(one);
  }
  if (sent) await rm(sent.dir, { recursive: true, force: true });
  if (!pictures.length) { await rm(dir, { recursive: true, force: true }); throw new HttpError(415, 'none of these pictures can be read'); }
  const about = clean(b.about, ABOUT_MAX);
  const voice = roleVoice(b.voice);
  const kind = roleKind(b.kind);
  const [note, facts, looks, of] = [clean(b.note, 400), roleFacts(b.facts), roleLooks(b.looks), roleOf(b.of)];
  /** @type {Kept} */
  const kept = { name, kind, ...roleSubtype(kind, b.subtype), ...(looks.length ? { looks } : {}), ...(of ? { of } : {}), ...(about ? { about } : {}), ...(note ? { note } : {}), ...(Object.keys(facts).length ? { facts } : {}), ...(b.real === true ? { real: true } : {}), ...(drawn ? { drawn: true } : {}), ...(voice ? { voice } : {}), created: Date.now(), pictures };
  const given = roleInks(b.inks);
  const inks = given.length ? given : await inksOf(files, kept);
  if (inks.length) kept.inks = inks;
  await write(dir, kept);
  return shown(id, kept);
}

/** Another name, look or voice, or its pictures in another order (one left out is gone, for good a while later). @param {string} id @param {unknown} body */
export const changeRole = (id, body) => inTurn(id, async () => {
  const { dir, kept } = await theRole(id);
  const b = /** @type {Record<string, unknown>} */ (body ?? {});
  const next = { ...kept };
  if (b.name !== undefined) { next.name = clean(b.name); if (!next.name) throw new HttpError(400, 'a role has a name'); }
  if (b.kind !== undefined) next.kind = roleKind(b.kind);
  if (b.subtype !== undefined || next.kind !== kept.kind) {
    delete next.subtype;
    Object.assign(next, roleSubtype(next.kind, b.subtype));
  }
  if (b.about !== undefined) { const about = clean(b.about, ABOUT_MAX); if (about) next.about = about; else delete next.about; }
  if (b.real !== undefined) { if (b.real === true) next.real = true; else delete next.real; }
  if (b.voice !== undefined) { const voice = roleVoice(b.voice); if (voice) next.voice = voice; else delete next.voice; }
  if (b.note !== undefined) { const note = clean(b.note, 400); if (note) next.note = note; else delete next.note; }
  if (b.looks !== undefined) { const looks = roleLooks(b.looks); if (looks.length) next.looks = looks; else delete next.looks; }
  if (b.inks !== undefined) { const inks = roleInks(b.inks); if (inks.length) next.inks = inks; else delete next.inks; }
  if (b.facts !== undefined) { const facts = roleFacts({ ...kept.facts, .../** @type {object} */ (b.facts ?? {}) }); if (Object.keys(facts).length) next.facts = facts; else delete next.facts; }
  /** @type {Map<string, any>} */
  const said = new Map((Array.isArray(b.pictures) ? b.pictures : []).map((/** @type {any} */ p) => [String(p?.file), p]));
  if (b.files !== undefined || b.pictures !== undefined) {
    const order = (Array.isArray(b.files) ? b.files : [...said.keys()]).filter((file) => typeof file === 'string' && FILE.test(file)).slice(0, PICTURES_MAX);
    const known = new Map(kept.pictures.map((p) => [p.file, p]));
    /* one taken out a moment ago can be put back: its file is there still */
    const there = new Set(await readdir(join(dir, 'files')).catch(() => []));
    next.pictures = [...new Set(order)].filter((file) => there.has(file)).map((file) => {
      const had = /** @type {Picture} */ (known.get(file) ?? { role: PICTURE_ROLES.find((role) => file.startsWith(`${role}-`)) ?? 'other', file });
      const says = said.get(file);
      if (!says) return had;
      /* what it shows, whose look it is of and its name are the person's; what was seen in it stays, or comes back with it */
      const { view, look, name, plain, cut, half, ratio } = pictureSays(says);
      const seen = known.has(file) ? { cut: had.cut, half: had.half, ratio: had.ratio } : { cut: cut && there.has(cut) ? cut : undefined, half, ratio };
      return /** @type {Picture} */ (JSON.parse(JSON.stringify({ role: had.role, file, view, look, name, plain, ...seen })));
    });
    if (!next.pictures.length) throw new HttpError(400, 'a role has a picture');
  }
  await write(dir, next);
  sweepLater(id);
  return shown(id, next);
});

/** More pictures of one. @param {string} id @param {readonly string[]} paths @param {PictureRole} [role] @param {object} [says] what they show, the look they are of */
export const addPictures = (id, paths, role = 'other', says = {}) => inTurn(id, async () => {
  const { dir, kept } = await theRole(id);
  const files = join(dir, 'files');
  let n = await nextNumber(files);
  const came = [];
  for (const path of paths.slice(0, Math.max(0, PICTURES_MAX - kept.pictures.length))) {
    const one = await bring(path, files, role, n, says);
    if (one) { came.push(one); n += 1; }
  }
  if (!came.length) throw new HttpError(kept.pictures.length >= PICTURES_MAX ? 409 : 415, kept.pictures.length >= PICTURES_MAX ? `a role has at most ${PICTURES_MAX} pictures` : 'none of these pictures can be read');
  const next = { ...kept, pictures: [...kept.pictures, ...came] };
  if (subjectOf(next) === 'style' || !next.inks) { const inks = await inksOf(files, next); if (inks.length) next.inks = inks; }
  await write(dir, next);
  return shown(id, next);
});

/**
 * What one of its pictures is of taken out of what is behind it, by what takes backgrounds out (this computer's, or the
 * service chosen). @param {string} id @param {string} file @param {{ run?: typeof runGet }} [how]
 */
export async function cutPicture(id, file, { run = runGet } = {}) {
  const { dir, kept } = await theRole(id);
  if (!kept.pictures.some((p) => p.file === file)) throw new HttpError(404, 'no such picture');
  if (run === runGet && (await quoteGet('cutout', { src: 'a.png' }).catch(() => null))?.pays == null) throw new HttpError(409, 'nothing that takes backgrounds out is there', { code: 'no-service' });
  const at = await realpath(await mkdtemp(join(tmpdir(), 'openfilm-role-')));
  try {
    const src = `assets/image/from${extname(file)}`;
    await mkdir(join(at, 'assets', 'image'), { recursive: true });
    await copyFile(join(dir, 'files', file), join(at, src));
    await run(at, 'cutout', { src, out: 'alone' }, {});
    const made = (await readdir(join(at, 'assets', 'image'))).find((name) => name.startsWith('alone'));
    const seen = made ? await lookAt(join(at, 'assets', 'image', made)).catch(() => null) : null;
    if (!seen?.figure) throw new HttpError(422, 'nothing stands out in it', { code: 'nothing' });
    const { figure } = seen;
    /* another file for another cut: a page keeps the one it has for ever */
    const base = file.slice(0, file.lastIndexOf('.'));
    const there = new Set(await readdir(join(dir, 'files')));
    let cut = `${base}-cut.png`;
    for (let n = 2; there.has(cut); n += 1) cut = `${base}-cut-${n}.png`;
    await writeFile(join(dir, 'files', cut), figure.png);
    return await inTurn(id, async () => {
      const { kept: now } = await theRole(id);
      const next = { ...now, pictures: now.pictures.map((p) => {
        if (p.file !== file) return p;
        const { plain: _plain, half: _half, ...rest } = p;
        return { ...rest, cut, ...(figure.half ? { half: true } : {}) };
      }) };
      await write(dir, next);
      return shown(id, next);
    });
  } catch (e) {
    if (e instanceof GetError) throw new HttpError(502, e.message, { code: e.reason === 'balance' ? 'balance' : 'failed' });
    throw e;
  } finally { await rm(at, { recursive: true, force: true }).catch(() => {}); }
}

/** One put aside, with a way back. @param {string} id */
export const dropRole = drop;
/** @param {string} id */
export async function bringBack(id) {
  await back(id);
  return /** @type {Role} */ (await readRole(id));
}

/* ── in a film ── */

/** Where a role's pictures are in a project: assets/characters/<its name>/, as the canvas puts them. */
const folderFor = (/** @type {string} */ name) => `assets/characters/${slug(name) || cleanName(name) || 'role'}`;

/**
 * Its pictures in the project at `root`: those there already are the ones, the rest are put beside them. `fresh`: put
 * there now, what a way back takes out.
 * @param {string} root @param {string} id
 */
export async function roleInto(root, id) {
  const { dir, kept } = await theRole(id);
  const into = folderFor(kept.name);
  await mkdir(join(root, into), { recursive: true });
  const there = await readdir(join(root, into)).catch(() => /** @type {string[]} */ ([]));
  const taken = new Set(there.map((file) => file.toLowerCase()));
  const word = slug(kept.name) || cleanName(kept.name) || 'role';
  /* each called after what it shows and the look it is of, so that whoever reads the folder knows which is which */
  const looks = looksOf(kept);
  const says = new Map(looks.flatMap((look, i) => look.pictures.map((p) => [p.file, { shows: p.name || (p.view ? p.shows : ''), look: looks.length > 1 ? look.name : '', called: [i ? slug(look.name) || cleanName(look.name) : '', p.view ?? p.role].filter(Boolean).join('-') }])));
  /** @type {{ role: PictureRole, path: string, shows: string, look: string }[]} */
  const pictures = [];
  const fresh = [];
  for (const p of kept.pictures) {
    const { shows, look, called } = says.get(p.file) ?? { shows: '', look: '', called: p.role };
    const from = join(dir, 'files', p.file);
    let had = '';
    for (const file of there) if (await sameFile(from, join(root, into, file))) { had = file; break; }
    if (had) { pictures.push({ role: p.role, path: `${into}/${had}`, shows, look }); continue; }
    const ext = extname(p.file);
    let file = `${word}-${called}${ext}`;
    for (let n = 2; taken.has(file.toLowerCase()); n++) file = `${word}-${called}-${n}${ext}`;
    taken.add(file.toLowerCase());
    await copyFile(from, join(root, into, file), constants.COPYFILE_FICLONE);
    pictures.push({ role: p.role, path: `${into}/${file}`, shows, look });
    fresh.push(`${into}/${file}`);
  }
  return { role: shown(id, kept), pictures, fresh };
}

/**
 * The films with a picture of it: those with a file as large as one of its, in the place a role's are put. The place is
 * looked in, and not every file of every project read; a picture of a phone or a service is as large as no other. `old`:
 * the one it is known by now is not there, only pictures from before.
 * @param {string} id
 */
export async function filmsOf(id) {
  const { dir, kept } = await theRole(id);
  const all = await Promise.all((await readdir(join(dir, 'files')).catch(() => [])).filter((file) => !file.endsWith('-cut.png')).map(async (file) => /** @type {const} */ ([file, (await stat(join(dir, 'files', file)).catch(() => null))?.size ?? 0])));
  const sizes = new Set(all.map(([, size]) => size).filter(Boolean));
  const main = all.find(([file]) => file === kept.pictures[0]?.file)?.[1] ?? 0;
  const films = await Promise.all((await listProjects()).filter((project) => !project.missing).map(async (project) => {
    const at = join(project.path, 'assets', 'characters');
    for (const folder of await readdir(at, { withFileTypes: true }).catch(() => [])) {
      if (!folder.isDirectory()) continue;
      const there = await Promise.all((await readdir(join(at, folder.name)).catch(() => [])).map(async (file) => (await stat(join(at, folder.name, file)).catch(() => null))?.size ?? -1));
      if (there.some((size) => sizes.has(size))) return { id: project.id, name: project.name || basename(project.path), ...(main && !there.includes(main) ? { old: true } : {}) };
    }
    return null;
  }));
  return films.filter((film) => film !== null);
}

/* ── drawn ── */

/** Behind someone or something kept: one even colour, so that it can stand on the page by itself (figure.mjs). */
const ALONE = 'on a plain, flat, pure white background with nothing else on it, no shadow on it, no gradient, even light, sharp. No text, no watermark';
const STYLE = 'If the words name a style (anime, clay, watercolour), it is drawn in that style; if not, it is a photograph.';
/**
 * What each picture is asked to show; the person's own words say who or what it is. `takes`: four to choose one from;
 * `same`, what stays the same in every other picture of it, and `views`, what each of those shows.
 * @type {Readonly<Record<import('../../src/role-parts.mjs').Subject, { ratio: string, words: (look: string) => string, takes: readonly string[], same: string, end: string, views: Readonly<Record<string, readonly [ratio: string, words: string, end?: string]>> }>>}
 */
const DRAW = (() => {
  const character = 'the same character as in the reference pictures: the same face, hair, body, clothes, colours and way of being drawn';
  const thing = 'the same object as in the reference pictures: the same shape, proportions, colour, material, marks and lettering';
  const place = 'the same place as in the reference pictures: the same layout, materials, furnishing and way of being drawn, nobody in it';
  const PERSON = /** @type {const} */ ({
    front: ['2:3', 'Seen straight from the front, standing relaxed, the full body from head to shoes, the arms at the sides'],
    three: ['2:3', 'Turned three quarters to the left, standing relaxed, the full body from head to shoes'],
    side: ['2:3', 'In profile, looking to the left, standing relaxed, the full body from head to shoes'],
    back: ['2:3', 'Seen straight from behind, standing relaxed, the full body from head to shoes'],
    expression: ['1:1', 'Head and shoulders, facing the camera, with this expression'],
    pose: ['2:3', 'The full body from head to shoes, doing this'],
    shot: ['3:4', 'Half body, the whole face clear to see, a relaxed natural expression'],
  });
  const OBJECT = /** @type {const} */ ({
    front: ['1:1', 'Seen straight from the front, the whole of it'],
    side: ['1:1', 'Seen from its side, the whole of it'],
    back: ['1:1', 'Seen from behind, the whole of it'],
    top: ['1:1', 'Seen straight from above, the whole of it'],
    detail: ['1:1', 'A close-up of its most telling detail and its material'],
    held: ['1:1', 'Held in one hand, so that its size is seen'],
    pack: ['1:1', 'Beside its packaging'],
    used: ['4:3', 'Standing in the place it is made for, a real scene in good light round it, nobody in it', 'no text, no watermark'],
    model: ['4:3', 'Worn or used by a person in the place it is made for, the object clear to see', 'no text, no watermark'],
  });
  const object = {
    ratio: '1:1',
    words: (/** @type {string} */ look) => `One object, to be recognised again in other pictures: ${look}\n\nThe whole of it in the picture, not cropped, its shape, colour and material clear to see, ${ALONE} but what is on it. ${STYLE}`,
    takes: ['From the front, turned a little to one side.', 'Straight from the front.', 'A little from above.', 'From the other side, a little closer.'],
    same: thing, end: ALONE, views: OBJECT,
  };
  return {
    person: {
      ratio: '2:3',
      words: (look) => `One character, to be recognised again in other pictures: ${look}\n\nThe full body from head to shoes, not cropped, the whole face clear to see, ${ALONE}. One figure only. ${STYLE}`,
      takes: ['Facing the camera, standing relaxed.', 'Facing the camera, a slight smile; a different face from the first idea that comes to mind.', 'Facing the camera, a hand in a pocket or on the hip; another build that fits the words.', 'Facing the camera, the arms at the sides; another face again that fits the words.'],
      same: character, end: `${ALONE}. One figure only`, views: PERSON,
    },
    avatar: {
      ratio: '3:4',
      words: (look) => `One presenter who speaks to the viewer, to be recognised again in other pictures: ${look}\n\nFrom the chest up, the whole head in the picture with some room over it, looking into the camera, the mouth closed, a friendly natural face, in a real softly lit room out of focus behind. One person only, no text, no watermark. ${STYLE}`,
      takes: ['Straight to the camera.', 'A slight smile; a different face from the first idea that comes to mind.', 'Soft daylight from a window at one side.', 'Another room and another face that fit the words.'],
      same: character, end: 'one person only, no text', views: {
        ...PERSON, shot: ['3:4', 'From the chest up, looking into the camera, the mouth closed'], half: ['3:4', 'From the waist up, the hands in sight, looking into the camera, the mouth closed'],
        full: ['3:4', 'The full body from head to shoes, standing, looking into the camera, the mouth closed'], backdrop: ['16:9', 'Further away, at one side of the picture, with more of the room behind'],
      },
    },
    object, product: object, other: object,
    place: {
      ratio: '16:9',
      words: (look) => `One place, to be recognised again in other pictures: ${look}\n\nNobody in it, a wide view at eye level, its layout, materials and light clear to see, sharp. No text, no watermark. ${STYLE}`,
      takes: ['As one sees it on arriving.', 'From one of its corners, late in the afternoon.', 'A little closer, in the morning.', 'From further away, with what is around it.'],
      same: place, end: 'no text',
      views: {
        wide: ['16:9', 'A wide view of all of it at eye level'], mid: ['16:9', 'A closer view of the part of it where people would sit, stand or meet'],
        detail: ['16:9', 'A close view of one telling corner or thing in it'], above: ['16:9', 'Seen from high above, looking down on all of it'], reverse: ['16:9', 'Seen from the opposite side'],
      },
    },
    style: {
      ratio: '16:9',
      words: (look) => `A picture that shows one style, to be used again for other pictures: ${look}\n\nNo text, no watermark.`,
      takes: ['A street with a few people.', 'A room by a window.', 'A person seen close.', 'A wide landscape.'],
      same: 'the same style as the reference pictures', end: 'no text', views: { light: ['16:9', 'A scene that shows its light'], color: ['16:9', 'A scene that shows its colours'], line: ['16:9', 'A scene that shows its lines'], texture: ['16:9', 'A close view that shows its texture'], comp: ['16:9', 'A scene that shows how it places things in the picture'], mood: ['16:9', 'A scene that shows its mood'] },
    },
  };
})();

/** @typedef {{ dir: string, pictures: ({ file: string } | { failed: 'balance' | 'failed', why: string } | null)[], at: number, stop: AbortController }} Drawing */
/** @type {Map<string, Drawing>} */
const drawings = new Map();
/** How long what was drawn waits to be chosen. */
const WAIT_MS = 2 * 3600_000;

/** @param {string} id @param {number} at */
function drawnFile(id, at) {
  const one = drawings.get(id)?.pictures[at];
  return one && 'file' in one ? one.file : null;
}
/** What was drawn long ago and never chosen is let go of. */
async function letGoOfOld() {
  for (const [id, one] of drawings) if (Date.now() - one.at > WAIT_MS) { one.stop.abort(); drawings.delete(id); await rm(one.dir, { recursive: true, force: true }).catch(() => {}); }
}

/** Whether a service that draws is there to be asked: the one the person chose, connected. */
const canDraw = async () => (await quoteGet('image', { prompt: 'a cup', ratio: '1:1' }).catch(() => null))?.pays != null;

/**
 * Pictures asked of the service, each on its own so the first is seen as soon as it is there.
 * @param {readonly { words: string, ratio: string }[]} asked @param {{ refs?: readonly string[], got?: (file: string, at: number) => Promise<unknown>, run?: typeof runGet }} [how]
 */
export async function draw(asked, { refs = [], got, run = runGet } = {}) {
  if (run === runGet && !(await canDraw())) throw new HttpError(409, 'no service that draws is connected', { code: 'no-service' });
  await letGoOfOld();
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openfilm-role-')));
  await mkdir(join(dir, 'assets', 'image'), { recursive: true });
  /** @type {string[]} */
  const ref = [];
  for (const [i, from] of refs.entries()) { const name = `assets/image/ref-${i + 1}${extname(from)}`; await copyFile(from, join(dir, name)); ref.push(name); }
  const id = randomBytes(9).toString('hex');
  /** @type {Drawing} */
  const one = { dir, pictures: asked.map(() => null), at: Date.now(), stop: new AbortController() };
  drawings.set(id, one);
  asked.forEach(async ({ words, ratio }, at) => {
    try {
      const out = `look-${at + 1}`;
      await run(dir, 'image', { out, prompt: words, ratio, quality: 'medium', ...(ref.length ? { ref } : {}) }, { signal: one.stop.signal });
      const file = (await readdir(join(dir, 'assets', 'image'))).find((name) => name.startsWith(`${out}.`) || name.startsWith(`${out}-`));
      if (!file) throw new Error('nothing landed');
      const path = join(dir, 'assets', 'image', file);
      await got?.(path, at);
      one.pictures[at] = { file: path };
    } catch (e) {
      one.pictures[at] = { failed: e instanceof GetError && e.reason === 'balance' ? 'balance' : 'failed', why: clean(e instanceof Error ? e.message : '', 240) };
    }
  });
  return id;
}

/** Four to choose from, of what the words say. @param {unknown} body @param {{ run?: typeof runGet }} [how] */
export async function drawRole(body, how = {}) {
  const b = /** @type {{ kind?: unknown, subtype?: unknown, look?: unknown, name?: unknown }} */ (body ?? {});
  const look = clean(b.look, ABOUT_MAX);
  if (!look) throw new HttpError(400, 'say how it looks');
  const kind = roleKind(b.kind);
  const { ratio, words, takes } = DRAW[subjectOf({ kind, ...roleSubtype(kind, b.subtype) })];
  return draw(takes.map((take) => ({ ratio, words: `${words(look)}\n\n${take}` })), how);
}

/**
 * More views of one kept, each added to it as it comes, with its own pictures to go by: those its look lacks, or those
 * asked for. `look`: the look they are of; `words`: what that look, that face or that pose is like; `name`: what they
 * are called.
 * @param {string} id @param {{ run?: typeof runGet, views?: readonly string[], look?: string, words?: string, name?: string }} [how]
 */
export async function drawMore(id, { run, views, look, words = '', name = '' } = {}) {
  const { dir, kept } = await theRole(id);
  if (kept.pictures.length >= PICTURES_MAX) throw new HttpError(409, `a role has at most ${PICTURES_MAX} pictures`);
  const subject = subjectOf(kept);
  const { same, end, views: known } = DRAW[subject];
  const looks = looksOf(kept);
  const at = looks.find((one) => one.id === look) ?? looks[0];
  const wanted = (views?.length ? views.filter((view) => known[view]) : lacks(subject, at.pictures)).slice(0, Math.min(4, PICTURES_MAX - kept.pictures.length));
  if (!wanted.length) throw new HttpError(400, 'nothing is missing');
  /* a look is drawn from its own pictures; while it has none, from those it is known by, with what is another in words */
  const own = at.pictures.length ? at.pictures : looks[0].pictures;
  const refs = own.slice(0, 3).map((p) => join(dir, 'files', p.file));
  const said = clean(words, 600);
  const another = !at.pictures.length && (said || at.name) ? ` Only this is another now: ${[at.name, said].filter(Boolean).join(', ')}.` : '';
  const asked = wanted.map((view) => {
    const [ratio, shows, ends = end] = known[view];
    const like = view === 'expression' || view === 'pose' ? `: ${[clean(name), said].filter(Boolean).join(', ') || 'natural'}` : '';
    return { ratio, words: `${shows}${like}, ${same}, ${ends}.${another}${kept.about ? `\n\nIn the words of who made it: ${kept.about}` : ''}` };
  });
  return draw(asked, { ...(run ? { run } : {}), refs, got: (file, i) => addPictures(id, [file], 'other', { view: wanted[i], look: at.id, name }) });
}

/** What of a style is said in words, as it is asked for. */
const STYLE_FACTS = /** @type {const} */ ([['light', 'Its light'], ['texture', 'Its texture'], ['line', 'Its lines'], ['comp', 'How it places things'], ['avoid', 'What it never has']]);
/**
 * One picture of what the words say: drawn in the style kept, whose pictures say how, each what is taken from it; or with
 * whoever or whatever is kept in it, as its own pictures show it. `look`: the look it is in.
 * @param {string} id @param {string} words @param {{ run?: typeof runGet, look?: string | undefined }} [how]
 */
export async function tryIt(id, words, { look, ...how } = {}) {
  const { dir, kept } = await theRole(id);
  const said = clean(words, 600);
  if (!said) throw new HttpError(400, 'say what it shows');
  const subject = subjectOf(kept);
  const about = kept.about ? ` In the words of who made it: ${kept.about}` : '';
  if (subject !== 'style') {
    const looks = looksOf(kept);
    const at = looks.find((one) => one.id === look && one.pictures.length) ?? looks[0];
    return draw([{ ratio: '16:9', words: `A new picture. It shows: ${said}\n\n${kept.name} in it is ${DRAW[subject].same}${at.name ? ` (${at.name})` : ''}.${about} No text, no watermark.` }], { ...how, refs: at.pictures.slice(0, 4).map((p) => join(dir, 'files', p.file)) });
  }
  const of = kept.pictures.slice(0, 6);
  const takes = of.flatMap((p, i) => { const view = viewOf('style', p, i); return view && view !== 'mood' ? [`from picture ${i + 1} its ${view === 'comp' ? 'composition' : view}`] : []; });
  const facts = STYLE_FACTS.flatMap(([key, name]) => { const fact = kept.facts?.[key]; return fact ? [` ${name}: ${fact}.`] : []; }).join('');
  return draw([{ ratio: '16:9', words: `A new picture. It shows: ${said}\n\nIt is in the style of the reference pictures: their light, colours, lines and texture${takes.length ? ` (${takes.join(', ')})` : ''}, and nothing of what they show.${kept.about ? ` The style in words: ${kept.about}` : ''}${facts} No text, no watermark.` }], { ...how, refs: of.map((p) => join(dir, 'files', p.file)) });
}

/* ── shared with the Community ── */

/** Where copies of what is being shared wait, in the library, which is where a share is read from; let go of a week later. */
export const SHARING = '.sharing';
const SHARING_MS = 7 * 86400_000;
/**
 * Its pictures put where a share is read from, in their order. Nobody's face and nobody's voice but one that was made up
 * goes out: neither a real person's, whoever agreed to a film, nor one's own.
 * @param {string} id @param {string} library the library's folder
 */
export async function shareRole(id, library) {
  const { dir, kept } = await theRole(id);
  if (kept.real) throw new HttpError(403, 'its pictures are of a real person', { code: 'real' });
  if (kept.voice?.key.startsWith('my:')) throw new HttpError(403, 'it speaks with a voice of one\'s own', { code: 'own-voice' });
  const at = await sharingFolder(library, id);
  const pictures = [];
  for (const [i, { file }] of kept.pictures.entries()) {
    const from = join(dir, 'files', file);
    /* one too large to be taken goes a little smaller */
    const small = ((await stat(from).catch(() => null))?.size ?? 0) > SHARED_MAX ? await frame(rolesDir(), `${id}/files/${file}`, 0, 2560).catch(() => null) : null;
    const name = `${String(i + 1).padStart(2, '0')}${small ? '.jpg' : extname(file)}`;
    if (small) await writeFile(join(at, name), small); else await copyFile(from, join(at, name), constants.COPYFILE_FICLONE);
    pictures.push({ file, path: `${LIBRARY}/${SHARING}/${id}/${name}` });
  }
  return pictures;
}
/** That folder, empty but for what each file in it went out as before (community-share.mjs keeps that there). @param {string} library @param {string} id */
export async function sharingFolder(library, id) {
  const all = join(library, SHARING);
  const at = join(all, id);
  await mkdir(at, { recursive: true });
  for (const one of await readdir(all)) if (one !== id && Date.now() - ((await stat(join(all, one)).catch(() => null))?.mtimeMs ?? 0) > SHARING_MS) await rm(join(all, one), { recursive: true, force: true });
  for (const file of await readdir(at)) if (!file.startsWith('.')) await rm(join(at, file), { force: true });
  return at;
}

/**
 * A line of one's own said by the voice it has, to hear how it sounds: at the service it is reached through, in a folder
 * of its own like what is drawn. Answers where it is heard.
 * @param {string} id @param {{ words?: unknown, via?: unknown, model?: unknown }} what @param {{ run?: typeof runGet }} [how]
 */
export async function sayWith(id, { words, via, model }, { run = runGet } = {}) {
  const { kept } = await theRole(id);
  const text = clean(words, 300);
  const [, , voice] = /^voice:([^/]+)\/(.+)$/.exec(kept.voice?.key ?? '') ?? [];
  if (!text) throw new HttpError(400, 'say what it says');
  if (!voice) throw new HttpError(409, 'it has no voice that can be made to speak', { code: 'no-service' });
  await letGoOfOld();
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'openfilm-role-')));
  const name = randomBytes(9).toString('hex');
  try {
    await run(dir, 'tts', { text, voice, out: 'said' }, { ...(typeof via === 'string' ? { via } : {}), ...(typeof model === 'string' ? { model } : {}) });
    const made = (await readdir(join(dir, 'assets', 'audio', 'vo'))).find((file) => SOUND_TYPES[extname(file)]);
    if (!made) throw new Error('nothing landed');
    drawings.set(name, { dir, pictures: [{ file: join(dir, 'assets', 'audio', 'vo', made) }], at: Date.now(), stop: new AbortController() });
    return `/api/library/roles/draw/${name}/0`;
  } catch (e) {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
    throw new HttpError(502, e instanceof Error ? e.message : '', { code: e instanceof GetError && e.reason === 'balance' ? 'balance' : 'failed' });
  }
}
const SOUND_TYPES = /** @type {Readonly<Record<string, string>>} */ ({ '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg' });

/* ── the routes ── */

/**
 * `/api/library/roles…` (the list at the top). `made`: told of a project a role was put in.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts @param {URL} url @param {{ made?: (root: string) => void }} [on]
 */
export async function rolesRoute(req, res, parts, url, { made } = {}) {
  const [id, what, file, more] = parts;
  const none = () => new HttpError(404, 'no such API');
  if (id === undefined) {
    if (req.method === 'GET') { const kept = await keptRoles(); return json(res, 200, { roles: kept.map(({ id: one, ...role }) => shown(one, role)), ...(lookLater(kept) ? { looking: true } : {}) }); }
    if (req.method === 'POST') return json(res, 200, { role: await keepRole(await readJson(req)) });
    throw none();
  }
  if (id === 'draw') {
    if (what === undefined && req.method === 'POST') return json(res, 200, { id: await drawRole(await readJson(req)) });
    const one = what === undefined || more !== undefined ? undefined : drawings.get(what);
    if (!one || req.method !== 'GET') throw none();
    if (file !== undefined) {
      const path = drawnFile(what, Number(file));
      if (!path) throw none();
      return picture(res, await readFile(path), extname(path));
    }
    return json(res, 200, { pictures: one.pictures.map((p, at) => (p && 'file' in p ? { url: `/api/library/roles/draw/${what}/${at}` } : p)), left: one.pictures.filter((p) => !p).length });
  }
  if (!ID.test(id) || more !== undefined) throw none();
  if (what === 'files' && file !== undefined && req.method === 'GET') {
    if (!FILE.test(file)) throw none();
    const w = Number(url.searchParams.get('w'));
    /* a photo is large: a page shows it at the size it is seen at. A drawing or a cut-out is as it is, clear where it is clear */
    const small = w > 0 && /\.jpe?g$/.test(file) ? await frame(rolesDir(), `${id}/files/${file}`, 0, w).catch(() => null) : null;
    const bytes = small ?? await readFile(join(rolesDir(), id, 'files', file)).catch(() => null);
    if (!bytes) throw none();
    return picture(res, bytes, small ? '.jpg' : extname(file));
  }
  if (file !== undefined) throw none();
  if (what === undefined) {
    if (req.method === 'PATCH') return json(res, 200, { role: await changeRole(id, await readJson(req)) });
    if (req.method === 'DELETE') { await dropRole(id); return json(res, 200, {}); }
    throw none();
  }
  if (what === 'films' && req.method === 'GET') return json(res, 200, { films: await filmsOf(id) });
  if (req.method !== 'POST') throw none();
  switch (what) {
    case 'pictures': {
      const b = /** @type {any} */ (await readJson(req) ?? {});
      const drawn = b.drawn ? drawnFile(String(b.drawn.id), Number(b.drawn.at)) : null;
      if (b.drawn && !drawn) throw new HttpError(410, 'that picture is gone');
      return json(res, 200, { role: await addPictures(id, drawn ? [drawn] : pathsOf(b.paths), 'other', b) });
    }
    case 'cut': return json(res, 200, { role: await cutPicture(id, String((/** @type {any} */ (await readJson(req) ?? {})).file ?? '')) });
    case 'try': {
      const b = /** @type {any} */ (await readJson(req) ?? {});
      return json(res, 200, { id: await tryIt(id, String(b.words ?? ''), typeof b.look === 'string' ? { look: b.look } : {}) });
    }
    case 'share': return json(res, 200, { pictures: await shareRole(id, await libraryRoot()) });
    case 'say': return json(res, 200, { url: await sayWith(id, /** @type {any} */ (await readJson(req) ?? {})) });
    case 'back': return json(res, 200, { role: await bringBack(id) });
    case 'draw': {
      const b = /** @type {any} */ (await readJson(req) ?? {});
      return json(res, 200, { id: await drawMore(id, { ...(Array.isArray(b.views) ? { views: b.views.map(String) } : {}), ...(typeof b.look === 'string' ? { look: b.look } : {}), words: String(b.words ?? ''), name: String(b.name ?? '') }) });
    }
    case 'into': {
      const project = await projectById(String((/** @type {{ project?: unknown }} */ (await readJson(req) ?? {})).project ?? ''));
      if (!project) throw new HttpError(404, 'no such project');
      const { pictures, fresh } = await roleInto(project.path, id);
      if (fresh.length) made?.(project.path);
      return json(res, 200, { paths: pictures.map((p) => p.path), fresh });
    }
    default: throw none();
  }
}
/** @param {import('./http.mjs').Res} res @param {Buffer | Uint8Array} bytes @param {string} ext */
function picture(res, bytes, ext) {
  res.writeHead(200, { 'content-type': PICTURE_TYPES[ext.toLowerCase()] ?? SOUND_TYPES[ext.toLowerCase()] ?? 'application/octet-stream', 'content-length': bytes.length, 'cache-control': 'private, max-age=31536000, immutable' });
  res.end(bytes);
  return undefined;
}
