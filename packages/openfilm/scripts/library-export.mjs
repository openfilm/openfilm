#!/usr/bin/env node
// @ts-check
/**
 * OpenFilm's own library as packs of the Community's, made by @openfilm like anyone's (the Community's format: a
 * pack's pack.json, each thing's item.json and files), to share with `community:publish` and review as any account's;
 * and library/moved.json, which says what each thing and pack of the library is called there, so what a person had
 * (their packs, their stars, an agent's words) follows it.
 *
 *   node scripts/library-export.mjs --out <folder> [--catalog <file>] [--fetch]
 *
 *   --out      where the packs go: <out>/packs/<slug>.json, <out>/items/<category>/<slug>/, <out>/starter.json (every
 *              pack: what a new OpenFilm has), <out>/held.json (what waits, and why)
 *   --catalog  the Community's catalog (v1 or v2), to name nothing as a thing already there is named; else read from
 *              openfilm.dev
 *   --fetch    the published parts not on this computer yet (the emoji) fetched first
 *   --also     a name whose packs become @openfilm's too (community:reassign): moved.json says so
 *
 * What it is not: what the editor itself is made of stays in the app (CAPABILITY: its fades, its line of words and the
 * text's and clips' animations its inspectors list, its shapes, the filter's layer). What waits (HELD): the sounds and
 * music, and the templates that play them, until where they came from is known. Each thing says where it came from:
 * OpenFilm's pages, looks and styles were written by AI agents (the model was not recorded); the emoji are Microsoft's
 * Fluent Emoji, under MIT, its notice with each.
 *
 * The same library makes the same packs and the same ids, every time.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const LIBRARY = join(HERE, '..', 'library');
const LANGS = ['en', 'zh-CN', 'ja', 'ko', 'es'];
/** Who made OpenFilm's pages, looks and text styles, as far as is known. */
export const AI_SOURCE = { kind: 'ai', tool: 'AI coding agent (model not recorded)' };
export const EMOJI_SOURCE = { kind: 'third-party', name: 'Microsoft Fluent Emoji', url: 'https://github.com/microsoft/fluentui-emoji' };
export const EMOJI_CREDIT = 'Fluent Emoji © Microsoft Corporation, MIT License';
/** The categories' words in a pack's about. */
const PLURAL = { transition: 'transitions', effect: 'effects', text: 'text styles and titles', sticker: 'stickers', filter: 'filters', template: 'templates', sound: 'sound effects', music: 'music tracks' };

/** @typedef {{ id: string, cat: string, group: string, kind: string, name: Record<string, string>, about?: string, tags?: string[], durationMs?: number, [k: string]: unknown }} Built */

/** What the editor is made of: it stays in the app. @param {Built} it */
export const CAPABILITY = (it) => it.kind === 'fade' || it.kind === 'textmotion' || (it.kind === 'motion' && it.place !== 'cut') || it.id === 'text/text' || it.cat === 'layer';
/** What waits, and why. @param {Built} it */
export const HELD = (it) => (it.cat === 'sound' || it.cat === 'music' ? 'where the sounds and music came from is not known yet'
  : it.cat === 'template' ? 'a template plays music of the library, which waits' : null);

/** The library's things and groups, as the package has them (none of the Community's). */
export function builtIn(root = LIBRARY) {
  const files = ['index.json', 'audio.json', 'stickers.json', ...readdirSync(join(root, 'catalogs')).filter((f) => f.endsWith('.json')).sort().map((f) => `catalogs/${f}`)];
  /** @type {Built[]} */ const items = [];
  /** @type {Map<string, Record<string, string>>} */ const groups = new Map();
  for (const file of files) {
    if (!existsSync(join(root, file))) continue;
    const json = JSON.parse(readFileSync(join(root, file), 'utf8'));
    for (const [cat, list] of Object.entries(json.groups ?? {})) for (const g of /** @type {{ id: string, name: Record<string, string> }[]} */ (list)) if (!groups.has(`${cat}/${g.id}`)) groups.set(`${cat}/${g.id}`, g.name);
    items.push(...json.items);
  }
  return { items, groups };
}

/** A thing's name in the Community: `<category>/<slug>`, the emoji and text styles told apart from pages of the same name. @param {Built} it */
export function communityId(it) {
  const last = it.id.split('/').pop()?.replace(/\.(m4a|mp3)$/, '') ?? '';
  if (it.id.startsWith('stickers/emoji/')) return `sticker/emoji-${last}`;
  if (it.kind === 'textstyle') return `text/style-${last}`;
  return `${it.cat}/${last}`;
}

/**
 * Every thing's id in the Community and every pack's, OpenFilm's own named apart from what is there already (`taken`,
 * the Community's ids: a second of a name is `-2`).
 * @param {Built[]} items @param {Set<string>} taken
 */
export function plan(items, taken) {
  /** @type {Map<string, string>} */ const ids = new Map();
  const used = new Set(taken);
  for (const it of [...items].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (CAPABILITY(it)) continue;
    const want = communityId(it);
    let id = want;
    for (let n = 2; used.has(id); n++) id = `${want}-${n}`;
    used.add(id);
    ids.set(it.id, id);
  }
  /** @type {Map<string, { slug: string, cat: string, group: string, items: Built[] }>} */ const packs = new Map();
  for (const it of items) {
    if (!ids.has(it.id)) continue;
    const key = `${it.cat}/${it.group}`;
    const pack = packs.get(key) ?? { slug: `${it.cat}-${it.group}`, cat: it.cat, group: it.group, items: [] };
    pack.items.push(it);
    packs.set(key, pack);
  }
  return { ids, packs: [...packs.values()].sort((a, b) => (a.slug < b.slug ? -1 : 1)) };
}

/** Lowercase words and dashes, at most 12, as the Community's tags are. @param {unknown} tags */
const tagsOf = (tags) => [...new Set((Array.isArray(tags) ? tags : []).map((t) => String(t).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40)).filter(Boolean))].slice(0, 12);
const sha = (/** @type {Buffer} */ b) => createHash('sha256').update(b).digest('hex');

/** Every file under a folder, by its place in it; none hidden. @param {string} dir @returns {string[]} */
const filesIn = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && !e.name.startsWith('.') && e.name !== 'files.json')
  .map((e) => relative(dir, join(e.parentPath, e.name)).split('\\').join('/')).sort();

/** The MIT notice of the emoji, as library/LICENSE.md quotes it. */
function emojiNotice(root = LIBRARY) {
  const lines = readFileSync(join(root, 'LICENSE.md'), 'utf8').split('\n').filter((l) => l.startsWith('>')).map((l) => l.replace(/^> ?/, ''));
  return `${lines.join('\n').trim()}\n`;
}

/**
 * A thing as the Community has it: its item.json and where each file comes from.
 * @param {Built} it @param {string} id @param {{ root: string, cache: string }} where
 * @returns {{ item: Record<string, unknown>, files: Array<{ path: string, from?: string, text?: string }> }}
 */
export function thingOf(it, id, { root, cache }) {
  const name = Object.fromEntries(LANGS.map((l) => [l, String(it.name?.[l] ?? it.name?.en ?? id).slice(0, 60)]));
  const emoji = it.id.startsWith('stickers/emoji/');
  const about = String(it.about ?? '').trim() || (emoji ? `The ${name.en} emoji, from Microsoft's Fluent Emoji.` : `${name.en}.`);
  const own = /** @type {Record<string, unknown>} */ ({});
  for (const k of ['src', 'vars', 'grade', 'w', 'h', 'fit', 'idle', 'still', 'low', 'place', 'lap', 'motion']) if (it[k] !== undefined) own[k] = it[k];
  /** @type {Array<{ path: string, from?: string, text?: string }>} */ const files = [];
  if (it.kind === 'page') {
    const dir = emoji ? join(cache, it.id) : join(root, it.id);
    if (!existsSync(join(dir, 'saved.json'))) throw new Error(`${it.id}: its bundle is not on this computer (--fetch)`);
    for (const path of filesIn(dir)) files.push({ path, from: join(dir, path) });
    /* a sticker with no poster of its own is shown by its picture */
    if (!files.some((f) => /^poster\.(jpg|png|webp)$/.test(f.path))) {
      const picture = files.find((f) => /^files\/[^/]+\.(png|webp|jpg)$/.test(f.path));
      if (!picture) throw new Error(`${it.id}: no poster and no picture`);
      files.push({ path: `poster.${picture.path.split('.').pop()}`, from: picture.from });
    }
    if (emoji) files.push({ path: 'files/LICENSE.txt', text: emojiNotice(root) });
  } else if (it.kind === 'look') {
    files.push({ path: 'sample.jpg', from: join(root, String(it.sample)) });
  } else if (it.kind === 'motion') {
    for (const path of ['poster.jpg', 'preview.mp4']) if (existsSync(join(root, it.id, path))) files.push({ path, from: join(root, it.id, path) });
  }
  const item = {
    id, version: 1, name, about: about.slice(0, 300), tags: tagsOf(it.tags), durationMs: Number.isInteger(it.durationMs) ? it.durationMs : 0,
    license: emoji ? 'MIT' : 'CC0-1.0', source: emoji ? EMOJI_SOURCE : AI_SOURCE, ...(emoji ? { credit: EMOJI_CREDIT } : {}), ...own,
  };
  return { item, files };
}

/** Reads the Community's catalog (v1 or v2 with its shards' ids) for the ids it has. @param {unknown} json */
export function takenIds(json) {
  const c = /** @type {{ items?: { id: string }[], packs?: { items?: string[] }[] }} */ (json);
  return new Set([...(c.items ?? []).map((i) => i.id), ...(c.packs ?? []).flatMap((p) => p.items ?? [])]);
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (/** @type {string} */ n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const out = opt('--out');
  if (!out) { console.error('library-export: --out <folder>'); process.exit(2); }
  const catalogAt = opt('--catalog');
  const also = opt('--also')?.toLowerCase();
  const catalog = catalogAt ? JSON.parse(readFileSync(catalogAt, 'utf8'))
    : await fetch('https://openfilm.dev/library/community/v1/catalog.json', { signal: AbortSignal.timeout(30_000) }).then((r) => { if (!r.ok) throw new Error(`the Community's catalog: ${r.status}`); return r.json(); });
  const { items, groups } = builtIn();
  const { ids, packs } = plan(items, takenIds(catalog));
  const { fetchLibrary, libraryCache } = await import('../studio/server/library.mjs');
  if (args.includes('--fetch')) {
    const emoji = items.filter((it) => it.id.startsWith('stickers/emoji/'));
    let done = 0;
    for (let i = 0; i < emoji.length; i += 8) {
      // eslint-disable-next-line no-await-in-loop
      await Promise.all(emoji.slice(i, i + 8).map((it) => fetchLibrary(it.id)));
      done += emoji.slice(i, i + 8).length;
      if (done % 200 < 8) console.log(`emoji fetched: ${done}/${emoji.length}`);
    }
  }
  const root = resolve(out);
  rmSync(join(root, 'items'), { recursive: true, force: true });
  rmSync(join(root, 'packs'), { recursive: true, force: true });
  mkdirSync(join(root, 'packs'), { recursive: true });
  const where = { root: LIBRARY, cache: libraryCache() };
  /** @type {Array<{ id: string, why: string }>} */ const held = [];
  /** @type {string[]} */ const starter = [];
  let things = 0, bytes = 0;
  for (const pack of packs) {
    const why = HELD(pack.items[0]);
    if (why) { for (const it of pack.items) held.push({ id: /** @type {string} */ (ids.get(it.id)), why }); continue; }
    const groupName = groups.get(`${pack.cat}/${pack.group}`) ?? Object.fromEntries(LANGS.map((l) => [l, pack.group]));
    const emoji = pack.items.every((it) => it.id.startsWith('stickers/emoji/'));
    for (const it of pack.items) {
      const id = /** @type {string} */ (ids.get(it.id));
      const { item, files } = thingOf(it, id, where);
      const dir = join(root, 'items', ...id.split('/'));
      const listed = [];
      for (const f of files) {
        const at = join(dir, ...f.path.split('/'));
        mkdirSync(dirname(at), { recursive: true });
        if (f.text !== undefined) writeFileSync(at, f.text); else copyFileSync(/** @type {string} */ (f.from), at);
        const data = readFileSync(at);
        listed.push({ path: f.path, bytes: data.length, sha256: sha(data) });
        bytes += data.length;
      }
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'item.json'), `${JSON.stringify({ ...item, files: listed }, null, 2)}\n`);
      things += 1;
    }
    const name = Object.fromEntries(LANGS.map((l) => [l, String(groupName[l] ?? groupName.en ?? pack.group).slice(0, 60)]));
    const word = /** @type {Record<string, string>} */ (PLURAL)[pack.cat] ?? pack.cat;
    writeFileSync(join(root, 'packs', `${pack.slug}.json`), `${JSON.stringify({
      id: pack.slug, version: 1, name,
      about: emoji ? `${name.en} emoji from Microsoft's Fluent Emoji, ${pack.items.length} of them, as stickers for any film.` : `OpenFilm's ${name.en.toLowerCase()} ${word}: ${pack.items.length} of them, free for any film.`,
      license: emoji ? 'MIT' : 'CC0-1.0', items: pack.items.map((it) => ids.get(it.id)),
    }, null, 2)}\n`);
    starter.push(pack.slug);
  }
  writeFileSync(join(root, 'starter.json'), `${JSON.stringify(starter, null, 2)}\n`);
  writeFileSync(join(root, 'held.json'), `${JSON.stringify(held, null, 2)}\n`);
  /* what the library's things and packs are called in the Community: the held ones too, for when they come */
  const moved = {
    version: 1,
    items: Object.fromEntries([...ids].sort((a, b) => (a[0] < b[0] ? -1 : 1))),
    packs: Object.fromEntries([
      ...packs.map((p) => [`openfilm/${p.cat}/${p.group}`, `openfilm/${p.slug}`]),
      ...(also ? (/** @type {{ packs?: { id: string, by: string }[] }} */ (catalog).packs ?? []).filter((p) => p.by.toLowerCase() === also).map((p) => [`${also}/${p.id}`, `openfilm/${p.id}`]) : []),
    ]),
  };
  writeFileSync(join(LIBRARY, 'moved.json'), `${JSON.stringify(moved, null, 1)}\n`);
  console.log(`${starter.length} packs, ${things} things, ${(bytes / 1e6).toFixed(1)} MB in ${root}; held: ${held.length}; library/moved.json: ${ids.size} things, ${packs.length} packs`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
