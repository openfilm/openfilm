// @ts-check
/**
 * A project's media and pages, as the media pane shows them and changes them. Imports are streamed to disk whatever
 * their size; files picked on this computer are copied (cloned, where the disk can: no time, no room) or linked, a
 * link in assets/ to where they are kept (a NAS, another disk: src/media-links.mjs).
 *
 * Paths in and out are relative to the project folder, with forward slashes. Nothing outside the folder, and nothing
 * in Studio's own `.openfilm/`, can be written through here, by its name or through a link in the folder; outside it, only
 * what the person linked can be read. (A folder linked into the person's library is a root of its own: library-files.mjs.)
 */
import { execFile } from 'node:child_process';
import { parseFfprobeJson } from '../../src/ffprobe-json.mjs';
import { createHash } from 'node:crypto';
import { constants, createReadStream, createWriteStream, existsSync, lstatSync, realpathSync, statSync } from 'node:fs';
import { copyFile, cp, link, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rename, rm, stat, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import { basename, dirname, extname, isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { projectMarks, projectParts } from '../../src/project-folder.mjs';
import { clipKind } from '../../src/media-kind.mjs';
import { savedRoot, libraryRoot } from '../../src/locations.mjs';
import { addLinkedPlaces, changeMediaReferences, mediaReference, mediaReferences, readableLink, referenceSource } from '../../src/media-links.mjs';
import { repointInPlugins, wroteForPerson } from './plugin-hooks.mjs';
import { TOOL_DIR } from './projects.mjs';
import { recycle } from './recycle-bin.mjs';
import { linkKind, rewriteLinks } from './page-links.mjs';
import { ffmpeg } from '../../src/media-tools.mjs';
import { outerProject } from '../../src/project-folder.mjs';
import { removeFile, replaceFile } from './atomic.mjs';
import { cardOf, copyFromCard, nameFromCard } from './cards.mjs';
import { LEAVE_IN_PLACE, cloneOnly, macClones } from './clone.mjs';
import { addedAt, addedRecord, moveAdded, noteAdded } from './media-added.mjs';
import { FileError, inside, readable } from './project-paths.mjs';

export const ASSETS = 'assets';
export { FileError, inside, readable } from './project-paths.mjs';
/** Folders that hold tools and builds, not a film's pages. */
/* folders that hold no pages of the film (a dot folder is a tool's, and never looked in; skills/ holds the project's
   skills, src/skills.mjs) */
const SKIP = new Set(['node_modules', 'dist', 'build', 'lib', 'vendor', 'skills', ASSETS]);

/** {@link readable}, or null where it would refuse: for paths a film names (a clip's src), not a person. */
export function inProject(/** @type {string} */ root, /** @type {string} */ rel) {
  try { return readable(root, rel); } catch { return null; }
}

/**
 * {@link inside} for an entry itself, to move or remove it: a link in assets/ is the link, wherever it leads, or if
 * it leads nowhere (a NAS that is off); its folder must be in the project.
 * @param {string} root @param {string} rel
 */
function entryInside(root, rel) {
  const cut = typeof rel === 'string' ? rel.lastIndexOf('/') : -1;
  /* in Saved, the person's own library, a link may be anywhere, its top too */
  const saved = typeof rel === 'string' && Boolean(rel) && resolve(root) === resolve(savedRoot());
  if ((cut > 0 && rel.startsWith(`${ASSETS}/`)) || saved) {
    const abs = join(cut > 0 ? inside(root, rel.slice(0, cut)) : root, rel.slice(cut + 1));
    if (lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink() && !rel.slice(cut + 1).startsWith('.')) return abs;
  }
  return inside(root, rel);
}

/** The reference entry itself, as opposed to a file inside a referenced folder. */
function referenceEntry(/** @type {string} */ root, /** @type {string} */ rel) {
  const abs = join(root, rel);
  const match = mediaReference(root, abs);
  if (!match || match.tail.length || lstatSync(abs, { throwIfNoEntry: false })) return null;
  inside(root, posix(dirname(rel)));
  return match.entry;
}



const posix = (/** @type {string} */ p) => p.split(sep).join('/');

/**
 * Media asked into a part's assets/ (a timeline, a compound clip's film: src/project-folder.mjs outerProject) goes in
 * its project's, which the project's films share and whose listing the editor checks its clips against: where it
 * goes (`rel` under the project), and its path as the part names it (`../../assets/a.mp3`). Kept in the part's own
 * folder, it played and was said missing. Asked as the part names the project's (`../../assets`), the same. Null for
 * a project of its own, or a folder other than assets/.
 * @param {string} root @param {string} rel @returns {{ root: string, rel: string, named: (at: string) => string } | null}
 */
function partMedia(root, rel) {
  const outer = outerProject(root);
  if (typeof rel !== 'string' || outer === resolve(root)) return null;
  const up = posix(relative(root, outer));
  const asked = rel === up || rel.startsWith(`${up}/`) ? rel.slice(up.length + 1) : rel;
  if (asked !== ASSETS && !asked.startsWith(`${ASSETS}/`)) return null;
  return { root: outer, rel: asked, named: (at) => `${up}/${at}` };
}

/**
 * A file or folder name as a person typed it, less only what file systems refuse: `/ \ : * ? " < > |` and control
 * characters (a run of them, with the spaces around it, becomes one space). Spaces, `&` and every script stay. Trimmed,
 * no leading dots (a hidden file the pane never lists), at most 120 characters with the extension kept. The one rule
 * for imports, renames, moves and new folders alike; the media pane cleans names the same way (safeName).
 * @param {string} name
 */
export function cleanName(name) {
  const clean = String(name ?? '').replace(/\s*[/\\:*?"<>|\u0000-\u001f\u007f]+\s*/g, ' ').trim().replace(/^[.\s]+/, '');
  if (clean.length <= 120) return clean;
  const dot = clean.lastIndexOf('.');
  const ext = dot > 0 && clean.length - dot <= 13 ? clean.slice(dot) : '';
  let cut = 120 - ext.length;
  /* a cut between a surrogate pair would write half a character (U+FFFD) to disk */
  if (clean.charCodeAt(cut - 1) >= 0xd800 && clean.charCodeAt(cut - 1) <= 0xdbff) cut -= 1;
  return `${clean.slice(0, cut).trimEnd()}${ext}`;
}

/**
 * A path as a person asked for it, before its name is cleaned: refused when it leaves the project or reaches into
 * `.openfilm/`. The name is checked up to a `:`, which cleaning takes out (on Windows it would name a stream of a file).
 * @param {string} root @param {string} rel
 */
function askedInside(root, rel) {
  const cut = typeof rel === 'string' ? rel.lastIndexOf('/') : -1;
  inside(root, typeof rel === 'string' ? `${rel.slice(0, cut + 1)}${rel.slice(cut + 1).split(':')[0]}` : rel);
}

/** A project-relative path with its last part cleaned (cleanName); the folders before it are where it goes, as they are. */
function cleanLast(/** @type {string} */ rel) {
  const cut = typeof rel === 'string' ? rel.lastIndexOf('/') : -1;
  const name = cleanName(cut >= 0 ? rel.slice(cut + 1) : rel);
  if (!name) throw new FileError('a name, please');
  return `${cut >= 0 ? rel.slice(0, cut + 1) : ''}${name}`;
}

/** What a file is to the media pane: a picture, a video, a sound, a page, or something else. */
export function kindOf(/** @type {string} */ name) {
  const kind = clipKind(name);
  return kind === 'still' ? 'image' : kind === 'sound' ? 'audio' : kind ?? 'other';
}

/** Where Studio puts what a project took from Saved (saved.mjs takeSaved: `saved/<its place in the library>/…`). */
const TAKEN = 'saved';

/** Reuse the numeric collation rules for a whole listing, including its pages and other files. */
const natural = new Intl.Collator(undefined, { numeric: true });
export const byPath = (/** @type {{ path: string }} */ a, /** @type {{ path: string }} */ b) => natural.compare(a.path, b.path);

/**
 * Read ordinary file sizes and dates a few at a time. Finish a batch before descending, so nesting
 * can't multiply the number of reads. Keep directory order even for equal names like 1 and 01.
 * Links still go through their own access checks. Outside assets only pages need a stat here.
 * @param {string} dir @param {import('node:fs').Dirent[]} entries @param {boolean} [pagesOnly]
 */
export async function* listingEntries(dir, entries, pagesOnly = false) {
  const batch = 8;
  for (let i = 0; i < entries.length; i += batch) {
    const group = entries.slice(i, i + batch);
    const info = await Promise.all(group.map(entry => entry.isFile() && !entry.name.startsWith('.')
      && (!pagesOnly || /\.html?$/i.test(entry.name)) ? stat(join(dir, entry.name)).catch(() => null) : null));
    for (let j = 0; j < group.length; j++) yield { entry: group[j], info: info[j] };
  }
}

/**
 * The project's media (everything under assets/, any depth) and its web pages (.html outside assets/, three folders
 * deep at most, film.html not among them; under saved/ as deep as assets/ goes), with sizes and times. `folders` lists every folder under assets/, empty ones included; `made` the ones
 * a person made (they keep a `.gitkeep`, so an empty one is shown and kept in history).
 * @param {string} root
 */
export async function listFiles(root) {
  /** @type {string[]} */
  const made = [];
  /** `added`: when it came into the project (a link: when it was made), for listing the newest last
   * @type {{ path: string, kind: string, size: number, mtime: number, added: number }[]} */
  const files = [];
  /** @type {string[]} */
  const folders = [];
  /** `part`: in a part of the project (a folder the plugins' `parts` name) @type {{ path: string, size: number, mtime: number, part?: true }[]} */
  const pages = [];
  /** @type {Record<string, { to: string, missing?: true }>} */
  const links = {};
  // A share without reparse points keeps aliases in one file for the whole project.
  // Group them once instead of resolving every alias in every subdirectory.
  /** @type {Map<string, ReturnType<typeof mediaReferences>>} */
  const references = new Map();
  /* when a file that shares its date with the original came in (media-added.mjs) */
  const noted = addedRecord(root);
  for (const ref of mediaReferences(root)) {
    const dir = dirname(join(root, ...ref.name.split('/')));
    const group = references.get(dir);
    if (group) group.push(ref); else references.set(dir, [ref]);
  }

  async function walk(/** @type {string} */ dir, /** @type {number} */ depth, /** @type {boolean} */ media, logical = dir) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for await (const { entry, info } of listingEntries(dir, entries, !media)) {
      if (media && logical === dir && entry.name === KEEP && entry.isFile()) made.push(posix(relative(root, dir)));
      if (entry.name.startsWith('.')) continue;
      const abs = join(dir, entry.name);
      const rel = posix(relative(root, join(logical, entry.name)));
      /* a link the person made to media kept elsewhere: followed to a place they linked; one that leads nowhere (a
         NAS that is off), or out of the project to a place they never linked (a project from elsewhere), is missing */
      if (media && entry.isSymbolicLink()) {
        const to = await readlink(abs).catch(() => '');
        const permitted = logical === dir ? readableLink(root, abs) : Boolean(referenceSource(root, join(logical, entry.name)));
        const info = permitted ? await stat(abs).catch(() => null) : null;
        links[rel] = { to: isAbsolute(to) ? to : join(dir, to), ...(info ? {} : { missing: true }) };
        if (info?.isDirectory()) { folders.push(rel); if (depth < 8) await walk(abs, depth + 1, true, join(logical, entry.name)); continue; }
        const own = await lstat(abs).catch(() => null);
        const at = info ?? own;
        /* `added`: when the link was made, not when what it leads to last changed */
        if (at) files.push({ path: rel, kind: kindOf(entry.name), size: info ? info.size : 0, mtime: Math.round(at.mtimeMs), added: Math.round((own ?? at).mtimeMs) });
        continue;
      }
      if (entry.isDirectory()) {
        if (media) { folders.push(rel); if (depth < 8) await walk(abs, depth + 1, true, join(logical, entry.name)); }
        /* what was taken from Saved sits as deep as its place in the library and its own folders (saved/Library/sigh/
           scenes/sigh.html): a page there was not listed, so its clip read as missing media though it played (people,
           2026-12-02) */
        else if (!SKIP.has(entry.name) && (depth < 3 || ((rel === TAKEN || rel.startsWith(`${TAKEN}/`)) && depth < 8))) await walk(abs, depth + 1, false);
        continue;
      }
      if (!info) continue;
      if (media) files.push({ path: rel, kind: kindOf(entry.name), size: info.size, mtime: Math.round(info.mtimeMs), added: addedAt(noted, rel, info) });
      /* what a plugin opens (film.html, the edit's) is the project's own, not one of its pages; one in a part of the
         project (a folder the plugins' `parts` name: a compound clip's film, a cover) says so */
      else if (/\.html?$/i.test(entry.name) && !projectMarks().includes(rel)) {
        const part = projectParts().some((folder) => rel.startsWith(`${folder}/`));
        pages.push({ path: rel, size: info.size, mtime: Math.round(info.mtimeMs), ...(part ? { part: true } : {}) });
      }
    }
    if (media && logical === dir) for (const ref of references.get(dir) ?? []) {
      const alias = join(root, ...ref.name.split('/'));
      if (lstatSync(alias, { throwIfNoEntry: false })) continue;
      const source = referenceSource(root, alias);
      const info = source ? await stat(source).catch(() => null) : null;
      links[ref.name] = { to: ref.to, ...(info ? {} : { missing: true }) };
      if (ref.directory) {
        folders.push(ref.name);
        if (source && info && depth < 8) await walk(source, depth + 1, true, alias);
      } else files.push({ path: ref.name, kind: kindOf(ref.name), size: info?.size ?? 0, mtime: Math.round(info?.mtimeMs ?? ref.added), added: ref.added });
    }
  }
  await walk(join(root, ASSETS), 0, true);
  await walk(root, 0, false);
  const { others, otherFolders } = await otherFilesOf(root);
  return { files: files.sort(byPath), folders: folders.sort(), made: made.sort(), pages: pages.sort(byPath), links, others: others.sort(byPath), otherFolders: otherFolders.sort() };
}

/** How deep, and how many, the project's other files are listed (a folder of code or of thousands of frames is cut). */
const OTHERS_DEPTH = 6;
const OTHERS_MAX = 3000;
/** Folders never listed among them: a package's, version control's (dot folders are not), Saved's taken files. */
const OTHERS_SKIP = new Set(['node_modules', ASSETS, TAKEN, '__pycache__']);

/**
 * The project's files outside assets/ that are no page (a page is listed with the pages), in their own folders: what an
 * agent made beside the film (a script, a brief, a picture or a video written where it chose), which the media pane
 * shows when asked (its "Project files"), and the chat's @ finds (people, 2026-12-02: a file their agent
 * had made was nowhere in the app). Not Studio's or the plugins' own: no dot file or folder, no part of the project (a timeline,
 * a compound clip's film, a cover: the plugins' `parts`), not what a plugin opens (film.html).
 * @param {string} root
 */
async function otherFilesOf(root) {
  /** @type {{ path: string, kind: string, size: number, mtime: number, added: number }[]} */
  const others = [];
  /** @type {string[]} */
  const otherFolders = [];
  const parts = new Set(projectParts());
  const marks = projectMarks();
  async function walk(/** @type {string} */ dir, /** @type {number} */ depth) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (others.length >= OTHERS_MAX) return;
      if (entry.name.startsWith('.')) continue;
      const abs = join(dir, entry.name);
      const rel = posix(relative(root, abs));
      if (entry.isDirectory()) {
        if (depth === 0 && (OTHERS_SKIP.has(entry.name) || parts.has(entry.name))) continue;
        if (entry.name === 'node_modules' || depth >= OTHERS_DEPTH) continue;
        otherFolders.push(rel);
        await walk(abs, depth + 1);
        continue;
      }
      if (!entry.isFile() || /\.html?$/i.test(entry.name) || marks.includes(rel)) continue;
      const info = await stat(abs).catch(() => null);
      if (!info) continue;
      others.push({ path: rel, kind: kindOf(entry.name), size: info.size, mtime: Math.round(info.mtimeMs), added: Math.round(info.mtimeMs) });
    }
  }
  await walk(root, 0);
  /* a folder with nothing listed in it, at any depth, is not shown */
  const held = new Set(others.flatMap((f) => { const at = f.path.split('/'); return at.slice(0, -1).map((_, i) => at.slice(0, i + 1).join('/')); }));
  return { others, otherFolders: otherFolders.filter((d) => held.has(d)) };
}

/** The file that marks a folder a person made: it keeps an empty folder in the listing and in history. */
export const KEEP = '.gitkeep';

/** A file's SHA-256, read as a stream (footage can be any size). */
async function digestOf(/** @type {string} */ abs) {
  const hash = createHash('sha256');
  await pipeline(createReadStream(abs), hash);
  return hash.digest('hex');
}

/* a temporary file's name of its own: a message with two files imports them at once, often in the same millisecond */
let imports = 0;

/** @type {Map<string, Promise<void>>} imports waiting to choose a name in the same physical directory */
const importQueues = new Map();

/** @template T @param {string} dir @param {() => Promise<T>} job @returns {Promise<T>} */
function queuedImport(dir, job) {
  const key = realpathSync.native(dir);
  const next = (importQueues.get(key) ?? Promise.resolve()).then(job);
  const settled = next.then(() => {}, () => {});
  importQueues.set(key, settled);
  settled.then(() => { if (importQueues.get(key) === settled) importQueues.delete(key); });
  return next;
}

/** Cleanup must not replace the error that interrupted an import with another sharing violation. */
async function discardImport(/** @type {string} */ path, /** @type {unknown} */ error = undefined) {
  try { await removeFile(path, { recursive: true, force: true }); }
  catch (cleanup) {
    if (error instanceof Error && error.cause === undefined) error.cause = cleanup;
    else if (error === undefined) console.warn('import cleanup:', cleanup);
  }
}

/**
 * Write a file from a stream (an import from the person's computer). The bytes go to a temporary file first: a
 * cancelled import leaves nothing behind. The same file imported again (its name and its bytes) is the one already
 * there, not a copy of it; another file by that name gets the next free one. Returns the path it landed at, and
 * whether that is a file already there (`reused`: nothing was written).
 * @param {string} root @param {string} rel @param {NodeJS.ReadableStream} body
 * @param {{ local?: boolean }} [options] Keep dependencies of a standalone copy beside the part that names them.
 * @returns {Promise<{ path: string, reused: boolean }>}
 */
export async function importFile(root, rel, body, { local = false } = {}) {
  /* one that fails before anything reads it: the import fails with it then, and not all of Studio */
  body.on('error', () => {});
  const shared = local ? null : partMedia(root, rel);
  if (shared) { const done = await importFile(shared.root, shared.rel, body); return { ...done, path: shared.named(done.path) }; }
  askedInside(root, rel);
  const asked = cleanLast(rel);
  const dir = dirname(inside(root, asked));
  await mkdir(dir, { recursive: true });
  imports = (imports + 1) % 1000;
  const tmp = join(dir, `.${process.pid}.${Date.now()}${String(imports).padStart(3, '0')}.importing`);
  try {
    const out = createWriteStream(tmp, { flags: 'wx' });
    const hash = createHash('sha256');
    await pipeline(body, new Transform({ transform(chunk, _, done) { hash.update(chunk); done(null, chunk); } }), out);
    if (!out.bytesWritten) throw new FileError('the file is empty');
    const digest = hash.digest('hex');
    /* Stream uploads in parallel, but choose and publish their names one at a time. */
    return await queuedImport(dir, async () => {
      /* `name.ext`, then `name 2.ext`, `name 3.ext`… beside it. A file is the same one only by its name exactly as
         spelt (on a disk that ignores case, `Pic.png` would find `pic.png`) */
      const ext = extname(asked);
      const spelt = new Set(await readdir(dir));
      for (let n = 1; ; n++) {
        const candidate = n === 1 ? asked : `${asked.slice(0, asked.length - ext.length)} ${n}${ext}`;
        const abs = inside(root, candidate);
        const there = await stat(abs).catch(() => null);
        if (!there) { await replaceFile(tmp, abs); return { path: candidate, reused: false }; }
        if (there.isFile() && there.size === out.bytesWritten && spelt.has(basename(abs)) && await digestOf(abs) === digest) {
          /* The verified existing file is usable even if a scanner still holds the redundant staging file. */
          await discardImport(tmp);
          return { path: candidate, reused: true };
        }
      }
    });
  } catch (e) {
    await discardImport(tmp, e);
    throw e;
  }
}

/** Make a folder under assets/ (a person's folder shows even while empty). */
export async function makeFolder(/** @type {string} */ root, /** @type {string} */ asked) {
  askedInside(root, asked);
  const rel = cleanLast(asked);
  const abs = inside(root, rel);
  if (existsSync(abs)) throw new FileError(`${rel} is already there`, 409);
  await mkdir(abs, { recursive: true });
  await writeFile(join(abs, KEEP), '');
  return rel;
}

/* ── links between the project's own files, kept when one moves (page-links.mjs) ── */

/** The project's pages, stylesheets and scripts (its own: no dot folder, no node_modules), as paths from the root. */
export async function linkedFiles(/** @type {string} */ root) {
  /** @type {string[]} */
  const out = [];
  const walk = async (/** @type {string} */ dir) => {
    for (const entry of await readdir(join(root, dir), { withFileTypes: true }).catch(() => [])) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { if (out.length < 5000) await walk(rel); } else if (entry.isFile() && linkKind(entry.name)) out.push(rel);
    }
  };
  await walk('');
  return out;
}

/** Where a file that was at `path` is after `from` moved to `to` (a file, or a folder and what is in it). */
const movedTo = (/** @type {string} */ from, /** @type {string} */ to) => (/** @type {string} */ path) => (
  path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : path
);

/**
 * What moving `from` to `to` cannot keep true: the paths its pages and scripts make while they run (page-links.mjs),
 * by file. Nothing moves.
 * @param {string} root @param {string} from @param {string} to
 */
export async function moveCheck(root, from, to) {
  const src = posix(from);
  const where = movedTo(src, posix(to));
  /** @type {{ file: string, unseen: string[] }[]} */
  const out = [];
  for (const file of await linkedFiles(root)) {
    if (file !== src && !file.startsWith(`${src}/`)) continue;
    const kind = linkKind(file);
    if (!kind) continue;
    const text = await readFile(inside(root, file), 'utf8').catch(() => '');
    const { unseen } = rewriteLinks(text, kind, posix(dirname(file)), posix(dirname(where(file))), where);
    if (unseen.length) out.push({ file, unseen });
  }
  return out;
}

/**
 * After `from` moved to `to`: every page, stylesheet and script of the project written again so its links reach the
 * same files (those that moved, and what they link to). Returns how many files changed. `pages`: those there are, as
 * the caller knows them (linkedFiles), kept up with the move.
 * @param {string} root @param {string} from @param {string} to @param {{ from: string, to: string }[]} [sidecars] @param {string[]} [pages]
 */
async function relinkAfterMove(root, from, to, sidecars = [], pages = undefined) {
  const mediaWhere = movedTo(from, to);
  const where = (/** @type {string} */ path) => {
    const move = sidecars.find((move) => move.from === path);
    return move?.to ?? mediaWhere(path);
  };
  const back = (/** @type {string} */ path) => (path === to ? from : path.startsWith(`${to}/`) ? from + path.slice(to.length) : path);
  let changed = 0;
  if (pages) for (const [i, page] of pages.entries()) pages[i] = where(page);
  for (const file of pages ?? await linkedFiles(root)) {
    const kind = linkKind(file);
    if (!kind) continue;
    const was = back(file);
    const abs = inside(root, file);
    const text = await readFile(abs, 'utf8').catch(() => null);
    if (text == null) continue;
    const next = rewriteLinks(text, kind, posix(dirname(was)), posix(dirname(file)), where);
    if (next.changed) {
      await writeFile(abs, next.text);
      wroteForPerson(root, { [file]: text }, { [file]: next.text });
      changed++;
    }
  }
  return changed;
}

/**
 * Rename or move a file or a folder, never over another, and point film.html's clips at the new place in the same
 * step: a renamed picture stays on the timeline. Pages, stylesheets and scripts that link to what moved, or that moved
 * themselves, are written again so their links still reach their files (relinkAfterMove). A media file's transcript
 * and translations go with it; sidecars still shared with another media file are copied. The new name is cleaned
 * (cleanName).
 *
 * `toRoot`: into another place than `root` (the library's linked folders, library-files.mjs). `alone`: nothing there
 * names files by their paths, so nothing is looked through and written again. `asNamed`: its own name, kept to the letter
 * (library-bin.mjs). `pages`: for many moves one after another, the pages and scripts there are (linkedFiles), so that they
 * are looked for once.
 * @param {string} root @param {string} from @param {string} asked @param {{ toRoot?: string, alone?: boolean, asNamed?: boolean, pages?: string[] }} [o]
 */
export async function moveFile(root, from, asked, { toRoot = root, alone = false, asNamed = false, pages } = {}) {
  const alias = referenceEntry(root, from);
  const src = alias ? join(root, alias.name) : entryInside(root, from);
  askedInside(toRoot, asked);
  const to = asNamed ? asked : cleanLast(asked);
  const dst = inside(toRoot, to);
  const link = alias || lstatSync(src, { throwIfNoEntry: false })?.isSymbolicLink() === true;
  if (!link && !existsSync(src)) throw new FileError(`${from} is not there`, 404);
  /* a file's ending says what it is: a picture renamed .mp3 would be taken for a sound (and fail as one). Another
     ending of the same kind (.jpeg → .jpg) is fine */
  const fromName = posix(from).split('/').pop() ?? '', toName = to.split('/').pop() ?? '';
  if (!alias?.directory && (link || (await stat(src)).isFile()) && kindOf(fromName) !== kindOf(toName)) {
    throw new FileError(`${fromName} can't be renamed ${toName}: the ending says what a file is (a picture, a video, a sound or a page), and this one would change it. Keep an ending of the same kind`);
  }
  if (existsSync(dst) && !sameEntry(src, dst)) throw new FileError(`${to} is already there`, 409);
  if (dst.startsWith(src + sep)) throw new FileError('a folder cannot go inside itself');
  const media = !link && (await stat(src)).isFile() && ['audio', 'video'].includes(kindOf(fromName));
  const sidecars = media ? await moveMedia(root, src, dst, toRoot) : [];
  if (!media && !alias) {
    await mkdir(dirname(dst), { recursive: true });
    await rename(src, dst);
  }
  if (alone) return { path: posix(relative(toRoot, dst)), clips: 0, pages: 0 };
  if (alias) await mkdir(dirname(dst), { recursive: true });
  const where = movedTo(posix(relative(root, src)), posix(relative(root, dst)));
  try {
    changeMediaReferences(root, (entries) => entries.some((entry) => where(entry.name) !== entry.name)
      ? entries.map((entry) => ({ ...entry, name: where(entry.name) })) : entries);
  } catch (e) {
    if (!alias && !media) await rename(dst, src);
    throw e;
  }
  if (!alias) await moveAdded(root, (path) => sidecars.find((move) => move.from === path)?.to ?? where(path));
  const moved = await repoint(root, posix(relative(root, src)), posix(relative(root, dst)));
  const rewritten = await relinkAfterMove(root, posix(relative(root, src)), posix(relative(root, dst)), sidecars, pages);
  return { path: posix(relative(root, dst)), clips: moved, pages: rewritten };
}

/** Whether a file beside a recording is its words: its transcript (`talk.vtt` of `talk.mp4`) or a translation of it. */
export const isWordsOf = (/** @type {string} */ stem, /** @type {string} */ name) => name === `${stem}.vtt`
  || (name.startsWith(`${stem}.`) && /^\.([A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)\.vtt$/.test(name.slice(stem.length)));

/** Move media and its sidecars together, refusing every conflict before anything moves. */
async function moveMedia(/** @type {string} */ root, /** @type {string} */ src, /** @type {string} */ dst, /** @type {string} */ toRoot) {
  const stem = basename(src, extname(src)), targetStem = basename(dst, extname(dst));
  const entries = await readdir(dirname(src), { withFileTypes: true });
  const shared = entries.some((entry) => entry.isFile() && join(dirname(src), entry.name) !== src
    && ['audio', 'video'].includes(kindOf(entry.name)) && basename(entry.name, extname(entry.name)) === stem);
  const moves = entries.filter((entry) => entry.isFile() && isWordsOf(stem, entry.name))
    .map((entry) => ({
      from: inside(root, posix(relative(root, join(dirname(src), entry.name)))),
      to: inside(toRoot, posix(relative(toRoot, join(dirname(dst), targetStem + entry.name.slice(stem.length))))),
    })).filter(({ from, to }) => from !== to && !(shared && sameEntry(from, to)));
  for (const { from, to } of moves) {
    if (lstatSync(to, { throwIfNoEntry: false }) && !sameEntry(from, to)) {
      throw new FileError(`${posix(relative(toRoot, to))} is already there`, 409);
    }
  }
  await mkdir(dirname(dst), { recursive: true });
  /** @type {typeof moves} */
  const done = [];
  try {
    for (const move of moves) {
      if (shared) await copyFile(move.from, move.to, constants.COPYFILE_EXCL);
      else await rename(move.from, move.to);
      done.push(move);
    }
    await rename(src, dst);
  } catch (error) {
    const failures = [];
    for (const move of done.reverse()) {
      try {
        if (shared) await unlink(move.to);
        else await rename(move.to, move.from);
      } catch (restoreError) { failures.push(restoreError); }
    }
    if (failures.length) throw new AggregateError([error, ...failures], 'Could not restore the subtitles after the media move failed');
    throw error;
  }
  return shared ? [] : moves.map(({ from, to }) => ({ from: posix(relative(root, from)), to: posix(relative(toRoot, to)) }));
}

/** Whether two paths are one file on disk: a name changed only in case, on a disk that ignores case, is not "taken". */
function sameEntry(/** @type {string} */ a, /** @type {string} */ b) {
  const x = statSync(a, { throwIfNoEntry: false }), y = statSync(b, { throwIfNoEntry: false });
  return Boolean(x && y && x.dev === y.dev && x.ino === y.ino);
}

/**
 * Point what the project's documents use of `from` (a file, or a folder and what is in it) at `to`: each plugin on
 * points its own (plugin-hooks.mjs repointInPlugins; the film library, its clips' src). Returns how many uses moved.
 * `by: 'studio'`: Studio found the file there by itself, not a move the person made.
 */
export const repoint = (/** @type {string} */ root, /** @type {string} */ from, /** @type {string} */ to, /** @type {{ by?: 'studio' }} */ o = {}) => repointInPlugins(root, from, to, undefined, o);

/**
 * A video's sound as a file of its own beside it (an editor's "extract audio"): its first sound stream as it is, in
 * an .m4a when it is AAC or an .mp3 when it is MP3 (nothing re-encoded, nothing lost), else as a WAV. Its transcript
 * (the WebVTT beside the video) goes with it. Returns the new file's path.
 * @param {string} root @param {string} rel
 */
export async function extractAudio(root, rel) {
  const abs = inside(root, rel);
  if (clipKind(rel) !== 'video' || !existsSync(abs)) throw new FileError(`${rel} is not a video here`, 404);
  const codec = await new Promise((done) => execFile('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', abs],
    { windowsHide: true }, (e, out) => done(e ? '' : String(out).trim())));
  if (!codec) throw new FileError(`${basename(rel)} has no sound`, 422);
  const [ext, how] = codec === 'aac' ? ['m4a', ['-c:a', 'copy']] : codec === 'mp3' ? ['mp3', ['-c:a', 'copy']] : ['wav', ['-c:a', 'pcm_s16le']];
  const stem = basename(abs, extname(abs));
  let out = join(dirname(abs), `${stem}.${ext}`);
  for (let n = 2; existsSync(out); n++) out = join(dirname(abs), `${stem}-${n}.${ext}`);
  /* ffmpeg writes through a link that leads nowhere, and copyFile reads through one: each file checked as itself */
  const own = (/** @type {string} */ file) => inside(root, posix(relative(root, file)));
  await ffmpeg(['-i', abs, '-map', '0:a:0', '-vn', ...how, own(out)], { timeoutMs: 10 * 60_000, what: 'extracting the sound' }).done;
  const words = join(dirname(abs), `${stem}.vtt`);
  const theirs = join(dirname(out), `${basename(out, extname(out))}.vtt`);
  if (existsSync(words) && theirs !== words && !existsSync(theirs)) await copyFile(own(words), own(theirs));
  return posix(relative(root, out));
}

/** AVCHD transport streams have no file-wide keyframe index. A seek may first decode a later GOP.
 * Accept a picture only after seeing one on or before the playhead, and move the seek back when necessary.
 * @param {string} file @param {number} seconds @param {string} output */
async function freezeTransportFrame(file, seconds, output) {
  const info = await new Promise((resolve, reject) => execFile('ffprobe',
    ['-v', 'error', '-show_entries', 'format=start_time,duration', '-of', 'json', file], { timeout: 15_000, windowsHide: true },
    (error, stdout) => error ? reject(error) : resolve(stdout)));
  const { format } = parseFfprobeJson(String(info));
  if (seconds >= Number.parseFloat(format?.duration)) return;
  const target = (Number.parseFloat(format?.start_time) || 0) + seconds;
  const deadline = Date.now() + 60_000;
  let preroll = 0;
  for (;;) {
    const seek = Math.max(0, seconds - preroll);
    // trim bounds a missed seek. With no preceding frame, select emits nothing and fps cannot fill the gap.
    const guard = seek ? `trim=end=${target + 1},select='if(isnan(prev_selected_t),lte(t,${target + 1e-7}),1)',` : '';
    // The Cut canvas sizes still images by their pixel dimensions. Bake the camera's display
    // aspect into the PNG so that freezing anamorphic footage preserves the original framing.
    const squarePixels = "scale=w='max(1,round(iw*if(gt(sar,0),sar,1)))':h=ih,setsar=1";
    const filter = `${guard}fps=1000:start_time=${target}:round=up:eof_action=pass,${squarePixels}`;
    const timeoutMs = deadline - Date.now();
    if (timeoutMs <= 0) throw new Error('taking the frame did not finish within 60 s');
    try {
      await ffmpeg(['-xerror', '-copyts', '-noaccurate_seek', '-ss', String(seek), '-i', file, '-vf', filter,
        '-frames:v', '1', '-an', '-update', '1', '-atomic_writing', '1', output], { timeoutMs, what: 'taking the frame' }).done;
    } catch (error) {
      // Some cameras point a mid-GOP seek into a partial slice. Retry decoder errors from a prior GOP only.
      if (!seek || !(error instanceof Error) || !/error while decoding|decoding error|invalid data found when processing input|corrupt decoded frame/i.test(error.message)) throw error;
    }
    if (existsSync(output) || seek === 0) return;
    preroll = preroll ? preroll * 4 : 1;
  }
}

const frameName = (/** @type {string} */ stem, /** @type {number} */ ms, /** @type {number} */ n) => `${stem}-frame-${String(Math.round(ms) / 1000).replace('.', '_')}s${n === 1 ? '' : '-' + n}`;

/**
 * A frame of a video made a still beside it, full size, as PNG: `<name>-frame-<seconds>s.png` (`-2`… when taken), the
 * frame at `ms` of the file's own time. What the timeline's "Freeze frame" puts on the film. `name`: another one for it
 * (`n`: 1, then 2… while it is taken); `into`: another folder than the video's.
 * @param {string} root @param {string} rel @param {number} ms
 * @param {{ name?: (stem: string, ms: number, n: number) => string, into?: { root: string, rel: string } }} [o]
 */
export async function freezeFrame(root, rel, ms, { name: nameOf = frameName, into } = {}) {
  const abs = inside(root, rel);
  if (clipKind(rel) !== 'video' || !existsSync(abs)) throw new FileError(`${rel} is not a video here`, 404);
  if (!(Number.isFinite(ms) && ms >= 0)) throw new FileError('which moment? ms from 0', 400);
  const stem = basename(abs, extname(abs));
  const home = into?.root ?? root;
  const folder = into ? inside(into.root, into.rel) : dirname(abs);
  const temporary = await mkdtemp(join(folder, '.openfilm-frame-'));
  const frame = join(temporary, 'frame.png');
  try {
    if (process.platform === 'darwin' && /\.(?:mts|m2ts|m2t)$/i.test(abs)) {
      await freezeTransportFrame(abs, ms / 1000, frame);
    } else {
      // Retain the pictures between the preceding keyframe and the playhead. At tick zero,
      // rounding presentation times up selects the last picture already on screen.
      await ffmpeg(['-noaccurate_seek', '-ss', String(ms / 1000), '-i', abs,
        '-vf', 'fps=1000:start_time=0:round=up:eof_action=pass', '-frames:v', '1', '-an', '-update', '1', frame],
      { timeoutMs: 60_000, what: 'taking the frame' }).done;
    }
    if (!existsSync(frame)) throw new FileError(`${basename(rel)} has no frame at ${Math.round(ms) / 1000} s`, 422);
    // Two timeline actions can finish the same frame at once. Publish the completed PNG under
    // an unused name, including on external volumes that do not support hard links.
    for (let n = 1; ; n++) {
      const result = posix(relative(home, join(folder, `${nameOf(stem, ms, n)}.png`)));
      const destination = inside(home, result);
      try {
        try {
          await link(frame, destination);
        } catch (error) {
          if (!['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EMLINK', 'EINVAL'].includes(String(/** @type {NodeJS.ErrnoException} */ (error).code))) throw error;
          await copyFile(frame, destination, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
        }
        return result;
      } catch (error) {
        if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EEXIST') throw error;
      }
    }
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}

/**
 * Move a file or folder to the system's trash (see trash.mjs). A link is only taken away: what it leads to stays where
 * it is kept, untouched.
 * @param {string} root @param {string} rel @param {() => void} [beforeMove]
 */
export async function trashFile(root, rel, beforeMove) {
  if (!rel || rel === '.') throw new FileError('Library roots cannot be deleted.', 403);
  const alias = referenceEntry(root, rel);
  if (alias) {
    changeMediaReferences(root, (entries) => entries.filter((entry) => entry.name !== alias.name));
    return;
  }
  const abs = entryInside(root, rel);
  if (lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink()) { beforeMove?.(); await unlink(abs); return; }
  if (!existsSync(abs)) throw new FileError(`${rel} is not there`, 404);
  const canonical = (/** @type {string} */ path) => { try { return realpathSync.native(path); } catch { return resolve(path); } };
  if ([savedRoot(), libraryRoot()].some(path => canonical(path) === canonical(abs))) throw new FileError('Library roots cannot be deleted.', 403);
  await recycle(abs, undefined, beforeMove);
  changeMediaReferences(root, (entries) => entries.some((entry) => entry.name === rel || entry.name.startsWith(`${rel}/`))
    ? entries.filter((entry) => entry.name !== rel && !entry.name.startsWith(`${rel}/`)) : entries);
}

/* ── media kept elsewhere: copied in (cloned where the disk can) or linked (src/media-links.mjs) ── */

/** The first free name for `name` in `dir`: `name.ext`, then `name 2.ext`… (importFile's rule). */
function freeIn(/** @type {string} */ root, /** @type {string} */ dir, /** @type {string} */ name) {
  const ext = extname(name);
  for (let n = 1; ; n++) {
    const candidate = n === 1 ? name : `${name.slice(0, name.length - ext.length)} ${n}${ext}`;
    if (!lstatSync(join(dir, candidate), { throwIfNoEntry: false }) && !mediaReference(root, join(dir, candidate))) return candidate;
  }
}

/**
 * A clone of the file or folder `from` at `to`: a file of its own that takes no room until one of the two is changed.
 * Fails where the disk makes none (clone.mjs cloneOnly). Hidden files of a folder are left out.
 * @param {string} from @param {string} to @param {boolean} folder
 */
export async function cloneTo(from, to, folder) {
  if (!folder) { await cloneOnly(from, to); return; }
  if (process.platform !== 'darwin') {
    await cp(from, to, { recursive: true, mode: constants.COPYFILE_FICLONE_FORCE, filter: (src) => src === from || !basename(src).startsWith('.') });
    return;
  }
  if (!(await macClones(from, dirname(to)))) throw Object.assign(new Error('this disk makes no clones'), { code: 'ENOTSUP' });
  await new Promise((done, fail) => { execFile('/bin/cp', ['-cR', from, to], (e) => (e ? fail(e) : done(undefined))); });
  const drop = async (/** @type {string} */ dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) await rm(join(dir, entry.name), { recursive: true, force: true });
      else if (entry.isDirectory()) await drop(join(dir, entry.name));
    }
  };
  await drop(to);
}

/* From this size on, media that cannot come in without taking room is left where it is kept (`auto`). */
export { LEAVE_IN_PLACE };

/** How Windows refuses a link: no Developer Mode or admin rights for a file's, a share that refuses reparse points. */
const LINK_REFUSED = ['UNKNOWN', 'EPERM', 'EACCES', 'ENOTSUP', 'EOPNOTSUPP', 'EINVAL', 'ENOSYS', 'EXDEV'];

/** Whether what is at `path` (a file, or a folder at any depth) is at least `limit` bytes; a folder is read only until it is. */
async function atLeast(/** @type {string} */ path, /** @type {number} */ limit) {
  let left = limit;
  async function walk(/** @type {string} */ at) {
    const info = await stat(at).catch(() => null);
    if (!info) return;
    if (!info.isDirectory()) { left -= info.size; return; }
    for (const name of await readdir(at).catch(() => [])) {
      if (left <= 0) return;
      if (!name.startsWith('.')) await walk(join(at, name));
    }
  }
  await walk(path);
  return left <= 0;
}

/**
 * Bring files or folders from this computer into the project folder `into` (`assets` or under it): `copy` copies each
 * (a clone where the disk can make one: at once, and no more room taken until either is changed), `link` puts a link
 * to it there and remembers the place as one the person linked. A link to the same place already there is that one.
 *
 * `auto` is how media comes in when the person did not say: without taking room whenever that can be done, and never
 * a second copy of something big. A clone where the disk makes one (the project has its own file, and the disk no
 * less room). Else, on the same disk, a second name for the same file (it takes no room, and stays when the first
 * name is deleted). Else it is on another disk, or a disk that does neither: big media ({@link LEAVE_IN_PLACE}) is
 * linked where it is kept, and `onLinked` hears where it landed; the rest is copied. `onThere` hears of a link that was
 * there already.
 *
 * What is on a camera's card is copied whichever was asked for (cards.mjs): `onCard` hears whose card it was and where it
 * landed, `onCopied` how far it is.
 *
 * Returns where each landed. `anywhere`: into any folder of `root` ('' its top), not only assets/ (the Saved library,
 * saved.mjs, whose folder is all media).
 * @param {string} root @param {string} into @param {string[]} paths @param {'copy' | 'link' | 'auto'} mode
 * @param {{ anywhere?: boolean, platform?: string, makeLink?: typeof symlink, onLinked?: (rel: string) => void, onThere?: (rel: string) => void,
 *   big?: number, clone?: (from: string, to: string, folder: boolean) => Promise<void>, sameFile?: typeof link, sourceName?: (source: string) => string,
 *   card?: typeof cardOf, onCard?: ((rel: string, card: string) => void) | undefined, onCopied?: ((done: number, all: number) => void) | undefined }} [o]
 * @returns {Promise<string[]>}
 */
export async function bringIn(root, into, paths, mode, { anywhere = false, platform = process.platform, makeLink = symlink, onLinked, onThere, big = LEAVE_IN_PLACE,
  clone = cloneTo, sameFile = link, sourceName, card = cardOf, onCard, onCopied } = {}) {
  const shared = anywhere ? null : partMedia(root, into);
  if (shared) {
    /** @type {string[]} */
    const landed = await bringIn(shared.root, shared.rel, paths, mode, { platform, makeLink, onLinked: onLinked && ((rel) => onLinked(shared.named(rel))), big, clone, sameFile, sourceName, card, onCard: onCard && ((rel, of) => onCard(shared.named(rel), of)), onCopied });
    return landed.map(shared.named);
  }
  if (!anywhere && into !== ASSETS && !into.startsWith(`${ASSETS}/`)) throw new FileError('media goes in assets/');
  const dir = into ? inside(root, into) : root;
  await mkdir(dir, { recursive: true });
  /** @type {string[]} */
  const landed = [];
  /** What came in as a second name, and when: its own date can't say (media-added.mjs) @type {Parameters<typeof noteAdded>[1]} */
  const second = [];
  /** A link to `from` in the folder, or the one already there. */
  const linkIn = async (/** @type {string} */ from, /** @type {import('node:fs').Stats} */ info, /** @type {string} */ name) => {
    /* Project references need permission before lookup. Saved reads links from disk, even in a folder named assets. */
    if (!anywhere) addLinkedPlaces([from]);
    const linked = await queuedImport(dir, async () => {
      const saved = !anywhere && mediaReferences(root).find((ref) => ref.to === from && dirname(join(root, ref.name)) === dir && referenceSource(root, join(root, ref.name)));
      if (saved) return saved.name;
      const same = (await readdir(dir)).find((n) => {
        const at = join(dir, n);
        try { return lstatSync(at).isSymbolicLink() && realpathSync.native(at) === from; } catch { return false; }
      });
      if (same) { const rel = posix(relative(root, join(dir, same))); onThere?.(rel); return rel; }
      const at = join(dir, freeIn(root, dir, name));
      const rel = posix(relative(root, at));
      try { await makeLink(from, at, info.isDirectory() ? 'dir' : 'file'); }
      catch (e) {
        const code = /** @type {NodeJS.ErrnoException} */ (e).code;
        if (platform !== 'win32' || !LINK_REFUSED.includes(code ?? '')) throw e;
        /* Only a project can keep a link in its metadata. Automatic imports can fall back to copying. */
        if (anywhere || !rel.startsWith('assets/')) return null;
        changeMediaReferences(root, (entries) => [...entries, { name: rel, to: from, directory: info.isDirectory(), added: Date.now() }]);
      }
      return rel;
    });
    if (anywhere && linked) addLinkedPlaces([from]);
    return linked;
  };
  try {
    for (const path of paths) {
      if (typeof path !== 'string' || !isAbsolute(path)) throw new FileError('a full path, please');
      const from = realpathSync.native(path);
      const info = await stat(from);
      if (info.isDirectory()) {
        const child = relative(from, realpathSync.native(dir));
        if (!child || (!isAbsolute(child) && child !== '..' && !child.startsWith('..' + sep))) {
          throw new FileError('a folder cannot go inside itself');
        }
      }
      const onIt = await card(from);
      const cleaned = cleanName(onIt && info.isDirectory() ? nameFromCard(from, onIt) : sourceName ? sourceName(path) : basename(from));
      const name = platform === 'win32' ? cleaned.replace(/[. ]+$/, '') : cleaned;
      if (!name || name.startsWith('.')) throw new FileError(`${basename(from)} can't be named here`);
      if (mode === 'link' && !onIt) {
        const rel = await linkIn(from, info, name);
        if (!rel) throw new FileError(`Windows could not create a link to “${name}” in this library. No copy was made. Check link permissions or choose Copy instead.`, 403);
        landed.push(rel);
        continue;
      }
      /* under a hidden name until it is all there: the pane never shows half a file */
      const part = join(dir, `.${process.pid}.${Date.now()}${++imports}.importing`);
      try {
        /* whether it came in taking no room: its own date is then left alone (a second name shares it with the first) */
        let free = false;
        if (onIt) await copyFromCard(from, part, { onCopied });
        else if (mode !== 'copy') {
          try { await clone(from, part, info.isDirectory()); free = true; }
          catch {
            await removeFile(part, { recursive: true, force: true });
            if (!info.isDirectory()) { try { await sameFile(from, part); free = true; } catch { /* another disk, or one with no second names */ } }
          }
          const rel = !free && await atLeast(from, big) ? await linkIn(from, info, name) : null;
          if (rel) {
            landed.push(rel);
            onLinked?.(rel);
            continue;
          }
        } else {
          /* a copy was asked for: a clone is one, where the disk makes it */
          try { await clone(from, part, info.isDirectory()); free = true; } catch { await removeFile(part, { recursive: true, force: true }); }
        }
        if (!free && !onIt) {
          if (info.isDirectory()) await cp(from, part, { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (src) => !basename(src).startsWith('.') });
          else await copyFile(from, part, constants.COPYFILE_FICLONE);
        }
        /* dated now, as it came in (a copy on Windows keeps the original's date): the pane lists it after the rest. A
           second name shares the original's date, which stays as it is: when it came in is noted instead */
        const shares = !info.isDirectory() && free ? await stat(part) : null;
        const named = shares && shares.nlink > 1 ? shares : null;
        if (!info.isDirectory() && !named) {
          const now = new Date();
          await utimes(part, now, now);
        }
        const rel = await queuedImport(dir, async () => {
          const at = join(dir, freeIn(root, dir, name));
          await replaceFile(part, at);
          return posix(relative(root, at));
        });
        landed.push(rel);
        if (named && !anywhere) second.push({ path: rel, size: named.size, mtime: Math.round(named.mtimeMs), added: Date.now() });
        if (onIt) onCard?.(rel, onIt.name);
      } catch (e) {
        await discardImport(part, e);
        throw e;
      }
    }
  } finally { await noteAdded(root, second); }
  return landed;
}

/**
 * Point a link at another place (a NAS that moved, a file renamed there): the person's pick, remembered as linked.
 * @param {string} root @param {string} rel @param {string} to
 */
export async function relink(root, rel, to) {
  const alias = referenceEntry(root, rel);
  const abs = alias ? join(root, alias.name) : entryInside(root, rel);
  if (!alias && !lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink()) throw new FileError(`${rel} is not a link`);
  if (typeof to !== 'string' || !isAbsolute(to)) throw new FileError('a full path, please');
  const from = realpathSync.native(to);
  const info = await stat(from);
  addLinkedPlaces([from]);
  if (alias) {
    if (info.isDirectory() !== alias.directory) throw new FileError('Choose the same kind of source as the original link.');
    changeMediaReferences(root, (entries) => entries.map((entry) => entry.name === alias.name ? { ...entry, to: from } : entry));
    return rel;
  }
  const part = `${abs}.${process.pid}.linking`;
  await symlink(from, part, info.isDirectory() ? (process.platform === 'win32' ? 'junction' : 'dir') : 'file');
  try { await rename(part, abs); }
  catch (e) {
    /* Windows puts no link to a folder in the place of another: the old link is taken away first */
    if (process.platform !== 'win32' || !['EPERM', 'EACCES'].includes(/** @type {NodeJS.ErrnoException} */ (e).code ?? '')) throw e;
    await unlink(abs);
    await rename(part, abs);
  }
  return rel;
}

/**
 * A link at `rel`, a path under assets/ where nothing is, to a file kept elsewhere: a file the film names that left
 * the project and was found again (media-reconnect.mjs) is back under its own name without being copied. The place is
 * remembered as one the person linked. Where the disk takes no links, the link is kept in the project's own list.
 * @param {string} root @param {string} rel @param {string} to
 * @param {{ platform?: string, makeLink?: typeof symlink }} [o]
 */
export async function linkAt(root, rel, to, { platform = process.platform, makeLink = symlink } = {}) {
  if (typeof rel !== 'string' || !rel.startsWith(`${ASSETS}/`)) throw new FileError('media goes in assets/');
  if (typeof to !== 'string' || !isAbsolute(to)) throw new FileError('a full path, please');
  const dir = inside(root, posix(dirname(rel)));
  const abs = join(dir, basename(rel));
  if (basename(rel).startsWith('.')) throw new FileError(`${basename(rel)} can't be named here`);
  const from = realpathSync.native(to);
  if (!(await stat(from)).isFile()) throw new FileError(`${to} is not a file`);
  await mkdir(dir, { recursive: true });
  return queuedImport(dir, async () => {
    if (lstatSync(abs, { throwIfNoEntry: false }) || mediaReference(root, abs)) throw new FileError(`${rel} is already there`, 409);
    addLinkedPlaces([from]);
    try { await makeLink(from, abs, 'file'); }
    catch (e) {
      const code = /** @type {NodeJS.ErrnoException} */ (e).code;
      if (platform !== 'win32' || !LINK_REFUSED.includes(code ?? '')) throw e;
      changeMediaReferences(root, (entries) => [...entries, { name: rel, to: from, directory: false, added: Date.now() }]);
    }
    return rel;
  });
}

/**
 * Copy what a link leads to into the project in its place (an editor's "collect files"): the film then has its own
 * copy, to share or to keep when the NAS is gone. A clone where the disk makes one ({@link cloneTo}). The original
 * stays where it is.
 * @param {string} root @param {string} rel
 * @returns {Promise<string>}
 */
export async function collect(root, rel) {
  /* A part lists its project's links as ../../assets/… . Its own assets/… still belongs to the part. */
  const shared = partMedia(root, rel);
  if (shared && rel === shared.named(shared.rel)) return shared.named(await collect(shared.root, shared.rel));
  const alias = referenceEntry(root, rel);
  const abs = alias ? join(root, alias.name) : entryInside(root, rel);
  if (!alias && !lstatSync(abs, { throwIfNoEntry: false })?.isSymbolicLink()) return rel;
  /* cp preserves links: copy the permitted target, not the link we are replacing. */
  const from = realpathSync.native(readable(root, rel));
  const info = await stat(from);
  const part = join(dirname(abs), `.${basename(abs)}.${process.pid}.collecting`);
  try {
    try { await cloneTo(from, part, info.isDirectory()); }
    catch {
      await rm(part, { recursive: true, force: true });
      if (info.isDirectory()) await cp(from, part, { recursive: true, mode: constants.COPYFILE_FICLONE, filter: (src) => src === from || !basename(src).startsWith('.') });
      else await copyFile(from, part, constants.COPYFILE_FICLONE);
    }
    if (!alias) await unlink(abs);
    else if (lstatSync(abs, { throwIfNoEntry: false })) throw new FileError(`${rel} is already there`, 409);
    await rename(part, abs);
    if (alias) changeMediaReferences(root, (entries) => entries.filter((entry) => entry.name !== alias.name));
  } catch (e) {
    await rm(part, { recursive: true, force: true });
    throw e;
  }
  return rel;
}
