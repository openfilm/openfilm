// @ts-check
/**
 * The canvas's server code, run in the plugin host as every plugin's is but the libraries', anyone's alike
 * (studio/server/plugin-host.mjs; internal/plugin-spec.md §17.6). Answered under `/api/plugins/canvas/` while the
 * plugin is on, each request naming its project:
 *
 *   projects/<p>/boards[/<id>]           a project's boards: listed, made, read, written, renamed, deleted (boards.mjs)
 *   projects/<p>/made[/file | /bring]    what its nodes made, here or in every project; one's file; one brought here
 *                                        from another project (made.mjs)
 *   projects/<p>/files?path=…            the project's media on its boards that the page's own list has not (another
 *                                        timeline's own: home.mjs filesOf)
 *   characters[/<id>[/files/<file>]]     the person's characters, the same in every project (characters.mjs);
 *   projects/<p>/characters[/<id>]       one kept from a project's pictures, one's pictures brought into it
 *   templates[/<id>]                     the person's templates (templates.mjs);
 *   projects/<p>/templates[/<id>]        one kept from a project's board, one laid down on it
 *   projects/<p>/samples                 a finished template's board, its files (samples/) copied into the project
 *   projects/<p>/examples/<example>      an example's board laid on the project's: its files copied into
 *                                        assets/examples/<example>/, the board naming them
 *   agent                                an agent's steps on its conversation's board (`openfilm canvas`, canvas.mjs),
 *                                        told to the page at once (`{ changed: true, board }`)
 *
 * A project's canvases are the project's, whichever of its timelines (a part of it, a project of its own to Studio) the
 * request names: kept in the project's folder, the outermost, its files named as the part names them (home.mjs); what a
 * part kept before is brought in first (adopt.mjs).
 *
 * Beside them, how its boards merge three ways, for the kernel's history (an agent's turn undone, board-merge.mjs),
 * and what its nodes made, for how Studio tells a file came to be (`made`, media-made.mjs): the kernel asks them of it in
 * the plugin host (its manifest's `hooks`).
 */
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { listProjects, readJson } from 'openfilm/plugin-server';
import { adoptPartBoards } from './adopt.mjs';
import { mergeBoard } from './board-merge.mjs';
import { CANVAS_FILE, agentCanvasRoute, boardPageSeen, canvasRoute, noteBoardFlushAck, readCanvas, requestBoardFlush, viewersOf } from './boards.mjs';
import { charactersRoute, projectCharactersRoute } from './characters.mjs';
import { filesOf, homeOf, named, namingOf } from './home.mjs';
import { canvasMadeRoute, madeFor } from './made.mjs';
import { copyBoardInto, projectTemplatesRoute, templatesRoute } from './templates.mjs';

/** the files of the templates that come finished (lib/canvas-templates `made`) */
const SAMPLES = fileURLToPath(new URL('./samples', import.meta.url));

/** @type {import('openfilm/plugin-server').HistoryHooks} */
export const history = {
  merge: { '.openfilm/canvas.json': mergeBoard, '.openfilm/canvases/*.json': mergeBoard },
};

/** What its nodes made, as it noted it (made.mjs): how a file came to be, where Studio keeps no record of its own; for a
    timeline, the project's, named from there. */
export const made = (/** @type {string} */ root) => madeFor(root);

/** @param {import('openfilm/plugin-server').PluginStudio} studio @returns {Record<string, import('openfilm/plugin-server').PluginHandler>} */
export default (studio) => {
  /** @type {Map<string, string>} the id of each project folder asked for through one of its parts */
  const ids = new Map();
  /* the project's boards, whichever part of it is asked for (home.mjs), what a part kept brought in first */
  const home = async (/** @type {string} */ id) => {
    const asked = await studio.project(id);
    const at = homeOf(asked.path);
    if (!at.part) ids.set(at.root, asked.id);
    else if (!ids.has(at.root)) {
      const found = (await listProjects()).find((p) => resolve(p.path) === at.root);
      if (found) ids.set(at.root, found.id);
    }
    await adoptPartBoards(at.root);
    return { ...at, ...(ids.has(at.root) ? { project: ids.get(at.root) } : {}) };
  };
  /** A route of the modules' for the project `id`, given its home and the part of the address it reads: answered there, or none. */
  const answer = async (/** @type {string} */ id, /** @type {(at: import('./home.mjs').Home) => Promise<boolean | undefined | void>} */ route) => {
    if ((await route(await home(id))) === false) throw new studio.HttpError(404, 'no such API');
  };
  const board = (/** @type {string} */ id) => encodeURIComponent(id);
  return {
    'GET /projects/:project/boards': ({ req, res, params }) => answer(params.project, (at) => canvasRoute(req, res, at.root, 'canvases', at)),
    'POST /projects/:project/boards': ({ req, res, params }) => answer(params.project, (at) => canvasRoute(req, res, at.root, 'canvases', at)),
    'GET /projects/:project/boards/:board': ({ req, res, params }) => answer(params.project, (at) => canvasRoute(req, res, at.root, `canvas/${board(params.board)}`, at)),
    'PUT /projects/:project/boards/:board': ({ req, res, params }) => answer(params.project, (at) => canvasRoute(req, res, at.root, `canvas/${board(params.board)}`, at)),
    'PATCH /projects/:project/boards/:board': ({ req, res, params }) => answer(params.project, (at) => canvasRoute(req, res, at.root, `canvases/${board(params.board)}`, at)),
    'DELETE /projects/:project/boards/:board': ({ req, res, params }) => answer(params.project, (at) => canvasRoute(req, res, at.root, `canvases/${board(params.board)}`, at)),

    'GET /projects/:project/made': ({ req, res, params, url }) => answer(params.project, (at) => canvasMadeRoute(req, res, at.root, 'canvas-made', url, at)),
    'GET /projects/:project/made/file': ({ req, res, params, url }) => answer(params.project, (at) => canvasMadeRoute(req, res, at.root, 'canvas-made/file', url, at)),
    'POST /projects/:project/made/bring': ({ req, res, params, url }) => answer(params.project, (at) => canvasMadeRoute(req, res, at.root, 'canvas-made/bring', url, at)),
    'GET /projects/:project/files': async ({ params, url }) => ({ files: await filesOf(await home(params.project), url.searchParams.getAll('path')) }),

    'GET /characters': ({ req, res }) => charactersRoute(req, res, []),
    'PATCH /characters/:id': ({ req, res, params }) => charactersRoute(req, res, [params.id]),
    'DELETE /characters/:id': ({ req, res, params }) => charactersRoute(req, res, [params.id]),
    'GET /characters/:id/files/:file': ({ req, res, params }) => charactersRoute(req, res, [params.id, 'files', params.file]),
    'POST /projects/:project/characters': ({ req, res, params }) => answer(params.project, (at) => projectCharactersRoute(req, res, at.root, 'canvas-characters', at)),
    'POST /projects/:project/characters/:id': ({ req, res, params }) => answer(params.project, (at) => projectCharactersRoute(req, res, at.root, `canvas-characters/${encodeURIComponent(params.id)}`, at)),

    'GET /templates': ({ req, res }) => templatesRoute(req, res, []),
    'DELETE /templates/:id': ({ req, res, params }) => templatesRoute(req, res, [params.id]),
    'POST /projects/:project/templates': ({ req, res, params }) => answer(params.project, (at) => projectTemplatesRoute(req, res, at.root, 'canvas-templates', at)),
    'POST /projects/:project/templates/:id': ({ req, res, params }) => answer(params.project, (at) => projectTemplatesRoute(req, res, at.root, `canvas-templates/${encodeURIComponent(params.id)}`, at)),

    /* a finished template of OpenFilm's: the page has its board, in the person's words; its files are copied in here */
    'POST /projects/:project/samples': async ({ req, params }) => {
      const at = await home(params.project);
      return named(await copyBoardInto(at.root, SAMPLES, await readJson(req), 'assets/samples'), namingOf(at).out);
    },

    'POST /projects/:project/examples/:example': async ({ params }) => {
      const folder = await studio.exampleFolder(params.example);
      if (!existsSync(join(folder, CANVAS_FILE))) throw new studio.HttpError(404, 'This example has no canvas.');
      const at = await home(params.project);
      return named(await copyBoardInto(at.root, folder, await readCanvas(folder), `assets/examples/${params.example}`), namingOf(at).out);
    },

    /* one route for an open page's signals: register ({ board, viewerId }), leave ({ leave: true }), or flush ack ({ token, ok }) */
    'POST /projects/:project/board-page': async ({ req, params }) => {
      const b = /** @type {{ token?: unknown, board?: unknown, viewerId?: unknown, leave?: unknown, ok?: unknown, text?: unknown }} */ (await readJson(req, 64 * 1024));
      const root = (await home(params.project)).root;
      if (b?.token !== undefined) return { ok: noteBoardFlushAck(root, String(b.token), String(b.board ?? ''), String(b.viewerId ?? ''), b.ok === true, String(b.text ?? '')) };
      boardPageSeen(root, String(b?.board ?? ''), String(b?.viewerId ?? ''), b?.leave === true);
      return { ok: true };
    },

    /* what an agent changed is told to the pages of the project and of each of its timelines that show its canvas: the
       same boards */
    'POST /agent': ({ req, res }) => agentCanvasRoute(req, res, (root, board) => {
      for (const folder of new Set([root, ...viewersOf(root)])) studio.emit(folder, { changed: true, board });
    }, { ready: adoptPartBoards, flush: (root, board) => requestBoardFlush(root, board, (f, d) => studio.emit(f, d)) }),
  };
};
