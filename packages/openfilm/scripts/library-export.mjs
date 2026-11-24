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
 *   --fetch    the published parts not on this computer yet (the emoji, the sounds and music) fetched first
 *   --also     a name whose packs become @openfilm's too (community:reassign): moved.json says so
 *
 * What it is not: what the editor itself is made of stays in the app (CAPABILITY: its fades, its line of words and the
 * text's and clips' animations its inspectors list, its shapes, the filter's layer). Each thing says where it came from:
 * OpenFilm's pages, looks and styles were written by AI agents (the model was not recorded); its sounds and music are
 * its own; the emoji are Microsoft's Fluent Emoji, under MIT, its notice with each. A template names the music it plays
 * (`uses`), a thing of its own in the Community.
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
/** OpenFilm's sounds and music: its own. */
export const OWN_SOURCE = { kind: 'own' };
export const EMOJI_CREDIT = 'Fluent Emoji © Microsoft Corporation, MIT License';

/** @typedef {{ id: string, cat: string, group: string, kind: string, name: Record<string, string>, about?: string, tags?: string[], durationMs?: number, [k: string]: unknown }} Built */

/** What the editor is made of: it stays in the app. @param {Built} it */
export const CAPABILITY = (it) => it.kind === 'fade' || it.kind === 'textmotion' || (it.kind === 'motion' && it.place !== 'cut') || it.id === 'text/text' || it.cat === 'layer';
/** What waits, and why: nothing now (the sounds and music are OpenFilm's own). @param {Built} _it @returns {string | null} */
export const HELD = (_it) => null;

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

/** A name in each language. @param {string} en @param {string} zh @param {string} ja @param {string} ko @param {string} es */
const said = (en, zh, ja, ko, es) => ({ en, 'zh-CN': zh, ja, ko, es });
const isEmoji = (/** @type {Built} */ it) => it.id.startsWith('stickers/emoji/');

/**
 * OpenFilm's packs in the Community: one for each kind of thing, a line of that kind's side bar (its first level), the
 * library's groups its parts (`sections`, the second level). The emoji, Microsoft's under MIT, are a pack of their own,
 * and so are the text's looks (word art) apart from its templates, as the text's side bar has them apart.
 * @type {Array<{ slug: string, of: (it: Built) => boolean, name: Record<string, string>, word: string, license?: string }>}
 */
export const PACKS = [
  { slug: 'transitions', of: (it) => it.cat === 'transition', word: 'transitions', name: said('OpenFilm Transitions', 'OpenFilm 转场', 'OpenFilm トランジション', 'OpenFilm 트랜지션', 'Transiciones de OpenFilm') },
  { slug: 'effects', of: (it) => it.cat === 'effect', word: 'effects', name: said('OpenFilm Effects', 'OpenFilm 特效', 'OpenFilm エフェクト', 'OpenFilm 효과', 'Efectos de OpenFilm') },
  { slug: 'text-templates', of: (it) => it.cat === 'text' && it.kind === 'page', word: 'text templates', name: said('OpenFilm Text Templates', 'OpenFilm 文字模板', 'OpenFilm テキストテンプレート', 'OpenFilm 텍스트 템플릿', 'Plantillas de texto de OpenFilm') },
  { slug: 'word-art', of: (it) => it.cat === 'text' && it.kind === 'textstyle', word: 'text looks', name: said('OpenFilm Word Art', 'OpenFilm 花字', 'OpenFilm 文字スタイル', 'OpenFilm 텍스트 스타일', 'Estilos de texto de OpenFilm') },
  { slug: 'stickers', of: (it) => it.cat === 'sticker' && !isEmoji(it), word: 'animated stickers', name: said('OpenFilm Stickers', 'OpenFilm 贴纸', 'OpenFilm ステッカー', 'OpenFilm 스티커', 'Stickers de OpenFilm') },
  { slug: 'emoji', of: isEmoji, word: 'emoji', license: 'MIT', name: said('Fluent Emoji', 'Fluent Emoji 表情', 'Fluent Emoji 絵文字', 'Fluent Emoji 이모지', 'Emoji Fluent') },
  { slug: 'filters', of: (it) => it.cat === 'filter', word: 'filters', name: said('OpenFilm Filters', 'OpenFilm 滤镜', 'OpenFilm フィルター', 'OpenFilm 필터', 'Filtros de OpenFilm') },
  { slug: 'sounds', of: (it) => it.cat === 'sound', word: 'sound effects', name: said('OpenFilm Sound Effects', 'OpenFilm 音效', 'OpenFilm 効果音', 'OpenFilm 효과음', 'Efectos de sonido de OpenFilm') },
  { slug: 'music', of: (it) => it.cat === 'music', word: 'music tracks', name: said('OpenFilm Music', 'OpenFilm 音乐', 'OpenFilm ミュージック', 'OpenFilm 음악', 'Música de OpenFilm') },
  { slug: 'templates', of: (it) => it.cat === 'template', word: 'templates', name: said('OpenFilm Templates', 'OpenFilm 模板', 'OpenFilm テンプレート', 'OpenFilm 템플릿', 'Plantillas de OpenFilm') },
];

/**
 * Every thing's id in the Community and every pack's, OpenFilm's own named apart from what is there already (`taken`,
 * the Community's ids: a second of a name is `-2`). Each pack's parts are the library's groups it holds, in the order
 * the library has them (`order`, `<category>/<group>`), each its things in theirs.
 * @param {Built[]} items @param {Set<string>} taken @param {string[]} [order]
 */
export function plan(items, taken, order = []) {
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
  const rank = (/** @type {Built} */ it) => { const at = order.indexOf(`${it.cat}/${it.group}`); return at < 0 ? order.length : at; };
  /** @type {Array<{ slug: string, name: Record<string, string>, word: string, license: string, items: Built[], sections: Array<{ cat: string, group: string, items: Built[] }> }>} */
  const packs = [];
  for (const kind of PACKS) {
    const mine = items.filter((it) => ids.has(it.id) && kind.of(it));
    if (!mine.length) continue;
    /** @type {Map<string, { cat: string, group: string, items: Built[] }>} */ const parts = new Map();
    for (const it of [...mine].sort((a, b) => rank(a) - rank(b))) {
      const key = `${it.cat}/${it.group}`;
      const part = parts.get(key) ?? { cat: it.cat, group: it.group, items: [] };
      part.items.push(it);
      parts.set(key, part);
    }
    const sections = [...parts.values()];
    packs.push({ slug: kind.slug, name: kind.name, word: kind.word, license: kind.license ?? 'CC0-1.0', items: sections.flatMap((p) => p.items), sections });
  }
  if (packs.flatMap((p) => p.items).length !== ids.size) throw new Error('library-export: a thing in no pack (PACKS names every kind)');
  return { ids, packs };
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
  const words = (it.tags ?? []).slice(0, 5).join(', ');
  const about = String(it.about ?? '').trim() || (emoji ? `The ${name.en} emoji, from Microsoft's Fluent Emoji.`
    : audio ? `${name.en}, ${it.cat === 'music' ? 'a music track' : 'a sound effect'}${words ? `: ${words}` : ''}.` : `${name.en}.`);
  const own = /** @type {Record<string, unknown>} */ ({});
  for (const k of ['src', 'vars', 'grade', 'w', 'h', 'fit', 'idle', 'still', 'low', 'place', 'lap', 'motion', 'slots', 'energy', 'bpm', 'loop']) if (it[k] !== undefined) own[k] = it[k];
  /* a template's music, by its name in the Community */
  if (typeof it.music === 'string' && music) own.uses = [music(it.music)];
  if (it.kind === 'group') delete own.src;
  /** @type {Array<{ path: string, from?: string, text?: string }>} */ const files = [];
  if (audio) {
    /* its file, its waveform beside it, a piece of music's cover: as the Community names them */
    const base = `community-${id.replace('/', '-')}`;
    const at = (/** @type {string} */ rel) => (existsSync(join(root, rel)) ? join(root, rel) : join(cache, rel));
    const file = at(it.id);
    const wave = at(it.id.replace(/([^/]+)\.[^./]+$/, 'waves/$1.png'));
    if (!existsSync(file) || !existsSync(wave)) throw new Error(`${it.id}: its file or waveform is not on this computer (--fetch)`);
    files.push({ path: `${base}.${it.id.split('.').pop()}`, from: file }, { path: `waves/${base}.png`, from: wave });
    if (typeof it.cover === 'string') {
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
  } else if (it.kind === 'motion') {
    for (const path of ['poster.jpg', 'preview.mp4']) if (existsSync(join(root, it.id, path))) files.push({ path, from: join(root, it.id, path) });
  }
  const item = {
    id, version: 1, name, about: about.slice(0, 300), tags: tagsOf(it.tags), durationMs: Number.isInteger(it.durationMs) ? it.durationMs : 0,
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
  const also = opt('--also')?.toLowerCase();
  const catalog = catalogAt ? JSON.parse(readFileSync(catalogAt, 'utf8'))
    : await fetch('https://openfilm.dev/library/community/v1/catalog.json', { signal: AbortSignal.timeout(30_000) }).then((r) => { if (!r.ok) throw new Error(`the Community's catalog: ${r.status}`); return r.json(); });
  const { items, groups } = builtIn();
  const { ids, packs } = plan(items, takenIds(catalog), [...groups.keys()]);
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
  mkdirSync(join(root, 'packs'), { recursive: true });
  const where = { root: LIBRARY, cache: libraryCache(), music: (/** @type {string} */ old) => /** @type {string} */ (ids.get(old) ?? old) };
  /** @type {Array<{ id: string, why: string }>} */ const held = [];
  /** @type {string[]} */ const starter = [];
  let things = 0, bytes = 0;
  for (const pack of packs) {
    const why = HELD(pack.items[0]);
    if (why) { for (const it of pack.items) held.push({ id: /** @type {string} */ (ids.get(it.id)), why }); continue; }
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
    /* its parts: the library's groups, each named as the library names it (one group alone is the pack, no parts) */
    const sections = pack.sections.length > 1 ? pack.sections.map((sec) => {
      const named = groups.get(`${sec.cat}/${sec.group}`) ?? {};
      return { id: sec.group, name: Object.fromEntries(LANGS.map((l) => [l, String(named[l] ?? named.en ?? sec.group).slice(0, 60)])), items: sec.items.map((it) => ids.get(it.id)) };
    }) : undefined;
    const emoji = pack.slug === 'emoji';
    const count = `${pack.items.length.toLocaleString('en')} of them${sections ? ` in ${sections.length} kinds` : ''}`;
    writeFileSync(join(root, 'packs', `${pack.slug}.json`), `${JSON.stringify({
      id: pack.slug, version: 1, name: pack.name,
      about: emoji ? `Microsoft's Fluent Emoji as stickers for any film: ${count}.` : `OpenFilm's own ${pack.word}: ${count}, free for any film.`,
      license: pack.license, items: pack.items.map((it) => ids.get(it.id)), ...(sections ? { sections } : {}),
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
      ...packs.flatMap((p) => p.sections.map((sec) => [`openfilm/${sec.cat}/${sec.group}`, `openfilm/${p.slug}`])),
      ...(also ? (/** @type {{ packs?: { id: string, by: string }[] }} */ (catalog).packs ?? []).filter((p) => p.by.toLowerCase() === also).map((p) => [`${also}/${p.id}`, `openfilm/${p.id}`]) : []),
    ]),
  };
  writeFileSync(join(LIBRARY, 'moved.json'), `${JSON.stringify(moved, null, 1)}\n`);
  console.log(`${starter.length} packs, ${things} things, ${(bytes / 1e6).toFixed(1)} MB in ${root}; held: ${held.length}; library/moved.json: ${ids.size} things, ${packs.length} packs`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
