#!/usr/bin/env node
// @ts-check
/**
 * OpenFilm's own library as packs of the Community's, made by @openfilm like anyone's (the Community's format: a
 * pack's pack.json, each thing's item.json and files), to share with `community:publish` and review as any account's;
 * and library/moved.json, which says what each thing and pack of the library is called there, so what a person had
 * (their packs, their stars, an agent's words) follows it.
 *
 *   node scripts/library-export.mjs --out <folder> [--catalog <file>] [--fetch] [--with <folder>]
 *
 *   --out      where the packs go: <out>/packs/<slug>.json, <out>/items/<category>/<slug>/, <out>/starter.json (what a
 *              new OpenFilm has: every pack but one library/packs.json says is not, `starter: false`)
 *   --catalog  the Community's catalog (v1 or v2), to name nothing new as a thing already there is named, and to say
 *              where its packs whose things are all in OpenFilm's now are; else read from openfilm.dev
 *   --fetch    the published parts not on this computer yet (the emoji, the sounds and music) fetched first
 *   --with     things of the Community's format to put in the packs as they are (<folder>/items/<category>/<slug>/),
 *              those library/packs.json names that are not of this library
 *
 * The packs are library/packs.json's: each a line of the side bar, its parts (`sections`) the tabs on its page, each
 * thing by its Community id. Everything of the library is in one, the editor's own too (its fades, the text's and
 * clips' animations its inspectors list, its shapes, the covers' looks): nothing is built in. What stays in the app is
 * what makes them work (STAYS: the line of words new text is, and an animation's "none", the inspector's own).
 * Each thing says where it came from: OpenFilm's pages, looks, styles and animations were written by AI agents (the
 * model was not recorded); its sounds and music are its own; the emoji are Microsoft's Fluent Emoji, under MIT, its
 * notice with each. A template names the music it plays (`uses`), a thing of its own in the Community.
 *
 * A thing keeps its Community id once given (library/moved.json's `items`): the same library makes the same packs and
 * the same ids, every time.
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
/** OpenFilm's sounds and music: its own. */
export const OWN_SOURCE = { kind: 'own' };
export const EMOJI_CREDIT = 'Fluent Emoji © Microsoft Corporation, MIT License';

/** @typedef {{ id: string, cat: string, group: string, kind: string, name: Record<string, string>, about?: string, tags?: string[], durationMs?: number, [k: string]: unknown }} Built */

/**
 * What stays in the app, being what the others work with, not a thing to add: the line of words new text is (its
 * looks and animations are things of the packs), and an animation's "none" (the inspector's own, there with no pack).
 * @param {Built} it
 */
export const STAYS = (it) => it.id === 'text/text' || (it.kind === 'textmotion' && it.id.endsWith('-none'));

/**
 * The library's things and groups, as the package has them (none of the Community's): every catalog's, and the
 * covers' looks (covers/covers.json, each a thing `covers/<id>` of the category `cover`, its group frame or design).
 */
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
  const covers = join(root, 'covers', 'covers.json');
  if (existsSync(covers)) {
    for (const look of /** @type {{ items: Array<Record<string, any>> }} */ (JSON.parse(readFileSync(covers, 'utf8'))).items) {
      items.push({ ...look, id: `covers/${look.id}`, cat: 'cover', group: look.group, kind: 'cover', name: look.name });
    }
  }
  return { items, groups };
}

/**
 * A thing's name in the Community: `<category>/<slug>`, the emoji, text styles and shapes told apart from pages of the
 * same name, a clip's animation an `animation`.
 * @param {Built} it
 */
export function communityId(it) {
  const last = it.id.split('/').pop()?.replace(/\.(m4a|mp3)$/, '') ?? '';
  if (it.id.startsWith('stickers/emoji/')) return `sticker/emoji-${last}`;
  if (it.kind === 'textstyle') return `text/style-${last}`;
  if (it.cat === 'layer') return `sticker/shape-${last}`;
  if (it.kind === 'motion' && it.place !== 'cut') return `animation/${last}`;
  return `${it.cat}/${last}`;
}

/** @typedef {{ id: string, name: Record<string, string>, items: string[] }} Part */
/** @typedef {{ slug: string, name: Record<string, string>, about: string, license?: string, starter?: false, sections?: Part[], items?: string[] }} PackPlan */

/** library/packs.json: OpenFilm's packs in the Community. @returns {PackPlan[]} */
export const packsPlanned = (root = LIBRARY) => JSON.parse(readFileSync(join(root, 'packs.json'), 'utf8')).packs;
/** A pack's things, its parts' in order. @param {PackPlan} pack */
export const thingsOf = (pack) => pack.sections ? pack.sections.flatMap((sec) => sec.items) : pack.items ?? [];

/**
 * Every thing's id in the Community: the one library/moved.json gave it (`named`), else a new one, apart from every
 * other (`taken`, the Community's ids: a second of a name is `-2`). And where each thing of the packs (`planned`, by
 * Community id) comes from: a thing of the library (`from`, its Built), or none (one of `with`'s). What the library has
 * and no pack names, or what a pack names and nothing has, is a mistake: it throws.
 * @param {Built[]} items @param {Set<string>} taken @param {PackPlan[]} planned @param {Record<string, string>} [named] @param {Set<string>} [extra]
 */
export function plan(items, taken, planned, named = {}, extra = new Set()) {
  /** @type {Map<string, string>} */ const ids = new Map();
  const used = new Set([...taken, ...Object.values(named)]);
  for (const it of [...items].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (STAYS(it)) continue;
    if (named[it.id]) { ids.set(it.id, named[it.id]); continue; }
    const want = communityId(it);
    let id = want;
    for (let n = 2; used.has(id); n++) id = `${want}-${n}`;
    used.add(id);
    ids.set(it.id, id);
  }
  /** @type {Map<string, Built>} */ const from = new Map(items.filter((it) => ids.has(it.id)).map((it) => [/** @type {string} */ (ids.get(it.id)), it]));
  const listed = planned.flatMap(thingsOf);
  const seen = new Set();
  const twice = listed.find((id) => seen.size === seen.add(id).size);
  if (twice) throw new Error(`library-export: ${twice} is in two packs (library/packs.json)`);
  const none = listed.find((id) => !from.has(id) && !extra.has(id));
  if (none) throw new Error(`library-export: library/packs.json names ${none}, which neither the library nor --with has`);
  const inPacks = new Set(listed);
  const left = [...from.keys()].find((id) => !inPacks.has(id));
  if (left) throw new Error(`library-export: ${left} (${from.get(left)?.id}) is in no pack (library/packs.json)`);
  return { ids, from };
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
 * @param {Built} it @param {string} id @param {{ root: string, cache: string, music?: (id: string) => string }} where
 * @returns {{ item: Record<string, unknown>, files: Array<{ path: string, from?: string, text?: string }> }}
 */
export function thingOf(it, id, { root, cache, music }) {
  const name = Object.fromEntries(LANGS.map((l) => [l, String(it.name?.[l] ?? it.name?.en ?? id).slice(0, 60)]));
  const emoji = it.id.startsWith('stickers/emoji/');
  const audio = it.kind === 'sound';
  /* its category is its name's in the Community (a room tone was music here, and is a sound there) */
  const cat = id.slice(0, id.indexOf('/'));
  const words = (it.tags ?? []).slice(0, 5).join(', ');
  const about = String(it.about ?? '').trim() || (emoji ? `The ${name.en} emoji, from Microsoft's Fluent Emoji.`
    : audio ? `${name.en}, ${cat === 'music' ? 'a music track' : 'a sound effect'}${words ? `: ${words}` : ''}.` : `${name.en}.`);
  const own = /** @type {Record<string, unknown>} */ ({});
  for (const k of ['src', 'vars', 'grade', 'w', 'h', 'fit', 'idle', 'still', 'low', 'place', 'lap', 'motion', 'slots', 'energy', 'bpm', 'loop', 'fade']) if (it[k] !== undefined) own[k] = it[k];
  /* a template's music, by its name in the Community */
  if (typeof it.music === 'string' && music) own.uses = [music(it.music)];
  if (it.kind === 'group') delete own.src;
  /* a fade plays over a cut; a text animation is of its moment (its group: in, loop, out) */
  if (it.kind === 'fade') own.place = 'cut';
  if (it.kind === 'textmotion') own.slot = it.group;
  /* a cover's look: its page under files/, what of it the person changes, over the picture or a design, the films it suits */
  if (it.kind === 'cover') {
    for (const k of Object.keys(own)) delete own[k];
    Object.assign(own, { src: String(it.src).split('/').pop(), props: it.props, layout: it.group, ...(Array.isArray(it.categories) ? { suits: it.categories } : {}) });
  }
  /** @type {Array<{ path: string, from?: string, text?: string }>} */ const files = [];
  if (audio) {
    /* its file, its waveform beside it, a piece of music's cover: as the Community names them */
    const base = `community-${id.replace('/', '-')}`;
    const at = (/** @type {string} */ rel) => (existsSync(join(root, rel)) ? join(root, rel) : join(cache, rel));
    const file = at(it.id);
    const wave = at(it.id.replace(/([^/]+)\.[^./]+$/, 'waves/$1.png'));
    if (!existsSync(file) || !existsSync(wave)) throw new Error(`${it.id}: its file or waveform is not on this computer (--fetch)`);
    files.push({ path: `${base}.${it.id.split('.').pop()}`, from: file }, { path: `waves/${base}.png`, from: wave });
    if (typeof it.cover === 'string' && cat === 'music') {
      if (!existsSync(at(it.cover))) throw new Error(`${it.id}: its cover is not on this computer (--fetch)`);
      files.push({ path: 'cover.jpg', from: at(it.cover) });
    }
  } else if (it.kind === 'page' || it.kind === 'group') {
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
  } else if (it.kind === 'motion' || it.kind === 'fade' || it.kind === 'textmotion') {
    for (const path of ['poster.jpg', 'preview.mp4']) if (existsSync(join(root, it.id, path))) files.push({ path, from: join(root, it.id, path) });
    if (!files.length) throw new Error(`${it.id}: no poster`);
  } else if (it.kind === 'cover') {
    files.push({ path: `files/${own.src}`, from: join(root, 'covers', String(it.src)) }, { path: 'poster.jpg', from: join(root, 'covers', String(it.poster)) });
  }
  const tags = it.kind === 'cover' && !it.tags ? it.categories : it.tags;
  const item = {
    id, version: 1, name, about: about.slice(0, 300), tags: tagsOf(tags), durationMs: Number.isInteger(it.durationMs) ? it.durationMs : 0,
    license: emoji ? 'MIT' : 'CC0-1.0', source: emoji ? EMOJI_SOURCE : audio ? OWN_SOURCE : AI_SOURCE, ...(emoji ? { credit: EMOJI_CREDIT } : {}), ...own,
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
  const withAt = opt('--with');
  const catalog = catalogAt ? JSON.parse(readFileSync(catalogAt, 'utf8'))
    : await fetch('https://openfilm.dev/library/community/v1/catalog.json', { signal: AbortSignal.timeout(30_000) }).then((r) => { if (!r.ok) throw new Error(`the Community's catalog: ${r.status}`); return r.json(); });
  const { items } = builtIn();
  const planned = packsPlanned();
  const movedAt = join(LIBRARY, 'moved.json');
  const before = existsSync(movedAt) ? JSON.parse(readFileSync(movedAt, 'utf8')) : { items: {} };
  /* the things of --with, by id: each its folder */
  /** @type {Map<string, string>} */ const extra = new Map();
  if (withAt) {
    const base = join(resolve(withAt), 'items');
    for (const cat of readdirSync(base)) for (const slug of readdirSync(join(base, cat))) if (existsSync(join(base, cat, slug, 'item.json'))) extra.set(`${cat}/${slug}`, join(base, cat, slug));
  }
  const { ids, from } = plan(items, takenIds(catalog), planned, before.items ?? {}, new Set(extra.keys()));
  const { fetchLibrary, libraryCache } = await import('../studio/server/library.mjs');
  if (args.includes('--fetch')) {
    /* the published parts: each emoji's bundle, each sound's and piece of music's file and waveform, the music's covers */
    const parts = [...new Set(items.flatMap((it) => it.id.startsWith('stickers/emoji/') ? [it.id]
      : it.id.startsWith('audio/') ? [it.id, it.id.replace(/([^/]+)\.[^./]+$/, 'waves/$1.png'), ...(typeof it.cover === 'string' ? [it.cover] : [])] : []))];
    let done = 0;
    for (let i = 0; i < parts.length; i += 16) {
      // eslint-disable-next-line no-await-in-loop
      const got = await Promise.all(parts.slice(i, i + 16).map((rel) => fetchLibrary(rel)));
      got.forEach((at, j) => { if (!at) console.log(`not fetched: ${parts[i + j]}`); });
      done += got.length;
      if (done % 1000 < 16) console.log(`fetched: ${done}/${parts.length}`);
    }
  }
  const root = resolve(out);
  rmSync(join(root, 'items'), { recursive: true, force: true });
  rmSync(join(root, 'packs'), { recursive: true, force: true });
  rmSync(join(root, 'held.json'), { force: true });
  mkdirSync(join(root, 'packs'), { recursive: true });
  const where = { root: LIBRARY, cache: libraryCache(), music: (/** @type {string} */ old) => /** @type {string} */ (ids.get(old) ?? old) };
  /** @type {string[]} */ const starter = [];
  let things = 0, bytes = 0;
  for (const pack of planned) {
    for (const id of thingsOf(pack)) {
      const dir = join(root, 'items', ...id.split('/'));
      const it = from.get(id);
      if (!it) {
        /* one of --with's: as it is, its files checked */
        const was = /** @type {string} */ (extra.get(id));
        const item = JSON.parse(readFileSync(join(was, 'item.json'), 'utf8'));
        if (item.id !== id) throw new Error(`${was}: its item.json says ${item.id}`);
        for (const f of item.files) {
          const at = join(dir, ...f.path.split('/'));
          mkdirSync(dirname(at), { recursive: true });
          copyFileSync(join(was, ...f.path.split('/')), at);
          const data = readFileSync(at);
          if (data.length !== f.bytes || sha(data) !== f.sha256) throw new Error(`${id}: ${f.path} is not the file its item.json says`);
          bytes += data.length;
        }
        mkdirSync(dir, { recursive: true });
        writeFileSync(join(dir, 'item.json'), `${JSON.stringify(item, null, 2)}\n`);
        things += 1;
        continue;
      }
      const { item, files } = thingOf(it, id, where);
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
    const count = thingsOf(pack).length;
    writeFileSync(join(root, 'packs', `${pack.slug}.json`), `${JSON.stringify({
      id: pack.slug, version: 1, name: pack.name, about: `${pack.about} ${count.toLocaleString('en')} in all.`.slice(0, 300),
      license: pack.license ?? 'CC0-1.0', items: thingsOf(pack), ...(pack.sections ? { sections: pack.sections } : {}),
    }, null, 2)}\n`);
    if (pack.starter !== false) starter.push(pack.slug);
  }
  /* what a new OpenFilm has: every pack but those said not to be (a media pack, kept as a folder when saved) */
  writeFileSync(join(root, 'starter.json'), `${JSON.stringify(starter, null, 2)}\n`);
  /* what the library's things and packs are called in the Community: a group of before, or a pack of the catalog's
     whose things are all OpenFilm's now, is the packs its things went into */
  const packOf = new Map(planned.flatMap((pack) => thingsOf(pack).map((id) => [id, `openfilm/${pack.slug}`])));
  /** @type {Map<string, Set<string>>} */ const went = new Map();
  for (const it of items) {
    const id = ids.get(it.id);
    if (!id || !it.group) continue;
    const key = `openfilm/${it.cat}/${it.group}`;
    went.set(key, (went.get(key) ?? new Set()).add(/** @type {string} */ (packOf.get(id))));
  }
  for (const p of /** @type {{ packs?: { id: string, by?: string, items: string[] }[] }} */ (catalog).packs ?? []) {
    const by = String(p.by ?? 'openfilm').toLowerCase();
    if (by === 'openfilm' || !p.items.length || !p.items.every((id) => packOf.has(id))) continue;
    went.set(`${by}/${p.id}`, new Set(p.items.map((id) => /** @type {string} */ (packOf.get(id)))));
  }
  const moved = {
    version: 1,
    items: Object.fromEntries([...ids].sort((a, b) => (a[0] < b[0] ? -1 : 1))),
    packs: Object.fromEntries([...went].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([key, to]) => [key, [...to].sort()])),
  };
  writeFileSync(movedAt, `${JSON.stringify(moved, null, 1)}\n`);
  console.log(`${planned.length} packs (${starter.length} starter), ${things} things, ${(bytes / 1e6).toFixed(1)} MB in ${root}; library/moved.json: ${ids.size} things, ${went.size} packs of before`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
