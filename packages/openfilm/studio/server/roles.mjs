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
 *   PATCH  /api/library/roles/:id { name?, kind?, about?, voice?, real?, files? } → { role }: `files`, its pictures in this
 *          order; one left out is gone
 *   POST   /api/library/roles/:id/pictures { paths } → { role }: more of them
 *   DELETE /api/library/roles/:id                   → {}: put aside; it goes to the system's trash later
 *   POST   /api/library/roles/:id/back              → { role }: as it was
 *   GET    /api/library/roles/:id/films             → { films: [{ id, name }] }: those with a picture of it
 *   POST   /api/library/roles/:id/into { project }  → { paths, fresh }: its pictures in that project; `fresh`, those put there now
 *   POST   /api/library/roles/draw { kind, look, name? }  → { id }: four being drawn
 *   POST   /api/library/roles/:id/draw              → { id }: three more views of it being drawn, each added as it comes
 *          (409, `no-service`: none is connected that draws)
 *   GET    /api/library/roles/draw/:id              → { pictures: [{ url } | { failed, why } | null], left }
 *   GET    /api/library/roles/draw/:id/:at          → that picture
 */
import { randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { keptRoles, PICTURE_ROLES, readKeptRole, ROLE_FILE, ROLE_ID, roleKind, rolesFolder, roleVoice } from '../../src/roles.mjs';
import { writeAtomic } from './atomic.mjs';
import { frame } from './derived.mjs';
import { cleanName } from './files.mjs';
import { GetError, quoteGet, runGet } from './get.mjs';
import { HttpError, json, readJson } from './http.mjs';
import { bringPicture, cleanText, keptThings, nextNumber, PICTURE_TYPES, sameFile, slug } from './kept-things.mjs';
import { listProjects, projectById } from './projects.mjs';

/**
 * @typedef {import('../../src/roles.mjs').RoleKind} RoleKind @typedef {import('../../src/roles.mjs').PictureRole} PictureRole
 * @typedef {import('../../src/roles.mjs').KeptRole} Kept
 * @typedef {Omit<Kept, 'pictures'> & { id: string, pictures: { role: PictureRole, file: string, url: string }[] }} Role
 */

const NAME_MAX = 60;
const ABOUT_MAX = 2000;
const PICTURES_MAX = 12;
const ROLES_MAX = 500;
const ID = ROLE_ID;
const FILE = ROLE_FILE;

export const rolesDir = () => rolesFolder();
const { inTurn, drop, back, sweepLater } = keptThings({ dir: rolesDir, id: ID, file: FILE, what: 'role', named: async (dir) => (await readKeptRole(dir))?.pictures.map((p) => p.file) ?? null });
/** @param {unknown} v @param {number} [max] */
const clean = (v, max = NAME_MAX) => cleanText(v, max);
const write = (/** @type {string} */ dir, /** @type {Kept} */ kept) => writeAtomic(join(dir, 'character.json'), `${JSON.stringify(kept, null, 1)}\n`);
/** @param {string} id @param {Kept} kept @returns {Role} */
const shown = (id, kept) => ({ ...kept, id, pictures: kept.pictures.map((p) => ({ ...p, url: `/api/library/roles/${id}/files/${p.file}` })) });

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
const pathsOf = (v) => (Array.isArray(v) ? v : []).filter((path) => typeof path === 'string').slice(0, PICTURES_MAX);

/**
 * One kept: its name, its look, and its pictures, from files of this computer or one drawn for it.
 * @param {unknown} body
 */
export async function keepRole(body) {
  const b = /** @type {{ name?: unknown, kind?: unknown, about?: unknown, real?: unknown, voice?: unknown, paths?: unknown, drawn?: { id?: unknown, at?: unknown } }} */ (body ?? {});
  const name = clean(b.name);
  if (!name) throw new HttpError(400, 'a role has a name');
  if ((await listRoles()).length >= ROLES_MAX) throw new HttpError(409, `there are ${ROLES_MAX} roles: remove some first`);
  const drawn = b.drawn ? drawnFile(String(b.drawn.id), Number(b.drawn.at)) : null;
  if (b.drawn && !drawn) throw new HttpError(410, 'that picture is gone');
  const paths = drawn ? [drawn] : pathsOf(b.paths);
  if (!paths.length) throw new HttpError(400, 'a role has a picture');
  const id = `${slug(name) || 'role'}-${randomBytes(3).toString('hex')}`;
  const dir = join(rolesDir(), id);
  const files = join(dir, 'files');
  await mkdir(files, { recursive: true });
  /** @type {Kept['pictures']} */
  const pictures = [];
  for (const [i, path] of paths.entries()) {
    const role = i ? 'other' : 'face';
    const file = await bringPicture(path, files, `${role}-${i + 1}`).catch(() => null);
    if (file) pictures.push({ role, file });
  }
  if (!pictures.length) { await rm(dir, { recursive: true, force: true }); throw new HttpError(415, 'none of these pictures can be read'); }
  const about = clean(b.about, ABOUT_MAX);
  const voice = roleVoice(b.voice);
  /** @type {Kept} */
  const kept = { name, kind: roleKind(b.kind), ...(about ? { about } : {}), ...(b.real === true ? { real: true } : {}), ...(drawn ? { drawn: true } : {}), ...(voice ? { voice } : {}), created: Date.now(), pictures };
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
  if (b.about !== undefined) { const about = clean(b.about, ABOUT_MAX); if (about) next.about = about; else delete next.about; }
  if (b.real !== undefined) { if (b.real === true) next.real = true; else delete next.real; }
  if (b.voice !== undefined) { const voice = roleVoice(b.voice); if (voice) next.voice = voice; else delete next.voice; }
  if (b.files !== undefined) {
    const order = (Array.isArray(b.files) ? b.files : []).filter((file) => typeof file === 'string' && FILE.test(file)).slice(0, PICTURES_MAX);
    const known = new Map(kept.pictures.map((p) => [p.file, p]));
    /* one taken out a moment ago can be put back: its file is there still */
    const there = new Set(await readdir(join(dir, 'files')).catch(() => []));
    next.pictures = [...new Set(order)].filter((file) => there.has(file)).map((file) => known.get(file) ?? { role: PICTURE_ROLES.find((role) => file.startsWith(`${role}-`)) ?? 'other', file });
    if (!next.pictures.length) throw new HttpError(400, 'a role has a picture');
  }
  await write(dir, next);
  sweepLater(id);
  return shown(id, next);
});

/** More pictures of one. @param {string} id @param {readonly string[]} paths @param {PictureRole} [role] */
export const addPictures = (id, paths, role = 'other') => inTurn(id, async () => {
  const { dir, kept } = await theRole(id);
  const files = join(dir, 'files');
  let n = await nextNumber(files);
  const came = [];
  for (const path of paths.slice(0, Math.max(0, PICTURES_MAX - kept.pictures.length))) {
    const file = await bringPicture(path, files, `${role}-${n}`).catch(() => null);
    if (file) { came.push({ role, file }); n += 1; }
  }
  if (!came.length) throw new HttpError(kept.pictures.length >= PICTURES_MAX ? 409 : 415, kept.pictures.length >= PICTURES_MAX ? `a role has at most ${PICTURES_MAX} pictures` : 'none of these pictures can be read');
  const next = { ...kept, pictures: [...kept.pictures, ...came] };
  await write(dir, next);
  return shown(id, next);
});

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
  /** @type {{ role: PictureRole, path: string }[]} */
  const pictures = [];
  const fresh = [];
  for (const p of kept.pictures) {
    const from = join(dir, 'files', p.file);
    let had = '';
    for (const file of there) if (await sameFile(from, join(root, into, file))) { had = file; break; }
    if (had) { pictures.push({ role: p.role, path: `${into}/${had}` }); continue; }
    const ext = extname(p.file);
    let file = `${word}-${p.role}${ext}`;
    for (let n = 2; taken.has(file.toLowerCase()); n++) file = `${word}-${p.role}-${n}${ext}`;
    taken.add(file.toLowerCase());
    await copyFile(from, join(root, into, file), constants.COPYFILE_FICLONE);
    pictures.push({ role: p.role, path: `${into}/${file}` });
    fresh.push(`${into}/${file}`);
  }
  return { role: shown(id, kept), pictures, fresh };
}

/**
 * The films with a picture of it: those with a file as large as one of its, in the place a role's are put. The place is
 * looked in, and not every file of every project read; a picture of a phone or a service is as large as no other.
 * @param {string} id
 */
export async function filmsOf(id) {
  const { dir, kept } = await theRole(id);
  const sizes = new Set((await Promise.all(kept.pictures.map((p) => stat(join(dir, 'files', p.file)).then((info) => info.size, () => 0)))).filter(Boolean));
  const films = await Promise.all((await listProjects()).filter((project) => !project.missing).map(async (project) => {
    const at = join(project.path, 'assets', 'characters');
    for (const folder of await readdir(at, { withFileTypes: true }).catch(() => [])) {
      if (!folder.isDirectory()) continue;
      for (const file of await readdir(join(at, folder.name)).catch(() => [])) {
        if (sizes.has((await stat(join(at, folder.name, file)).catch(() => null))?.size ?? -1)) return { id: project.id, name: project.name || basename(project.path) };
      }
    }
    return null;
  }));
  return films.filter((film) => film !== null);
}

/* ── drawn ── */

/** What each picture is asked to show; the person's own words say who or what it is. */
const DRAW = /** @type {Readonly<Record<RoleKind, { ratio: string, words: (look: string) => string, takes: readonly string[], more: readonly { role: PictureRole, ratio: string, words: string }[] }>>} */ ({
  person: {
    ratio: '3:4',
    words: (look) => `One character, to be recognised again in other pictures: ${look}\n\nHalf body, the whole face clear to see, a relaxed natural expression, a plain and softly lit background, even light, sharp. One person only, no text, no watermark. If the words name a style (anime, clay, watercolour), it is drawn in that style; if not, it is a photograph.`,
    takes: ['Facing the camera.', 'Turned a little to one side, a slight smile; a different face from the first idea that comes to mind.', 'A little closer, soft daylight from a window.', 'A little further away, the hands in sight; another face again that fits the words.'],
    more: [
      { role: 'other', ratio: '3:4', words: 'The same character as in the reference picture, turned three quarters to the left: the same face, hair, body and clothes, a plain and softly lit background, even light. One person only, no text.' },
      { role: 'other', ratio: '3:4', words: 'The same character as in the reference picture, in profile, looking to the right: the same face, hair, body and clothes, a plain and softly lit background, even light. One person only, no text.' },
      { role: 'body', ratio: '2:3', words: 'The same character as in the reference picture, standing, the full body from head to shoes, facing the camera, relaxed: the same face, hair and clothes, a plain and softly lit background, even light. One person only, no text.' },
    ],
  },
  object: {
    ratio: '4:3',
    words: (look) => `One object, to be recognised again in other pictures: ${look}\n\nThe whole of it in the picture, its shape, color and material clear to see, a plain and softly lit background, a soft shadow under it, sharp. No text but what is on it, no watermark. If the words name a style, it is drawn in that style; if not, it is a photograph.`,
    takes: ['From the front, turned a little to one side.', 'Straight from the front.', 'A little from above.', 'From the other side, a little closer.'],
    more: [
      { role: 'other', ratio: '4:3', words: 'The same object as in the reference picture, seen from its side: the same shape, proportions, color, material and marks, a plain and softly lit background.' },
      { role: 'other', ratio: '4:3', words: 'The same object as in the reference picture, seen from behind: the same shape, proportions, color and material, a plain and softly lit background.' },
      { role: 'other', ratio: '4:3', words: 'A close-up of the same object as in the reference picture, its material and details: the same color, material and marks, a plain and softly lit background.' },
    ],
  },
  place: {
    ratio: '16:9',
    words: (look) => `One place, to be recognised again in other pictures: ${look}\n\nNobody in it, a wide view at eye level, its layout, materials and light clear to see, sharp. No text, no watermark. If the words name a style, it is drawn in that style; if not, it is a photograph.`,
    takes: ['As one sees it on arriving.', 'From one of its corners, late in the afternoon.', 'A little closer, in the morning.', 'From further away, with what is around it.'],
    more: [
      { role: 'other', ratio: '16:9', words: 'The same place as in the reference picture, seen from the opposite side: the same layout, materials, furnishing and light, nobody in it.' },
      { role: 'other', ratio: '16:9', words: 'A closer view of one corner of the same place as in the reference picture: the same materials, furnishing and light, nobody in it.' },
      { role: 'other', ratio: '16:9', words: 'The same place as in the reference picture at night, its own lights on: the same layout, materials and furnishing, nobody in it.' },
    ],
  },
});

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
  const b = /** @type {{ kind?: unknown, look?: unknown, name?: unknown }} */ (body ?? {});
  const look = clean(b.look, ABOUT_MAX);
  if (!look) throw new HttpError(400, 'say how it looks');
  const { ratio, words, takes } = DRAW[roleKind(b.kind)];
  return draw(takes.map((take) => ({ ratio, words: `${words(look)}\n\n${take}` })), how);
}
/** A few more views of one kept, each added to it as it comes. @param {string} id @param {{ run?: typeof runGet }} [how] */
export async function drawMore(id, how = {}) {
  const { dir, kept } = await theRole(id);
  if (kept.pictures.length >= PICTURES_MAX) throw new HttpError(409, `a role has at most ${PICTURES_MAX} pictures`);
  const more = DRAW[kept.kind].more.slice(0, PICTURES_MAX - kept.pictures.length);
  const refs = kept.pictures.slice(0, 3).map((p) => join(dir, 'files', p.file));
  return draw(more.map(({ ratio, words }) => ({ ratio, words: kept.about ? `${words}\n\nIn the words of who made it: ${kept.about}` : words })), { ...how, refs, got: (file, at) => addPictures(id, [file], more[at].role) });
}

/* ── the routes ── */

/**
 * `/api/library/roles…` (the list at the top). `made`: told of a project a role was put in.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string[]} parts @param {URL} url @param {{ made?: (root: string) => void }} [on]
 */
export async function rolesRoute(req, res, parts, url, { made } = {}) {
  const [id, what, file, more] = parts;
  const none = () => new HttpError(404, 'no such API');
  if (id === undefined) {
    if (req.method === 'GET') return json(res, 200, { roles: await listRoles() });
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
    case 'pictures': return json(res, 200, { role: await addPictures(id, pathsOf((/** @type {{ paths?: unknown }} */ (await readJson(req) ?? {})).paths)) });
    case 'back': return json(res, 200, { role: await bringBack(id) });
    case 'draw': return json(res, 200, { id: await drawMore(id) });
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
  res.writeHead(200, { 'content-type': PICTURE_TYPES[ext.toLowerCase()] ?? 'application/octet-stream', 'content-length': bytes.length, 'cache-control': 'private, max-age=31536000, immutable' });
  res.end(bytes);
  return undefined;
}
