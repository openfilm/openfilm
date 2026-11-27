// @ts-check
/**
 * The film library's server code (studio/server/plugin-servers.mjs, plugin-hooks.mjs), answered under
 * `/api/plugins/film/` while a plugin that needs the film is on, and what it tells the kernel's version history of the
 * film (history.mjs here):
 *
 *   projects/<p>/markers     its markers (markers.mjs): GET → { markers }, PUT { markers } → { markers }, the whole list
 *                            as kept
 *   projects/<p>/settings    the editor's settings of the film (frame rate, tracks' names and heights, motion blur):
 *                            GET → { settings }, PATCH → { settings } (null takes one away)
 *
 * The film's other routes are still Studio's, moving here one by one (internal/plugin-system.md §12).
 */
import { FRAME_RATES, patchProjectSettings, readProjectSettings } from 'openfilm/film-core';
import { readMarkers, writeMarkers } from './markers.mjs';

export { history } from './history.mjs';

/** @param {unknown} v @returns {v is Record<string, unknown>} */
const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

/** @param {import('openfilm/plugin-server').PluginStudio} studio @returns {Record<string, import('openfilm/plugin-server').PluginHandler>} */
export default (studio) => {
  const root = async (/** @type {string} */ id) => (await studio.project(id)).path;
  return {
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
  };
};
