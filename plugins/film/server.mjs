// @ts-check
/**
 * The film library's server code (studio/server/plugin-servers.mjs, plugin-hooks.mjs), answered under
 * `/api/plugins/film/` while a plugin that needs the film is on, and what it tells the kernel's version history of the
 * film (history.mjs here):
 *
 *   projects/<p>/film            POST → { rev }: the film started as it is, empty (the edit's "Start a film"),
 *                                film.html written in a project with no film yet, nothing done to one that has one
 *   projects/<p>/edit            POST { base, ops, undo? } → { text, rev, view, value, doc, rebased }: the film changed
 *                                by ops (film.mjs), from the revision the person saw (409 with the film as it is now
 *                                when what the ops name changed since, 422 when the edit cannot be); `view`: the film
 *                                they saw with the edit done
 *   projects/<p>/markers         its markers (markers.mjs): GET → { markers }, PUT { markers, base? } → { markers }, the
 *                                whole list as kept (with `base`, the list `markers` was made from, only what changed
 *                                is done to it); the pages showing the project are told it (`{ type: 'markers' }`)
 *   projects/<p>/settings        the editor's settings of the film (frame rate, tracks' names and heights, motion
 *                                blur): GET → { settings }, PATCH → { settings } (null takes one away)
 *   projects/<p>/films           a compound clip's film: POST { name, film } → { folder }, written in a folder of its
 *                                own under parts/ as it is made; GET ?folder= → { film }, read as it is taken apart
 *   projects/<p>/films/open      POST { folder } → { project }: one opened to edit, a project of its own served from
 *                                this one's folder
 *   projects/<p>/timelines       the project's timelines (server/timelines.mjs), asked of it or of any of them: GET →
 *                                { timelines }; POST { name, from? } → { timelines, made }; PATCH { folder, name } or
 *                                { order }; POST timelines/copy { sourceId, folder, name } copies from another project;
 *                                DELETE ?folder= (to the recycle bin); POST timelines/main { folder }: made
 *                                the main one. Each with the id of the project it is opened as
 *   projects/<p>/captions, subtitles[/…]   the film's lines and their look (captions.mjs): GET captions, PUT
 *                                captions/line, GET or PUT subtitles (their look), POST subtitles/transcribe and
 *                                subtitles/translate
 *   projects/<p>/caption-tracks/…  a caption track's WebVTT file (caption-tracks.mjs): file (GET, PUT), new,
 *                                from-subtitles, speech, sync, translate
 *   projects/<p>/transition-pages  POST { name, html } → { path }: the page under a dip to white, kept once
 *   projects/<p>/preview-cache   GET or POST: renders of the stretches the preview played late, asked for when not made
 *                                yet (preview-cache.mjs); `action` retry, clear, cancel or pause
 *   projects/<p>/exports[/…]     its exports (exports.mjs): GET (`view` queue, timelines, captions, project, settings, else all),
 *                                POST one or `{ jobs }`; DELETE exports/<id>; POST exports/<id>/reveal or open. Each
 *                                change of one is told its pages as `{ type: 'export', job }` (the film library's event)
 *   festival/screening-projects  GET the listed films available for a private screening
 *   festival/screening-export/<p> POST a temporary movie, GET progress while it renders
 *   projects/<p>/community[/…]   the film as it would be shared with the Community (GET), its render for that (POST
 *                                render: a video into the project's folder) and sharing it (POST share → { job })
 *   films/new                    GET ?since=<ms> → { films }: those of every project changed since, newest first
 *                                index=1 → { changes } with only IDs and times; repeated id selects a batch (new-films.mjs)
 *   community/bound              GET ?owner=&name= → { project }: the project here a film of the Community is, or null
 *   community/edit               POST: a listed film changed in its words alone, no project (startFilmEdit) → { job }
 *   projects/<p>/cover/frame     POST { ms }: the project's cover made of the film at that moment
 *   projects/<p>/mix-loudness    POST { sounds, duration }: how loud the film's sound is as mixed
 *   projects/<p>/bring           POST { from, clip }: a clip of another project brought in with the files it needs
 *   projects/<p>/covers[/…]      the film's covers, each a film of one frame under covers/: GET → { covers, main,
 *                                looks, made }; POST to make one (from a moment of the film, a picture, a color, a look
 *                                or another cover); `open` (to edit, as a compound clip's film), `frame`, `look`,
 *                                `picture` (given another), `main` (made the film's own), `restore` and `discard` (a
 *                                design cancelled), `draw` (drawn as pictures, into a folder or the exports folder)
 *
 * Beside them, the hooks Studio reads of it (plugin-hooks.mjs): `opened`, `played`, `created`, `notes`, `poster` (its
 * card's picture when the project has no cover of its own), `derive` (what Studio works out of a page or a compound
 * clip's film as media), `close`, `repoint` and `written` (a file moved, files written for the person), `pages`
 * (what it serves of the projects on their origin), and `history` and `watch` (history.mjs, watch.mjs).
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { access, mkdir, readFile, readdir, rename, rmdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, posix, resolve } from 'node:path';
import {
  COVERS, EditError, FILM_FILE, FRAME_RATES, changeProjectFilm, compoundOuter, configurePersonEdits, editProjectFilm, filesWritten, isPage, kindOf, lastGoodInfo, noteFor, noteSaid,
  patchProjectSettings, readFilmFile, readPartFilm, readProjectFilm, readProjectSettings, restoreLastGoodFilm, settleProjectFilm, studioWrote, writePartFilm,
} from './lib/film-core.mjs';
import {
  CoverFilmError, ExportError, FILM_PAGE, beginTemplateFilm, clearMainCover, FILM_PAGES, PageFactsError, PageFrameError, SavedError, bringClip, cancelPreviews, clipFiles, fitTaken, saveClip, saveGroup, captionRoutes, closePageFrames, nestedFilmSrc,
  compoundSound, createExports, currentRender, draftApps, exportCapabilities, exportedVideos, filmFirstFrame, filmPoster, filmShareable, filmStageOf, mixLoudness, mixedWaveform, pageClipLook, pageFacts,
  pageFrame, probe, projectSizes, putRender, renderClash, renderLength, sameAsListed, sharedFilmOf, startFilmEdit, startFilmShare, captionTrackRoutes, clearPreviews, coverFolder, coverFrame, coverLook, coverLooks, coverPeek, coverPicture,
  discardCover, healCover, drawCover, drawCovers, ensurePreviews, knownLate, listCovers, mainCover, mainCoverPicture, madeCoverPictures, makeCover, pausePreviews, previewProgress, restoreCover,
  retryPreviews, setMainCover, sharpenCovers, transitionPageRoutes, warmCovers, warmFilmPoster, writeSubtitleStyle,
} from './lib/film-server.mjs';
import {
  COVER_FRAME_W, CoverError, HttpError, exportsRoot, forgetProject, keepAside, listProjects, openProject, projectById, readCover, reveal, servable, setCover, trashFile,
} from 'openfilm/plugin-server';
import { cutoutRequest, stopTracking } from './server/cutout.mjs';
import { filmChanges, newFilms } from './server/new-films.mjs';
import { recentExports, rememberExport } from './server/export-history.mjs';
import { reviewPreview } from './server/review-preview.mjs';
import { folderServer } from 'openfilm/kernel/folder-server';
import { noteExported } from './server/exported.mjs';
import { exportVolumeSpace } from './server/export-volume.mjs';
import { screeningRoutes } from './server/screening.mjs';
import { folderMoved as personEditsMoved, forgetWithin as forgetPersonEdits } from './server/person-edits.mjs';
import { readMarkers, writeMarkers } from './markers.mjs';
import { colorLedgerGet, colorLedgerPost, scheduleColorLedgerReconcile, setColorLedgerEmitter } from './server/color-ledger-actions.mjs';
import { copyTimeline } from './server/timeline-copy.mjs';
import { TIMELINES, TimelineError, createTimeline, deleteTimeline, listTimelines, makeMainTimeline, orderTimelines, renameTimeline, timelineEntries, timelineOuter } from './server/timelines.mjs';
import { designedCoverFrame, retryFilmFrames } from './server/pageframes.mjs';
import { randomUUID } from 'node:crypto';
import { checkFilm, remixCheckState, repairFilmSource } from './server/remix-check.mjs';

export { prepareRemix } from './server/remix-project.mjs';
export { verifyRemix } from './server/remix-check.mjs';
export { history } from './history.mjs';
export { watch } from './watch.mjs';

/* the person's edits of the film, kept over an agent's write, are kept aside in the project's version history too, so
   they can be told back (person-edits.mjs) */
configurePersonEdits({ keep: keepAside });

/**
 * Each use of a media file the film plays (plugin-hooks.mjs `played`): each clip's file, as a path in the project, and
 * the stretch of it the clip plays (its `#t=`), seconds, when it is not all.
 * @param {string} root @returns {Promise<{ path: string, time: [number, number] | null }[]>}
 */
export async function played(root) {
  const film = await readProjectFilm(root).catch(() => null);
  const out = [];
  for (const track of /** @type {{ clips: { src: unknown, time?: number[] }[] }[]} */ (film?.doc?.tracks ?? [])) {
    for (const clip of track.clips) {
      let path = String(clip.src).split(/[?#]/)[0].replace(/^(?:\.\/)+/, '');
      try { path = decodeURIComponent(path); } catch { /* as written */ }
      if (!path) continue;
      const time = clip.time?.length === 2 && clip.time.every(Number.isFinite) ? /** @type {[number, number]} */ ([clip.time[0], clip.time[1]]) : null;
      out.push({ path, time });
    }
  }
  return out;
}

/**
 * A project made new (plugin-hooks.mjs `created`): it starts in the subtitle look this person used last (the page
 * remembers it), written before its first version, so the project, its exports and Studio agree. An opened project
 * keeps its own, or the default (#286). One begun from a template of the library (`begun`) starts with its film made of
 * it, the person's pictures in its places (template-film.mjs), and answers what an agent is told of it (`made`).
 * @param {string} root @param {{ subtitleStyle?: unknown, begun?: import('./server/template-film.mjs').Begun }} asked
 */
export async function created(root, asked) {
  /* a project renamed or deleted since may have had this folder: its edits by hand are not this one's */
  forgetPersonEdits(root);
  if (asked?.subtitleStyle && typeof asked.subtitleStyle === 'object') {
    await writeSubtitleStyle(root, asked.subtitleStyle).catch(() => { /* the film still opens, in the default look */ });
  }
  if (!Array.isArray(asked?.begun?.clips)) return undefined;
  const made = await beginTemplateFilm(root, asked.begun, { facts: (path) => probe(root, path) });
  return made ? { made } : undefined;
}

/**
 * What Saved keeps of the film (plugin-hooks.mjs `saving`): a clip, or clips together as they are laid out, with every
 * file they need and the @keyframes they play (saved-clips.mjs).
 */
export const saving = { clip: saveClip, group: saveGroup };

/** The files a page of the project needs, read as the film would read it (plugin-hooks.mjs `needs`). @param {string} root @param {string} path */
export const needs = (root, path) => clipFiles(root, { src: path });

/** Saved taken into a film: the @keyframes it plays get names free there (plugin-hooks.mjs `taken`). */
export const taken = fitTaken;

/** How a thing of the library taken into the project is used in the film (plugin-hooks.mjs `using`). */
export { using } from './server/using.mjs';

/** What the person did to the film by hand since an agent last wrote, told to that agent at its next message (person-edits.mjs). */
export const notes = { for: noteFor, said: noteSaid };

/** A page drawn for a frame or its facts refused: one not there is 404, one that cannot be drawn 422. @param {unknown} e @returns {never} */
const drawRefused = (e) => {
  throw new HttpError(e instanceof PageFrameError ? 404 : 422, String(/** @type {Error} */ (e)?.message ?? e));
};
/**
 * A page's facts refused: as a frame of it is, and with the project's files it asked for that are not there
 * (`missing`), which the editor names on the page's clips. @param {unknown} e @returns {never}
 */
const factsRefused = (e) => {
  if (e instanceof PageFactsError) throw new HttpError(422, e.message, { missing: e.missing });
  drawRefused(e);
};

/** The cover selected in the editor, at the revision of its design. @param {string} root */
export async function projectCover(root) {
  const covers = await listCovers(root);
  if (!covers.length) return null;
  const main = await mainCover(root, covers);
  const cover = covers.find((c) => c.folder === main);
  if (!cover) return null;
  return {
    version: `${cover.folder}:${cover.changed}`,
    draw: (/** @type {string} */ folder, /** @type {number | undefined} */ width) => designedCoverFrame(root, folder, `${cover.folder}/${FILM_FILE}`, width),
  };
}

/** A picture was made the project's cover (plugin-hooks.mjs `coverSet`): it replaces the designed one shown. @param {string} root */
export const coverSet = (root) => clearMainCover(root);

/**
 * The picture on the project's card when the person chose no cover (plugin-hooks.mjs `poster`): the film's first frame
 * with something in it (pageframes.mjs filmFirstFrame), as editors' drafts show; null while it is being drawn;
 * undefined when the film has nothing in it yet (its card shows its own face, not a black frame). `width`: drawn that
 * wide (the cover opened large), not at the card's.
 * @param {string} root @param {string} folder where its files are served @param {number} [width] @returns {Promise<Buffer | null | undefined>}
 */
export async function poster(root, folder, width) {
  const { doc } = await readProjectFilm(root);
  if (!doc?.tracks.some((t) => t.clips.length)) return undefined;
  return (await filmFirstFrame(root, folder, width).catch(drawRefused)) ?? null;
}

/**
 * What Studio works out of a media file the film knows how to (plugin-hooks.mjs `derive`): a web page's length and size
 * (`probe`) and its frames (`poster`, drawn clear; `frame`, on black, a page clip's with the person's changes in it,
 * `clip` its id), drawn as an export draws them; a film in the film's sound (a compound clip's, a timeline's) as one
 * wave (`wave`). Null: Studio's own.
 * A page's frame asked `clear` is drawn on nothing (WebP), to lie over another (Screening's strip), else on black.
 * @param {string} root
 * `look`: a clip's changes to draw a page with, when it is no clip of the film (a saved clip's picture).
 * @param {{ what: string | null, signal?: AbortSignal, path: string, folder: string, folderOf: (root: string) => string, params: URLSearchParams,
 *   look?: { overrides: unknown[] | null, size: { w: number, h: number } | null } }} ask
 * @returns {Promise<{ json: unknown } | { picture: Buffer, changing: boolean } | null>}
 */
export async function derive(root, { what, signal, path: at, folder, folderOf, params, look: given }) {
  if (what === 'probe' && isPage(at)) return { json: await pageFacts(root, folder, at).catch(factsRefused) };
  if (what === 'wave' && nestedFilmSrc(at)) {
    const outerRoot = compoundOuter(root);
    const outer = new URL(folderOf(outerRoot));
    const { duration, sounds } = await compoundSound(root, folder, at, params.get('v') ?? '').catch(drawRefused);
    if (duration == null) return { json: { duration: 0, peaks: [] } };
    /* the preview names sounds on its own origin: only the files that origin serves for this project */
    const local = sounds.flatMap((/** @type {{ src: string }} */ sound) => {
      const source = new URL(sound.src, folder);
      if (source.origin !== outer.origin || !source.pathname.startsWith(outer.pathname)) return [];
      const path = source.pathname.slice(outer.pathname.length);
      return path && servable(outerRoot, decodeURIComponent(path)) ? [{ ...sound, src: `/${path}` }] : [];
    });
    return { json: await mixedWaveform(outerRoot, /** @type {any} */ (local), duration) };
  }
  if (isPage(at) && (what === 'poster' || what === 'frame')) {
    if (what === 'frame' && at === FILM_PAGE && params.get('retry') === '1') retryFilmFrames(root, folder);
    const clipId = what === 'frame' ? params.get('clip') : null;
    const look = given ?? (clipId ? await pageClipLook(root, clipId) : null);
    /* a frame of a page with no size of its own laid out as the preview and the export lay it: over the film's whole
       stage. Opened 1920 × 1080, a 4:3 film's pages were drawn into a wider picture, the page at its left and black
       beside it, and the cover's strip, cropping each to 4:3, was dark between its pictures (River, 2026-12-09: "预览的
       时间条怎么好多黑的啊"). Its poster too: in the media pane it had an empty strip at its right (River, 2026-12-27). A
       1920 × 1080 stage is what it was opened at already: its pictures are drawn as before */
    const stage = (what === 'frame' || at !== FILM_PAGE) && !look?.size ? await filmStageOf(root) : null;
    const size = look?.size ?? (stage && !(stage.w === 1920 && stage.h === 1080) ? stage : null);
    const picture = await pageFrame(root, folder, at, what === 'poster' ? -1 : Number(params.get('ms')), what === 'poster' ? 480 : Number(params.get('w')),
      /** @type {object[] | null} */ (look?.overrides ?? null), size, what === 'poster' || params.get('clear') === '1', params.get('kept') === '1', at === FILM_PAGE ? signal : undefined).catch(drawRefused);
    return { picture, changing: true };
  }
  return null;
}

/** @type {ReturnType<typeof createExports> | null} the film's exports, once its routes are made */
let exportQueue = null;
/** @type {Map<string, string>} each project's folder by its id, for the pages told of its exports */
const exportRoots = new Map();
/** Writes of actually completed receipts to this Studio profile. @type {Set<Promise<void>>} */
const historyWrites = new Set();
/** The hidden folders of a project its render is kept aside in while the next is made (communityRender). */
const RENDER_ASIDE = '.render-before-';

/**
 * An export queued or running (plugin-hooks.mjs `busy`), in the project with id `id` or any: Studio is not stopped,
 * updated, nor the project renamed meanwhile.
 * @param {string} [id]
 */
export function busy(id) {
  const running = exportQueue?.busy(id);
  return running ? { error: id == null ? 'an export is running' : 'An export is queued or running', code: id == null ? 'exporting' : 'export-running' } : null;
}

/**
 * A project renamed (plugin-hooks.mjs `moved`): its exports' pages are told in its new folder, and what is remembered of
 * the person's edits goes with it.
 * @param {string} id @param {string} path @param {string} [from] where it was (none: it is inside one told before)
 */
export function moved(id, path, from) {
  if (from) personEditsMoved(from, path);
  if (exportRoots.has(id)) exportRoots.set(id, path);
}

/**
 * A file of the project moved (plugin-hooks.mjs `repoint`): the film's clips whose src is `from`, or inside the folder
 * `from`, point at `to`, as any edit of Studio's (after a write of an agent's is merged, and kept over the next one).
 * How many moved. `by: 'studio'`: Studio found the file there by itself (media it reconnected unasked), so the edit
 * is Studio's own and the agents are told so, not that the person made it.
 * @param {string} root @param {string} from @param {string} to @param {{ by?: 'studio' }} [o]
 */
export async function repoint(root, from, to, { by } = {}) {
  const done = await changeProjectFilm(root, (value, film) => {
    if (!film.value) return null;
    let moved = 0;
    for (const track of value.tracks) {
      for (const clip of track.clips) {
        if (clip.src === from) { clip.src = to; moved++; }
        else if (clip.src.startsWith(`${from}/`)) { clip.src = to + clip.src.slice(from.length); moved++; }
      }
    }
    return moved ? { value, moved } : null;
  }, by === 'studio' ? { by } : {});
  if (done && by === 'studio') studioWrote(root, `src\0${from}`, `OpenFilm found ${from} moved to ${to} and pointed the film's clips at it there.`);
  return done?.moved ?? 0;
}

/**
 * Studio wrote files of the project for the person (plugin-hooks.mjs `written`): kept as the person's edits, so an
 * agent's later write of them is merged over theirs, never in their place (person-edits.mjs filesWritten).
 * @param {string} root @param {Record<string, string | Buffer | null>} before @param {Record<string, string | Buffer | null>} after @param {{ undo?: boolean }} [o]
 */
export const written = (root, before, after, o) => filesWritten(root, before, after, o);

/**
 * What the film serves of the projects on their origin beside their files (studio/server/pages.mjs PageSource): the
 * film's clock and Studio's bridge in their pages, an empty film where there is none yet, heavy footage from its proxies
 * and the preview's renders. The module of its page source, made in the origin's thread.
 */
export const pages = FILM_PAGES;

/** Studio stops: a running export stops (its half-made files go first), and the preview's renders and the pages drawn for frames. */
export async function close() {
  stopTracking();
  const exporting = exportQueue?.stopAll();
  for (const project of await listProjects().catch(() => [])) cancelPreviews(project.path);
  await closePageFrames();
  await exporting;
  await Promise.all(historyWrites);
}

/**
 * A text write of a film.html refused before it lands (plugin-hooks.mjs validateTextFile, page-text.mjs): film.html files
 * (the project's and each timeline's) must be UTF-8 and parse as a film; anything else is refused with line numbers.
 * @param {unknown} rel @param {unknown} text @param {{ bytewise?: boolean }} [how]
 */
export function validateTextFile(rel, text, { bytewise = false } = {}) {
  if (typeof rel !== 'string' || typeof text !== 'string') return null;
  const parts = posix.normalize(rel.replaceAll('\\', '/')).split('/');
  if (parts[parts.length - 1]?.toLowerCase() !== FILM_FILE || parts.includes('.openfilm')) return null;
  try {
    if (bytewise) return { status: 415, message: `${rel} is not in UTF-8: save it as UTF-8 first` };
    if (text.includes('\u0000')) return { status: 422, message: `${rel} has NUL bytes (often UTF-16 written as UTF-8)` };
    if (!text.trim()) return { status: 422, message: `${rel} is empty` };
    const { doc, problems } = readFilmFile(text);
    return doc ? null : { status: 422, message: problems.slice(0, 5).join('\n') || `${rel} cannot be read` };
  } catch (e) {
    return { status: 422, message: `${rel} cannot be read: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/**
 * What a project's page is given of its film as it opens (plugin-hooks.mjs `opened`): the film as it reads now, the
 * person's edits kept over an agent's write (film.mjs settleProjectFilm: text, rev, value, doc, problems); `lastGood` when
 * it cannot be read (`{ rev, savedAt }` of the last version that did, or null); `filmMissing` when film.html is not there;
 * `outer`, the project a compound clip's or a cover's film is part of, which its editor goes back to.
 * @param {string} root @param {{ folder: string }} context
 */
export async function opened(root, { folder }) {
  const film = await settleProjectFilm(root);
  const tracks = film.doc?.tracks;
  if (tracks?.some(t => t.clips.length) && !tracks.some(t => t.clips.some(c => kindOf(c) === 'video'))) warmFilmPoster(root, folder);
  const outer = await outerOf(root);
  const missing = !statSync(join(root, FILM_FILE), { throwIfNoEntry: false })?.isFile();
  return { ...film, ...(!film.doc ? { lastGood: await lastGoodInfo(root) } : {}), ...(missing ? { filmMissing: true } : {}), ...(outer ? { outer } : {}) };
}

/** The project a compound clip's or a cover's film (its folder `path`) is part of, the one right around it; null for one that is none's. @param {string} path */
async function outerOf(path) {
  if (compoundOuter(path) === resolve(path)) return null;
  const around = dirname(dirname(resolve(path)));
  const found = await openProject(around, { create: false }).catch(() => null);
  const kind = basename(dirname(resolve(path))) === COVERS ? 'cover' : basename(dirname(resolve(path))) === TIMELINES ? 'timeline' : 'part';
  return found ? { id: found.id, name: found.name ?? basename(around), folder: basename(resolve(path)), kind } : null;
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The timelines of the project in `root`, each with the id of the project it is opened as (the main one: the project itself). @param {string} root @param {{ nests?: boolean }} [options] */
async function timelinesOf(root, { nests = true } = {}) {
  const list = nests ? await listTimelines(root) : await timelineEntries(root);
  /* the id its folder keeps, once Studio knows it there; else opened (an agent's timeline, made outside the editor) */
  const idOf = async (/** @type {string} */ path) => {
    const id = (await readFile(join(path, '.openfilm', 'id'), 'utf8').catch(() => '')).trim();
    const known = id ? await projectById(id).catch(() => null) : null;
    return known && resolve(known.path) === resolve(path) ? id : (await openProject(path, { create: false })).id;
  };
  return Promise.all(list.map(async (t) => ({ ...t, id: await idOf(t.folder ? join(root, t.folder) : root) })));
}

/** A timeline's refusal (server/timelines.mjs TimelineError) as the HTTP error it is. @template T @param {() => Promise<T>} act */
async function timelineCall(act) {
  try { return await act(); } catch (e) {
    if (e instanceof TimelineError) throw new HttpError(e.status, e.message);
    throw e;
  }
}

/**
 * What a cover's route is asked.
 * @typedef {{ folder?: unknown, folders?: unknown, at?: unknown, still?: unknown, place?: unknown, picture?: unknown, color?: unknown, look?: unknown, name?: unknown, stage?: unknown, from?: unknown, format?: unknown, reveal?: unknown, text?: unknown }} CoverAsk
 */

/** A body with a moment as the app took it from the screen (covers.mjs stillClip, up to 24 MB) in base64. */
const STILL_BODY = 34 << 20;

/** @param {import('openfilm/plugin-server').PluginStudio} studio @returns {Record<string, import('openfilm/plugin-server').PluginHandler>} */
export default (studio) => {
  setColorLedgerEmitter((root, ev) => studio.emit(root, ev));
  const root = async (/** @type {string} */ id) => (await studio.project(id)).path;
  /** A cover's route: its refusals (covers.mjs CoverFilmError) as the HTTP errors they are. `limit`: the largest body it
      reads (a moment as the app took it from the screen is larger than readJson's own). */
  const cover = (/** @type {(at: string, ask: CoverAsk, id: string) => Promise<unknown>} */ answer, limit = 4 << 20) =>
    /** @type {import('openfilm/plugin-server').PluginHandler} */ (async ({ req, params }) => {
      const at = await root(params.project);
      const ask = /** @type {CoverAsk} */ (await studio.readJson(req, limit));
      try {
        return await answer(at, ask, params.project);
      } catch (e) {
        if (e instanceof CoverFilmError) throw new studio.HttpError(e.status, e.message);
        throw e;
      }
    });
  /**
   * Routes a module of the film's answers itself (`rest`: the path under the project, as Studio's server gave it):
   * each method's, the path's first part and any after it.
   * @param {string} first @param {string[]} methods
   * @param {(req: import('openfilm/plugin-server').Req, res: import('openfilm/plugin-server').Res, at: string, rest: string, url: URL) => Promise<boolean>} answer
   */
  const answered = (first, methods, answer) => Object.fromEntries(methods.map((method) => [`${method} /projects/:project/${first}/*`,
    /** @type {import('openfilm/plugin-server').PluginHandler} */ (async ({ req, res, params, url }) => {
      const at = await root(params.project);
      if (!(await answer(req, res, at, params['*'] ? `${first}/${params['*']}` : first, url))) throw new studio.HttpError(404, 'no such API');
    })]));
  const translate = (/** @type {string} */ at) => studio.translator(at);
  /* the render a project had, kept aside while its next is made (communityRender), by export: its folder and the
     hidden folder of it holding the render under its own name */
  /** @type {Map<string, { root: string, aside: string }>} */
  const rendersAside = new Map();
  const exports = exportQueue = createExports({ waitForFfmpeg: studio.waitForFfmpeg,
    /* no page shows it as an export: told for the app alone, which keeps the computer awake meanwhile */
    onTemporary: (project, id, active) => studio.emit(project.path, { type: 'private-film', id, active }),
    onChange: (job) => {
    const at = exportRoots.get(job.project);
    if (at) {
      studio.emit(at, { type: 'export', job });
      if (job.finishedAt != null && (job.status === 'done' || job.status === 'failed' || job.status === 'cancelled')) {
        // Receipt storage can be unavailable without invalidating an already delivered file.
        const writing = rememberExport(at, job).catch(() => {});
        historyWrites.add(writing);
        void writing.then(() => historyWrites.delete(writing));
      }
    }
    const kept = rendersAside.get(job.id);
    if (kept && job.status !== 'waiting' && job.status !== 'running') {
      rendersAside.delete(job.id);
      void settleAside(kept.root, kept.aside, job.status === 'done');
    }
  } });
  /** An export's refusal (exports.mjs ExportError) as the HTTP error it is. @param {() => unknown} run */
  const exporting = async (run) => {
    try { return await run(); } catch (e) {
      if (e instanceof ExportError) throw new studio.HttpError(e.status, e.message, e.code ? { code: e.code } : {});
      throw e;
    }
  };
  /**
   * A render kept aside while the next was made (in `aside`, a hidden folder of the project at `root`), once that
   * export ended: made, it goes to the trash under its own name; stopped or failed (what that export began is gone by
   * then), it is put back where it was, unless something else is there now. The folder goes once it is empty.
   * @param {string} root @param {string} aside @param {boolean} made
   */
  const settleAside = async (root, aside, made) => {
    for (const file of await readdir(join(root, aside)).catch(() => /** @type {string[]} */ ([]))) {
      if (!made && !existsSync(join(root, file))) await rename(join(root, aside, file), join(root, file)).catch(() => {});
      else await trashFile(root, `${aside}/${file}`).catch(() => {});
    }
    await rmdir(join(root, aside)).catch(() => {});
  };
  /**
   * The film's render made for the Community: a video export into the project's own folder under its folder's name, as
   * `openfilm film render` writes it, which its page there plays. The render it had is kept aside meanwhile (an export
   * never writes over a file, it would take another name): the new one made, it goes to the trash; the export stopped
   * (Publish's Cancel, River, 2026-12-06: the export made to publish can be cancelled) or failed, it is put back, so a film is never left
   * without the render it had. One kept aside by a Studio that stopped before its export ended is put back first. It is
   * made as any video export is, its caption tracks drawn in its picture as they show: what the Community plays is that
   * file and nothing beside it (River, 2026-12-10: "it is what was exported, just a plain video file"). Answers the
   * export.
   * @param {{ id: string, path: string }} project
   */
  const communityRender = async (project) => {
    /* a clip of the film named as its render is written would be moved aside and written over: refused */
    const clash = await renderClash(project.path);
    if (clash) throw new studio.HttpError(409, `${clash} is a clip of the film named as its render is written. Rename it first.`, { code: 'render-name', item: clash });
    const name = basename(project.path);
    const kept = new Set([...rendersAside.values()].filter((k) => k.root === project.path).map((k) => k.aside));
    for (const left of await readdir(project.path).catch(() => /** @type {string[]} */ ([]))) {
      if (left.startsWith(RENDER_ASIDE) && !kept.has(left)) await settleAside(project.path, left, false);
    }
    const aside = `${RENDER_ASIDE}${Date.now()}`;
    for (const ext of ['mp4', 'webm', 'mov', 'm4v']) {
      if (!existsSync(join(project.path, `${name}.${ext}`))) continue;
      await mkdir(join(project.path, aside), { recursive: true });
      await rename(join(project.path, `${name}.${ext}`), join(project.path, aside, `${name}.${ext}`));
    }
    exportRoots.set(project.id, project.path);
    const blur = (await readProjectSettings(project.path)).motionBlur;
    const ask = { kind: 'video', name, ...(blur?.enabled ? { samples: blur.samples, shutter: blur.shutter } : {}) };
    try {
      return await /** @type {Promise<{ id: string }>} */ (exporting(async () => {
        const [job] = await exports.submit(/** @type {any} */ (project), { jobs: [ask], folder: project.path }, {}, { single: true, allowIndexPage: true });
        if (existsSync(join(project.path, aside))) {
          rendersAside.set(job.id, { root: project.path, aside });
          /* one that ended as it was asked for: its end is not told again */
          if (job.status !== 'waiting' && job.status !== 'running') { rendersAside.delete(job.id); void settleAside(project.path, aside, job.status === 'done'); }
        }
        return job;
      }));
    } catch (e) {
      /* no export began: the render it had stays */
      await settleAside(project.path, aside, false);
      throw e;
    }
  };
  /** The project's motion blur, as each video export of it samples by. @param {string} at */
  const withBlur = async (at) => {
    const blur = (await readProjectSettings(at)).motionBlur;
    return (/** @type {any} */ ask) => (blur?.enabled && ask?.kind === 'video' && !ask.clip && ask.samples === undefined
      ? { ...ask, samples: blur.samples, shutter: ask.shutter ?? blur.shutter }
      : ask);
  };
  /** @type {Map<string, Promise<{ export: any }>>} failed exports being asked again, by their id */
  const askingAgain = new Map();
  /**
   * Exports of `project` queued as `body` asks (`{ jobs: [ask…], folder? }` → `{ exports }`; one ask → `{ export }`).
   * @param {{ id: string, name: string, path: string }} project @param {any} body
   */
  const queueExports = async (project, body) => {
    exportRoots.set(project.id, project.path);
    /* the film exported: there is none yet (the project itself, its folder, is still exported) */
    /** @type {unknown[]} */
    const kinds = (body && typeof body === 'object' && Array.isArray(body.jobs) ? body.jobs : [body]).map((/** @type {any} */ ask) => ask?.kind);
    if (kinds.some((kind) => kind !== 'project') && !await access(join(project.path, FILM_FILE)).then(() => true, () => false)) throw new studio.HttpError(409, 'This project has no film yet: start one in the edit.', { code: 'no-film' });
    const withSampling = await withBlur(project.path);
    /* an editing project of several timelines (an nle ask's `timelines`): the project's every one, each with the id
       it is opened as, named as its tab is (the main one, never named, as the project), and the project's name */
    const several = Array.isArray(body?.jobs) && body.jobs.some((/** @type {any} */ ask) => ask?.kind === 'nle' && Array.isArray(ask.timelines));
    const outer = several ? timelineOuter(project.path) : null;
    const outerName = outer ? (await outerOf(project.path))?.name ?? project.name : undefined;
    const timelines = outer ? (await timelinesOf(outer, { nests: false })).map((t) => ({ id: t.id, path: t.folder ? join(outer, t.folder) : outer, folder: t.folder,
      name: t.name || /** @type {string} */ (outerName) })) : undefined;
    return exporting(async () => {
      /* several at once: `{ jobs: [ask…], folder? }` → `{ exports }`; one: the ask itself → `{ export }` */
      if (body && typeof body === 'object' && 'jobs' in body) {
        const request = Array.isArray(body.jobs) ? { ...body, jobs: body.jobs.map(withSampling) } : body;
        return { exports: await exports.submit(project, request, timelines ? { timelines, name: outerName } : {}) };
      }
      const [job] = await exports.submit(project, { jobs: [withSampling(body)] }, {}, { single: true });
      return { export: job };
    });
  };
  return {
    ...screeningRoutes(exports),
    /* exports (what one asks: see exports.mjs). GET also says where they go by default, what this machine encodes and
       how many subtitle cues the film has (the subtitle choices need some), and how big the project and its parts are */
    'GET /projects/:project/exports': async ({ params, url, res }) => {
      const project = await studio.project(params.project);
      const view = url.searchParams.get('view');
      if (view === 'queue') return { exports: exports.list(project.id) };
      /* those of the project's other timelines, each kept under the id it is opened as (this launch's) */
      if (view === 'timelines') {
        const all = await timelinesOf(timelineOuter(project.path), { nests: false });
        return { exports: all.filter((t) => t.id !== project.id).flatMap((t) => exports.list(t.id)) };
      }
      if (view === 'history') {
        const live = exports.list(project.id);
        const current = new Set(live.map((job) => job.id));
        const former = await recentExports(project.id, project.path);
        return { exports: [...live, ...former.filter((job) => !current.has(job.id)).map((job) => ({ ...job, previousSession: true }))] };
      }
      if (view === 'space') {
        const life = new AbortController();
        const stop = () => life.abort();
        res.once('close', stop);
        try { return await exportVolumeSpace(url.searchParams.get('folder') ?? '', life.signal) ?? { freeBytes: null, lowAPFS: false }; }
        finally { res.off('close', stop); }
      }
      if (view === 'captions') return await exports.captionInfo(project.path);
      if (view === 'project') return await projectSizes(project.path);
      const settings = async () => ({ folder: exportsRoot(), can: await exportCapabilities(), drafts: draftApps() });
      if (view === 'settings') return await settings();
      const [config, captions, sizes] = await Promise.all([settings(), exports.captionInfo(project.path), projectSizes(project.path)]);
      return { exports: exports.list(project.id), ...config, ...captions, project: sizes };
    },
    'POST /projects/:project/export-preview': async ({ req, res, params }) => {
      const abort = new AbortController();
      const disconnect = () => { if (!res.writableFinished) abort.abort(); };
      res.once('close', disconnect);
      try {
        const project = await studio.project(params.project);
        const body = /** @type {any} */ (await studio.readJson(req));
        const sample = await withBlur(project.path);
        await exporting(() => exports.selectionPreview(project, sample(body?.video), body?.filmRev, abort.signal, async (file) => {
          res.writeHead(200, { 'Content-Type': 'video/mp4', 'Content-Length': statSync(file).size, 'Cache-Control': 'no-store' });
          await pipeline(createReadStream(file), res, { signal: abort.signal });
        }));
      } finally { res.off('close', disconnect); }
    },
    'POST /projects/:project/exports': async ({ req, params }) => queueExports(await studio.project(params.project), /** @type {any} */ (await studio.readJson(req))),
    /* a failed export asked again as it was, to the same folder under the same name: it goes on from the parts it
       finished. Asked again while that is being queued, or after, the export it was asked again as */
    'POST /projects/:project/exports/:id/again': async ({ params }) => {
      const project = await studio.project(params.project);
      const asked = exports.againAsk(project.id, params.id);
      if (!asked) throw new studio.HttpError(404, 'that export can no longer be asked again');
      const known = asked.againAs ? exports.list(project.id).find((j) => j.id === asked.againAs) : undefined;
      if (known) return { export: known };
      let queuing = askingAgain.get(params.id);
      if (!queuing) {
        queuing = queueExports(project, { jobs: [asked.ask], folder: asked.folder }).then((r) => {
          const job = /** @type {any} */ (r).exports[0];
          exports.askedAgain(params.id, job.id);
          return { export: job };
        }).finally(() => askingAgain.delete(params.id));
        askingAgain.set(params.id, queuing);
      }
      return queuing;
    },
    'POST /projects/:project/exports/:id/seeking': async ({ params }) => {
      const project = await studio.project(params.project);
      exports.seeking(project.id, params.id);
      return {};
    },
    'DELETE /projects/:project/exports/:id': async ({ params }) => {
      const project = await studio.project(params.project);
      if (exports.list(project.id).some((j) => j.id === params.id)) exports.cancel(params.id);
      return {};
    },
    /* a finished export, shown where it is on the person's computer, or opened in its app */
    ...Object.fromEntries(['reveal', 'open'].map((how) => [`POST /projects/:project/exports/:id/${how}`,
      /** @type {import('openfilm/plugin-server').PluginHandler} */ (async ({ params }) => {
        const project = await studio.project(params.project);
        const live = exports.list(project.id).find((j) => j.id === params.id);
        const job = live ?? (await recentExports(project.id, project.path)).find((j) => j.id === params.id);
        const file = job?.status === 'done' ? job.outputs[0] : undefined;
        if (!file || !await access(file).then(() => true, () => false)) throw new studio.HttpError(404, 'that export is not there any more');
        if (how === 'reveal') reveal(file);
        else if (await studio.open(file, true) === false) {
          throw new studio.HttpError(409, 'The system could not open this export. Import it from a compatible application.', { code: 'export-open-failed' });
        }
        return {};
      })])),
    /* the project as a film to share with the Community (community-share.mjs): what each part of it holds and what
       stands in the way (GET `community`), and sharing it in the background (POST `community/share` → { job }, asked
       after as any share is: GET /api/community/share/<job>). Its poster is the cover the person chose, else the
       film's own; its length as Studio learnt it drawing the film, else as its render plays. `exported`: videos of it
       exported before (this run of Studio's), any of which can be its render (`community/render/use`) */
    /* the project on this computer a film of the Community was shared from (`?owner=&name=`; community-film.mjs
       sharedFilmOf, kept in the project's folder, so it is found wherever the folder went): the one opened last of
       those that are it, of those the Projects list shows (one taken off it is not offered: River, 2026-12-11, whose
       list was empty: "the local projects are all gone, so this project at the top is wrong"); null when none here is.
       Editing the film needs it only to change its video. `all=1`: one taken off the list too (a draft of the film's
       edit kept by it, as edits were until 2026-12-11, moved to the film's) */
    'GET /community/bound': async ({ url }) => {
      const owner = url.searchParams.get('owner') ?? '', name = url.searchParams.get('name') ?? '';
      if (!name) throw new studio.HttpError(400, 'name: the film\'s name in the Community');
      for (const project of await listProjects({ listedOnly: url.searchParams.get('all') !== '1' })) {
        if (!existsSync(project.path)) continue;
        const shared = await sharedFilmOf(project.path).catch(() => null);
        if (shared?.name === name && (!shared.owner || !owner || shared.owner === owner)) return { project: { id: project.id, name: project.name, ...(shared.at ? { at: shared.at } : {}) } };
      }
      return { project: null };
    },
    /* the films changed after `since` (ms) (server/new-films.mjs) */
    'GET /films/new': async ({ url }) => {
      const since = Number(url.searchParams.get('since') ?? NaN);
      if (!Number.isFinite(since) || since < 0) throw new studio.HttpError(400, 'since: a time, in milliseconds');
      const listed = await listProjects({ listedOnly: true });
      if (url.searchParams.get('index') === '1') return { changes: await filmChanges(since, listed) };
      return { films: await newFilms(since, listed, url.searchParams.getAll('id')) };
    },
    /* Only a verified local export or a submission that kept the listed video. */
    'GET /community/preview': async ({ url }) => {
      const film = url.searchParams.get('film') ?? '', submission = url.searchParams.get('submission') ?? '';
      const source = await reviewPreview(film, submission, projectById);
      if (!source || source === 'listed') return { source };
      if ('cached' in source) return { source: `/api/plugins/film/community/preview/video?${new URLSearchParams({ film, submission })}` };
      const folder = await studio.folderOf(await studio.project(source.project));
      return { source: `${folder}${encodeURIComponent(source.name)}?of-original=1&v=${source.sha256}` };
    },
    /* Keep the movie behind the same account and submission check, including every seek. */
    'GET /community/preview/video': async ({ req, res, url }) => {
      const source = await reviewPreview(url.searchParams.get('film') ?? '', url.searchParams.get('submission') ?? '', projectById);
      if (!source || source === 'listed' || !('cached' in source)) throw new studio.HttpError(404, 'No review video.');
      const send = folderServer(dirname(source.cached), { headers: { 'cross-origin-resource-policy': 'same-origin', 'x-content-type-options': 'nosniff' } });
      if (!send(req, res, basename(source.cached))) throw new studio.HttpError(404, 'No review video.');
    },
    /* a film the Community lists changed in its words alone, with no project (community-film.mjs startFilmEdit): its
       files, render and playback stay as listed, its poster too unless a new one is sent → { job }, followed as any share */
    'POST /community/edit': async ({ req }) => startFilmEdit(await studio.readJson(req)),
    /* whether the film the project went out as is listed with these parts (`?parts=edit,media`) and every file of them
       as it is here (community-film.mjs sameAsListed): Publish then sends its words alone, and says so */
    'GET /projects/:project/community/same': async ({ params, url }) => {
      const project = await studio.project(params.project);
      const film = await sharedFilmOf(project.path).catch(() => null);
      const parts = (url.searchParams.get('parts') ?? 'edit').split(',').filter(Boolean);
      return { same: film ? await sameAsListed(project.path, film, parts, { timeoutMs: 8000 }).catch(() => false) : false };
    },
    /* what of the project would go, and whether it opens for one who makes it their own: looked at from here on, as
       the person writes (remix-check.mjs), and said as it is now (`check`); Publish reads this again until it is done */
    'GET /projects/:project/community': async ({ params }) => {
      const project = await projectById(params.project);
      const folder = studio.folderOf(await studio.project(params.project));
      /* a check kept from before answers at once: said now, not on the next read */
      await Promise.race([checkFilm(project.path, folder).catch(() => {}), new Promise((done) => setTimeout(done, 400))]);
      const shareable = await filmShareable(project.path, project.duration, remixCheckState(project.path), true);
      return { ...shareable, title: project.name, exported: await exportedVideos(project.path, exports.list(project.id)) };
    },
    'POST /projects/:project/community/repair': async ({ req, params }) => {
      const project = await studio.project(params.project);
      const { from, to } = /** @type {{ from?: unknown, to?: unknown }} */ (await studio.readJson(req));
      return repairFilmSource(project.path, from, to);
    },
    /* the film's render made for the Community (Publish's Content step): a video export into the project's own folder
       under its folder's name, as `openfilm film render` writes it, which its page there plays; the render it had goes to
       the trash first (an export never writes over a file, it would take another name). Its caption tracks are left
       out of its picture and noted so: its page draws them over it, and a viewer may turn them off (River, 2026-12-06:
       "做软字幕吧"). Answers with the export, followed as any is (GET exports?view=queue) */
    'POST /projects/:project/community/render': async ({ params }) => {
      const project = await studio.project(params.project);
      return { export: await communityRender(project) };
    },
    /* an export of it made before put in as its render (`{ export: id }`); its render before goes to the trash. Only
       what OpenFilm exported of the project: a video picked or sent is not taken (River, 2026-12-10) */
    'POST /projects/:project/community/render/use': async ({ req, params }) => {
      const project = await studio.project(params.project);
      const { export: id } = /** @type {{ export?: unknown }} */ (await studio.readJson(req));
      if (typeof id !== 'string') throw new studio.HttpError(400, 'export: an export of the film');
      const job = exports.list(project.id).find((j) => j.id === id && j.kind === 'video' && j.status === 'done');
      if (!job?.outputs[0]) throw new studio.HttpError(404, 'That export is not there any more.', { code: 'gone' });
      return { render: await putRender(project.path, { file: job.outputs[0], madeAt: job.startedAt ?? job.at }, trashFile) };
    },
    /* `makeRender: true`: its render made first, within the share, when it has none that is current (Publish pressed
       before one was made: the person goes on with other things meanwhile) */
    'POST /projects/:project/community/share': async ({ req, params }) => {
      const project = await studio.project(params.project);
      const folder = studio.folderOf(project);
      const { makeRender, poster, ...asked } = /** @type {Record<string, unknown>} */ ((await studio.readJson(req)) ?? {});
      /* a picture the person put in its place as the film was edited (a JPEG, base64): its poster, the project's cover as it is */
      const posterBytes = typeof poster === 'string' && poster ? Buffer.from(poster, 'base64') : null;
      /** @param {(share: number) => void} progress @param {AbortSignal} signal */
      const render = async (progress, signal, path = project.path) => {
        const target = path === project.path ? project : { ...project, path, id: 'publish-' + randomUUID() };
        const job = await communityRender(target);
        const stop = () => exports.cancel(job.id);
        signal.addEventListener('abort', stop, { once: true });
        try {
          for (;;) {
            const now = exports.list(target.id).find((j) => j.id === job.id);
            if (!now || now.status === 'cancelled') throw new studio.HttpError(409, 'The film\'s render was stopped.', { code: signal.aborted ? 'cancelled' : 'render' });
            /* short memory, graphics that stopped answering and a full disk are the person's to mend, said in their
               language (FILM_PROBLEM's render-memory and render-graphics, any share's disk-full) and not as an export
               says them: Publish has no resolution to lower, nor exports again. Gone on with, the render goes on from
               what it finished */
            if (now.status === 'failed' && now.lowMemory) throw new studio.HttpError(422, 'This computer ran out of memory making the film\'s render: close some apps, then go on publishing; it goes on from what it finished.', { code: 'render-memory' });
            if (now.status === 'failed' && now.graphicsStuck) throw new studio.HttpError(422, 'The graphics stopped answering making the film\'s render: update the graphics driver, then go on publishing.', { code: 'render-graphics' });
            if (now.status === 'failed' && now.diskFull) throw new studio.HttpError(422, 'The disk is full: free up some space, then go on publishing.', { code: 'disk-full' });
            if (now.status === 'failed') throw new studio.HttpError(422, `The film's render failed: ${now.error ?? 'unknown'}`, { code: 'render' });
            if (now.status === 'done' && now.outputs[0]) return;
            progress(Math.max(0, Math.min(1, now.progress ?? 0)));
            await new Promise((r) => setTimeout(r, 500));
          }
        } finally {
          signal.removeEventListener('abort', stop);
          if (target !== project) exportRoots.delete(target.id);
        }
      };
      /* its cover as its card and the publish page show it (GET /projects/:project/poster), as the person gave it: the
         one chosen of those designed in the editor, drawn as designed at its own size (covers.mjs mainCoverPicture);
         else a picture made its cover, as it is; else, none given, the picture its card shows then, the film's first
         frame with something in it (the poster hook), at the film's own width. Nothing else is taken from the film: a
         design's moment drawn again from it came with its subtitles, and the frame sent with no cover was another
         than the one the publish page showed (River, 2026-12-11: "publishing is about the video; the cover is the
         person's to give") */
      const picture = async (path = project.path) => {
        if (posterBytes?.length) return { bytes: posterBytes };
        /* a design chosen that cannot be drawn stops the share: no other picture goes in its place */
        const designed = await mainCoverPicture(project.path).catch((e) => {
          throw new studio.HttpError(422, `The film's cover could not be drawn: ${String(e?.message ?? e)}`, { code: 'poster' });
        });
        if (designed) return { file: designed };
        const cover = await readCover(project.path);
        if (cover) return { file: cover.path };
        const width = (await filmStageOf(path))?.w;
        if (studio.preview && path !== project.path) {
          /** @type {Uint8Array | null | undefined} */
          let bytes;
          await studio.preview(path, async (url) => { bytes = await filmFirstFrame(path, url, width).catch(() => undefined); });
          if (bytes) return { bytes };
        }
        for (let tries = 0; tries < 20; tries += 1) {
          const jpeg = await filmFirstFrame(project.path, folder, width).catch(() => undefined);
          if (jpeg === undefined) return null;
          if (jpeg) return { bytes: jpeg };
          await new Promise((r) => setTimeout(r, 3000));
        }
        return null;
      };
      /* its length: as Studio learnt it drawing the film, else as its render (the film as it is now) plays, else the
         film drawn now to learn it */
      const duration = async () => {
        const known = (await projectById(project.id)).duration;
        if (known != null) return known * 1000;
        const rendered = await currentRender(project.path);
        const played = rendered ? await renderLength(rendered) : null;
        if (played != null) return played * 1000;
        await filmPoster(project.path, folder).catch(() => null);
        const drawn = (await projectById(project.id)).duration;
        return drawn != null ? drawn * 1000 : null;
      };
      return await startFilmShare(project.path, asked, { poster: picture, duration, preview: studio.preview, check: () => checkFilm(project.path, folder), ...(makeRender === true || (studio.preview && asked.videoOnly !== true) ? { render } : {}) });
    },
    /* the project's own cover made of the film at a moment (`ms`) */
    'POST /projects/:project/cover/frame': async ({ req, params }) => {
      const project = await studio.project(params.project);
      const { ms } = /** @type {{ ms?: unknown }} */ (await studio.readJson(req));
      if (!(typeof ms === 'number' && Number.isFinite(ms) && ms >= 0)) throw new studio.HttpError(400, 'a moment of the film (ms)');
      const jpeg = await pageFrame(project.path, studio.folderOf(project), FILM_PAGE, ms, COVER_FRAME_W).catch(drawRefused);
      try {
        const cover = await setCover(project.path, jpeg);
        await clearMainCover(project.path);
        return { cover: cover?.at ?? null };
      } catch (e) {
        if (e instanceof CoverError) throw new studio.HttpError(e.status, e.message);
        throw e;
      }
    },
    'POST /projects/:project/cutout': async ({ req, params }) => {
      const project = await studio.project(params.project);
      const request = await studio.readJson(req);
      try { return await cutoutRequest(project.path, request); }
      catch (error) { throw new studio.HttpError(422, /** @type {Error} */ (error).message); }
    },
    /* how loud the film's sound is as mixed (derived.mjs mixLoudness): the sounds the preview plays, and how long the
       film is; what the preview turns its sound by to be heard at the loudness it is delivered at */
    'POST /projects/:project/mix-loudness': async ({ req, params }) => {
      const project = await studio.project(params.project);
      const { sounds, duration } = /** @type {{ sounds?: unknown, duration?: unknown }} */ (await studio.readJson(req) ?? {});
      if (!Array.isArray(sounds) || sounds.length > 5000 || typeof duration !== 'number' || !(duration > 0 && duration <= 24 * 3600)) throw new studio.HttpError(400, 'sounds: a list of the film\'s sounds; duration: seconds');
      /* the preview names each sound on the address the film is served at: taken back to its path in the project,
         and only a file the project serves (any other is no sound of this film) */
      const base = new URL(studio.folderOf(project));
      const local = /** @type {{ src: string }[]} */ (sounds).flatMap((sound) => {
        if (!sound || typeof sound.src !== 'string') return [];
        const source = new URL(sound.src, base);
        if (source.origin !== base.origin || !source.pathname.startsWith(base.pathname)) return [];
        const path = decodeURIComponent(source.pathname.slice(base.pathname.length));
        return path && servable(project.path, path) ? [{ ...sound, src: path.split('/').map(encodeURIComponent).join('/') }] : [];
      });
      try {
        return await mixLoudness(project.path, /** @type {any} */ (local), duration);
      } catch (e) {
        if (e instanceof studio.HttpError || (e && typeof e === 'object' && 'status' in e)) throw e;
        throw new studio.HttpError(422, String(/** @type {Error} */ (e)?.message ?? e));
      }
    },
    /* a clip of another project brought into this one, with the files it needs (layers pasted from there) */
    'POST /projects/:project/bring': async ({ req, params }) => {
      const at = await root(params.project);
      const { from, clip } = /** @type {{ from?: unknown, clip?: any }} */ (await studio.readJson(req) ?? {});
      const source = typeof from === 'string' ? await projectById(from).catch(() => null) : null;
      if (!source || source.missing) throw new studio.HttpError(404, 'The project it was copied from is not there any more.');
      try {
        return await bringClip(at, source.path, clip, source.name);
      } catch (e) {
        if (e instanceof SavedError) throw new studio.HttpError(e.status, e.message);
        throw e;
      }
    },
    /* the film's lines and their look, put in another language, written down from what is said (captions.mjs) */
    ...answered('captions', ['GET', 'PUT'], async (req, res, at, rest) => captionRoutes(req, res, at, rest, { translate, transcribe: await studio.transcriber() })),
    ...answered('subtitles', ['GET', 'PUT', 'POST'], async (req, res, at, rest) => captionRoutes(req, res, at, rest, { translate, transcribe: await studio.transcriber() })),
    /* a caption track's WebVTT file, read and written whole (caption-tracks.mjs) */
    ...answered('caption-tracks', ['GET', 'PUT', 'POST'], (req, res, at, rest, url) => captionTrackRoutes(req, res, at, rest, url, { translate })),
    /* the page under a dip to white, kept once (transition-pages.mjs) */
    ...answered('transition-pages', ['POST'], (req, res, at, rest) => transitionPageRoutes(req, res, at, rest)),
    /* renders of the stretches the preview played late, asked for when not made yet: each one's name and state, at
       the proxies' size */
    ...Object.fromEntries(['GET', 'POST'].map((method) => [`${method} /projects/:project/preview-cache`,
      /** @type {import('openfilm/plugin-server').PluginHandler} */ (async ({ req, params, url }) => {
        const at = await root(params.project);
        const body = req.method === 'GET' ? { ranges: knownLate(at), fps: url.searchParams.get('fps') } : await studio.readJson(req);
        const { ranges, fps, action, playing: isPlaying, pending } = /** @type {{ ranges?: unknown, fps?: unknown, action?: unknown, playing?: boolean, pending?: unknown }} */ (body);
        if (action === 'retry') { retryPreviews(at); return { retried: true }; }
        if (action === 'clear') { clearPreviews(at); return { late: [], ranges: [] }; }
        if (action === 'cancel') { cancelPreviews(at); return { late: [], ranges: [] }; }
        if (action === 'pause') { pausePreviews(at, true); return { paused: true }; }
        const rate = Number(fps);
        const list = Array.isArray(ranges) ? ranges.filter((r) => Array.isArray(r) && r.length === 2 && r.every(Number.isFinite) && r[1] > r[0] && r[0] >= 0).slice(0, 1000) : [];
        if (!(rate > 0 && rate <= 240)) throw new studio.HttpError(400, 'fps: a frame rate');
        if (req.method === 'POST' && !isPlaying && pending) {
          const progress = previewProgress(at, pending);
          if (progress) return { progress };
        }
        const { proxies } = studio.prefs();
        if (req.method === 'POST' && isPlaying) pausePreviews(at, true);
        const result = list.length ? ensurePreviews(at, /** @type {[number, number][]} */ (list), rate, proxies.height, undefined, { schedule: req.method === 'POST' && !isPlaying }) : [];
        if (req.method === 'POST' && !isPlaying) pausePreviews(at, false);
        return { late: list, ranges: result };
      })])),
    /* the film started as it is, empty: film.html written in a project with no film yet (src/project-folder.mjs),
       nothing done to one that has a film. Answers its revision */
    'POST /projects/:project/film': async ({ params }) => {
      const at = await root(params.project);
      const done = await changeProjectFilm(at, (value, current) => (current.text.trim() ? null : { value }));
      return { rev: done?.rev ?? (await readProjectFilm(at)).rev };
    },
    /* put back the last version of this film.html that read whole (film.mjs restoreLastGoodFilm), when the file broke */
    'POST /projects/:project/film/restore-last-good': async ({ params }) => {
      const at = await root(params.project);
      try {
        const done = await restoreLastGoodFilm(at);
        if (!done) throw new HttpError(404, 'No earlier readable version of this film.html is saved yet.');
        return { ...done, lastGood: await lastGoodInfo(at) };
      } catch (e) {
        if (!(e instanceof EditError)) throw e;
        throw new HttpError(e.kind === 'conflict' ? 409 : 422, e.message);
      }
    },
    'POST /projects/:project/edit': async ({ req, params }) => {
      const at = await root(params.project);
      const { base = null, ops, undo } = /** @type {{ base?: string | null, ops?: import('./lib/film-core.mjs').Op[], undo?: boolean }} */ (await studio.readJson(req));
      try {
        const done = await editProjectFilm(at, base, ops ?? [], { undo: undo === true });
        scheduleColorLedgerReconcile(at);
        return done;
      } catch (e) {
        if (!(e instanceof EditError)) throw e;
        /* the person's view is out of date or the edit cannot be: the film as it is now goes with the reason */
        const now = await readProjectFilm(at);
        throw new studio.HttpError(e.kind === 'conflict' ? 409 : 422, e.message, { rev: now.rev, doc: now.doc });
      }
    },
    'GET /projects/:project/color-filters': async ({ params }) => colorLedgerGet(await root(params.project)),
    'POST /projects/:project/color-filters': async ({ req, params }) => {
      const at = await root(params.project);
      const out = await colorLedgerPost(at, await studio.readJson(req), (ev) => studio.emit(at, ev));
      if (!out.ok) throw new studio.HttpError(out.statusCode || 400, out.error || '调色滤镜操作失败', { code: out.code });
      return out;
    },
    'GET /projects/:project/markers': async ({ params }) => ({ markers: await readMarkers(await root(params.project)) }),
    'PUT /projects/:project/markers': async ({ req, params }) => {
      const body = await studio.readJson(req);
      if (!isRecord(body)) throw new studio.HttpError(400, 'which markers? { markers, base? }');
      const at = await root(params.project);
      const markers = await writeMarkers(at, body.markers, { base: body.base });
      /* every page showing the project takes them as they are now (the editor's timeline, another workbench) */
      studio.emit(at, { type: 'markers', markers });
      return { markers };
    },
    'GET /projects/:project/settings': async ({ params }) => ({ settings: await readProjectSettings(await root(params.project)) }),
    'PATCH /projects/:project/settings': async ({ req, params }) => {
      const body = await studio.readJson(req);
      if (!isRecord(body)) throw new studio.HttpError(400, `which settings? { fps? (${FRAME_RATES.join(', ')}), trackNames?, trackHeights?, motionBlur? }`);
      return { settings: await patchProjectSettings(await root(params.project), body) };
    },

    /* a compound clip's film: written in a folder of its own under parts/ as it is made, read as it is taken apart (the
       film itself changes by an edit, as any) */
    'POST /projects/:project/films': async ({ req, params }) => {
      const at = await root(params.project);
      const { name, film } = /** @type {{ name?: string, film?: import('./lib/film-core.mjs').FilmValue }} */ (await studio.readJson(req));
      if (!film || !Array.isArray(film.tracks)) throw new studio.HttpError(400, 'a film is needed');
      try {
        return { folder: await writePartFilm(at, String(name ?? 'compound'), film) };
      } catch (e) {
        throw new studio.HttpError(422, e instanceof Error ? e.message : String(e));
      }
    },
    'GET /projects/:project/films': async ({ params, url }) => {
      const at = await root(params.project);
      try {
        return { film: await readPartFilm(at, url.searchParams.get('folder') ?? '') };
      } catch (e) {
        throw new studio.HttpError(404, e instanceof Error ? e.message : String(e));
      }
    },
    /* a compound clip's film opened to edit: a project of its own, served from this one's folder (pages.mjs) */
    'POST /projects/:project/films/open': async ({ req, params }) => {
      const at = await root(params.project);
      const { folder } = /** @type {{ folder?: string }} */ (await studio.readJson(req));
      try { await readPartFilm(at, String(folder ?? '')); } catch (e) { throw new studio.HttpError(404, e instanceof Error ? e.message : String(e)); }
      return { project: await openProject(join(at, String(folder)), { create: false }) };
    },

    /* the project's timelines (server/timelines.mjs): asked of the project or of any of its timelines, answered for the
       project they are part of, each with the project it is opened as (the main one, the project itself) */
    'GET /projects/:project/timelines': async ({ params }) => ({ timelines: await timelinesOf(timelineOuter(await root(params.project))) }),
    'POST /projects/:project/timelines': async ({ req, params }) => {
      const at = timelineOuter(await root(params.project));
      const body = /** @type {{ name?: unknown, from?: unknown }} */ (await studio.readJson(req) ?? {});
      const folder = await timelineCall(() => createTimeline(at, { name: body.name, from: typeof body.from === 'string' ? body.from : null }));
      const timelines = await timelinesOf(at);
      return { timelines, made: timelines.find((t) => t.folder === folder) ?? null };
    },
    'POST /projects/:project/timelines/copy': async ({ req, params }) => {
      const at = timelineOuter(await root(params.project));
      const body = /** @type {{ sourceId?: unknown, folder?: unknown, name?: unknown }} */ (await studio.readJson(req) ?? {});
      if (typeof body.sourceId !== 'string' || !body.sourceId || typeof body.folder !== 'string' || typeof body.name !== 'string')
        throw new studio.HttpError(400, 'Choose a source project, timeline and name.');
      const source = timelineOuter(await root(body.sourceId));
      const { folder: from, name } = body;
      const folder = await timelineCall(() => copyTimeline(at, source, from, name));
      const timelines = await timelinesOf(at);
      studio.emit(at, { type: 'files', paths: [`${folder}/${FILM_FILE}`] });
      return { timelines, made: timelines.find(t => t.folder === folder) ?? null };
    },
    'PATCH /projects/:project/timelines': async ({ req, params }) => {
      const at = timelineOuter(await root(params.project));
      const body = /** @type {{ folder?: unknown, name?: unknown, order?: unknown }} */ (await studio.readJson(req) ?? {});
      if (Array.isArray(body.order)) await timelineCall(() => orderTimelines(at, body.order));
      else await timelineCall(() => renameTimeline(at, String(body.folder ?? ''), body.name));
      return { timelines: await timelinesOf(at) };
    },
    'DELETE /projects/:project/timelines': async ({ params, url }) => {
      const at = timelineOuter(await root(params.project));
      const gone = await timelineCall(() => deleteTimeline(at, url.searchParams.get('folder') ?? ''));
      /* Studio forgets the project it was opened as: nothing of it is left to show */
      if (gone) await forgetProject(gone).catch(() => {});
      return { timelines: await timelinesOf(at) };
    },
    'POST /projects/:project/timelines/main': async ({ req, params }) => {
      const at = timelineOuter(await root(params.project));
      const body = /** @type {{ folder?: unknown, mainName?: unknown }} */ (await studio.readJson(req) ?? {});
      await timelineCall(() => makeMainTimeline(at, String(body.folder ?? ''), typeof body.mainName === 'string' ? body.mainName : ''));
      return { timelines: await timelinesOf(at) };
    },

    /* the page the covers' frames are taken from, opened ahead as a design opens; and the film there at a moment, as a
       picture, while a cover's moment is picked (covers.mjs warmCovers, coverPeek) */
    'POST /projects/:project/covers/warm': cover(async (at, ask) => { await warmCovers(at, ask.stage); return {}; }),
    /* a design set: the moments taken from the editor's own player drawn again sharp (covers.mjs sharpenCovers) */
    'POST /projects/:project/covers/sharpen': cover(async (at, ask) => ({ folders: await sharpenCovers(at, ask.folders) })),
    'GET /projects/:project/covers/peek': async ({ params, url, res }) => {
      const at = await root(params.project);
      let jpeg;
      try { jpeg = await coverPeek(at, url.searchParams.get('at'), url.searchParams.get('w')); } catch (e) {
        if (e instanceof CoverFilmError) throw new studio.HttpError(e.status, e.message);
        throw e;
      }
      res.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': jpeg.length, 'cache-control': 'private, max-age=30' });
      res.end(jpeg);
      return undefined;
    },
    /* the film's covers (covers.mjs) */
    'GET /projects/:project/covers': async ({ params }) => {
      const at = await root(params.project);
      try {
        const covers = await listCovers(at);
        return { covers, main: await mainCover(at, covers), looks: await coverLooks(), made: await madeCoverPictures(at) };
      } catch (e) {
        if (e instanceof CoverFilmError) throw new studio.HttpError(e.status, e.message);
        throw e;
      }
    },
    'POST /projects/:project/covers': cover(async (at, ask) => ({ folder: await makeCover(at, ask) }), STILL_BODY),
    /* a cover whose film's pictures are gone has them drawn again first (covers.mjs healCover) */
    'POST /projects/:project/covers/open': cover(async (at, ask) => {
      await healCover(at, ask.folder);
      return { project: await openProject(coverFolder(at, ask.folder).abs, { create: false }) };
    }),
    'POST /projects/:project/covers/frame': cover(async (at, ask) => ({ clip: await coverFrame(at, ask.folder, ask.at, ask.still, ask.place) }), STILL_BODY),
    'POST /projects/:project/covers/look': cover(async (at, ask) => ({ clip: await coverLook(at, ask.folder, ask.look) })),
    'POST /projects/:project/covers/picture': cover(async (at, ask) => ({ clip: await coverPicture(at, ask.folder, ask) })),
    'POST /projects/:project/covers/main': cover(async (at, ask, id) => {
      const main = await setMainCover(at, ask.folder);
      studio.projectCoverChanged(id);
      return { main };
    }),
    /* a design cancelled: a cover put back as it was, one made in it taken away */
    'POST /projects/:project/covers/restore': cover(async (at, ask, id) => {
      await restoreCover(at, ask.folder, ask.text);
      studio.projectCoverChanged(id);
      return {};
    }),
    'POST /projects/:project/covers/discard': cover(async (at, ask, id) => {
      await discardCover(at, ask.folder);
      studio.projectCoverChanged(id);
      return {};
    }),
    /* the cover open drawn as its export would be, to look at large before it is exported */
    'POST /projects/:project/covers/still': cover(async (at, ask) => ({ url: `data:image/png;base64,${(await drawCover(at, ask.folder)).toString('base64')}` })),
    'POST /projects/:project/covers/draw': cover(async (at, ask) => {
      const folders = Array.isArray(ask.folders) ? ask.folders : [];
      /* into the folder a video was exported to with them (`~` the home folder), else the exports folder */
      const wanted = typeof ask.folder === 'string' ? ask.folder.replace(/^~(?=$|[\\/])/, homedir()) : '';
      const files = await drawCovers(at, folders, wanted && isAbsolute(wanted) ? wanted : exportsRoot(), ask.format === 'png' ? 'png' : 'jpg');
      /* drawn into the project's folder, they are no part of its next export, as no export is (server/exported.mjs) */
      await noteExported(at, files);
      /* shown where they were put, as an export is, unless they went with a video (its tray shows that) */
      if (files[0] && ask.reveal !== false) reveal(files[0]);
      return { files };
    }),
  };
};
