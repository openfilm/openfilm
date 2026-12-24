// @ts-check
/**
 * Whether what the library's links lead to is there now. A folder added from the computer, and big footage left on its
 * disk, are links (files.mjs bringIn), and a listing takes them as they were: it never asks their disks, as a NAS that
 * sleeps would hold it up. Disks are pulled out and put back, though. So what shows the library looks each time it is
 * read, behind the answer when that takes longer than a moment, and asks a disk once however much is linked from it.
 */
import { stat } from 'node:fs/promises';
import { libraryLinks, markLinks } from './asset-library.mjs';

/** The disk a place is on, when it is not the system's own: `/Volumes/Footage`, `D:\\`, `\\\\server\\share`. */
export const diskOf = (/** @type {string} */ path) => /^(\/Volumes\/[^/]+|\/(?:media|run\/media)\/[^/]+\/[^/]+|\/mnt\/[^/]+|[A-Za-z]:\\|\\\\[^\\]+\\[^\\]+)/.exec(path)?.[1];

const ANSWERS_MS = 2500;
/** Whether something is at `path`; null: its disk does not answer. @param {string} path @returns {Promise<boolean | null>} */
async function answers(path, requireMissing = false) {
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const there = stat(path).then(() => true, error =>
    requireMissing && !['ENOENT', 'ENOTDIR'].includes(error?.code) ? null : false);
  try { return await Promise.race([there, new Promise((/** @type {(silent: null) => void} */ done) => { timer = setTimeout(() => done(null), ANSWERS_MS); })]); } finally { clearTimeout(timer); }
}
/** Whether something is at `path`; a disk that does not answer is one that is away. */
export const isThere = async (/** @type {string} */ path) => await answers(path) === true;

/** The bin keeps a file on an absent disk visible. On Windows even a local
 * target has a drive prefix, so check the drive before calling it missing.
 * @param {string} path @param {typeof answers} [check] */
export async function linkPresence(path, check = answers) {
  const there = await check(path, true);
  if (there) return 'present';
  const disk = diskOf(path);
  return !disk || (there === false && await check(disk)) ? 'gone' : 'away';
}

const AT_ONCE = 8;
/** What each link's place answers. @param {Record<string, { to: string }>} links @returns {Promise<Map<string, boolean | null>>} */
async function answersOf(links) {
  /** @type {Map<string, Promise<boolean | null>>} */
  const disks = new Map();
  /** @type {Map<string, boolean | null>} */
  const out = new Map();
  const rest = Object.entries(links);
  const work = async () => {
    for (let one = rest.pop(); one; one = rest.pop()) {
      const [path, { to }] = one;
      const disk = diskOf(to);
      if (disk && !disks.has(disk)) disks.set(disk, answers(disk));
      const awake = disk ? await disks.get(disk) ?? null : true;
      out.set(path, awake === true ? await answers(to) : awake);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return out;
}
/** The links that lead nowhere now, those to a disk that does not answer among them. @param {Record<string, { to: string }>} links */
export async function goneOf(links) {
  const there = await answersOf(links);
  return Object.keys(links).filter((path) => !there.get(path));
}

/** How long what is shown waits for this before it is answered with what was known. */
const PATIENCE_MS = 200;
/** Looked at this short a while ago, they are not looked at again. */
const AGAIN_MS = 300;
/** @type {Promise<boolean> | null} */
let looking = null;
let looked = 0;
/** The look going on, if any: whether it changed anything is known at its end. */
export const lookingAtLinks = () => looking;

function look() {
  if (looking || Date.now() - looked < AGAIN_MS) return looking;
  looking = (async () => {
    const links = await libraryLinks();
    const there = await answersOf(links);
    /* one that does not answer is left as it was: it may only be waking up */
    const news = Object.fromEntries([...there].flatMap(([path, is]) => (is === null || is === !links[path].missing ? [] : [[path, !is]])));
    if (Object.keys(news).length) await markLinks(news);
    return Object.keys(news).length > 0;
  })().catch(() => false).finally(() => { looking = null; looked = Date.now(); });
  return looking;
}

/**
 * What `read` lists, its links said to lead somewhere or nowhere as it is now, as far as that is known in time.
 * @template T @param {() => Promise<T>} read @returns {Promise<T>}
 */
export async function withLinksNow(read) {
  const listing = await read();
  const now = look();
  if (!now) return listing;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  const changed = await Promise.race([now, new Promise((/** @type {(late: false) => void} */ done) => { timer = setTimeout(() => done(false), PATIENCE_MS); })]);
  clearTimeout(timer);
  return changed ? read() : listing;
}
