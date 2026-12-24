// @ts-check
/**
 * What is known of the library's files without opening one: how large each picture is as shown, how long a film or a
 * sound lasts, when it was taken, with what. The Library's wall (studio/ui components/library-page) is laid out from it,
 * every picture in its own shape and in the order they were taken, right from its first moment and however many there
 * are: nothing is measured on the page, so nothing on it moves.
 *
 * Read from each file's own first bytes (media-facts.mjs), and of ffprobe only what those do not tell. Kept beside the
 * library's catalog (`.openfilm-facts.json`), by the file's place with its size and time: one that changed is read
 * again, one moved is read again in its new place, one gone is forgotten.
 */
import { access, readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { writeAtomic } from './atomic.mjs';
import { probe } from './derived.mjs';
import { readable } from './files.mjs';
import { mediaFacts } from './media-facts.mjs';
import { libraryRel, libraryRoot } from './saved.mjs';

/**
 * `s` its size and `m` its time when it was read; `w` × `h`, `d` (ms), `t` (ms since 1970), `by` as media-facts has them.
 * `f` its fingerprint (src/media-fingerprint.mjs) and `k` how it looks (picture-look.mjs: how sharp, how light, how far
 * from its darkest, its small square), found out later, once they are wanted (library-looks.mjs); of one saved to look at
 * `c` where its shots begin after the first (ms) and `p` its colours (library-liked.mjs); `q` what colours it is made of,
 * each with how much of it (library-colours.mjs).
 * @typedef {{ s: number, m: number, w?: number, h?: number, d?: number, t?: number, by?: string, f?: string, k?: [number, number, number, string] | null, c?: number[], p?: string[], q?: [string, number][] }} Known
 */
/** A file as a listing has it (saved.mjs listLibrary). @typedef {{ path: string, kind: string, size: number, mtime: number, saved?: any }} Listed */

/** @type {{ root: string, known: Map<string, Known>, changed: boolean } | null} */
let kept = null;
/** What is still to be read, first the files asked for last. @type {Listed[]} */
let waiting = [];
const queued = new Set();
let working = 0;
/** @type {Set<() => void>} */
const watchers = new Set();

/** Files that would not be read (their disk is away), and when they were tried: not waited for, tried again after a while. @type {Map<string, number>} */
const refused = new Map();
const TRY_AGAIN_MS = 60_000;
const isRefused = (/** @type {string} */ path) => Date.now() - (refused.get(path) ?? 0) < TRY_AGAIN_MS;

const READ_AT_ONCE = 6;
const FILE = '.openfilm-facts.json';

async function open() {
  const root = await libraryRoot();
  if (kept?.root === root) return kept;
  /** @type {Map<string, Known>} */
  let known = new Map();
  try {
    const raw = JSON.parse(await readFile(join(root, FILE), 'utf8'));
    if (raw?.version === 1 && raw.files) known = new Map(Object.entries(raw.files));
  } catch { /* none kept yet, or not readable: read again */ }
  kept = { root, known, changed: false };
  waiting = [];
  queued.clear();
  refused.clear();
  return kept;
}

/** @type {ReturnType<typeof setTimeout> | null} */
let writing = null;
/** Written a moment after the last was read; a library that takes no writing (a disk that is read only) just reads them again. */
function keepSoon() {
  if (writing) return;
  writing = setTimeout(async () => {
    writing = null;
    const now = kept;
    if (!now?.changed) return;
    now.changed = false;
    await writeAtomic(join(now.root, FILE), `${JSON.stringify({ version: 1, files: Object.fromEntries(now.known) })}\n`).catch(() => {});
  }, 1500);
  writing.unref?.();
}

const markOf = (/** @type {number} */ size, /** @type {number} */ mtime, /** @type {string} */ path) => `${size}:${mtime}:${extname(path)}`;
const fresh = (/** @type {Known | undefined} */ one, /** @type {Listed} */ file) => Boolean(one && one.s === file.size && one.m === file.mtime);

/** @param {string} root @param {Listed} file @returns {Promise<Known>} */
async function read(root, file) {
  const base = { s: file.size, m: file.mtime };
  const rel = libraryRel(file.path);
  const at = readable(root, rel);
  await access(at);
  const own = await mediaFacts(at).catch(() => null);
  if (own) {
    const { utc, ...facts } = own;
    /* a film's header is written in universal time by phones, and by many cameras in their own and called that: when the
       file's own time is within a day's zones of it, the file was never touched since, and its time is the true one */
    if (utc && facts.t && Math.abs(facts.t - file.mtime) < 14.5 * 3600e3) facts.t = file.mtime;
    if (facts.d || !['video', 'audio'].includes(file.kind)) return { ...base, ...facts };
  }
  const asked = /** @type {{ width?: number, height?: number, duration?: number } | null} */ (await probe(root, rel).catch(() => null));
  return { ...base, ...(own?.t ? { t: own.t } : {}), ...(asked?.width && asked.height ? { w: asked.width, h: asked.height } : {}), ...(asked?.duration ? { d: Math.round(asked.duration * 1000) } : {}) };
}

function work() {
  while (working < READ_AT_ONCE && waiting.length && kept) {
    const file = /** @type {Listed} */ (waiting.pop());
    const into = kept;
    working += 1;
    void read(into.root, file).then((facts) => {
      if (kept !== into) return;
      into.known.set(file.path, facts);
      into.changed = true;
      refused.delete(file.path);
    }, () => {
      if (kept === into) refused.set(file.path, Date.now());
    }).finally(() => {
      working -= 1;
      if (kept === into) queued.delete(file.path);
      if (!waiting.length && !working) for (const tell of [...watchers]) tell();
      keepSoon();
      work();
    });
  }
}

/** What is kept of these files, by their place: only what is still true of them. @param {readonly Listed[]} files @returns {Promise<Map<string, Known>>} */
export async function keptFacts(files) {
  const { known } = await open();
  return new Map(files.flatMap((file) => { const one = known.get(file.path); return one && fresh(one, file) ? [/** @type {const} */ ([file.path, one])] : []; }));
}
/** What was known of everything under a place, whether it is there now or not: a folder moved away is told by what was in it. @param {string} path @returns {Promise<Map<string, Known>>} */
export async function factsUnder(path) {
  const { known } = await open();
  return new Map([...known].filter(([at]) => at === path || at.startsWith(`${path}/`)));
}
/** Something more found out of a file, kept with the rest. @param {Listed} file @param {Pick<Known, 't' | 'f' | 'k' | 'c' | 'p' | 'q'>} more */
export function keepFact(file, more) {
  const one = kept?.known.get(file.path);
  if (!kept || !one || !fresh(one, file)) return;
  Object.assign(one, more);
  kept.changed = true;
  keepSoon();
}

/** Pictures, films and sounds are read; pages and what Studio saved say their own. */
const reads = (/** @type {Listed} */ file) => !file.saved && ['video', 'image', 'audio'].includes(file.kind) && !/\.svgz?$/i.test(file.path);

/**
 * What is known of `files`: `facts` by their place, each `[width, height, length in ms, taken, with what]` (what is not
 * known null, the end of it left out), and how many are still being read (`left`). Those not read yet are, the newest
 * first; `patience`: how long to wait for them (ms); `links`: the places pointed at elsewhere, what was in them kept
 * though it is not there now. `files` are all the library has, or `some` of it: nothing is taken for gone by that.
 * @param {readonly Listed[]} files @param {number} [patience] @param {readonly string[]} [links] @param {boolean} [some]
 */
export async function libraryFacts(files, patience = 0, links = [], some = false) {
  const { known, root } = await open();
  for (const path of refused.keys()) if (!isRefused(path)) refused.delete(path);
  const asked = files.filter(reads);
  const unknown = () => asked.filter((file) => !fresh(known.get(file.path), file) && !queued.has(file.path) && !isRefused(file.path));
  let missing = unknown();
  if (missing.length && known.size && !some) {
    /* moved, or named anew: what is known of it goes with it */
    const here = new Set(files.map((file) => file.path));
    const gone = new Map([...known].filter(([path]) => !here.has(path)).map(([path, one]) => [markOf(one.s, one.m, path), path]));
    for (const file of missing) {
      const was = gone.get(markOf(file.size, file.mtime, file.path));
      const one = was === undefined ? undefined : known.get(was);
      if (was === undefined || !one) continue;
      known.delete(was);
      known.set(file.path, one);
      if (kept) kept.changed = true;
    }
    if (kept?.changed) { keepSoon(); missing = unknown(); }
  }
  if (missing.length) {
    missing.sort((a, b) => b.mtime - a.mtime);
    for (const file of missing) queued.add(file.path);
    // Consume from the end in O(1) while preserving newest-first order, including ties.
    for (let i = missing.length - 1; i >= 0; i--) waiting.push(missing[i]);
    work();
  }
  if (patience && queued.size) {
    await new Promise((resolve) => {
      const done = () => { clearTimeout(timer); watchers.delete(done); resolve(undefined); };
      const timer = setTimeout(done, patience);
      watchers.add(done);
    });
  }
  /** @type {Record<string, (number | string | null)[]>} */
  const facts = {};
  let left = 0;
  for (const file of asked) {
    const one = known.get(file.path);
    if (!one || !fresh(one, file)) { if (!isRefused(file.path)) left += 1; continue; }
    const row = [one.w ?? null, one.h ?? null, one.d ?? null, one.t ?? null, one.by ?? null];
    while (row.length && row.at(-1) === null) row.pop();
    facts[file.path] = row;
  }
  /* gone from a listing of the whole library: forgotten */
  if (kept?.root === root && files.length && !some && known.size > asked.length + 200) {
    const here = new Set(files.map((file) => file.path));
    for (const path of known.keys()) if (!here.has(path) && !links.some((link) => path === link || path.startsWith(`${link}/`))) { known.delete(path); kept.changed = true; }
    keepSoon();
  }
  return { facts, left };
}
