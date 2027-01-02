// @ts-check
/**
 * The person's own packs (the Library's 素材 › 我的, the chat's Assets): as the Community's packs are, so one is shared
 * as it is (internal/community-library-assets.md). Each is a folder of the library, `OpenFilm Packs/<name>/`, its files
 * the pack's things and its folders the parts it names (its 二级); what it is (`.pack.json`, hidden from the library's
 * listings) holds the Community's pack fields — its name in each language, what it is for, who made it, its licence
 * and version — and the kind of things it holds.
 *
 * Its files are put there, renamed, moved and taken away as any of the library's (saved.mjs); this file makes one, says
 * what each is, and renames one.
 */
import { mkdir, readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isSoundFile } from '../../src/media-kind.mjs';
import { writeAtomic } from './atomic.mjs';
import { HttpError } from './http.mjs';
import { libraryRoot } from './saved.mjs';

/** The folder of the library the packs are in. */
export const PACKS = 'OpenFilm Packs';
const META = '.pack.json';
/** The kinds a pack of one's own can be: every kind of the chat's Assets but the voices (a voice is cloned, not filed). */
export const OWN_KINDS = ['media', 'filter', 'music', 'template', 'sound', 'text', 'sticker', 'effect', 'transition'];
const LANGUAGES = ['en', 'zh-CN', 'ja', 'ko', 'es'];
/* a pack's things: pictures, films, sounds; a page (a template, an effect, a transition, a text's motion); a look (a LUT) */
const isMedia = (/** @type {string} */ name) => /\.(mp4|mov|m4v|webm|mkv|png|jpe?g|gif|webp|avif|svg|bmp|html?|cube|3dl)$/i.test(name)
  || isSoundFile(name);
/* the values of a style for words, in a pack of those (studio/ui lib/own-look.ts) */
const STYLE = /\.json$/i;
/** What a folder of the library was given to the Community as, kept in it (community-share.mjs): `pack`, and each file's name. */
export const SHARED_AS = '.openfilm-community.json';

const clean = (/** @type {unknown} */ text) => String(text ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
/** A folder's name from a pack's: what a file system takes, never hidden. */
const folderName = (/** @type {string} */ name) => clean(name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/^\.+/, '').trim() || 'Pack';

async function readMeta(/** @type {string} */ dir) {
  try { return JSON.parse(await readFile(join(dir, META), 'utf8')); } catch { return null; }
}

/* The first path is the cover. Keep it the same when the system language changes. */
const coverOrder = new Intl.Collator('en');

/** The media files under a folder, any depth (its hidden ones left out), by their paths from it. */
async function filesUnder(/** @type {string} */ dir, /** @type {boolean} */ styles, rel = '') {
  /** @type {string[]} */
  const found = [];
  const entries = await readdir(join(dir, rel), { withFileTypes: true }).catch(() => []);
  for (const entry of entries.sort((a, b) => coverOrder.compare(a.name, b.name))) {
    if (entry.name.startsWith('.')) continue;
    const path = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isDirectory()) found.push(...await filesUnder(dir, styles, path));
    else if (isMedia(entry.name) || (styles && STYLE.test(entry.name))) found.push(path);
  }
  return found;
}

/** The names a pack's files went out to the Community under, by their paths in it: its own folder's and those a level down. */
async function sharedIn(/** @type {string} */ dir, /** @type {readonly string[]} */ parts) {
  /** @type {Record<string, string>} */
  const names = {};
  // Older versions wrote a map per section. A map from the pack itself has priority over those.
  for (const part of [...parts, '']) {
    const kept = await readFile(join(dir, part, SHARED_AS), 'utf8').then(JSON.parse).catch(() => null);
    if (part && kept?.pack) continue;
    for (const [file, name] of Object.entries(kept?.items && typeof kept.items === 'object' ? kept.items : {})) if (typeof name === 'string') names[part ? `${part}/${file}` : file] = name;
  }
  return names;
}

/** A pack named by its folder: one of the packs', and there. */
async function packDir(/** @type {unknown} */ id) {
  if (typeof id !== 'string' || !id || id.includes('/') || id.includes('\\') || id.startsWith('.')) throw new HttpError(400, 'Name the pack.');
  const dir = join(await libraryRoot(), PACKS, id);
  if (!(await stat(dir).catch(() => null))?.isDirectory() || !(await readMeta(dir))) throw new HttpError(404, 'No such pack.');
  return dir;
}

/** Its first file that can be a picture of it. */
const coverOf = (/** @type {readonly string[]} */ files, /** @type {string} */ at) => { const first = files.find((file) => !STYLE.test(file)); return first ? `${at}/${first}` : null; };

/** Every pack of the person's own: what it is, where, how much it holds, its parts, its first file (its cover). */
export async function ownPacks() {
  const root = join(await libraryRoot(), PACKS);
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const packs = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const dir = join(root, entry.name);
    const meta = await readMeta(dir);
    if (!meta) continue;
    const files = await filesUnder(dir, meta.kind === 'text');
    const parts = (await readdir(dir, { withFileTypes: true }).catch(() => [])).filter((e) => e.isDirectory() && !e.name.startsWith('.')).map((e) => e.name).sort((a, b) => a.localeCompare(b));
    const at = `saved/${PACKS}/${entry.name}`;
    const shared = Object.entries(await sharedIn(dir, parts));
    packs.push({
      id: entry.name, path: at, name: meta.name ?? {}, about: meta.about ?? '', kind: OWN_KINDS.includes(meta.kind) ? meta.kind : 'media',
      version: Number(meta.version) || 1, count: files.length, cover: coverOf(files, at), parts, createdAt: meta.createdAt ?? '',
      ...(meta.presets === true ? { presets: true } : {}),
      ...(shared.length ? { shared: Object.fromEntries(shared.map(([file, name]) => [`${at}/${file}`, name])) } : {}),
    });
  }
  packs.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)) || a.id.localeCompare(b.id));
  return { packs, root };
}

/**
 * A pack made (`create`: its name and kind; answered with its folder), renamed (`rename`), or the one the person's
 * presets of a kind are kept in (`presets`: its kind, and the name it gets if it is made now): the pack of that kind
 * marked so (`presets: true` in what it is), made the first time, found again however it was renamed since.
 * @returns {Promise<{ id: string, path?: string }>}
 */
export async function editOwnPack(/** @type {unknown} */ body) {
  const { op, id, name, kind } = /** @type {{ op?: unknown, id?: unknown, name?: unknown, kind?: unknown }} */ (body ?? {});
  if (op === 'presets') {
    if (typeof kind !== 'string' || !OWN_KINDS.includes(kind)) throw new HttpError(400, 'Say what kind of presets.');
    const root = join(await libraryRoot(), PACKS);
    for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
      const meta = await readMeta(join(root, entry.name));
      if (meta?.presets === true && meta.kind === kind) return { id: entry.name, path: `saved/${PACKS}/${entry.name}` };
    }
    const made = /** @type {{ id: string, path: string }} */ (await editOwnPack({ op: 'create', name, kind }));
    const dir = join(root, made.id);
    await writeAtomic(join(dir, META), `${JSON.stringify({ ...await readMeta(dir), presets: true }, null, 2)}\n`);
    return made;
  }
  if (op === 'create') {
    if (typeof kind !== 'string' || !OWN_KINDS.includes(kind)) throw new HttpError(400, 'Say what kind of things the pack holds.');
    const root = join(await libraryRoot(), PACKS);
    await mkdir(root, { recursive: true });
    const base = folderName(String(name ?? ''));
    let folder = base;
    for (let n = 2; await stat(join(root, folder)).catch(() => null); n += 1) folder = `${base} ${n}`;
    await mkdir(join(root, folder));
    const text = clean(name) || folder;
    /* the Community's pack fields (its schema's), and what it holds */
    const meta = {
      name: Object.fromEntries(LANGUAGES.map((lang) => [lang, text])), about: '', by: '', license: 'CC0-1.0', version: 1, items: [],
      kind, createdAt: new Date().toISOString(),
    };
    await writeAtomic(join(root, folder, META), `${JSON.stringify(meta, null, 2)}\n`);
    return { id: folder, path: `saved/${PACKS}/${folder}` };
  }
  if (op === 'rename') {
    const dir = await packDir(id);
    const text = clean(name);
    if (!text) throw new HttpError(400, 'Give the pack a name.');
    const meta = await readMeta(dir);
    meta.name = Object.fromEntries(LANGUAGES.map((lang) => [lang, text]));
    meta.version = (Number(meta.version) || 1) + 1;
    await writeAtomic(join(dir, META), `${JSON.stringify(meta, null, 2)}\n`);
    return { id: String(id) };
  }
  throw new HttpError(400, 'Say what to do with the pack.');
}
