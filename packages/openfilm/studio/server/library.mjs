// @ts-check
/**
 * OpenFilm's library: the transitions, effects, text, stickers, looks and sounds that come with OpenFilm (library/ in
 * this package), read-only, shown in the assets drawer beside the project's media and Saved.
 *
 *   library/index.json   what is in it: each thing's id (its place in library/), its category and group, its name in
 *                        each language, and what it is —
 *                          page   a bundle as Saved keeps one (saved.json, files/, poster.jpg, preview.mp4)
 *                          sound  a file (sounds/<name>.m4a), its waveform in sounds/waves/<name>.png
 *                          look   a CSS `filter`, written into a clip's style
 *                          fade   one of Studio's transitions (ui lib/transitions), made of fades
 *                        and, for a thing someone sent to the library, `by`: their GitHub name (the drawer shows it
 *                        as the community's; without it, a thing is OpenFilm's own)
 *   library/<id>/…       the things themselves
 *   library/stickers.json  emoji stickers, each a bundle under stickers/emoji/ (published with the library likewise)
 *   library/audio.json   more sounds and music, as index.json says its own (`audio/<sfx|music>/<name>.mp3`, each with its
 *                        waveform beside it in waves/), the files published with the library rather than kept in git
 *                        (fetchLibrary: fetched on first use, like the voices' samples and the emoji stickers)
 *   library/voices.json  the voices to speak a voice-over in: the ready-made voices of the voice-over services OpenFilm
 *                        offers, each with its service's own sample (voices/<service>/<voice>.m4a); made by
 *                        scripts/library-voices.mjs from those services' own lists
 *
 * The things the person starred are kept in the shared prefs.json (`libraryFavorites`, their ids), so every OpenFilm on
 * this computer shows the same ones.
 *
 * OpenFilm's own things are moving into the Community, as @openfilm's packs (community-library.mjs):
 * library/moved.json says what each is called there (`items`, its id → `<category>/<slug>`; `packs`, a group or pack of
 * before → the Community's packs its things are in now, one or more). A thing of this folder the Community has is shown
 * as the Community's, not twice; nothing of it is the app's own once the Community has it (the editor's fades, text and
 * clip animations, shapes and covers' looks are @openfilm's packs too); only the line of words new text is stays. The
 * packs in the person's library (`libraryInstalled`) start as what they had: the Community's they added
 * (`libraryAdded`, which older OpenFilms keep reading), and the starter packs (OpenFilm's, what a new OpenFilm has) but
 * those of which they had taken out everything before. Each starter pack is given once (`libraryOffered`): one taken out
 * never comes back, and one the Community starts after that is offered (newDefaults), not put in.
 *
 * A thing is taken into a project as a thing of Saved is (saved.mjs takeSaved), by its path `openfilm/<id>`: copied,
 * a bundle's files to `saved/openfilm/<id as one name>/` there (`effects-snow`), a file into assets/. Nothing here is
 * ever written.
 */
import { createWriteStream, existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { communityCatalog, communityReady, fetchCommunity, isCommunity, refreshCommunity, streamCommunity, useCommunityCache } from './community-library.mjs';
import { savedRoot, setSharedPref, sharedHome, sharedPref } from '../../src/locations.mjs';
import { SKILL_UID } from '../../src/skills.mjs';
import { ownVoiceKeys } from './voice-store.mjs';
import { DOUBAO_PAIRS } from './providers/doubao-dialogue.mjs';
import { doubaoSampleUrl } from './providers/doubao-samples.mjs';

export { refreshCommunity };

/** What a path names the library by (`openfilm/<id>`), as `saved/` names Saved. */
export const BUILT_IN = 'openfilm';

/** The library's folder. */
export const builtInRoot = () => process.env.OPENFILM_BUILT_IN_LIBRARY || fileURLToPath(new URL('../../library', import.meta.url));

/**
 * The library's parts too big to come with the package (git-ignored, left out of npm): its sounds and music (`audio/`),
 * its voices' samples (`voices/`), its emoji stickers (`stickers/emoji/`), the models Local services runs (`models/`,
 * src/local-models.mjs), each template's example with its music (`examples/`). Each is fetched on first use from the
 * library's host and kept in the shared home, once for every OpenFilm on this computer; a bundle (a sticker) comes
 * with the list of its files, `files.json` beside it there, written when the library is published.
 */
const PUBLISHED = ['audio/', 'voices/', 'stickers/emoji/', 'models/', 'examples/'];
/** A place in the library: names of letters, digits, dots, dashes and underscores, between slashes. */
const SAFE_PLACE = /^[\w.-]+(?:\/[\w.-]+)*$/;

/** Where the published parts come from: openfilm.dev's library, which sends each person to the copy nearest them. */
const libraryHost = () => (process.env.OPENFILM_LIBRARY_URL || 'https://openfilm.dev/library').replace(/\/+$/, '');

/** Where the fetched ones are kept. */
export const libraryCache = () => process.env.OPENFILM_LIBRARY_CACHE || join(sharedHome(), 'library');
useCommunityCache(libraryCache);

/**
 * A place under one of the library's folders, as a path: never one that leaves it (`..`, an absolute path, a link out
 * of it). Not files.mjs's `inside`, whose project rules (and what it loads) a search has no need of.
 * @param {string} root @param {string} rel
 */
function inside(root, rel) {
  if (!rel || rel.includes('\0')) throw new Error('which file?');
  const at = resolve(root, normalize(rel.split('/').join(sep)));
  const back = relative(root, at);
  const out = (/** @type {string} */ path) => !path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path);
  if (out(back) || (existsSync(at) && out(relative(realpathSync(root), realpathSync(at))))) throw new Error(`${rel} is not in the library`);
  return at;
}

/** A place of the library on this computer: in the package, else among the fetched ones; null for neither. */
function located(/** @type {string} */ rel) {
  for (const root of [builtInRoot(), libraryCache()]) {
    let at;
    try { at = inside(root, rel); } catch { return null; }
    if (existsSync(at)) {
      /* A failed bundle stays resumable, but is not offered as complete. Older complete caches need no marker. */
      if (root === libraryCache() && statSync(at).isDirectory() && existsSync(join(at, '.partial'))) continue;
      return at;
    }
  }
  return null;
}

/** @type {Map<string, Promise<string | null>>} */
const fetching = new Map();
/** @type {Map<string, Promise<void>>} A bundle and its card's poster can ask for the same file concurrently. */
const filesFetching = new Map();

/** @param {string} rel */
function fetchFile(rel) {
  const pending = filesFetching.get(rel);
  if (pending) return pending;
  if (located(rel)) return Promise.resolve();
  const job = downloadFile(rel).finally(() => filesFetching.delete(rel));
  filesFetching.set(rel, job);
  return job;
}

/** One file of the published library into the cache: whole or not at all. */
async function downloadFile(/** @type {string} */ rel) {
  /* Doubao's official previews use the same local player/cache as the published library. Keep their verified
     public source in the catalog so a new release works before its previews have been mirrored to our host. */
  const source = officialVoiceSample(rel);
  /* a model is a hundred megabytes: time for a slow line */
  const res = await fetch(source ?? `${libraryHost()}/${rel.split('/').map(encodeURIComponent).join('/')}`, {
    signal: AbortSignal.timeout(rel.startsWith('models/') ? 30 * 60_000 : 60_000), ...(source ? { redirect: 'error' } : {}),
  });
  if (!res.ok) throw new Error(`the library's ${rel} came back ${res.status}`);
  if (source && (!/^audio\//i.test(res.headers.get('content-type') ?? '') || Number(res.headers.get('content-length') ?? 0) > (20 << 20))) throw new Error('The voice service returned no playable sample.');
  const at = inside(libraryCache(), rel);
  await mkdir(dirname(at), { recursive: true });
  const part = `${at}.part-${process.pid}`;
  /* written as it comes: how far a model is can be read off its size (local-models.mjs) */
  try {
    const stream = Readable.fromWeb(/** @type {import('node:stream/web').ReadableStream} */ (res.body));
    if (source) {
      let size = 0;
      await pipeline(stream, async function* (chunks) {
        for await (const chunk of chunks) {
          size += chunk.length;
          if (size > (20 << 20)) throw new Error('The voice sample exceeded 20 MB.');
          yield chunk;
        }
      }, createWriteStream(part));
    } else await pipeline(stream, createWriteStream(part));
  } catch (e) {
    await rm(part, { force: true });
    throw e;
  }
  await rename(part, at);
}

/**
 * A place of the library on this computer (a file, or a bundle's folder), fetched first when it is a published part
 * not fetched yet; null when it is neither here nor fetchable (offline, or no such thing).
 */
export function fetchLibrary(/** @type {unknown} */ rel) {
  if (typeof rel !== 'string' || !rel || !SAFE_PLACE.test(rel) || rel.split('/').some((part) => part === '..' || part === '.')) return Promise.resolve(null);
  if (isCommunity(rel)) return fetchCommunity(libraryCache(), rel);
  const was = fetching.get(rel);
  if (was) return was;
  const here = located(rel);
  if (here || !PUBLISHED.some((part) => rel.startsWith(part))) return Promise.resolve(here);
  const job = (async () => {
    try {
      /* a file has a name with a dot; a bundle is a folder, its files listed beside it */
      if (/\.[a-z0-9]+$/i.test(rel)) await fetchFile(rel);
      else {
        const res = await fetch(`${libraryHost()}/${rel.split('/').map(encodeURIComponent).join('/')}/files.json`, { signal: AbortSignal.timeout(30_000) });
        if (!res.ok) return null;
        const files = /** @type {unknown} */ (await res.json());
        if (!Array.isArray(files)) return null;
        const folder = inside(libraryCache(), rel);
        await mkdir(folder, { recursive: true });
        await writeFile(join(folder, '.partial'), '');
        for (const file of files) if (typeof file === 'string') await fetchFile(`${rel}/${file}`);
        await rm(join(folder, '.partial'), { force: true });
      }
      return located(rel);
    } catch {
      return null;
    } finally {
      fetching.delete(rel);
    }
  })();
  fetching.set(rel, job);
  return job;
}

/**
 * The kinds of the Community's things put in by what they say, not by files: a text style's or text animation's
 * variables, keyframes, a fade's name, a filter's grade. Their files (a poster, a sample) only show them.
 */
const SAID_ONLY = new Set(['textstyle', 'textmotion', 'motion', 'fade', 'look']);

/**
 * What of the library a thing needs here before it can be put in: its own file or bundle when that is a published part
 * (a sound, a piece of music, an emoji, a page of the Community's), and a template's music. None for what comes with
 * the package, nor for a thing of what it says alone (SAID_ONLY).
 * @param {{ id: string, kind?: string, music?: string }} item
 */
export function partsOf(item) {
  const own = (isCommunity(item.id) && !SAID_ONLY.has(String(item.kind))) || PUBLISHED.some((part) => item.id.startsWith(part));
  return [...(own ? [item.id] : []), ...(typeof item.music === 'string' ? [item.music] : [])];
}

/** Of the things `ids`, those not all here yet (to be fetched before they are put in). @param {unknown} ids */
export function notHere(ids) {
  if (!Array.isArray(ids)) return [];
  const byId = new Map((/** @type {{ items: { id: string, kind?: string, music?: string }[] }} */ (libraryIndex())).items.map((i) => [i.id, i]));
  return ids.filter((id) => {
    if (typeof id !== 'string') return false;
    const item = byId.get(id);
    if (item) return partsOf(item).some((rel) => isCommunity(rel) ? !communityReady(libraryCache(), rel) : !located(rel));
    /* The samples and examples are played directly and are not items in the add-to-project index. */
    return /^(voices|examples)\//.test(id) && SAFE_PLACE.test(id) && !id.split('/').some((part) => part === '..' || part === '.') && !located(id);
  });
}

/** Fetch an indexed asset's dependencies or a template's published preview. @param {unknown} id */
export async function fetchItem(id) {
  if (typeof id !== 'string') return false;
  if (isCommunity(id)) await refreshCommunity();
  const items = /** @type {{ items: { id: string, kind?: string, music?: string }[] }} */ (libraryIndex()).items;
  if (id.startsWith('examples/') && id.endsWith('.mp4')) {
    const template = items.find((item) => item.id === id.slice('examples/'.length, -'.mp4'.length) && item.kind === 'group');
    return Boolean(template && await fetchLibrary(id));
  }
  const item = items.find((i) => i.id === id);
  if (!item) return false;
  for (const rel of partsOf(item)) if (!(await fetchLibrary(rel))) return false;
  return true;
}

/** @type {Map<string, { mtime: number, value: unknown }>} */
const kept = new Map();

/** A JSON file of the library as it is (`empty` when there is none); read again when it changes. @param {string} name @param {unknown} empty */
function read(name, empty) {
  const file = join(builtInRoot(), name);
  if (!existsSync(file)) return empty;
  const mtime = statSync(file).mtimeMs;
  const was = kept.get(file);
  if (was?.mtime === mtime) return was.value;
  const value = JSON.parse(readFileSync(file, 'utf8'));
  kept.set(file, { mtime, value });
  return value;
}

/**
 * The library's other catalogs, each written by its script or by hand: its things shown with the index's own. The
 * sounds and music (audio.json), the emoji (stickers.json), and each catalog in catalogs/ (stickers, effects,
 * transitions, text, templates made as pages), by its name.
 */
export const catalogFiles = () => ['audio.json', 'stickers.json',
  ...(existsSync(join(builtInRoot(), 'catalogs')) ? readdirSync(join(builtInRoot(), 'catalogs')).filter((f) => f.endsWith('.json')).sort().map((f) => `catalogs/${f}`) : [])];

/** @type {{ parts: unknown[], index: unknown } | null} */
let merged = null;

/**
 * The library's index: library/index.json, and the things of each other catalog with it (the sounds and music of
 * audio.json, the emoji of stickers.json): their groups after its own, their things after its own.
 */
export function libraryIndex() {
  const own = /** @type {{ version: number, groups: Record<string, unknown[]>, items: unknown[] }} */ (read('index.json', { version: 1, groups: {}, items: [] }));
  const more = /** @type {({ groups?: Record<string, { id: string }[]>, items?: unknown[] } | null)[]} */ (catalogFiles().map((name) => read(name, null)));
  const community = communityCatalog();
  const parts = [own, ...more, community];
  if (merged && merged.parts.length === parts.length && merged.parts.every((p, i) => p === parts[i])) return merged.index;
  /* a thing of this folder the Community has (as @openfilm's) is the Community's */
  const theirs = new Set(community.items.map((it) => it.cid).filter(Boolean));
  const to = movedItems();
  const kept = (/** @type {unknown} */ it) => !theirs.has(to.get(/** @type {{ id: string }} */ (it).id) ?? '');
  /* an animation of this folder says its moment as the Community's do (`slot`: in, loop, out; its group here) */
  const slotted = (/** @type {any} */ it) => (it.kind === 'textmotion' || (it.kind === 'motion' && it.place !== 'cut')) && !it.slot
    ? { ...it, slot: String(it.group).replace(/^clip-/, '') } : it;
  const groups = { ...own.groups };
  const items = own.items.filter(kept).map(slotted);
  for (const catalog of [...more, community]) {
    if (!catalog) continue;
    for (const [cat, list] of Object.entries(catalog.groups ?? {})) {
      const have = new Set((/** @type {{ id: string }[]} */ (groups[cat] ?? [])).map((g) => g.id));
      groups[cat] = [...(groups[cat] ?? []), ...list.filter((g) => !have.has(g.id))];
    }
    items.push(...(catalog === community ? catalog.items ?? [] : (catalog.items ?? []).filter(kept).map(slotted)));
  }
  merged = { parts, index: { ...own, groups, items, packs: packsOf(groups, items), starter: community.starter } };
  return merged.index;
}

/** library/moved.json: what each thing and pack of this folder is called in the Community. */
const moved = () => /** @type {{ items?: Record<string, string>, packs?: Record<string, string | string[]> }} */ (read('moved.json', { items: {}, packs: {} }));
/** @type {{ of: unknown, items: Map<string, string>, packs: Map<string, string[]> } | null} */
let movedMaps = null;
function movedOf() {
  const m = moved();
  if (movedMaps?.of !== m) {
    movedMaps = { of: m, items: new Map(Object.entries(m.items ?? {})),
      packs: new Map(Object.entries(m.packs ?? {}).map(([was, to]) => [was, (Array.isArray(to) ? to : [to]).filter((id) => typeof id === 'string')])) };
  }
  return movedMaps;
}
const movedItems = () => movedOf().items;
/**
 * The packs in the Community a pack of before is now (one of OpenFilm's groups `openfilm/<category>/<group>`, or a pack
 * of a name moved): the ones its things went into; itself when it did not move. @param {string} id @returns {string[]}
 */
export const movedPacks = (id) => movedOf().packs.get(id) ?? [id];
/** A pack's ids as it is now: the Community's packs it went into once the Community has them, else as it was. @param {string} id @returns {string[]} */
export function packsNow(id) {
  const to = movedOf().packs.get(id);
  const have = to?.filter((p) => communityCatalog().packs.some((c) => c.id === p));
  return have?.length ? have : [id];
}

/**
 * The names the person gave packs (prefs.mjs packNames), each on the pack it is now: a pack of before that went into
 * one pack, that pack's (a name is one pack's, so one that went into several keeps its old id, which names nothing);
 * a name already given the pack now stays.
 * @param {Record<string, string> | null} names @returns {Record<string, string> | null}
 */
export function packNamesNow(names) {
  if (!names) return names;
  const out = /** @type {Record<string, string>} */ ({});
  const moved = Object.entries(names).map(([id, name]) => { const now = packsNow(id); return /** @type {[string, string, string]} */ ([id, now.length === 1 ? now[0] : id, name]); });
  for (const [id, to, name] of moved) if (id === to) out[id] = name;
  for (const [id, to, name] of moved) if (id !== to && !(to in out)) out[to] = name;
  return out;
}

/**
 * OpenFilm's groups the person took out (`openfilm/<category>/<group>`), as packs now (`to`: packsNow, or movedPacks
 * for the Community's names before it has them). A pack now holds the things of one or more groups of before, so it is
 * out only when every one of those was taken out: one of several taken out leaves it in. (A maker's pack the person had
 * added whose things went into it puts it back in: libraryAdded.) Anything else is as it was.
 * @param {string[]} ids @param {(id: string) => string[]} [to]
 */
export function packsOut(ids, to = packsNow) {
  const out = new Set(ids);
  /** @type {Map<string, string[]>} */
  const before = new Map();
  for (const [was, now] of movedOf().packs) if (was.startsWith('openfilm/')) for (const id of now) before.set(id, [...(before.get(id) ?? []), was]);
  return [...new Set(ids.flatMap((id) => to(id).filter((now) => now === id || (before.get(now) ?? []).every((was) => out.has(was)))))];
}

/**
 * A thing of the library by any name it had: its id now; an id of OpenFilm's own it had before (`transitions/glitch`),
 * or its name in the Community (`transition/glitch`), the Community's thing it is; null when it is none of them.
 * @param {unknown} id @returns {string | null}
 */
export function resolveLibraryId(id) {
  if (typeof id !== 'string' || !id) return null;
  const { items } = /** @type {{ items: { id: string, cid?: string }[] }} */ (libraryIndex());
  if (items.some((it) => it.id === id)) return id;
  const cid = movedItems().get(id) ?? id;
  return items.find((it) => it.cid === cid)?.id ?? null;
}

/**
 * The library's packs: OpenFilm's own are its groups (`openfilm/<category>/<group>`, always there); the community's
 * come from its catalog (`<maker>/<name>`, each a group of every category it has things in), there once the person
 * adds them (libraryAdded).
 * @param {Record<string, unknown[]>} groups @param {unknown[]} items
 */
function packsOf(groups, items) {
  const community = communityCatalog().packs;
  const theirs = new Set(community.map((p) => p.id));
  /** @type {Map<string, number>} */
  const count = new Map();
  for (const item of /** @type {{ cat: string, group: string }[]} */ (items)) count.set(`${item.cat}\0${item.group}`, (count.get(`${item.cat}\0${item.group}`) ?? 0) + 1);
  const own = Object.entries(groups).flatMap(([cat, list]) => (/** @type {{ id: string, name: Record<string, string> }[]} */ (list))
    .filter((g) => !theirs.has(g.id) && count.get(`${cat}\0${g.id}`))
    .map((g) => ({ id: `openfilm/${cat}/${g.id}`, name: g.name, cats: [cat], group: g.id, count: count.get(`${cat}\0${g.id}`), official: true })));
  const byId = new Map(/** @type {{ id: string, cat: string }[]} */ (items).map((it) => [it.id, it.cat]));
  return [...own, ...community.map((p) => ({ ...p, group: p.id, cats: [...new Set(p.items.map((id) => byId.get(id)).filter(Boolean))], count: p.items.length }))];
}

/** Where the community's packs and things the person added are kept in the shared prefs.json: their ids (what an OpenFilm of before reads). */
const ADDED = 'libraryAdded';
/** The packs and things in the person's library now, OpenFilm's among them; the starter packs given to it once. */
const INSTALLED = 'libraryInstalled';
const OFFERED = 'libraryOffered';

/** OpenFilm's groups the person took out of the library (library-places.mjs, its shelf), as the Community's packs. */
function hiddenOfficial() {
  try {
    const raw = JSON.parse(readFileSync(join(savedRoot(), '.openfilm-shelf.json'), 'utf8'))?.hidden;
    return Array.isArray(raw) ? packsOut(raw.filter((k) => typeof k === 'string' && k.startsWith('pack:')).map((k) => k.slice(5)), movedPacks) : [];
  } catch { return []; }
}

/**
 * The packs and things in the person's library: the Community's they added, and OpenFilm's they have. The first time
 * the Community's starter packs are known here, they are put in, but those of OpenFilm's groups the person took out;
 * each is given once.
 */
export function libraryAdded() {
  const { starter } = communityCatalog();
  let stored = installedStored();
  if (starter.length && !Array.isArray(sharedPref(OFFERED))) {
    const out = new Set(hiddenOfficial());
    stored = [...new Set([...stored, ...starter.filter((id) => !out.has(id))])];
    setSharedPref(OFFERED, [...new Set([...starter, ...out])]);
    setSharedPref(INSTALLED, stored);
  }
  return addedIds(stored);
}

/** What is kept as in the library, every id, even one the catalog read now does not know (read offline from the seed). */
const installedStored = () => {
  const kept = sharedPref(INSTALLED);
  const ids = Array.isArray(kept) ? kept : sharedPref(ADDED);
  /* a pack by its names now: one moved (and the Community has it there) followed, into each pack its things went */
  return Array.isArray(ids) ? [...new Set(ids.filter((id) => typeof id === 'string' && id.length < 300).flatMap(packsNow))] : [];
};

export function setLibraryAdded(/** @type {unknown} */ ids) {
  const next = addedIds(ids);
  /* what the catalog read now does not know is kept as it was: it is not the person's to take out from here */
  const { packs, items } = communityCatalog();
  const known = new Set([...packs.map((p) => p.id), ...items.map((it) => it.id)]);
  const unknown = items.length ? installedStored().filter((id) => !known.has(id)) : [];
  setSharedPref(INSTALLED, [...new Set([...next, ...unknown])]);
  /* an OpenFilm of before keeps reading these: what it does not know it leaves out itself */
  setSharedPref(ADDED, next);
  return next;
}

/** The starter packs the Community started after this library was made: offered, not put in. */
export function newDefaults() {
  libraryAdded();
  const offered = sharedPref(OFFERED);
  return Array.isArray(offered) ? communityCatalog().starter.filter((id) => !offered.includes(id)) : [];
}

/** Starter packs offered and answered: `add`, put in the library; either way not offered again. @param {unknown} ids @param {boolean} add */
export function answerDefaults(ids, add) {
  const asked = Array.isArray(ids) ? ids.filter((id) => typeof id === 'string' && communityCatalog().starter.includes(id)) : [];
  const offered = sharedPref(OFFERED);
  setSharedPref(OFFERED, [...new Set([...(Array.isArray(offered) ? offered : []), ...asked])]);
  if (add && asked.length) setLibraryAdded([...libraryAdded(), ...asked]);
  return newDefaults();
}

/** Ids the community's catalog has: its packs' and its things'. Kept while it cannot be read (offline: nothing lost). */
function addedIds(/** @type {unknown} */ ids) {
  if (!Array.isArray(ids)) return [];
  const { packs, items } = communityCatalog();
  if (!items.length) return [...new Set(ids.filter((id) => typeof id === 'string' && id.length < 300))];
  const known = new Set([...packs.map((p) => p.id), ...items.map((it) => it.id)]);
  return [...new Set(ids.filter((id) => typeof id === 'string' && known.has(id)))];
}

/** The voices as library/voices.json has them: the services (each with its voice-over models) and their voices. */
export const libraryVoices = () => read('voices.json', { version: 1, providers: [], voices: [] });

/**
 * The voices with the pairs that speak a dialogue together (`pair`, its two `members`; doubao-dialogue.mjs): a pair's
 * id is its two voices' ("a+b"), as `openfilm get tts --voice` takes it.
 * @param {{ voices: object[] }} voices
 */
export function withPairs(voices) {
  return { ...voices, voices: [...voices.voices, ...DOUBAO_PAIRS.map((p) => ({ provider: 'doubao', id: p.id, name: p.name, description: p.description,
    gender: null, age: null, language: p.language, accent: null, tags: [], sample: p.sample, featured: true, uses: null, pair: true, members: p.members }))] };
}

/** Only an indexed public recording on the provider's own CDN, never an arbitrary URL supplied by the page. */
function officialVoiceSample(/** @type {string} */ rel) {
  if (!rel.startsWith('voices/doubao/')) return null;
  const voice = /** @type {{ voices: { provider: string, sample?: string, sampleSource?: string }[] }} */ (libraryVoices()).voices.find((v) => v.provider === 'doubao' && v.sample === rel);
  return typeof voice?.sampleSource === 'string' ? doubaoSampleUrl(voice.sampleSource) : null;
}

/** A voice's id among the starred things: `voice:<service>/<its id there>`. */
export const voiceKey = (/** @type {{ provider: string, id: string }} */ v) => `voice:${v.provider}/${v.id}`;

/** Every id a star can be on: the index's things and the voices. */
function starrable() {
  return new Set([
    ...(/** @type {{ items: { id: string }[] }} */ (libraryIndex())).items.map((item) => item.id),
    ...(/** @type {{ voices: { provider: string, id: string }[] }} */ (libraryVoices())).voices.map(voiceKey),
    ...ownVoiceKeys(),
    ...(/** @type {{ packs: { id: string }[] }} */ (libraryIndex())).packs.map((p) => `pack:${p.id}`),
  ]);
}

/** A file of the library on this computer by its place there (a poster, a preview, a page, a sound), or null when there is none. */
export function libraryFile(/** @type {unknown} */ rel) {
  if (typeof rel !== 'string' || !rel) return null;
  const file = located(rel);
  return file && statSync(file).isFile() ? file : null;
}

/**
 * A Community sound or piece of music not here yet, sent to `res` as it is fetched (so a click is heard at once);
 * false when it is to be served the usual way.
 * @param {unknown} rel @param {import('node:http').ServerResponse} res
 */
export function streamLibrary(rel, res) {
  if (typeof rel !== 'string' || !isCommunity(rel) || !SAFE_PLACE.test(rel) || rel.split('/').some((part) => part === '..' || part === '.')) return Promise.resolve(false);
  return streamCommunity(libraryCache(), rel, res);
}

/** libraryFile, fetching it first when it is a published part not here yet (fetchLibrary). */
export async function libraryFileFetched(/** @type {unknown} */ rel) {
  const file = await fetchLibrary(rel);
  return file && statSync(file).isFile() ? file : null;
}

/** Where the starred things are kept in the shared prefs.json. */
const FAVORITES = 'libraryFavorites';

/** A file of the person's own library starred: by its identity there (asset-library.mjs), so it stays starred as it moves. */
export const SAVED_STAR = /^saved:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Keep skill stars by UID so they survive going offline or moving between Installed and Discover. */
function favoriteIds(/** @type {unknown} */ ids) {
  if (!Array.isArray(ids)) return [];
  const known = starrable();
  /* a thing or pack of OpenFilm's starred before, by what it is called now (a pack, each it went into) */
  const now = (/** @type {unknown} */ id) => (typeof id !== 'string' ? [id] : id.startsWith('pack:') ? packsNow(id.slice(5)).map((p) => `pack:${p}`) : [known.has(id) ? id : resolveLibraryId(id) ?? id]);
  return [...new Set(ids.flatMap(now).filter((id) => typeof id === 'string' && (known.has(id) || SAVED_STAR.test(id) || (id.startsWith('skill:') && SKILL_UID.test(id.slice(6))))))].map(String);
}

export function libraryFavorites() {
  return favoriteIds(sharedPref(FAVORITES));
}

export function setLibraryFavorites(/** @type {unknown} */ ids) {
  const next = favoriteIds(ids);
  setSharedPref(FAVORITES, next);
  return next;
}

