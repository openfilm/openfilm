// @ts-check
/**
 * The canvas's actions (its plugin.json `actions`; src/actions.mjs in openfilm): the project's canvas read (`read`, what
 * `openfilm canvas` runs), steps taken on it (`apply`), and files put on it in a row (`add`), through the Studio running
 * (started when needed), by the plugin's own route (`agent`, server.mjs). An agent calls them as tools
 * (`canvas_read`, `canvas_apply`, `canvas_add`). What an agent adds is marked as its own (agentWho).
 */
import { agentWho, ensureStudio, post } from 'openfilm/plugin-command';
import { addSteps } from './add.mjs';

/** @typedef {{ project: string | null, cwd: string, say: (line: string) => void }} Context */
/** @typedef {{ ok: boolean, lines: string[], data?: unknown, usage?: boolean }} Answer */

/**
 * The board, or steps taken on it, all or none (boards.mjs applyCanvasOps): Studio shows them on the board at once.
 * @param {unknown[] | undefined} ops @param {Context} context @returns {Promise<Answer>}
 */
async function board(ops, { project, say }) {
  if (!project) return { ok: false, usage: true, lines: ['the canvas is a project\'s: run it in a film\'s folder; `openfilm open` makes one'] };
  const by = agentWho();
  const run = await ensureStudio(say);
  const answer = await post(run, '/api/plugins/canvas/agent', { folder: project, ...(ops === undefined ? {} : { ops }), ...(by ? { by } : {}) });
  if (!answer?.ok) return { ok: false, usage: answer?.code === 2, lines: [answer?.text ?? answer?.error ?? 'Studio did not say how it went'] };
  if (ops === undefined) return { ok: true, lines: [JSON.stringify(answer.canvas, null, 1)], data: answer.canvas };
  const { nodes, edges } = answer.canvas;
  return { ok: true, lines: [`Done${answer.added.length ? `: added ${answer.added.join(', ')}` : ''}. The board has ${nodes.length} nodes and ${edges.length} wires; the person sees it now.`], data: { added: answer.added } };
}

/** The board as JSON. @param {Record<string, never>} _input @param {Context} context */
export const read = (_input, context) => board(undefined, context);

/** Steps taken on the board, all or none. @param {{ steps: unknown[] }} input @param {Context} context */
export const apply = ({ steps }, context) => board(steps, context);

/** Files of the project put on the board the person has open, in a row below what is there. @param {{ files: string[] }} input @param {Context} context */
export async function add({ files }, context) {
  const read = await board(undefined, context);
  if (!read.ok) return read;
  let steps;
  try { steps = await addSteps(/** @type {any} */ (read.data), /** @type {string} */ (context.project), files, { cwd: context.cwd }); }
  catch (e) { return { ok: false, lines: [`add: ${/** @type {Error} */ (e).message}`] }; }
  return board(steps, context);
}
