// @ts-check
/**
 * The film library's server code (studio/server/plugin-servers.mjs, plugin-hooks.mjs), answered under
 * `/api/plugins/film/` while a plugin that needs the film is on, and what it tells the kernel's version history of the
 * film (history.mjs here):
 *
 *   projects/<p>/film            POST → { rev }: the film started as it is, empty (the edit's "Start a film"),
 *                                film.html written in a project with no film yet, nothing done to one that has one
 *   projects/<p>/edit            POST { base, ops, undo? } → { text, rev, value, doc, rebased }: the film changed by
 *                                ops (film.mjs), from the revision the person saw (409 with the film as it is now when
 *                                that is out of date, 422 when the edit cannot be)
 *   projects/<p>/markers         its markers (markers.mjs): GET → { markers }, PUT { markers } → { markers }, the whole
 *                                list as kept
 *   projects/<p>/settings        the editor's settings of the film (frame rate, tracks' names and heights, motion
 *                                blur): GET → { settings }, PATCH → { settings } (null takes one away)
 *   projects/<p>/films           a compound clip's film: POST { name, film } → { folder }, written in a folder of its
 *                                own under parts/ as it is made; GET ?folder= → { film }, read as it is taken apart
 *   projects/<p>/films/open      POST { folder } → { project }: one opened to edit, a project of its own served from
 *                                this one's folder
 *   projects/<p>/covers[/…]      the film's covers, each a film of one frame under covers/: GET → { covers, main,
 *                                looks, made }; POST to make one (from a moment of the film, a picture, a color, a look
 *                                or another cover); `open` (to edit, as a compound clip's film), `frame`, `look`,
 *                                `picture` (given another), `main` (made the film's own), `restore` and `discard` (a
 *                                design cancelled), `draw` (drawn as pictures, into a folder or the exports folder)
 *
 * The film's other routes are still Studio's, moving here one by one (internal/plugin-system.md §12).
 */
import { statSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import {
  COVERS, EditError, FILM_FILE, FRAME_RATES, changeProjectFilm, compoundOuter, editProjectFilm, patchProjectSettings, readPartFilm, readProjectFilm,
  readProjectSettings, settleProjectFilm, writePartFilm,
} from 'openfilm/film-core';
import {
  CoverFilmError, coverFolder, coverFrame, coverLook, coverLooks, coverPicture, discardCover, drawCovers, listCovers, mainCover, madeCoverPictures,
  makeCover, restoreCover, setMainCover, warmFilmPoster,
} from 'openfilm/film-server';
import { exportsRoot, openProject, reveal } from 'openfilm/plugin-server';
import { readMarkers, writeMarkers } from './markers.mjs';

export { history } from './history.mjs';
export { watch } from './watch.mjs';

/**
 * What a project's page is given of its film as it opens (plugin-hooks.mjs `opened`): the film as it reads now, the
 * person's edits kept over an agent's write (film.mjs settleProjectFilm: text, rev, value, doc, problems); `filmMissing`
 * when film.html is not there (read as an empty film, see watch.mjs `film-missing`); `outer`, the project a compound
 * clip's or a cover's film is part of, which its editor goes back to. A film with clips gets its poster drawn ahead, so
 * its card in the projects list has a picture before the list first shows it.
 * @param {string} root @param {{ folder: string }} context
 */
export async function opened(root, { folder }) {
  const film = await settleProjectFilm(root);
  if (film.doc?.tracks.some((t) => t.clips.length)) warmFilmPoster(root, folder);
  const outer = await outerOf(root);
  const missing = !statSync(join(root, FILM_FILE), { throwIfNoEntry: false })?.isFile();
  return { ...film, ...(missing ? { filmMissing: true } : {}), ...(outer ? { outer } : {}) };
}

/** The project a compound clip's or a cover's film (its folder `path`) is part of, the one right around it; null for one that is none's. @param {string} path */
async function outerOf(path) {
  if (compoundOuter(path) === resolve(path)) return null;
  const around = dirname(dirname(resolve(path)));
  const found = await openProject(around, { create: false }).catch(() => null);
  const kind = basename(dirname(resolve(path))) === COVERS ? 'cover' : 'part';
  return found ? { id: found.id, name: found.name ?? basename(around), folder: basename(resolve(path)), kind } : null;
}

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * What a cover's route is asked.
 * @typedef {{ folder?: unknown, folders?: unknown, at?: unknown, picture?: unknown, color?: unknown, look?: unknown, name?: unknown, stage?: unknown, from?: unknown, format?: unknown, reveal?: unknown, text?: unknown }} CoverAsk
 */

/** @param {import('openfilm/plugin-server').PluginStudio} studio @returns {Record<string, import('openfilm/plugin-server').PluginHandler>} */
export default (studio) => {
  const root = async (/** @type {string} */ id) => (await studio.project(id)).path;
  /** A cover's route: its refusals (covers.mjs CoverFilmError) as the HTTP errors they are. */
  const cover = (/** @type {(at: string, ask: CoverAsk) => Promise<unknown>} */ answer) =>
    /** @type {import('openfilm/plugin-server').PluginHandler} */ (async ({ req, params }) => {
      const at = await root(params.project);
      const ask = /** @type {CoverAsk} */ (await studio.readJson(req));
      try {
        return await answer(at, ask);
      } catch (e) {
        if (e instanceof CoverFilmError) throw new studio.HttpError(e.status, e.message);
        throw e;
      }
    });
  return {
    /* the film started as it is, empty: film.html written in a project with no film yet (src/project-folder.mjs),
       nothing done to one that has a film. Answers its revision */
    'POST /projects/:project/film': async ({ params }) => {
      const at = await root(params.project);
      const done = await changeProjectFilm(at, (value, current) => (current.text.trim() ? null : { value }));
      return { rev: done?.rev ?? (await readProjectFilm(at)).rev };
    },
    'POST /projects/:project/edit': async ({ req, params }) => {
      const at = await root(params.project);
      const { base = null, ops, undo } = /** @type {{ base?: string | null, ops?: import('openfilm/film-core').Op[], undo?: boolean }} */ (await studio.readJson(req));
      try {
        return await editProjectFilm(at, base, ops ?? [], { undo: undo === true });
      } catch (e) {
        if (!(e instanceof EditError)) throw e;
        /* the person's view is out of date or the edit cannot be: the film as it is now goes with the reason */
        const now = await readProjectFilm(at);
        throw new studio.HttpError(e.kind === 'conflict' ? 409 : 422, e.message, { rev: now.rev, doc: now.doc });
      }
    },
    'GET /projects/:project/markers': async ({ params }) => ({ markers: await readMarkers(await root(params.project)) }),
    'PUT /projects/:project/markers': async ({ req, params }) => {
      const body = await studio.readJson(req);
      if (!isRecord(body)) throw new studio.HttpError(400, 'which markers? { markers }');
      return { markers: await writeMarkers(await root(params.project), body.markers) };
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
      const { name, film } = /** @type {{ name?: string, film?: import('openfilm/film-core').FilmValue }} */ (await studio.readJson(req));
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
    'POST /projects/:project/covers': cover(async (at, ask) => ({ folder: await makeCover(at, ask) })),
    'POST /projects/:project/covers/open': cover(async (at, ask) => ({ project: await openProject(coverFolder(at, ask.folder).abs, { create: false }) })),
    'POST /projects/:project/covers/frame': cover(async (at, ask) => ({ clip: await coverFrame(at, ask.folder, ask.at) })),
    'POST /projects/:project/covers/look': cover(async (at, ask) => ({ clip: await coverLook(at, ask.folder, ask.look) })),
    'POST /projects/:project/covers/picture': cover(async (at, ask) => ({ clip: await coverPicture(at, ask.folder, ask) })),
    'POST /projects/:project/covers/main': cover(async (at, ask) => ({ main: await setMainCover(at, ask.folder) })),
    /* a design cancelled: a cover put back as it was, one made in it taken away */
    'POST /projects/:project/covers/restore': cover(async (at, ask) => { await restoreCover(at, ask.folder, ask.text); return {}; }),
    'POST /projects/:project/covers/discard': cover(async (at, ask) => { await discardCover(at, ask.folder); return {}; }),
    'POST /projects/:project/covers/draw': cover(async (at, ask) => {
      const folders = Array.isArray(ask.folders) ? ask.folders : [];
      /* into the folder a video was exported to with them (`~` the home folder), else the exports folder */
      const wanted = typeof ask.folder === 'string' ? ask.folder.replace(/^~(?=$|[\\/])/, homedir()) : '';
      const files = await drawCovers(at, folders, wanted && isAbsolute(wanted) ? wanted : exportsRoot(), ask.format === 'png' ? 'png' : 'jpg');
      /* shown where they were put, as an export is, unless they went with a video (its tray shows that) */
      if (files[0] && ask.reveal !== false) reveal(files[0]);
      return { files };
    }),
  };
};
