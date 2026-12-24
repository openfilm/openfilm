// @ts-check
/**
 * The person's subjects: a character, an object (a product, a prop) or a place (`kind`), each a name, a few words of
 * what it is and its pictures (a portrait or main view, the full body, expressions, a turnaround or sheet, any other),
 * kept to be put on any project's canvas and used as a reference (named with @ in a node's words), so the same one
 * looks the same in every picture and clip made of it. Kept in the shared Studio home (`canvas-characters/<id>/`), as
 * the canvas templates are: `character.json` and `files/`. One kept before kinds is a character. The Library's 角色 are
 * the same ones (studio/server roles.mjs), which says more of each (a voice, whether its pictures are photos of someone
 * real): what is not known here is written back as it was.
 *
 * The canvas plugin's routes (server.mjs, in the plugin host), under `/api/plugins/canvas/`:
 *
 *   GET    characters                        → { characters: [{ id, name, kind, about?, created, pictures: [{ role, url }] }] }
 *   GET    characters/:id/files/:file         → the picture
 *   PATCH  characters/:id { name?, kind?, about? } → { character }
 *   DELETE characters/:id                     → {}: into the trash
 *   POST   projects/:pid/characters { name, kind?, about?, pictures: [{ role, path }] } → { character }: kept from that
 *          project's files
 *   POST   projects/:pid/characters/:id      → { name, about?, pictures: [{ role, path }] }: its pictures copied into the
 *          project's assets/characters/<name>/, ready to be laid down
 */
import { randomBytes } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { HttpError, inProject, json, readJson, recycle, sharedHome, writeAtomic } from 'openfilm/plugin-server';
import { intoPart, intoProject } from './home.mjs';

const NAME_MAX = 60;
const ABOUT_MAX = 2000;
const PICTURES_MAX = 12;
const CHARACTERS_MAX = 500;
const ID = /^[a-z0-9-]{1,80}$/;
const FILE = /^[a-z0-9-]{1,40}\.(png|jpe?g|webp)$/;
export const ROLES = ['face', 'body', 'expressions', 'turnaround', 'other'];
export const KINDS = ['person', 'object', 'place'];
/** @param {unknown} v */
const kindOf = (v) => (KINDS.includes(String(v)) ? String(v) : 'person');
const TYPES = /** @type {Record<string, string>} */ ({ '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' });

export const charactersDir = () => join(sharedHome(), 'canvas-characters');

/** @param {string} name */
const slug = (name) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'character';
/** @param {unknown} v */
const clean = (v, max = NAME_MAX) => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, max);

/** @typedef {{ name: string, kind: string, about?: string, created: number, pictures: Array<{ role: string, file: string }> }} Kept */

/** @param {string} id @returns {Promise<Kept | null>} */
async function readKept(id) {
  if (!ID.test(id)) return null;
  const raw = await readFile(join(charactersDir(), id, 'character.json'), 'utf8')
    .then((text) => { try { return JSON.parse(text); } catch { return null; } }, () => null);
  if (!raw || typeof raw.name !== 'string') return null;
  const pictures = (Array.isArray(raw.pictures) ? raw.pictures : []).filter((/** @type {any} */ p) => p && ROLES.includes(p.role) && FILE.test(String(p.file)));
  const { name, kind, about, created, pictures: _, ...more } = raw;
  return { ...more, name, kind: kindOf(kind), ...(typeof about === 'string' && about ? { about } : {}), created: Number(created) || 0, pictures };
}

/** @param {string} id @param {Kept} kept */
const shown = (id, kept) => ({
  id, name: kept.name, kind: kept.kind, ...(kept.about ? { about: kept.about } : {}), created: kept.created,
  pictures: kept.pictures.map((p) => ({ role: p.role, url: `/api/plugins/canvas/characters/${id}/files/${p.file}` })),
});

export async function listCharacters() {
  const ids = await readdir(charactersDir()).catch(() => []);
  const all = await Promise.all(ids.map(async (id) => { const kept = await readKept(id); return kept ? shown(id, kept) : null; }));
  return all.filter((c) => c !== null).sort((a, b) => b.created - a.created);
}

/**
 * A character kept from the project at `root`: its pictures copied in with it.
 * @param {string} root @param {unknown} body
 */
export async function saveCharacter(root, body) {
  const b = /** @type {{ name?: unknown, kind?: unknown, about?: unknown, pictures?: unknown }} */ (body ?? {});
  const name = clean(b.name);
  if (!name) throw new HttpError(400, 'a character has a name');
  const given = (Array.isArray(b.pictures) ? b.pictures : []).filter((/** @type {any} */ p) => p && typeof p.path === 'string' && TYPES[extname(p.path).toLowerCase()]).slice(0, PICTURES_MAX);
  if (!given.length) throw new HttpError(400, 'a character has a picture: a PNG, JPEG or WebP of the project');
  if ((await listCharacters()).length >= CHARACTERS_MAX) throw new HttpError(409, `there are ${CHARACTERS_MAX} characters: remove some first`);
  const id = `${slug(name)}-${randomBytes(3).toString('hex')}`;
  const dir = join(charactersDir(), id);
  await mkdir(join(dir, 'files'), { recursive: true });
  /** @type {Kept['pictures']} */
  const pictures = [];
  for (const [i, p] of given.entries()) {
    const path = String(p.path);
    const from = inProject(root, path);
    if (!from || !(await stat(from).catch(() => null))?.isFile()) continue;
    const role = ROLES.includes(p.role) ? p.role : 'other';
    const file = `${role}-${i + 1}${extname(path).toLowerCase()}`;
    await copyFile(from, join(dir, 'files', file));
    pictures.push({ role, file });
  }
  if (!pictures.length) throw new HttpError(400, 'none of its pictures is in the project');
  /** @type {Kept} */
  const kept = { name, kind: kindOf(b.kind), ...(clean(b.about, ABOUT_MAX) ? { about: clean(b.about, ABOUT_MAX) } : {}), created: Date.now(), pictures };
  await writeAtomic(join(dir, 'character.json'), `${JSON.stringify(kept, null, 1)}\n`);
  return shown(id, kept);
}

/**
 * A character's pictures copied into the project at `root` (`assets/characters/<its name>/`; a name taken there gets
 * a number), ready to be laid down.
 * @param {string} root @param {string} id
 */
export async function useCharacter(root, id) {
  const kept = await readKept(id);
  if (!kept) throw new HttpError(404, 'no such character');
  const into = `assets/characters/${slug(kept.name)}`;
  await mkdir(join(root, into), { recursive: true });
  const taken = new Set((await readdir(join(root, into)).catch(() => [])).map((f) => f.toLowerCase()));
  const pictures = [];
  for (const p of kept.pictures) {
    const ext = extname(p.file);
    let file = `${slug(kept.name)}-${p.role}${ext}`;
    for (let n = 2; taken.has(file.toLowerCase()); n++) file = `${slug(kept.name)}-${p.role}-${n}${ext}`;
    taken.add(file.toLowerCase());
    await copyFile(join(charactersDir(), id, 'files', p.file), join(root, into, file));
    pictures.push({ role: p.role, path: `${into}/${file}` });
  }
  return { name: kept.name, kind: kept.kind, ...(kept.about ? { about: kept.about } : {}), pictures };
}

/** `characters[/:id[/files/:file]]` @param {import('openfilm/plugin-server').Req} req @param {import('openfilm/plugin-server').Res} res @param {string[]} parts */
export async function charactersRoute(req, res, parts) {
  const [id, files, file, more] = parts;
  if (id === undefined && req.method === 'GET') return json(res, 200, { characters: await listCharacters() });
  if (id === undefined || !ID.test(id) || more !== undefined) throw new HttpError(404, 'no such API');
  if (files === 'files' && file !== undefined && req.method === 'GET') {
    if (!FILE.test(file)) throw new HttpError(404, 'no such picture');
    const bytes = await readFile(join(charactersDir(), id, 'files', file)).catch(() => null);
    if (!bytes) throw new HttpError(404, 'no such picture');
    res.writeHead(200, { 'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream', 'cache-control': 'private, max-age=86400' });
    res.end(bytes);
    return undefined;
  }
  if (files !== undefined) throw new HttpError(404, 'no such API');
  const kept = await readKept(id);
  if (!kept) throw new HttpError(404, 'no such character');
  if (req.method === 'PATCH') {
    const body = /** @type {{ name?: unknown, kind?: unknown, about?: unknown }} */ (await readJson(req));
    const name = body.name === undefined ? kept.name : clean(body.name);
    if (!name) throw new HttpError(400, 'a character has a name');
    const about = body.about === undefined ? kept.about : clean(body.about, ABOUT_MAX);
    const next = { ...kept, name, kind: body.kind === undefined ? kept.kind : kindOf(body.kind), ...(about ? { about } : {}) };
    if (!about) delete next.about;
    await writeAtomic(join(charactersDir(), id, 'character.json'), `${JSON.stringify(next, null, 1)}\n`);
    return json(res, 200, { character: shown(id, next) });
  }
  if (req.method === 'DELETE') {
    await recycle(join(charactersDir(), id), 'subject');
    return json(res, 200, {});
  }
  throw new HttpError(404, 'no such API');
}

/**
 * A project's `canvas-characters[/:id]`: one kept from its files, one's pictures brought into it. True when it was this
 * route. `home`: the part of the project asking (home.mjs; none, the project itself), whose page names the pictures
 * from where it is: those it names are read so, and those brought in go in the project's assets/, named so for it.
 * @param {import('openfilm/plugin-server').Req} req @param {import('openfilm/plugin-server').Res} res @param {string} root @param {string} rest
 * @param {Partial<import('./home.mjs').Home>} [home]
 */
export async function projectCharactersRoute(req, res, root, rest, home = {}) {
  const [head, id, more] = rest.split('/');
  if (head !== 'canvas-characters' || more !== undefined || req.method !== 'POST') return false;
  const part = home.part ?? '';
  if (id === undefined) {
    const body = /** @type {unknown} */ (await readJson(req));
    const pictures = body && typeof body === 'object' && Array.isArray(/** @type {any} */ (body).pictures) ? /** @type {any} */ (body).pictures : null;
    const asked = pictures ? { ...body, pictures: pictures.map((/** @type {any} */ p) => (p && typeof p.path === 'string' ? { ...p, path: intoProject(part, p.path) ?? p.path } : p)) } : body;
    json(res, 200, { character: await saveCharacter(root, asked) });
  } else {
    const used = await useCharacter(root, decodeURIComponent(id));
    json(res, 200, { ...used, pictures: used.pictures.map((p) => ({ ...p, path: intoPart(part, p.path) })) });
  }
  return true;
}
