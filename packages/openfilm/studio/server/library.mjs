// @ts-check
/**
 * The library: what the Community has (community-library.mjs, @openfilm's packs and anyone's), the packs and things of it
 * in the person's library, and the few things OpenFilm itself is made of (library/ in this package), read-only:
 *
 *   library/index.json   the editor's own, what the Community's things work with: the line of words new text is
 *                        (text/text, its typefaces beside it) and an animation's "none" for each moment (the text
 *                        inspector's own choice, there with no pack)
 *   library/voices.json  the voices to speak a voice-over in: the ready-made voices of the voice-over services OpenFilm
 *                        offers, each with its service's own sample (voices/<service>/<voice>.m4a); made by
 *                        scripts/library-voices.mjs from those services' own lists
 *   library/tags.json, models.json, vectors.*   the words the library is searched by, the model and the things' vectors
 *                        for searching by meaning (src/library-words.mjs, src/library-semantic.mjs)
 *   library/filters/layer, covers/covers.json   a filter on a track of its own; the groups covers' looks are shown in
 *
 * The packs and things in the person's library are kept in the shared prefs.json (`libraryInstalled`); the Community's
 * starter packs (its catalog's `starter`, OpenFilm's own) are put in as they are known, each once (`libraryOffered`):
 * one taken out never comes back, and one the Community starts later is put in as it is known, unasked. The things the person
 * starred are kept there too (`libraryFavorites`, their ids), so every OpenFilm on this computer shows the same ones.
 *
 * A thing is taken into a project as a thing of Saved is (saved.mjs takeSaved), by its path `openfilm/<id>`: copied,
 * a bundle's files to `saved/openfilm/<id as one name>/` there, a file into assets/. Nothing here is ever written.
 */
import { createWriteStream, existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { catalogNow, comingCommunity, communityCatalog, communityHere, communityReady, fetchCommunity, isCommunity, refreshCommunity, streamCommunity, useCommunityCache } from './community-library.mjs';
import { combinedFootage, footagePacks } from './community-footage.mjs';
import { ASSET_FOLDERS, assetsRoot, setSharedPref, sharedHome, sharedPref } from '../../src/locations.mjs';
import { downloadModel, libraryHost } from '../../src/model-download.mjs';
import { SKILL_UID } from '../../src/skills.mjs';
import { ownVoiceKeys } from './voice-store.mjs';

export { catalogNow, refreshCommunity };

/** What a path names the library by (`openfilm/<id>`), as `saved/` names Saved. */
export const BUILT_IN = 'openfilm';

/** The library's folder. */
export const builtInRoot = () => process.env.OPENFILM_BUILT_IN_LIBRARY || fileURLToPath(new URL('../../library', import.meta.url));

/**
 * The library's parts too big to come with the package (git-ignored, left out of npm): its voices' samples (`voices/`)
 * and the models Local services runs (`models/`, src/local-models.mjs). Each is fetched on first use from the library's
 * host and kept in the shared home, once for every OpenFilm on this computer; a folder comes with the list of its
 * files, `files.json` beside it there, written when the library is published.
 */
const PUBLISHED = ['voices/', 'models/'];
/** A place in the library: names of letters, digits, dots, dashes and underscores, between slashes. */
const SAFE_PLACE = /^[\w.-]+(?:\/[\w.-]+)*$/;

/** Where the fetched ones are kept, and the Community's catalog as it was read last. */
export const libraryCache = () => process.env.OPENFILM_LIBRARY_CACHE || join(sharedHome(), 'library');
useCommunityCache(libraryCache);

/** Where the library's folder is, looked at once a second at most: this is asked for every file of a page of materials. @type {{ of: string, until: number, root: string | null } | null} */
let rootKnown = null;
/**
 * The person's folder for the materials that come from the Community, in their Assets, each kind a folder of it; null
 * where they stay with the rest of what is fetched (locations.mjs assetsRoot; a cache of its own set by the environment).
 */
export function materialsFolder() {
  if (process.env.OPENFILM_LIBRARY_CACHE) return null;
  const of = JSON.stringify([sharedHome(), process.env.OPENFILM_SAVED, process.env.OPENFILM_LIBRARY]);
  if (rootKnown?.of !== of || Date.now() > rootKnown.until) rootKnown = { of, until: Date.now() + 1000, root: assetsRoot() };
  return rootKnown.root && join(rootKnown.root, ASSET_FOLDERS.materials.name);
}
/** The library's folder is another one now. */
export const forgetMaterialsFolder = () => { rootKnown = null; };
/** Where those materials were kept until 0.6.0, and are while there is no folder for them in Assets. */
export const communityCache = () => join(libraryCache(), 'community', 'v1');
/**
 * A place of the Community's (`community/v1/<kind>/<its name>/…`) on this computer: in the person's materials, but
 * where it was before while it has not been brought over (assets-move.mjs). A thing is whole in one of the two.
 * @param {string} rel @returns {{ root: string, rel: string }}
 */
function communityPlace(rel) {
  const [, , kind, name, ...file] = rel.split('/');
  const root = name ? materialsFolder() : null;
  if (!root || (!existsSync(join(root, kind, name)) && existsSync(join(communityCache(), kind, name)))) return { root: libraryCache(), rel };
  return { root, rel: [kind, name, ...file].join('/') };
}
const communityAt = (/** @type {string} */ rel) => { const place = communityPlace(rel); return join(place.root, place.rel); };

/**
 * A place under one of the library's folders, as a path: never one that leaves it (`..`, an absolute path, a link out
 * of it). Not files.mjs's `inside`, whose project rules (and what it loads) a search has no need of.
 * @param {string} root @param {string} rel
 */
function inside(root, rel) {
  if (!rel || rel.includes('\0')) throw new Error('which file?');
  const at = rel.startsWith('models/') && root === libraryCache()
    ? modelCachePath(rel) : resolve(root, normalize(rel.split('/').join(sep)));
  const back = relative(root, at);
  const out = (/** @type {string} */ path) => !path || path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path);
  if (out(back) || (existsSync(at) && out(relative(realpathSync(root), realpathSync(at))))) throw new Error(`${rel} is not in the library`);
  return at;
}

/** Check the parents even for a missing file. A download or its partial files
 * must never be created or removed through another application's directory link.
 * @param {string} rel
 */
export function modelCachePath(rel) {
  const parts = rel.split('/');
  if (!rel.startsWith('models/') || !SAFE_PLACE.test(rel) || parts.some((p) => p === '..' || p === '.')) throw new Error('Invalid model path');
  let folder = resolve(libraryCache());
  for (const part of parts.slice(0, -1)) {
    folder = join(folder, part);
    if (lstatSync(folder, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${rel} has a linked folder`);
  }
  return join(folder, basename(rel));
}

/** A model's cache entry may itself be a link, even a dangling one at uninstall.
 * Only the model installer and loader need this exception. Ordinary library lookups
 * still refuse links out of the cache, and the containing folder must stay inside.
 * @param {string} rel
 */
export function modelLink(rel) {
  try {
    const file = modelCachePath(rel);
    return lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ? file : null;
  } catch { return null; }
}

/** A place of the library on this computer: in the package, else among the fetched ones; null for neither. */
function located(/** @type {string} */ rel) {
  for (const place of [{ root: builtInRoot(), rel }, isCommunity(rel) ? communityPlace(rel) : { root: libraryCache(), rel }]) {
    let at;
    try { at = inside(place.root, place.rel); } catch { return null; }
    if (existsSync(at)) {
      /* A failed bundle stays resumable, but is not offered as complete. Older complete caches need no marker. */
      if (place.root === libraryCache() && statSync(at).isDirectory() && existsSync(join(at, '.partial'))) continue;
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

/** Why a file of the library did not come the last time it was asked for: said where a person waits for it (local-models.mjs). */
const problems = new Map();
export const libraryProblem = (/** @type {string} */ rel) => /** @type {string | undefined} */ (problems.get(rel));

/** The size and sha256 of a model's file, as the package lists it. @returns {{ bytes?: number, sha256?: string }} */
function listed(/** @type {string} */ rel) {
  for (const name of ['local-models.json', 'models.json']) {
    try {
      const list = JSON.parse(readFileSync(join(builtInRoot(), name), 'utf8'));
      const file = [list, ...(list.models ?? [])].flatMap((m) => m.files ?? []).find((f) => f.path === rel);
      if (file) return { bytes: file.bytes, sha256: file.sha256 };
    } catch { /* this package lists none */ }
  }
  return {};
}

/** SenseVoice's publisher, for its two files alone and never beside a library of another host's. */
const SENSEVOICE = 'https://huggingface.co/csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/2365baeacb507f821a0c8120fcee3d484dba7a07';
const elsewhere = (/** @type {string} */ rel) => !process.env.OPENFILM_LIBRARY_URL && ['model.int8.onnx', 'tokens.txt'].some((f) => rel === `models/sensevoice-small/${f}`)
  ? [`${SENSEVOICE}/${rel.split('/').at(-1)}`] : [];

/** One file of the published library into the cache: whole or not at all. */
async function downloadFile(/** @type {string} */ rel) {
  const own = `${libraryHost()}/${rel.split('/').map(encodeURIComponent).join('/')}`;
  /* a model is hundreds of megabytes: gone on with where a line broke off */
  if (rel.startsWith('models/')) {
    problems.delete(rel);
    try { await downloadModel({ urls: [own, ...elsewhere(rel)], to: inside(libraryCache(), rel), ...listed(rel) }); }
    catch (e) { problems.set(rel, e instanceof Error ? e.message : String(e)); throw e; }
    return;
  }
  /* Doubao's official previews use the same local player/cache as the published library. Keep their verified
     public source in the catalog so a new release works before its previews have been mirrored to our host. */
  const source = await officialVoiceSample(rel);
  const res = await fetch(source ?? own, { signal: AbortSignal.timeout(60_000), ...(source ? { redirect: 'error' } : {}) });
  if (!res.ok) throw new Error(`the library's ${rel} came back ${res.status}`);
  if (source && (!/^audio\//i.test(res.headers.get('content-type') ?? '') || Number(res.headers.get('content-length') ?? 0) > (20 << 20))) throw new Error('The voice service returned no playable sample.');
  const at = inside(libraryCache(), rel);
  await mkdir(dirname(at), { recursive: true });
  const part = `${at}.part-${process.pid}`;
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
  if (isCommunity(rel)) return fetchCommunity(communityAt, rel);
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
    if (item) return partsOf(item).some((rel) => isCommunity(rel) ? !communityReady(communityAt, rel) : !located(rel));
    /* The voices' samples are played directly and are not items in the add-to-project index. */
    return /^voices\//.test(id) && SAFE_PLACE.test(id) && !id.split('/').some((part) => part === '..' || part === '.') && !located(id);
  });
}

/**
 * Fetch what a thing of the index needs before it goes in (partsOf). A thing of the Community the catalog read before
 * has is fetched at once, the catalog read again behind it; only one it does not have yet waits for that reading (a
 * minute after the last one, every click waited for it, up to its timeouts on a slow line).
 * @param {unknown} id
 */
export async function fetchItem(id) {
  if (typeof id !== 'string') return false;
  const find = () => (/** @type {{ items: { id: string, kind?: string, music?: string }[] }} */ (libraryIndex())).items.find((i) => i.id === id);
  let item = find();
  if (isCommunity(id)) {
    const reading = refreshCommunity();
    if (!item) { await reading; item = find(); }
  }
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

/** @type {{ parts: unknown[], index: unknown } | null} */
let merged = null;

function hasSplitFootage() {
  const { packs } = communityCatalog();
  return !packs.some(p => p.id === combinedFootage && !p.retired) &&
    footagePacks.every(id => packs.some(p => p.id === id && !p.retired));
}

/**
 * The library's index: the editor's own (library/index.json) and the Community's things, its packs (the Community's
 * every one, each a group of every category it has things in) and its starter packs. A pack the Community no longer
 * lists (`retired`) is there for whom has it in their library, its things as they were; for anyone else not at all.
 */
export function libraryIndex() {
  const own = /** @type {{ version: number, groups?: Record<string, unknown[]>, items: unknown[] }} */ (read('index.json', { version: 1, groups: {}, items: [] }));
  const community = communityCatalog();
  /* the person's library read only when a pack is retired (the prefs are a file read each time) */
  const retired = community.packs.filter((p) => p.retired);
  const installed = new Set(retired.length ? installedStored() : []);
  const out = new Set(retired.filter((p) => !installed.has(p.id)).map((p) => p.id));
  const parts = [own, community, [...out].join('\n')];
  if (merged && merged.parts.every((p, i) => p === parts[i])) return merged.index;
  /* an animation of the editor's own ("none") says its moment as the Community's do (`slot`: its group here) */
  const slotted = (/** @type {any} */ it) => (it.kind === 'textmotion' && !it.slot ? { ...it, slot: it.group } : it);
  const items = [...own.items.map(slotted), ...community.items.filter((it) => !out.has(it.group))];
  const groups = { ...(own.groups ?? {}) };
  for (const [cat, list] of Object.entries(community.groups)) groups[cat] = [...(groups[cat] ?? []), ...list.filter((g) => !out.has(g.id))];
  /* `away`: nothing of the Community's has come yet, so that a page can say so instead of being empty */
  merged = { parts, index: { ...own, groups, items, packs: packsOf(items, out), starter: community.starter,
    ...(hasSplitFootage() ? { packReplacements: { [combinedFootage]: footagePacks } } : {}),
    ...(communityHere() ? {} : { away: true }) } };
  return merged.index;
}

/**
 * A thing of the library by its place here or by its name in the Community (`transition/glitch`): its place; null
 * when it is neither.
 * @param {unknown} id @returns {string | null}
 */
export function resolveLibraryId(id) {
  if (typeof id !== 'string' || !id) return null;
  const { items } = /** @type {{ items: { id: string, cid?: string }[] }} */ (libraryIndex());
  if (items.some((it) => it.id === id)) return id;
  return items.find((it) => it.cid === id)?.id ?? null;
}

/**
 * The Community's packs, each a group of every category it has things in, there once the person adds them
 * (libraryAdded), but those retired that the person does not have (`out`). The editor's own is no pack.
 * @param {unknown[]} items @param {Set<string>} out
 */
function packsOf(items, out) {
  const byId = new Map(/** @type {{ id: string, cat: string }[]} */ (items).map((it) => [it.id, it.cat]));
  return communityCatalog().packs.filter((p) => !out.has(p.id))
    .map((p) => ({ ...p, group: p.id, cats: [...new Set(p.items.map((id) => byId.get(id)).filter(Boolean))], count: p.items.length }));
}

/** The packs and things in the person's library, kept in the shared prefs.json; the starter packs given to it once. */
const INSTALLED = 'libraryInstalled';
const OFFERED = 'libraryOffered';

/**
 * The packs and things in the person's library. The Community's starter packs are put in as they are known here, each
 * once (one the person took out stays out): those of a library made now, and one the Community starts later.
 */
export function libraryAdded() {
  const { starter } = communityCatalog();
  let stored = installedStored();
  const given = sharedPref(OFFERED);
  const fresh = starter.filter((id) => !(Array.isArray(given) && given.includes(id)));
  if (fresh.length) {
    stored = [...new Set([...stored, ...fresh])];
    setSharedPref(OFFERED, [...new Set([...(Array.isArray(given) ? given : []), ...fresh])]);
    setSharedPref(INSTALLED, stored);
  }
  return addedIds(stored);
}

/** What is kept as in the library, every id, even one the catalog read now does not know. */
const installedStored = () => {
  const ids = sharedPref(INSTALLED);
  if (!Array.isArray(ids)) return [];
  const expanded = ids.includes(combinedFootage) && hasSplitFootage()
    ? ids.flatMap(id => id === combinedFootage ? footagePacks : [id]) : ids;
  return [...new Set(expanded.filter((id) => typeof id === 'string' && id.length < 300))];
};

export function setLibraryAdded(/** @type {unknown} */ ids) {
  const next = addedIds(ids);
  /* what the catalog read now does not know is kept as it was: it is not the person's to take out from here */
  const { packs, items } = communityCatalog();
  const known = new Set([...packs.map((p) => p.id), ...items.map((it) => it.id)]);
  const unknown = items.length ? installedStored().filter((id) => !known.has(id)) : [];
  setSharedPref(INSTALLED, [...new Set([...next, ...unknown])]);
  return next;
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
 * The voices with those the services add of their own (contract.mjs `libraryVoices`: Doubao's podcast pairs, `pair`,
 * its two `members`): a pair's id is its two voices' ("a+b"), as `openfilm media get tts --voice` takes it. The voices of
 * a model taken down (`legacy`: Doubao TTS 2.0's) are listed apart: no list of voices offers them, Doubao's podcast model
 * still speaks them in a dialogue, and alone each is spoken by a TTS 3.0 voice (`now`: another one of the library).
 * @param {{ voices: { legacy?: boolean }[] }} voices @param {readonly { libraryVoices?: Record<string, unknown>[] }[]} services
 */
export function withPairs(voices, services) {
  return { ...voices, voices: [...voices.voices.filter((v) => !v.legacy), ...services.flatMap((p) => p.libraryVoices ?? [])],
    legacy: voices.voices.filter((v) => v.legacy) };
}

/**
 * An official recording's address as it is, or null: a file right in one of the folders its service says its
 * recordings are in (contract.mjs `samples`), named as such files are.
 * @param {{ samples?: readonly string[] } | undefined} service @param {string} source
 */
export const officialSampleAt = (service, source) =>
  (service?.samples ?? []).some((folder) => source.startsWith(folder) && /^[\w-]+\.(?:mp3|wav)$/.test(source.slice(folder.length))) ? source : null;

/**
 * Only an indexed public recording on its service's own CDN (the service says where they are, contract.mjs `samples`),
 * never an arbitrary URL supplied by the page.
 */
async function officialVoiceSample(/** @type {string} */ rel) {
  const at = /^voices\/([a-z0-9-]+)\//.exec(rel)?.[1];
  if (!at) return null;
  const voice = /** @type {{ voices: { provider: string, sample?: string, sampleSource?: string }[] }} */ (libraryVoices()).voices.find((v) => v.provider === at && v.sample === rel);
  if (typeof voice?.sampleSource !== 'string') return null;
  /* the registry, when asked (it reaches this module back through the local models: not one of its imports) */
  const { listProviders, servicesReady } = await import('./providers/index.mjs');
  await servicesReady();
  return officialSampleAt(listProviders().find((p) => p.id === at), voice.sampleSource);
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
  return safeCommunity(rel) ? streamCommunity(communityAt, rel, res) : Promise.resolve(false);
}

/** A Community sound or piece of music not here yet, as it is fetched; null when it is here, or not one. @param {unknown} rel */
export const comingLibrary = (rel) => (safeCommunity(rel) ? comingCommunity(communityAt, rel) : Promise.resolve(null));

/** @param {unknown} rel @returns {rel is string} */
const safeCommunity = (rel) => typeof rel === 'string' && isCommunity(rel) && SAFE_PLACE.test(rel) && !rel.split('/').some((part) => part === '..' || part === '.');

/** libraryFile, fetching it first when it is a published part not here yet (fetchLibrary). */
export async function libraryFileFetched(/** @type {unknown} */ rel) {
  const file = await fetchLibrary(rel);
  return file && statSync(file).isFile() ? file : null;
}

/** Where the starred things are kept in the shared prefs.json. */
const FAVORITES = 'libraryFavorites';

/** A file of the person's own library starred: by its identity there (asset-library.mjs), so it stays starred as it moves. */
export const SAVED_STAR = /^saved:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** A connector starred, by its plugin's id or its skill's uid; and one of the person's own voices, by its identity. */
const TOOL_STAR = /^(?:connector:[\w.-]{1,80}(?:\/[\w.-]{1,80})?|own-voice:[\w-]{1,80})$/;

/** A voice starred whose model was taken down is, from then on, the one that speaks for it (voices.json `now`). */
const voiceNow = () => new Map((/** @type {{ voices: { provider: string, id: string, now?: string }[] }} */ (libraryVoices())).voices
  .flatMap((v) => v.now ? [/** @type {const} */ ([voiceKey(v), voiceKey({ provider: v.provider, id: v.now })])] : []));

/** Keep skill stars by UID so they survive going offline or moving between Installed and Discover. */
function favoriteIds(/** @type {unknown} */ ids) {
  if (!Array.isArray(ids)) return [];
  const known = starrable();
  const now = voiceNow();
  return [...new Set(ids.map((id) => now.get(id) ?? id).filter((id) => typeof id === 'string' && (known.has(id) || SAVED_STAR.test(id) || TOOL_STAR.test(id) || (id.startsWith('skill:') && SKILL_UID.test(id.slice(6))))))].map(String);
}

export function libraryFavorites() {
  return favoriteIds(sharedPref(FAVORITES));
}

export function setLibraryFavorites(/** @type {unknown} */ ids) {
  const next = favoriteIds(ids);
  setSharedPref(FAVORITES, next);
  return next;
}

/**
 * One of these lists as a window tells of it: whole (`ids`), or what is put in and taken out (`on`, `off`), so that
 * what another window changed since this one read the list stays.
 * @param {readonly string[]} now @param {{ ids?: unknown, on?: unknown, off?: unknown }} said @returns {unknown}
 */
export function listAsSaid(now, { ids, on, off }) {
  if (!Array.isArray(on) && !Array.isArray(off)) return ids;
  const out = new Set(Array.isArray(off) ? off : []);
  return [...now.filter((id) => !out.has(id)), ...(Array.isArray(on) ? on : [])];
}

