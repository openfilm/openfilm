// @ts-check
/**
 * A project's timelines: cuts of its film side by side, as video editors keep them (a 16:9 one and a 9:16 one, a
 * 15-second teaser, a rough cut kept beside the fine one), all from the project's one library of media.
 *
 *   film.html                     the project's own timeline, its first tab and so its cover (River, 2026-12-04: no
 *                                 "main" one to the person; what is exported is the one shown unless another is
 *                                 picked), and what every tool outside the editor reads, as before
 *   timelines/<folder>/film.html  each other one, a film of its own named from there (`../../assets/a.mp4`), as a
 *                                 compound clip's film is under parts/ (plugin.json `parts`: the project they are part
 *                                 of is the one listed, its media theirs); its own .openfilm/ keeps its settings
 *   .openfilm/timelines.json      { main?: name, names: { <folder>: name }, order: [<folder>…] }: what each is called
 *                                 and in what order its tabs come ('' the main one: first when not in it); a folder not
 *                                 in it is shown after, by its name
 *
 * A timeline is made blank (the main one's stage and head, no clips) or as a copy of one; renamed (its name only: its
 * folder, and so the project it is opened as, stays); deleted, with what is in it (not into
 * the recycle bin, where it would be one of the person's projects; the media stays in the project's); or made the main one, which
 * swaps the two films (and their settings, markers and names), each's files named again from where it is now.
 *
 * A timeline can be a clip of another, as a compound clip is (`<iframe src="timelines/Intro/film.html#t=0,8">`; from a
 * timeline `../Intro/film.html`, the main one `../../film.html`): played as a film in the film, what changes in it
 * changes there. Each timeline says which it holds (`nests`), so none is put in one it holds, at any depth.
 */
import { existsSync } from 'node:fs';
import { access, mkdir, open, readFile, readdir, realpath, rename as move, rmdir, stat } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { isProjectFolder } from 'openfilm/kernel/project-folder';
import { holding, readStore, removeFile, replaceFile, tempPath, whenFree, writeAtomic } from 'openfilm/kernel/server/atomic';
import { FILM_FILE, readFilmFile, readFilmUtf8, rewriteFilmResources } from '../lib/film-doc.mjs';
import { TIMELINES, srcInto, srcOutOf } from './compound.mjs';
import { PROJECT_SETTINGS_FILE } from './project-settings.mjs';
import { forgetFilm, forgetWithin as forgetPersonEdits } from './person-edits.mjs';

export { TIMELINES };
/** What each is called and their order, in the main project's own folder. */
const INDEX = '.openfilm/timelines.json';
/** Studio's own state of a film that goes with it: its editor's settings, its markers, its subtitles' look. */
const OWN_STATE = [PROJECT_SETTINGS_FILE, '.openfilm/markers.json', '.openfilm/subtitles.json'];
/** How many a project may have, the main one too. */
export const TIMELINES_MAX = 20;

export class TimelineError extends Error {
  /** @param {string} message @param {number} [status] */
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

/** @typedef {{ main?: string, names: Record<string, string>, order: string[] }} TimelineIndex */
/** @typedef {{ folder: string, name: string, main: boolean, nests: string[] }} Timeline `folder` '' for the main one; `nests`: the timelines it holds as clips (their folders) */

/** The main project of `root` when it is one of its timelines (`<project>/timelines/<folder>`), else `root`. @param {string} root */
export function timelineOuter(root) {
  const at = resolve(root);
  const up = resolve(at, '..', '..');
  return resolve(at, '..') === resolve(up, TIMELINES) && isProjectFolder(up) ? up : at;
}

/** A name as a person gave it: one line, not empty, 40 characters at most. @param {unknown} name */
export function timelineName(name) {
  const clean = String(name ?? '').replace(/[\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (!clean) throw new TimelineError('a timeline needs a name');
  return clean;
}

/** A folder name for `name` that every disk takes (not `/ \ : * ? " < > |`, not ending in a dot or space). @param {string} name */
const folderStem = (name) => name.replace(/[/\\:*?"<>|\u0000-\u001f]+/g, '-').replace(/^[.\s-]+|[.\s]+$/g, '') || 'timeline';

/**
 * A film's text as it reads from another folder of the project: each file it names (src, href, url()) named again from
 * `to` ('' the project's own folder), as it was from `from`. Addresses with a scheme, from the root (`/`) or within the
 * page (`#`) stay as they are.
 * @param {string} text @param {string} from @param {string} to
 */
export function movedFilmText(text, from, to) {
  if (from === to) return text;
  const moved = (/** @type {string} */ src) => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('/') || src.startsWith('#') || !src.trim()) return src;
    const inProject = from ? srcOutOf(src, from) : src;
    return to ? srcInto(inProject, to) : inProject;
  };
  return rewriteFilmResources(text, moved, css =>
    css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (_, q, src) => `url(${q}${moved(src)}${q})`));
}

/**
 * A film's text (in `folder`, '' the project's own) with its clips of the film `a` playing `b` and those of `b`
 * playing `a` (both as the project names them), each named from the film's folder; what is after `#` kept.
 * @param {string} text @param {string} folder @param {string} a @param {string} b
 */
export function swappedFilms(text, folder, a, b) {
  return text.replace(/(\s)src=(["'])([^"']+)\2/g, (whole, space, q, src) => {
    const cut = src.search(/[#?]/);
    const [path, rest] = cut < 0 ? [src, ''] : [src.slice(0, cut), src.slice(cut)];
    if (/^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('/') || !path) return whole;
    const at = srcOutOf(decoded(path), folder);
    const to = at === a ? b : at === b ? a : null;
    return to === null ? whole : `${space}src=${q}${folder ? srcInto(to, folder) : to}${rest}${q}`;
  });
}

/** None when there is no file, or a damaged one; throws while it cannot be read. @param {string} root @returns {Promise<TimelineIndex>} */
async function readIndex(root) {
  const text = await readStore(join(root, INDEX));
  try {
    const raw = JSON.parse(text ?? 'null');
    const names = raw && typeof raw.names === 'object' && raw.names ? Object.fromEntries(Object.entries(raw.names).filter(([, v]) => typeof v === 'string')) : {};
    return { ...(typeof raw?.main === 'string' ? { main: raw.main } : {}), names, order: Array.isArray(raw?.order) ? raw.order.filter((/** @type {unknown} */ f) => typeof f === 'string') : [] };
  } catch { return { names: {}, order: [] }; }
}

/** @param {string} root @param {TimelineIndex} index */
async function writeIndex(root, index) {
  await mkdir(join(root, '.openfilm'), { recursive: true });
  await writeAtomic(join(root, INDEX), `${JSON.stringify(index, null, 2)}\n`);
}

/** The film of the timeline in `folder` ('' the main one), as the project names it. @param {string} folder */
const filmOf = (folder) => (folder ? `${folder}/${FILM_FILE}` : FILM_FILE);
const decoded = (/** @type {string} */ text) => { try { return decodeURI(text); } catch { return text; } };

/**
 * The timelines a film holds as clips (their folders, '' the main one), from its text; `folder`: where the film is
 * ('' the project's own folder). A src with a scheme or from the root is none.
 * @param {string} text @param {string} folder
 */
export function nestedTimelines(text, folder) {
  const out = new Set();
  for (const track of readFilmFile(text).value?.tracks ?? []) {
    for (const clip of track.clips ?? []) {
      const nested = timelineOfSrc(clip.src, folder);
      if (nested !== null) out.add(nested);
    }
  }
  return [...out];
}

/**
 * The timeline (its folder, '' the main one) a clip's `src` plays, in a film in `folder`; null for anything else.
 * @param {unknown} src @param {string} folder
 */
export function timelineOfSrc(src, folder) {
  const path = typeof src === 'string' ? decoded(src.replace(/[#?].*$/, '')) : '';
  if (!path || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith('/')) return null;
  const at = srcOutOf(path, folder);
  if (at === FILM_FILE) return '';
  return new RegExp(`^${TIMELINES}/[^/]+/${FILM_FILE.replace('.', '\\.')}$`).test(at) ? at.slice(0, -FILM_FILE.length - 1) : null;
}

/** The timelines the film in `folder` holds ([] when it cannot be read). @param {string} root @param {string} folder */
const nestsOf = async (root, folder) => nestedTimelines(await readFile(join(root, filmOf(folder)), 'utf8').catch(() => ''), folder);

/** The folders under timelines/ that hold a film, as `timelines/<name>`. @param {string} root */
async function timelineFolders(root) {
  const entries = await readdir(join(root, TIMELINES), { withFileTypes: true }).catch(() => []);
  const folders = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue;
    const folder = `${TIMELINES}/${entry.name}`;
    if (await access(join(root, folder, FILM_FILE)).then(() => true, () => false)) folders.push(folder);
  }
  return folders;
}

/**
 * The project's timelines in the order kept (the main one first unless it was moved; one made outside the editor, an
 * agent's, after them by name). `mainName`: what the main one is called when it was never named.
 * Their folder and name suffice for export selection. Reading a film's nested clips belongs to the editor view.
 * @param {string} root @param {string} [mainName] @returns {Promise<Omit<Timeline, 'nests'>[]>}
 */
export async function timelineEntries(root, mainName = '') {
  /* only to be listed: while the names cannot be read, the folders' stand in */
  return entriesOf(root, await readIndex(root).catch(() => ({ names: {}, order: [] })), mainName);
}

/** timelineEntries, by the names and order in `index`. @param {string} root @param {TimelineIndex} index @param {string} [mainName] @returns {Promise<Omit<Timeline, 'nests'>[]>} */
async function entriesOf(root, index, mainName = '') {
  const folders = await timelineFolders(root);
  const kept = index.order.filter((f) => f === '' || folders.includes(f));
  if (!kept.includes('')) kept.unshift('');
  const rest = folders.filter((f) => !kept.includes(f)).sort((a, b) => (index.names[a] ?? a).localeCompare(index.names[b] ?? b, undefined, { numeric: true }));
  return [...kept, ...rest].map((folder) => (folder === ''
    ? { folder: '', name: index.main ?? mainName, main: true }
    : { folder, name: index.names[folder] ?? folder.slice(TIMELINES.length + 1), main: false }));
}

/** Each timeline and the films it uses as nested clips. @param {string} root @param {string} [mainName] @returns {Promise<Timeline[]>} */
export async function listTimelines(root, mainName = '') {
  const all = await timelineEntries(root, mainName);
  return Promise.all(all.map(async (t) => ({ ...t, nests: await nestsOf(root, t.folder) })));
}

/** `folder` as one of the project's timelines (`timelines/<name>`), or an error. @param {string} root @param {unknown} folder */
async function knownFolder(root, folder) {
  const f = String(folder ?? '');
  if (!(await timelineFolders(root)).includes(f)) throw new TimelineError('that timeline is not in this project', 404);
  return f;
}

/** Each edit reads the index once, before touching any films. Keep another request from
 * writing a different index in the meantime. Other projects are independent.
 * @type {Map<string, Promise<unknown>>}
 */
const writing = new Map();
/** @template {unknown[]} A @template T @param {(root: string, ...args: A) => Promise<T>} edit */
function serialized(edit) {
  return async (/** @type {string} */ root, /** @type {A} */ ...args) => {
    const key = resolve(root);
    const write = () => edit(root, ...args);
    const done = (writing.get(key) ?? Promise.resolve()).then(write, write);
    writing.set(key, done);
    try { return await done; }
    finally { if (writing.get(key) === done) writing.delete(key); }
  };
}

export const createTimeline = serialized(create);
export const publishTimeline = serialized(publish);
export const renameTimeline = serialized(rename);
export const deleteTimeline = serialized(remove);
export const orderTimelines = serialized(reorder);
export const makeMainTimeline = serialized(makeMain);

/** Keep a copy byte-for-byte, distinguishing a missing file from one held open. @param {string} path */
async function optionalBytes(path) {
  try { return await whenFree(() => readFile(path)); }
  catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return null;
    throw error;
  }
}

/** Read all the settings, markers and subtitles before creating or replacing a film. @param {string} dir */
const stateOf = (dir) => Promise.all(OWN_STATE.map((file) => optionalBytes(join(dir, file))));

/** The caller has exclusively reserved this folder. Only keep it if the tab was saved too.
 * @param {string} root @param {string} folder @param {string} text
 * @param {(Buffer | null)[] | null} state @param {TimelineIndex} index
 */
async function finishNew(root, folder, text, state, index) {
  const dir = join(root, folder);
  forgetPersonEdits(dir);
  try {
    for (const [i, data] of (state ?? []).entries()) {
      if (data === null) continue;
      await mkdir(join(dir, '.openfilm'), { recursive: true });
      await writeAtomic(join(dir, OWN_STATE[i]), data);
    }
    /* The film goes last through Studio's journal, so it belongs to the person creating it. */
    await writeAtomic(join(dir, FILM_FILE), text);
    await writeIndex(root, index);
    return folder;
  } catch (error) {
    await removeFile(dir, { recursive: true, force: true });
    throw error;
  }
}

/**
 * A new timeline called `name`: blank (`from` undefined: the main film's head, so its stage and styles, and no clips),
 * or a copy of the timeline in `from` ('' the main one) with its settings and markers. Returns its folder.
 * @param {string} root @param {{ name: unknown, from?: string | null }} o
 */
async function create(root, { name, from = null }) {
  const named = timelineName(name);
  const folders = await timelineFolders(root);
  if (folders.length + 1 >= TIMELINES_MAX) throw new TimelineError(`a project has ${TIMELINES_MAX} timelines at most`, 409);
  const source = from === null || from === undefined ? null : from === '' ? '' : await knownFolder(root, from);
  const stem = folderStem(named);
  let folder = `${TIMELINES}/${stem}`;
  for (let n = 2; existsSync(join(root, folder)); n++) folder = `${TIMELINES}/${stem}-${n}`;
  /* names that cannot be read: said before anything is made */
  const index = await readIndex(root);
  let text;
  if (source === null) {
    /* the main film's head (its stage, styles and fonts) only when main reads whole in strict UTF-8; else a clean head */
    const mainBytes = await optionalBytes(join(root, FILM_FILE));
    const mainRead = mainBytes?.length ? readFilmUtf8(mainBytes) : null;
    const main = mainRead?.doc ? mainRead.text : '';
    const head = main ? main.slice(0, Math.max(0, main.search(/<body\b/i))) : '';
    text = head ? `${movedFilmText(head, '', folder)}<body>\n</body>\n</html>\n` : '<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n</head>\n<body>\n</body>\n</html>\n';
  } else {
    const sourceRead = readFilmUtf8(await readFile(join(root, source, FILM_FILE)));
    if (!sourceRead.doc) throw new TimelineError(`cannot copy a timeline whose film.html cannot be read: ${sourceRead.problems.slice(0, 3).join(' ')}`, 422);
    text = movedFilmText(sourceRead.text, source, folder);
  }
  const newDoc = text.trim() ? readFilmFile(text) : null;
  if (!newDoc?.doc) throw new TimelineError(`the new timeline cannot be read as a film: ${(newDoc?.problems ?? []).slice(0, 3).join(' ')}`, 422);
  const state = source === null ? null : await stateOf(join(root, source));
  await mkdir(join(root, TIMELINES), { recursive: true });
  /* Never clean up an existing folder if another editor just claimed the name. */
  try { await mkdir(join(root, folder)); }
  catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'EEXIST') throw new TimelineError('that timeline is there already', 409);
    throw error;
  }
  index.names[folder] = named;
  index.order = [...index.order.filter((f) => f !== folder && (f === '' || folders.includes(f))), folder];
  return finishNew(root, folder, text, state, index);
}

/** Publish a validated cross-project copy. Reserve a fresh folder even when another editor
 * created a timeline of the same name while media was being copied. The film is written last,
 * through the same journal as a new blank timeline.
 * @param {string} root @param {string} name @param {string} staged @param {string} text
 */
async function publish(root, name, staged, text) {
  const published = readFilmFile(text);
  if (!text.trim() || !published.doc) throw new TimelineError(`the film to copy cannot be read: ${published.problems.slice(0, 3).join(' ') || 'film.html is empty'}`, 422);
  const index = await readIndex(root);
  const entries = await entriesOf(root, index);
  if (entries.length >= TIMELINES_MAX) throw new TimelineError(`a project has ${TIMELINES_MAX} timelines at most`, 409);
  const state = await stateOf(staged);
  await mkdir(join(root, TIMELINES), { recursive: true });
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? '' : ` (${n})`;
    const named = name.slice(0, 40 - suffix.length) + suffix;
    if (entries.some(t => t.name === named)) continue;
    const folder = TIMELINES + '/' + folderStem(named);
    try { await mkdir(join(root, folder)); }
    catch (e) {
      if (/** @type {NodeJS.ErrnoException} */ (e).code === 'EEXIST') continue;
      throw e;
    }
    index.names[folder] = named;
    index.order = [...entries.map(t => t.folder), folder];
    return finishNew(root, folder, text, state, index);
  }
}

/** What the timeline in `folder` ('' the main one) is called, now `name`. @param {string} root @param {string} folder @param {unknown} name */
async function rename(root, folder, name) {
  const named = timelineName(name);
  const index = await readIndex(root);
  if (folder === '') index.main = named;
  else index.names[await knownFolder(root, folder)] = named;
  await writeIndex(root, index);
}

/**
 * The timeline in `folder` deleted, with what is in it (its film, its own settings and parts); the main one is never
 * deleted. Returns the id Studio knew it by ('' none), for Studio to forget it.
 * @param {string} root @param {string} folder
 */
async function remove(root, folder) {
  const f = await knownFolder(root, folder);
  const id = (await readStore(join(root, f, '.openfilm', 'id')) ?? '').trim();
  /* names that cannot be read: said before anything is deleted */
  const index = await readIndex(root);
  delete index.names[f];
  index.order = index.order.filter((x) => x !== f);
  /* A hidden sibling on the same disk keeps even the timeline's nested parts until the index commits. */
  const dir = join(root, f);
  const aside = tempPath(join(root, TIMELINES, '.deleted'));
  await whenFree(() => move(dir, aside));
  try { await writeIndex(root, index); }
  catch (error) {
    await whenFree(() => move(aside, dir));
    throw error;
  }
  forgetPersonEdits(dir);
  await removeFile(aside, { recursive: true, force: true }).catch(cleanupFailed);
  return id;
}

/** The timelines' tabs in `order` (their folders, '' the main one, which may be moved too). @param {string} root @param {unknown} order */
async function reorder(root, order) {
  const folders = await timelineFolders(root);
  const index = await readIndex(root);
  index.order = [...new Set((Array.isArray(order) ? order : []).filter((f) => typeof f === 'string' && (f === '' || folders.includes(f))))];
  await writeIndex(root, index);
}

/** Cleanup after commit cannot undo an edit. @param {Error} error */
function cleanupFailed(error) { console.warn('Studio could not remove a timeline staging file', error.message); }

/** Keep the originals on disk until the tab names are in place. Restoring them by rename
 * also works when the write failed because the disk ran out of space.
 * @param {string} root @param {TimelineIndex} index
 * @param {{path: string, before: Buffer | null, after: Buffer | null}[]} changes
 */
async function swapFiles(root, index, changes) {
  /** @type {{path: string, backup: string | null, after: Buffer | null}[]} */
  const placed = [];
  /** @type {Set<string>} */
  const cleanup = new Set();
  /** @type {Set<string>} */
  const made = new Set();
  try {
    for (const { path, before, after } of changes) {
      if (before === after || (before && after && before.equals(after))) continue;
      const backup = before ? tempPath(path) : null;
      if (backup && before) {
        const file = await open(backup, 'wx');
        cleanup.add(backup);
        try { await file.writeFile(before); }
        finally { await file.close(); }
      }
      if (after === null) await removeFile(path, { force: true });
      else {
        if (before === null && await mkdir(dirname(path), { recursive: true })) made.add(dirname(path));
        await writeAtomic(path, after);
      }
      placed.push({ path, backup, after });
    }
    await writeIndex(root, index);
  } catch (error) {
    const failures = [];
    for (const { path, backup, after } of placed.reverse()) {
      if (backup) cleanup.delete(backup);
      try {
        /* An external editor may have written newer work. Leave the backup beside it in that case. */
        const current = await optionalBytes(path);
        if (after ? !current?.equals(after) : current !== null) throw new Error(`file changed during timeline recovery: ${path}`);
        if (backup) await replaceFile(backup, path);
        else await removeFile(path, { force: true });
      } catch (failure) { failures.push(failure); }
    }
    for (const dir of made) await rmdir(dir).catch(cleanupFailed);
    if (failures.length) throw new AggregateError([error, ...failures], 'Timeline recovery incomplete. Original files kept beside affected files.');
    throw error;
  } finally {
    for (const backup of cleanup) await removeFile(backup, { force: true }).catch(cleanupFailed);
  }
}

/**
 * The timeline in `folder` made the main one: the two films swap folders (each one's files named again from where it is
 * now), with their settings, markers and names, and their tabs' places, so each tab stays where it was under its name;
 * only which one is the main one changes. What was the main film is in that timeline's folder now. `mainName`: what
 * the main one is called when it was never named (the editor's "Timeline 01"), for it keeps its name in its new folder.
 * @param {string} root @param {string} folder @param {string} [mainName]
 */
async function makeMain(root, folder, mainName = '') {
  const f = await knownFolder(root, folder);
  // Take the same locks as settings PATCH before reading either snapshot. Keep both through commit or recovery.
  const made = [];
  try {
    const files = [];
    for (const dir of [root, join(root, f)]) {
      const file = join(dir, PROJECT_SETTINGS_FILE);
      const parent = dirname(file);
      // A blank timeline need not have a .openfilm directory yet. Never recreate a missing timeline.
      try { await mkdir(parent); made.push(parent); }
      catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EEXIST') throw error; }
      files.push(join(await realpath(parent), basename(file)));
    }
    // Lock in physical path order, including when two callers reach the same project through different links.
    const [first, second] = files.sort();
    if (first === second) throw new TimelineError('The two timelines share a settings folder.', 409);
    await holding(first, () => holding(second, () => swapMain(root, f, mainName)));
  } catch (error) {
    for (const dir of made) await rmdir(dir).catch(cleanupFailed);
    throw error;
  }
}

/** @param {string} root @param {string} f @param {string} mainName */
async function swapMain(root, f, mainName) {
  /* where each tab is now: each film keeps its place (and its name) as it moves to the other's folder */
  const index = await readIndex(root);
  const places = (await entriesOf(root, index)).map((t) => t.folder);
  /* each film's name as its tab says it (one never named: its folder's, the main one's as the editor calls it) */
  const was = { main: index.main ?? (mainName ? timelineName(mainName) : undefined), other: index.names[f] ?? f.slice(TIMELINES.length + 1) };
  const [mainBuf, otherBuf] = await Promise.all([readFile(join(root, FILM_FILE)), readFile(join(root, f, FILM_FILE))]);
  const mainRead = readFilmUtf8(mainBuf), otherRead = readFilmUtf8(otherBuf);
  /* both films and every reference rewrite must still read (strict UTF-8) before anything on disk is touched */
  for (const [label, checked] of /** @type {Array<[string, ReturnType<typeof readFilmUtf8>]>} */ ([['main', mainRead], [f, otherRead]])) {
    if (!checked.doc) throw new TimelineError(`cannot swap with ${label} whose film.html cannot be read: ${checked.problems.slice(0, 3).join(' ')}`, 422);
  }
  const main = mainRead.text, other = otherRead.text;
  let mainFinal = movedFilmText(other, f, '');
  let otherFinal = movedFilmText(main, '', f);
  const extraWrites = [];
  for (const folder of places) {
    const path = join(root, filmOf(folder));
    const before = folder === '' || folder === f ? null : await optionalBytes(path);
    const base = folder === '' ? mainFinal : folder === f ? otherFinal : before?.toString('utf8');
    if (base === undefined) continue;
    const swapped = swappedFilms(base, folder, FILM_FILE, filmOf(f));
    if (readFilmFile(base).doc && !readFilmFile(swapped).doc) throw new TimelineError(`making the main one would break ${filmOf(folder)}`, 422);
    if (folder === '') mainFinal = swapped;
    else if (folder === f) otherFinal = swapped;
    else if (swapped !== base) extraWrites.push({ path, before, after: Buffer.from(swapped) });
  }
  /* Read all settings, markers and subtitles before replacing either film. */
  const [mainState, otherState] = await Promise.all([stateOf(root), stateOf(join(root, f))]);
  index.main = was.other;
  if (was.main !== undefined) index.names[f] = was.main; else delete index.names[f];
  /* the tabs where they were, each film's under its name: the main one's folder takes the place of the timeline made
     the main one, and that one's the main one's (River, 2026-12-02: making one the main one renames nothing) */
  const atMain = places.indexOf('');
  const atOther = places.indexOf(f);
  if (atMain >= 0 && atOther >= 0) { places[atMain] = f; places[atOther] = ''; }
  index.order = places;
  const films = [
    { path: join(root, FILM_FILE), before: mainBuf, after: Buffer.from(mainFinal) },
    { path: join(root, f, FILM_FILE), before: otherBuf, after: Buffer.from(otherFinal) },
    ...extraWrites,
  ];
  await swapFiles(root, index, [
    ...OWN_STATE.map((file, i) => ({ path: join(root, file), before: mainState[i], after: otherState[i] })),
    ...OWN_STATE.map((file, i) => ({ path: join(root, f, file), before: otherState[i], after: mainState[i] })),
    ...films,
  ]);
  /* A failed swap still owns its edits. Only invalidate a film once its replacement has committed. */
  for (const film of films) forgetFilm(dirname(film.path));
}

/** Whether `path` (a folder of a project) is one of its timelines. @param {string} path */
export const isTimeline = async (path) => timelineOuter(path) !== resolve(path) && (await stat(join(path, FILM_FILE)).catch(() => null))?.isFile() === true;
