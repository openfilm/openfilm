// @ts-check
/**
 * A thing of the Library tried on a film before it goes in. What a project would keep of it (saved.mjs takeSaved)
 * stands in the project's cache, laid out as the project would have it, and the projects' origin serves it under
 * `__tried/` of the project's address (pages.mjs). So the film's picture can play the film as it would be with the thing
 * in it, while nothing of the project has changed. What earlier ones left goes with the first one tried since Studio
 * started. A song or a sound of the cloud library not here yet is lent as it comes (coming.mjs): heard at once.
 */
import { existsSync, statSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { comingAt, landing } from './coming.mjs';
import { BUILT_IN, comingLibrary, libraryIndex } from './library.mjs';
import { TRIED, triedRoot } from './pages.mjs';
import { libraryRel, libraryRoot, takeSaved } from './saved.mjs';

/** @typedef {Awaited<ReturnType<typeof takeSaved>>} Taken */

/** The projects something was tried in since Studio started: each one's folder of earlier things gone. @type {Map<string, Promise<unknown>>} */
const cleared = new Map();
/** A file tried before (the person's, as it was then; a song of the cloud library), and where it stands. @type {Map<string, string>} */
const stands = new Map();

/** How often each was lent as it came. @type {Map<string, number>} */
const lent = new Map();

/** A song or a sound of the cloud library that is not here yet put in the folder at `at` as it comes: its place there; null: it is had the usual way. @param {string} at @param {string} rel */
async function lendComing(at, rel) {
  const it = await comingLibrary(rel);
  if (!it) return null;
  /* one that broke off is lent at another place the next time: whoever was sent half of it does not ask for that again */
  const before = lent.get(`${at}\0${rel}`) ?? 0;
  lent.set(`${at}\0${rel}`, before + 1);
  const place = `assets/${before ? `${before + 1}/` : ''}${basename(rel)}`;
  const ms = /** @type {{ items: { id: string, durationMs?: number }[] }} */ (libraryIndex()).items.find((item) => item.id === rel)?.durationMs;
  const into = await landing(join(at, place), { bytes: it.bytes, type: it.type, ...(ms ? { seconds: ms / 1000 } : {}) });
  let here = 0;
  const add = (/** @type {Uint8Array} */ part) => { here += part.byteLength; into.add(part); };
  for (const part of it.got) add(part);
  if (here === it.bytes) void into.end(true);
  else {
    const tell = (/** @type {Uint8Array | null} */ part) => {
      if (part) { add(part); return; }
      it.more.delete(tell);
      void into.end(here === it.bytes);
    };
    it.more.add(tell);
  }
  return place;
}

/** The file `path` names in the person's library, with its size and when it changed (null: a folder, or not there). @param {unknown} path */
async function fileNow(path) {
  if (typeof path !== 'string' || !path.startsWith('saved/')) return null;
  try {
    const info = statSync(join(await libraryRoot(), libraryRel(path) ?? ''));
    return info.isFile() ? `${path}\0${info.size}\0${info.mtimeMs}` : null;
  } catch { return null; }
}

/**
 * `path` (as takeSaved takes it) ready to be shown in the film of the project at `root`: what takeSaved gives, its files'
 * places under `__tried/`. Tried again, it is the same.
 * @param {string} root @param {unknown} path @returns {Promise<Taken>}
 */
export async function tryOut(root, path) {
  const at = triedRoot(root);
  let gone = cleared.get(root);
  if (!gone) cleared.set(root, gone = rm(at, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }).catch(() => {}));
  await gone;
  const ready = typeof path === 'string' && path.startsWith(`${BUILT_IN}/`) ? path : null;
  const as = ready ?? await fileNow(path);
  const key = as && `${root}\0${as}`;
  const known = key ? stands.get(key) : undefined;
  if (known && (existsSync(join(at, known)) || comingAt(join(at, known)))) return { path: `${TRIED}/${known}` };
  const coming = ready && key ? await lendComing(at, ready.slice(BUILT_IN.length + 1)) : null;
  if (coming && key) { stands.set(key, coming); return { path: `${TRIED}/${coming}` }; }
  const taken = await takeSaved(at, path, { mode: 'auto', film: root });
  if ('path' in taken) {
    if (key) stands.set(key, taken.path);
    return { path: `${TRIED}/${taken.path}` };
  }
  const here = (/** @type {{ src: string }} */ clip) => ({ ...clip, src: `${TRIED}/${clip.src}` });
  return 'clips' in taken
    ? { ...taken, clips: taken.clips.map((c) => ({ ...c, clip: here(c.clip) })) }
    : { ...taken, clip: here(taken.clip) };
}
