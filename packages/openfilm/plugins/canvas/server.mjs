// @ts-check
/**
 * The canvas's server code (studio/server/plugin-servers.mjs, plugin-hooks.mjs): no routes of its own yet (its boards'
 * are still Studio's, to move here: internal/plugin-system.md §12), and how its boards merge three ways, for the
 * kernel's history (an agent's turn undone, board-merge.mjs).
 */
import { mergeBoard } from './board-merge.mjs';

/** @type {import('../../studio/server/plugin-hooks.mjs').HistoryHooks} */
export const history = {
  merge: { '.film/canvas.json': mergeBoard, '.film/canvases/*.json': mergeBoard },
};

/** @returns {Record<string, import('../../studio/server/plugin-servers.mjs').PluginHandler>} */
export default () => ({});
