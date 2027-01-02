// @ts-check
/**
 * Studio's own preferences, the same for every project (`prefs.json` in Studio's home): what the editor does on this
 * computer, not what a film is. A project's own settings are project-settings.mjs.
 *
 *   proxies       light copies of heavy footage for the preview (proxies.mjs): on, and how tall
 *   seenVersion   the version whose "what's new" was last shown (null: none yet, a new install shows none)
 *   projectsFolder   where the projects library is, when the person chose (null: the default; src/locations.mjs,
 *                 which the `openfilm` command reads too). Kept in the prefs.json of the home that holds the library
 *                 (OPENFILM_SHARED_HOME, else this one), so every OpenFilm on the computer shares it.
 *   keys          the keyboard shortcuts: the scheme in use and the custom ones (null: OpenFilm's). Kept as Studio's
 *                 page gives them, in shape only (keysOf); the page checks every action and key (ui/src/lib/keymap.ts).
 *   autoVersions  whether a project open in Studio saves versions of itself while it is worked on (auto-versions.mjs)
 *   colorFilterDeleteNotify  whether deleting an AI filter pill on the timeline also triggers an immediate AI reply (default false)
 *   showAutoVersions  legacy visibility hint for older clients; the current history dialog uses its type filter
 *   libraryCategories  the library drawer's categories as the person arranged them (Settings › Advanced): their order and
 *                 the ones turned off, by name (null: OpenFilm's order, all on); the media always first and on
 *   packNames     the names the person gave packs that are not theirs (as a contact's note: theirs alone, the pack's
 *                 own name kept), by the pack's id (null: none)
 *   filesStay     whether single files brought into the library stay where they are and are only pointed at; not set,
 *                 they are kept in the library (a folder stays where it is either way, a card is always copied)
 *   hiddenItems   the library's things the person took out of their packs (a pack of theirs made to measure; its
 *                 details put them back), by their ids (null: none)
 */
import { VERSION as RULED_VERSION } from '../../src/plugin-rules.mjs';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { studioHome } from './projects.mjs';
import { chooseFolder, chosenFolder } from '../../src/locations.mjs';
import { readObjectStoreSync, readStoreSync } from '../../src/store-file.mjs';

/** @typedef {{ scheme: string, custom: Record<string, { base: string, keys: Record<string, string[]> }> }} Keys */
/** @typedef {{ order: string[], off: string[] }} LibraryCategories */
/** @typedef {{ proxies: { on: boolean, height: 540 | 720 | 1080 }, seenVersion: string | null, projectsFolder: string | null, keys: Keys | null, autoVersions: boolean, showAutoVersions: boolean, colorFilterDeleteNotify: boolean, libraryCategories: LibraryCategories | null, packNames: Record<string, string> | null, hiddenItems: string[] | null, filesStay: boolean }} Prefs */

/** Proxies on by default, at 720p; versions saved by the person only, and only theirs listed. */
export const DEFAULT_PREFS = /** @type {Prefs} */ ({ proxies: { on: true, height: 720 }, seenVersion: null, projectsFolder: null, keys: null, autoVersions: false, colorFilterDeleteNotify: false, showAutoVersions: false, libraryCategories: null, packNames: null, hiddenItems: null, filesStay: false });
/* OpenFilm's version, as every version is (src/plugin-rules.mjs) */
const VERSION = RULED_VERSION;
export const PROXY_HEIGHTS = [540, 720, 1080];

const NAME = /^[\w-]{1,40}$/;
const SLOTS = ['custom1', 'custom2', 'custom3'];

/**
 * The keyboard shortcuts in shape: a scheme's name, and up to three custom schemes, each the scheme it came from and
 * its keys (an action's name, then up to 8 combinations of at most 40 characters). Null when there is no scheme.
 * @param {unknown} raw @returns {Keys | null}
 */
export function keysOf(raw) {
  const k = /** @type {{ scheme?: unknown, custom?: unknown } | null} */ (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null);
  if (!k || typeof k.scheme !== 'string' || !NAME.test(k.scheme)) return null;
  /** @type {Keys['custom']} */
  const custom = {};
  const given = /** @type {Record<string, unknown>} */ (k.custom && typeof k.custom === 'object' ? k.custom : {});
  for (const slot of SLOTS) {
    const one = /** @type {{ base?: unknown, keys?: unknown } | undefined} */ (given[slot]);
    if (!one || typeof one !== 'object' || typeof one.base !== 'string' || !NAME.test(one.base)) continue;
    /** @type {Record<string, string[]>} */
    const keys = {};
    const list = Object.entries(one.keys && typeof one.keys === 'object' ? one.keys : {}).slice(0, 200);
    for (const [action, combos] of list) {
      if (!NAME.test(action) || !Array.isArray(combos)) continue;
      keys[action] = combos.filter((c) => typeof c === 'string' && c.length > 0 && c.length <= 40).slice(0, 8);
    }
    custom[slot] = { base: one.base, keys };
  }
  return { scheme: k.scheme, custom };
}

/* a category's name: the library's own (`text`), or the id of a plugin that brings a tab (`captions`, `owner/name`) */
const CATEGORY = /^[a-z0-9][a-z0-9-]{0,63}(\/[a-z0-9][a-z0-9-]{0,63})?$/;
/**
 * The library's categories as arranged, in shape: names only, each once, at most 40; null when there is no order.
 * @param {unknown} raw @returns {LibraryCategories | null}
 */
export function libraryCategoriesOf(raw) {
  const c = /** @type {{ order?: unknown, off?: unknown } | null} */ (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null);
  if (!c) return null;
  const names = (/** @type {unknown} */ v) => (Array.isArray(v) ? [...new Set(v.filter((n) => typeof n === 'string' && CATEGORY.test(n)))].slice(0, 40) : []);
  return { order: names(c.order), off: names(c.off) };
}

/* a pack's id (`owner/pack`, one of OpenFilm's own, a group) */
const PACK_ID = /^[A-Za-z0-9@._:-]{1,80}(\/[A-Za-z0-9@._:-]{1,80})?$/;
/**
 * The names given packs that are not the person's, in shape: by a pack's id, each a name of at most 60 letters (its
 * spaces folded), at most 500; null when there are none.
 * @param {unknown} raw @returns {Record<string, string> | null}
 */
export function packNamesOf(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out = /** @type {Record<string, string>} */ ({});
  for (const [id, name] of Object.entries(raw).slice(0, 500)) {
    const text = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, 60) : '';
    if (PACK_ID.test(id) && text) out[id] = text;
  }
  return Object.keys(out).length ? out : null;
}

/* a thing of the library's id (`effects/snow`, `mika/light-fx/glow`, a Community file's whole path) */
const ITEM_ID = /^[A-Za-z0-9@._:-]{1,160}(\/[A-Za-z0-9@._:-]{1,160}){0,11}$/;
/** The things taken out, in shape: their ids, each once, at most 5,000; null when there are none. @param {unknown} raw @returns {string[] | null} */
export function hiddenItemsOf(raw) {
  if (!Array.isArray(raw)) return null;
  const ids = [...new Set(raw.filter((id) => typeof id === 'string' && id.length <= 600 && ITEM_ID.test(id)))].slice(0, 5000);
  return ids.length ? ids : null;
}

/** What is kept, each field checked; anything missing or wrong is its default. @param {unknown} raw @returns {Prefs} */
export function prefsOf(raw) {
  const p = /** @type {{ proxies?: { on?: unknown, height?: unknown }, seenVersion?: unknown, projectsFolder?: unknown, keys?: unknown, autoVersions?: unknown, showAutoVersions?: unknown, colorFilterDeleteNotify?: unknown, libraryCategories?: unknown, packNames?: unknown, hiddenItems?: unknown, filesStay?: unknown } | null} */ (raw && typeof raw === 'object' ? raw : null);
  const folder = (/** @type {unknown} */ v) => (typeof v === 'string' && isAbsolute(v) ? resolve(v) : null);
  const height = Number(p?.proxies?.height);
  return {
    proxies: {
      on: typeof p?.proxies?.on === 'boolean' ? p.proxies.on : DEFAULT_PREFS.proxies.on,
      height: /** @type {540 | 720 | 1080} */ (PROXY_HEIGHTS.includes(height) ? height : DEFAULT_PREFS.proxies.height),
    },
    seenVersion: typeof p?.seenVersion === 'string' && VERSION.test(p.seenVersion) ? p.seenVersion : null,
    projectsFolder: folder(p?.projectsFolder),
    keys: keysOf(p?.keys),
    autoVersions: p?.autoVersions === true,
    colorFilterDeleteNotify: p?.colorFilterDeleteNotify === true,
    showAutoVersions: p?.showAutoVersions === true,
    libraryCategories: libraryCategoriesOf(p?.libraryCategories),
    packNames: packNamesOf(p?.packNames),
    hiddenItems: hiddenItemsOf(p?.hiddenItems),
    filesStay: p?.filesStay === true,
  };
}

const file = () => join(studioHome(), 'prefs.json');

/** @returns {Prefs} */
export function readPrefs() {
  let own = null;
  try {
    const text = readStoreSync(file());
    if (text !== null) own = JSON.parse(text);
  } catch { /* none yet, or not readable for now */ }
  return { ...prefsOf(own), projectsFolder: chosenFolder('projectsFolder') };
}

/**
 * Change some of them (a field at a time); returns them all. The file is shared with every OpenFilm on this computer
 * (`npx openfilm`, the app), older or newer: what this one does not know of it is written back as it was.
 * @param {unknown} patch @returns {Prefs}
 */
export function writePrefs(patch) {
  const at = file();
  /* one strict read: a failure here must stop the change, never fall back to defaults and write them over the file */
  const kept = readObjectStoreSync(at);
  const now = { ...prefsOf(kept), projectsFolder: chosenFolder('projectsFolder') };
  const asked = /** @type {{ proxies?: object, seenVersion?: unknown, projectsFolder?: unknown, keys?: unknown, autoVersions?: unknown, showAutoVersions?: unknown, colorFilterDeleteNotify?: unknown, libraryCategories?: unknown, packNames?: unknown, hiddenItems?: unknown, filesStay?: unknown }} */ (patch && typeof patch === 'object' ? patch : {});
  const next = prefsOf({ ...now, ...asked, proxies: { ...now.proxies, ...(asked.proxies ?? {}) } });
  const { projectsFolder, ...own } = next;
  mkdirSync(studioHome(), { recursive: true });
  writeFileSync(`${at}.${process.pid}.tmp`, `${JSON.stringify({ ...kept, ...own, proxies: { ...(/** @type {{ proxies?: object }} */ (kept).proxies ?? {}), ...next.proxies } }, null, 2)}\n`);
  renameSync(`${at}.${process.pid}.tmp`, at);
  /* where the library is: in the home that holds it (src/locations.mjs) */
  if ('projectsFolder' in asked) chooseFolder('projectsFolder', projectsFolder);
  return next;
}
