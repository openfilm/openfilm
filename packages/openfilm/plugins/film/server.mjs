// @ts-check
/**
 * The film library's server code (studio/server/plugin-servers.mjs, plugin-hooks.mjs): no routes of its own yet (the
 * film's are still Studio's, to move here: internal/plugin-system.md §12), and what it tells the kernel's version
 * history of the film (history.mjs here).
 */
export { history } from './history.mjs';

/** @returns {Record<string, import('../../studio/server/plugin-servers.mjs').PluginHandler>} */
export default () => ({});
