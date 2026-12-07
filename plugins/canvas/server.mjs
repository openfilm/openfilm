// @ts-check
/**
 * The canvas's server code, run in the plugin host as every plugin's is but the libraries', anyone's alike
 * (studio/server/plugin-host.mjs; internal/plugin-spec.md §17.6). Answered under `/api/plugins/canvas/` while the
 * plugin is on, each request naming its project:
 *
 *   projects/<p>/boards[/<id>]           a project's boards: listed, made, read, written, renamed, deleted (boards.mjs)
 *   projects/<p>/made[/file | /bring]    what its nodes made, here or in every project; one's file; one brought here
 *                                        from another project (made.mjs)
 *   characters[/<id>[/files/<file>]]     the person's characters, the same in every project (characters.mjs);
 *   projects/<p>/characters[/<id>]       one kept from a project's pictures, one's pictures brought into it
 *   templates[/<id>]                     the person's templates (templates.mjs);
 *   projects/<p>/templates[/<id>]        one kept from a project's board, one laid down on it
 *   projects/<p>/examples/<example>      an example's board laid on the project's: its files copied into
 *                                        assets/examples/<example>/, the board naming them
 *   agent                                an agent's steps on its conversation's board (`openfilm canvas`, canvas.mjs),
 *                                        told to the page at once (`{ changed: true, board }`)
 *
 * Beside them, how its boards merge three ways, for the kernel's history (an agent's turn undone, board-merge.mjs),
 * and what its nodes made, for how Studio tells a file came to be (`made`, media-made.mjs): the kernel asks them of it in
 * the plugin host (its manifest's `hooks`).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { mergeBoard } from './board-merge.mjs';
import { CANVAS_FILE, agentCanvasRoute, canvasRoute, readCanvas } from './boards.mjs';
import { charactersRoute, projectCharactersRoute } from './characters.mjs';
import { canvasMadeRoute, readMade } from './made.mjs';
import { copyBoardInto, projectTemplatesRoute, templatesRoute } from './templates.mjs';

/** @type {import('openfilm/plugin-server').HistoryHooks} */
export const history = {
  merge: { '.openfilm/canvas.json': mergeBoard, '.openfilm/canvases/*.json': mergeBoard },
};

/** What its nodes made, as it noted it (made.mjs): how a file came to be, where Studio keeps no record of its own. */
export const made = (/** @type {string} */ root) => readMade(root);

/** @param {import('openfilm/plugin-server').PluginStudio} studio @returns {Record<string, import('openfilm/plugin-server').PluginHandler>} */
export default (studio) => {
  const root = async (/** @type {string} */ id) => (await studio.project(id)).path;
  /** A route of the modules', given the part of the address it reads: answered there, or none. */
  const answered = (/** @type {boolean | undefined | void} */ done) => {
    if (done === false) throw new studio.HttpError(404, 'no such API');
  };
  const board = (/** @type {string} */ id) => encodeURIComponent(id);
  return {
    'GET /projects/:project/boards': async ({ req, res, params }) => answered(await canvasRoute(req, res, await root(params.project), 'canvases')),
    'POST /projects/:project/boards': async ({ req, res, params }) => answered(await canvasRoute(req, res, await root(params.project), 'canvases')),
    'GET /projects/:project/boards/:board': async ({ req, res, params }) => answered(await canvasRoute(req, res, await root(params.project), `canvas/${board(params.board)}`)),
    'PUT /projects/:project/boards/:board': async ({ req, res, params }) => answered(await canvasRoute(req, res, await root(params.project), `canvas/${board(params.board)}`)),
    'PATCH /projects/:project/boards/:board': async ({ req, res, params }) => answered(await canvasRoute(req, res, await root(params.project), `canvases/${board(params.board)}`)),
    'DELETE /projects/:project/boards/:board': async ({ req, res, params }) => answered(await canvasRoute(req, res, await root(params.project), `canvases/${board(params.board)}`)),

    'GET /projects/:project/made': async ({ req, res, params, url }) => answered(await canvasMadeRoute(req, res, await root(params.project), 'canvas-made', url)),
    'GET /projects/:project/made/file': async ({ req, res, params, url }) => answered(await canvasMadeRoute(req, res, await root(params.project), 'canvas-made/file', url)),
    'POST /projects/:project/made/bring': async ({ req, res, params, url }) => answered(await canvasMadeRoute(req, res, await root(params.project), 'canvas-made/bring', url)),

    'GET /characters': ({ req, res }) => charactersRoute(req, res, []),
    'PATCH /characters/:id': ({ req, res, params }) => charactersRoute(req, res, [params.id]),
    'DELETE /characters/:id': ({ req, res, params }) => charactersRoute(req, res, [params.id]),
    'GET /characters/:id/files/:file': ({ req, res, params }) => charactersRoute(req, res, [params.id, 'files', params.file]),
    'POST /projects/:project/characters': async ({ req, res, params }) => answered(await projectCharactersRoute(req, res, await root(params.project), 'canvas-characters')),
    'POST /projects/:project/characters/:id': async ({ req, res, params }) => answered(await projectCharactersRoute(req, res, await root(params.project), `canvas-characters/${encodeURIComponent(params.id)}`)),

    'GET /templates': ({ req, res }) => templatesRoute(req, res, []),
    'DELETE /templates/:id': ({ req, res, params }) => templatesRoute(req, res, [params.id]),
    'POST /projects/:project/templates': async ({ req, res, params }) => answered(await projectTemplatesRoute(req, res, await root(params.project), 'canvas-templates')),
    'POST /projects/:project/templates/:id': async ({ req, res, params }) => answered(await projectTemplatesRoute(req, res, await root(params.project), `canvas-templates/${encodeURIComponent(params.id)}`)),

    'POST /projects/:project/examples/:example': async ({ params }) => {
      const folder = await studio.exampleFolder(params.example);
      if (!existsSync(join(folder, CANVAS_FILE))) throw new studio.HttpError(404, 'This example has no canvas.');
      return copyBoardInto(await root(params.project), folder, await readCanvas(folder), `assets/examples/${params.example}`);
    },

    'POST /agent': ({ req, res }) => agentCanvasRoute(req, res, (at, board) => studio.emit(at, { changed: true, board })),
  };
};
