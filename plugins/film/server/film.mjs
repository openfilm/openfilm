// @ts-check
/**
 * A project's film.html as Studio changes it: read with its revision, edited by clip id, written atomically over what
 * it was (what an edit leaves alone keeps its text).
 *
 * The agent and the person edit the same file. Studio never addresses a clip by its place (a track index and a clip
 * index move whenever the agent rewrites the file); every operation names the clip by its id. An edit carries the
 * revision it was made against, the film the person saw; when the file changed since, the operations are replayed on
 * the newer file, and when anything one names is not as the person saw it (a clip gone or changed, an id the agent gave
 * another clip, a track named by its place holding other clips) the whole edit fails instead of landing on another clip.
 *
 * The agent writes with its own tools, often the whole file from a copy it read earlier: a write that is not Studio's
 * is merged with the person's edits made since (person-edits.mjs) before Studio reads it for anything
 * (settleProjectFilm), so the person's edits stay.
 */
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { folderIn, writeAtomic } from 'openfilm/kernel/server/atomic';
import { recordProblem } from 'openfilm/problems';
import { FILM_FILE, NOT_UTF8, filmHtml, readFilm, readFilmFile, readFilmUtf8 } from '../lib/film-doc.mjs';
import { EditError, applyOps } from './ops.mjs';
import { filmMerged, filmReplaced, filmToMerge, filmWritten, keepAside, mergeFilmWrite, replaceIfStill, studioWrote } from './person-edits.mjs';
import { pagesOf } from './transition-pages.mjs';

export { EditError };

/** @typedef {import('./ops.mjs').FilmValue} FilmValue @typedef {import('./ops.mjs').Op} Op */

/** What a folder starts as: one 1920×1080 stage and no clips. */
export const EMPTY_FILM = Object.freeze({ stage: Object.freeze({ w: 1920, h: 1080 }), tracks: Object.freeze([]) });

/** The revision of a film.html text (or its bytes, for non-UTF-8 files): what an edit is made against. */
export const revOf = (/** @type {string | Buffer} */ text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** Recently read versions that the editor may still be displaying while a new preview loads. */
const recentFilms = new Map();
function remember(/** @type {string} */ root, /** @type {string} */ rev, /** @type {string} */ text) {
  if (text.length > 1024 * 1024) return;
  const key = `${root}\0${rev}`;
  recentFilms.delete(key);
  recentFilms.set(key, text);
  if (recentFilms.size > 32) recentFilms.delete(recentFilms.keys().next().value);
}

/** @returns {string | undefined} */
export const recentFilm = (/** @type {string} */ root, /** @type {string} */ rev) => recentFilms.get(`${root}\0${rev}`);

/** Last version of each film.html that read whole, kept in its folder's .openfilm/cache (never in the project's work). */
const CACHE_MAX = 200;
const lastGoodSeen = new Map();
const lastGoodMeta = new Map();
const lastGoodJobs = new Map();
const lastGoodQueued = new Map();
const brokenReported = new Map();
/** @param {Map<unknown, unknown>} map */
const capMap = (map) => { while (map.size > CACHE_MAX) map.delete(map.keys().next().value); };
/** @param {string} root */
const lastGoodFile = (root) => join(root, '.openfilm', 'cache', 'film-last-good.json');

/** Metadata { rev, savedAt } of the last saved good version of film.html, or null when none (or a self-inconsistent one) is on disk. @param {string} root */
export async function lastGoodInfo(root) {
  if (lastGoodMeta.has(root)) return lastGoodMeta.get(root);
  try {
    const raw = JSON.parse(await readFile(lastGoodFile(root), 'utf8'));
    const ok = raw && typeof raw.rev === 'string' && typeof raw.text === 'string' && raw.rev === revOf(raw.text);
    const info = ok ? { rev: raw.rev, savedAt: Number(raw.savedAt) || 0 } : null;
    lastGoodMeta.set(root, info);
    return info;
  } catch {
    lastGoodMeta.set(root, null);
    return null;
  }
}

/** Put back the last saved version of film.html over an unreadable file's current bytes, atomically, syncing person-edits and telling agents. @param {string} root */
export function restoreLastGoodFilm(root) {
  return serial(root, async () => {
    let raw;
    try { raw = JSON.parse(await readFile(lastGoodFile(root), 'utf8')); }
    catch { return null; }
    if (!raw || typeof raw.text !== 'string' || raw.rev !== revOf(raw.text)) return null;
    const saved = readFilmFile(raw.text);
    if (!raw.text.trim() || !saved.doc || !saved.value) throw new EditError('the saved last version of film.html cannot be read', 'invalid');
    const current = await readProjectFilm(root);
    if (current.doc) throw new EditError('film.html can be read now: restore is only for an unreadable file', 'conflict');
    const nowBytes = await readFile(join(root, FILM_FILE)).catch((e) => /** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT' ? Buffer.alloc(0) : Promise.reject(e));
    if (!(await replaceIfStill(join(root, FILM_FILE), nowBytes, raw.text))) {
      throw new EditError(`${FILM_FILE} changed while restoring: try again`, 'conflict');
    }
    const rev = raw.rev;
    remember(root, rev, raw.text);
    lastGoodSeen.set(root, rev);
    filmReplaced(root);
    filmWritten(root, null, saved.value, rev, { by: 'studio' });
    studioWrote(root, 'restore-last-good', 'Restored the last readable film.html because the file could not be read; read it again before editing');
    return readProjectFilm(root);
  });
}

/**
 * The film as it is on disk: its text, revision, the raw value (clips named, see readFilm) and the checked edit, or the
 * problems that keep it from being one. A folder without film.html reads as an empty film. One in other letters than
 * UTF-8 (`utf8` false) whose tags read all the same is shown as it can be, and never written over or kept as the last
 * good one: the names in it are not what they say.
 * @param {string} root
 */
export async function readProjectFilm(root) {
  let bytes;
  try { bytes = await readFile(join(root, FILM_FILE)); }
  catch (e) {
    if (/** @type {NodeJS.ErrnoException} */ (e).code !== 'ENOENT') throw e;
    bytes = Buffer.alloc(0);
  }
  const rev = revOf(bytes);
  const { text, value, doc, problems, utf8 } = readFilmUtf8(bytes);
  if (!utf8) {
    const shown = readFilmFile(text);
    if (shown.doc) return { text, rev, value: shown.value, doc: shown.doc, problems: shown.problems, utf8 };
  }
  if (doc) {
    remember(root, rev, text);
    if (lastGoodSeen.get(root) !== rev && lastGoodQueued.get(root) !== rev) {
      lastGoodQueued.set(root, rev);
      lastGoodMeta.delete(root);
      const run = (lastGoodJobs.get(root) ?? Promise.resolve()).then(async () => {
        if (lastGoodSeen.get(root) === rev) return;
        /* the folder may have been renamed or taken away since: never made anew where it was */
        await folderIn(root, join(root, '.openfilm', 'cache'));
        const meta = { rev, savedAt: Date.now(), text };
        await writeAtomic(lastGoodFile(root), JSON.stringify(meta));
        lastGoodSeen.set(root, rev);
        lastGoodMeta.set(root, { rev, savedAt: meta.savedAt });
      }).catch(() => {});
      lastGoodJobs.set(root, run);
      void run.finally(() => {
        if (lastGoodJobs.get(root) === run) { lastGoodJobs.delete(root); lastGoodQueued.delete(root); }
      });
    }
  } else if (text.trim() && !brokenReported.has(`${root}\0${rev}`)) {
    /* console goes to studio.log (piped by client.mjs / desktop), recordProblem goes to problems.jsonl; each once per broken rev */
    brokenReported.set(`${root}\0${rev}`, true);
    capMap(brokenReported);
    const said = problems.slice(0, 3).map((p) => p.slice(0, 300)).join(' | ');
    console.warn(`film unreadable: ${root} (${bytes.length} bytes, rev ${rev}): ${said}`);
    recordProblem({ area: 'studio', step: FILM_FILE, what: `film.html cannot be read: ${said}`, project: root });
  }
  return { text, rev, value, doc, problems, utf8 };
}

/**
 * How a page clip is drawn, by its id, as film.html has it now: its overrides (SPEC §1, null when none) and the size
 * its page is laid out at (its `size`, null when it has none). What its thumbnails are drawn with; null when no clip
 * has that id.
 * @param {string} root @param {string} id
 * @returns {Promise<{ overrides: object[] | null, size: { w: number, h: number } | null } | null>}
 */
export async function pageClipLook(root, id) {
  const { value } = await readProjectFilm(root);
  for (const track of value?.tracks ?? []) {
    for (const clip of track.clips ?? []) {
      if (clip.id === id) return { overrides: clip.overrides?.length ? clip.overrides : null, size: clip.size?.w && clip.size?.h ? clip.size : null };
    }
  }
  return null;
}

/** @type {Map<string, { mtime: number, stage: { w: number, h: number } | null }>} each project's stage, by film.html's time */
const stages = new Map();
/**
 * The film's stage (its picture's size), as film.html has it now: what a page with no size of its own is laid out at,
 * in the preview and the export. Read again only when film.html changed (a thumbnail asks it, many at a time).
 * @param {string} root @returns {Promise<{ w: number, h: number } | null>}
 */
export async function filmStageOf(root) {
  const at = await stat(join(root, FILM_FILE)).catch(() => null);
  if (!at) return null;
  const had = stages.get(root);
  if (had?.mtime === at.mtimeMs) return had.stage;
  const stage = (await readProjectFilm(root).catch(() => null))?.value?.stage ?? null;
  const sized = stage && stage.w > 0 && stage.h > 0 ? { w: stage.w, h: stage.h } : null;
  stages.set(root, { mtime: at.mtimeMs, stage: sized });
  if (stages.size > 50) stages.delete(stages.keys().next().value ?? '');
  return sized;
}

/** @type {Map<string, Promise<unknown>>} each project's reads and writes of film.html, one at a time */
const queues = new Map();
/** @template T @param {string} root @param {() => Promise<T>} job @returns {Promise<T>} */
function serial(root, job) {
  const next = (queues.get(root) ?? Promise.resolve()).then(job);
  const settled = next.catch(() => {});
  queues.set(root, settled);
  void settled.then(() => { if (queues.get(root) === settled) queues.delete(root); });
  return next;
}

/** How long an outside write of film.html must stay the same bytes to be taken as finished. */
const STABLE_MS = 150;
/** A text cut off inside a tag: a write still on its way. */
const insideTag = (/** @type {string} */ text) => text.lastIndexOf('<') > text.lastIndexOf('>');

/**
 * The film as the folder has it, once a write of someone else's (the agent's) is merged with the person's edits made
 * since (person-edits.mjs): what Studio reads the film as. A file that does not read, or is cut off inside a tag (the
 * agent is writing it), is left alone and merged once it is whole. `stable` (the folder watcher's): a write to merge is
 * first left to settle, the same bytes read twice STABLE_MS apart, since a file cut off between two clips still reads
 * as a film; reads and edits never wait. Before the merge is written, the agent's text and the merge are kept aside in
 * the project's history, so a merge can always be undone by hand; it is written only over the text it was made from.
 * @param {string} root @param {{ stable?: boolean }} [o] @returns {ReturnType<typeof readProjectFilm>}
 */
export function settleProjectFilm(root, { stable = false } = {}) {
  return serial(root, () => settle(root, stable));
}

/** @returns {ReturnType<typeof readProjectFilm>} */
async function settle(/** @type {string} */ root, stable = false, tries = 0) {
  const current = await readProjectFilm(root);
  if (!current.value || !current.utf8 || insideTag(current.text)) return current;
  if (stable && tries < 20 && filmToMerge(root, current.rev)) {
    await new Promise((done) => setTimeout(done, STABLE_MS));
    const again = await readFile(join(root, FILM_FILE), 'utf8').catch(() => null);
    if (again !== current.text) return settle(root, stable, tries + 1);
  }
  const merge = await mergeFilmWrite(root, { rev: current.rev, value: current.value });
  if (!merge || !readFilm(merge.value).doc) return current;
  const text = filmHtml(merge.value, current.text);
  await keepAside(root, { 'agent.html': current.text, 'merged.html': text }, `Kept the person's edits over a write of film.html: ${merge.kept.map((k) => k.words).join('; ')}`);
  /* written again meanwhile: that write is the one to merge */
  if (!(await replaceIfStill(join(root, FILM_FILE), current.text, text, { follows: true }))) return settle(root, stable, tries + 1);
  const rev = revOf(text);
  remember(root, rev, text);
  filmMerged(root, merge.value, rev, merge.kept);
  const { doc, problems } = readFilm(merge.value);
  /* the merged value is what the file reads as (it is written from it): not read again, which takes long in a long film */
  return { text, rev, value: /** @type {typeof current.value} */ (/** @type {unknown} */ (merge.value)), doc, problems, utf8: true };
}

/**
 * Change the film on disk as Studio does for the person, once any write of someone else's is merged: `change` gets
 * its value to change (a copy) and returns whether it changed it. Written only over the text it was read as (else it
 * is done again on the newer file), and recorded as the person's edit (person-edits.mjs) with the edit's `ops` when
 * there are some; an `undo` is done with the edits it puts back; one Studio makes by itself (`by: 'studio'`) is
 * Studio's, not the person's. Null when nothing changed.
 * @template {{ value: FilmValue }} R
 * @param {string} root @param {(value: FilmValue, current: Awaited<ReturnType<typeof readProjectFilm>>) => R | null} change
 * @param {{ ops?: Op[], undo?: boolean, by?: 'studio', replaceBroken?: boolean }} [edit] `replaceBroken`: an internal caller (cover Cancel) deliberately replaces a broken film
 * @returns {Promise<(R & { text: string, rev: string, current: Awaited<ReturnType<typeof readProjectFilm>> }) | null>}
 */
export function changeProjectFilm(root, change, edit = {}) {
  return serial(root, async () => {
    for (let tries = 0; ; tries++) {
      const current = await settle(root);
      const made = change(/** @type {FilmValue} */ (structuredClone(current.value ?? EMPTY_FILM)), current);
      if (!made) return null;
      /* a non-empty film.html that does not read is never written over by Studio (unless an internal replaceBroken caller, e.g. cover Cancel) */
      if (!edit.replaceBroken && !current.value && current.text.trim()) throw new EditError(current.problems.join('\n'), 'invalid');
      if (current.value && !current.utf8) throw new EditError(NOT_UTF8, 'invalid');
      const text = filmHtml(made.value, current.text);
      if (await replaceIfStill(join(root, FILM_FILE), current.text, text)) {
        const rev = revOf(text);
        remember(root, rev, text);
        filmWritten(root, current.value, made.value, rev, edit);
        return { ...made, text, rev, current };
      }
      if (tries >= 10) throw new EditError(`${FILM_FILE} keeps changing: try again`, 'conflict');
    }
  });
}

/** A value as JSON with each object's keys in order: the same clip, whatever order the file gave its fields in. */
const stable = (/** @type {unknown} */ v) => JSON.stringify(v, (_key, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

/** A clip as an edit naming it sees it: its fields and its own keyframes (`<id>--…`, lib/clip-motion.mjs); null: none. */
function clipAsSeen(/** @type {FilmValue} */ value, /** @type {string} */ id) {
  const clip = value.tracks.flatMap((track) => track.clips).find((c) => c.id === id);
  return clip ? stable({ clip, keyframes: Object.entries(value.keyframes ?? {}).filter(([name]) => name.startsWith(`${id}--`)) }) : null;
}

/** A track as an edit naming it by its place sees it: the clips on it in order, or its caption file; null: none. */
function trackAsSeen(/** @type {FilmValue} */ value, /** @type {unknown} */ at) {
  const track = Number.isInteger(at) ? value.tracks[/** @type {number} */ (at)] : undefined;
  return track ? stable({ clips: track.clips.map((c) => c.id), captions: track.captions?.src ?? null }) : null;
}

/**
 * Why an edit made on the film `seen` cannot be done on `now`, the film on disk, or null when it can: what it names is
 * not as the person saw it there, and done it would land on something else. A clip named by its id is the same in both,
 * its fields and keyframes (one gone is the edit's own conflict, ops.mjs); a track named by its place holds the same
 * clips there, and a new track's place has the same tracks either side; the stage and the keyframes named are the same.
 * An id the edit gives a clip it makes is its own to name after.
 * @param {FilmValue} seen @param {FilmValue} now @param {Op[]} ops
 */
function changedSinceSeen(seen, now, ops) {
  /** @type {Set<unknown>} */
  const made = new Set();
  /** @type {string | null} */
  let why = null;
  const clip = (/** @type {unknown} */ id) => {
    if (why || typeof id !== 'string' || made.has(id)) return;
    const is = clipAsSeen(now, id);
    if (is && is !== clipAsSeen(seen, id)) why = `clip "${id}" changed in ${FILM_FILE} after the edit's film was shown`;
  };
  const track = (/** @type {unknown} */ at) => {
    if (!why && Number.isInteger(at) && trackAsSeen(seen, at) !== trackAsSeen(now, at)) why = `track ${at} changed in ${FILM_FILE} after the edit's film was shown`;
  };
  const place = (/** @type {unknown} */ at) => { if (Number.isInteger(at)) { track(/** @type {number} */ (at) - 1); track(at); } };
  const same = (/** @type {string} */ what, /** @type {unknown} */ a, /** @type {unknown} */ b) => {
    if (!why && stable(a ?? null) !== stable(b ?? null)) why = `${what} changed in ${FILM_FILE} after the edit's film was shown`;
  };
  const trackOf = (/** @type {unknown} */ id) => {
    if (typeof id !== 'string' || made.has(id)) return;
    const at = (/** @type {FilmValue} */ value) => value.tracks.findIndex((t) => t.clips.some((c) => c.id === id));
    same(`the track of clip "${id}"`, trackAsSeen(seen, at(seen)), trackAsSeen(now, at(now)));
  };
  for (const op of Array.isArray(ops) ? ops : []) {
    switch (op?.op) {
      case 'set': case 'remove': case 'fields': clip(op.clip); break;
      case 'split': clip(op.clip); made.add('left' in op ? op.rightId : op.restId); break;
      case 'move': clip(op.clip); track(op.track); place(op.newTrack); break;
      case 'insert':
        clip(op.from);
        clip(op.after);
        if (typeof op.track === 'number') track(op.track);
        else if (op.track) place(op.track.insert);
        place(op.newTrack);
        made.add(op.clip?.id);
        break;
      case 'props':
        for (const e of Array.isArray(op.edits) ? op.edits : []) {
          clip(e?.clip);
          const to = /** @type {{ insert?: unknown, from?: unknown, to?: unknown } | null} */ (e?.value && typeof e.value === 'object' ? e.value : null);
          if (e?.prop === 'track') { if (typeof e.value === 'number') track(e.value); else place(to?.insert); }
          if (e?.prop === 'trackOrder') { track(to?.from); track(to?.to); }
        }
        break;
      case 'track': track(op.track); break;
      case 'reorder':
        if (op.clip) trackOf(op.clip); else track(op.from);
        if (op.below || op.above) { trackOf(op.below); trackOf(op.above); } else track(op.to);
        break;
      case 'captions': place(op.at); break;
      case 'keyframes': for (const name of Object.keys(op.set ?? {})) same(`keyframes "${name}"`, seen.keyframes?.[name], now.keyframes?.[name]); break;
      case 'color-layer': same('the color layer', seen.colorLayers?.find(l => l.id === op.id), now.colorLayers?.find(l => l.id === op.id)); break;
      case 'stage': same('the stage', seen.stage, now.stage); break;
      default: break;
    }
  }
  return why;
}

/**
 * Apply an edit to the film on disk. `base` is the revision the edit was made against, the film the person saw; a
 * newer file gets the same operations by clip id, when what they name is there as it was in that film. Returns the new
 * text, revision, the value written and the checked edit, and `view`: the film as the person sees it now, the one they
 * saw with this edit done (the revision written, unless the file had changed: then one kept for the next edit's base
 * and the export of what is shown). Throws EditError: `conflict` when an operation names a clip that is gone, or
 * anything changed since that film was shown, or that film is not known any more; `invalid` when the result is not a
 * film. `undo`: the edit puts back an earlier one of the person's. `by: 'studio'`: Studio makes it by itself, not for
 * the person (person-edits.mjs filmWritten). `asRead`: only on the film `base` is, anything newer a `conflict`: for one
 * who works out its operations from the whole film, and does so again on the newer.
 * @param {string} root @param {string | null} base @param {Op[]} ops @param {{ undo?: boolean, by?: 'studio', asRead?: boolean }} [o]
 */
export async function editProjectFilm(root, base, ops, { undo = false, by, asRead = false } = {}) {
  /** @type {{ text: string, value: FilmValue } | null} the film the edit was made on, when the file is another now */
  let shown = null;
  await pagesOf(root, ops);
  const done = await changeProjectFilm(root, (start, current) => {
    /* a film.html that does not read is the agent's to fix: Studio never writes over it */
    if (!current.value && (current.text.trim() || (base != null && base !== current.rev))) {
      throw new EditError(current.problems.join('\n'), 'invalid');
    }
    shown = null;
    if (base != null && base !== current.rev) {
      if (asRead) throw new EditError(`${FILM_FILE} changed after the edit's film was read`, 'conflict');
      if (Array.isArray(ops) && ops.some((op) => op.op === 'track-layout')) {
        throw new EditError('the film changed while editing its tracks: try again', 'conflict');
      }
      const text = recentFilm(root, base);
      const seen = text ? readFilmFile(text) : null;
      if (!text || !seen?.doc || !seen.value) throw new EditError(`${FILM_FILE} changed after the edit's film was shown, and that film is not known any more`, 'conflict');
      const why = changedSinceSeen(/** @type {FilmValue} */ (seen.value), /** @type {FilmValue} */ (current.value ?? EMPTY_FILM), ops);
      if (why) throw new EditError(why, 'conflict');
      shown = { text, value: /** @type {FilmValue} */ (seen.value) };
    }
    const value = applyOps(start, ops);
    const { doc, problems } = readFilm(value);
    if (!doc) throw new EditError(problems.join('\n'), 'invalid');
    return { value, doc };
  }, { ops, undo, ...(by ? { by } : {}) });
  if (!done) throw new EditError('nothing to edit', 'invalid');
  const rebased = base != null && base !== done.current.rev;
  return { text: done.text, rev: done.rev, view: rebased ? viewOf(root, shown, ops) ?? done.rev : done.rev, value: done.value, doc: done.doc, rebased };
}

/**
 * The film a person saw (`shown`) with their edit done, kept by its revision as one read is (recentFilm): what their
 * editor shows until it takes the file's, and makes its next edit on. Null when it cannot be made.
 * @param {string} root @param {{ text: string, value: FilmValue } | null} shown @param {Op[]} ops
 */
function viewOf(root, shown, ops) {
  if (!shown) return null;
  try {
    const text = filmHtml(applyOps(/** @type {FilmValue} */ (structuredClone(shown.value)), ops), shown.text);
    const rev = revOf(text);
    remember(root, rev, text);
    return rev;
  } catch { return null; }
}

