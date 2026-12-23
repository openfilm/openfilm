// @ts-check
/**
 * The canvas's actions (its plugin.json `actions`; src/actions.mjs in openfilm): the project's canvas read (`read`, what
 * `openfilm canvas` runs), steps taken on it (`apply`), and files put on it in a row (`add`), through the Studio running
 * (started when needed), by the plugin's own route (`agent`, server.mjs). An agent runs them as commands
 * (`openfilm canvas`, `openfilm canvas apply`, `openfilm canvas add`). What an agent adds is marked as its own (agentWho).
 */
import { agentWho, ensureStudio, post } from 'openfilm/plugin-command';
import { addSteps } from './add.mjs';

/** @typedef {{ project: string | null, cwd: string, say: (line: string) => void }} Context */
/** @typedef {{ ok: boolean, lines: string[], data?: unknown, usage?: boolean }} Answer */

/**
 * The board, or steps taken on it, all or none (boards.mjs applyCanvasOps): Studio shows them on the board at once.
 * @param {unknown[] | undefined} ops @param {Context} context @param {string} [named] the board, by its id or name
 * @param {string} [base] the rev the steps were made on (boards.mjs agentCanvasRoute)
 * @returns {Promise<Answer>}
 */
async function board(ops, { project, say }, named, base) {
  if (!project) return { ok: false, usage: true, lines: ['the canvas is a project\'s: run it in a film\'s folder; `openfilm open` makes one'] };
  const by = agentWho();
  const run = await ensureStudio(say);
  /* named in the address too: its server code answers it for that project (server.mjs) */
  const answer = await post(run, `/api/plugins/canvas/agent?project=${encodeURIComponent(project)}`, { folder: project, ...(ops === undefined ? {} : { ops, ...(base !== undefined ? { base } : {}) }), ...(by ? { by } : {}), ...(named ? { board: named } : {}) });
  if (answer?.stale) {
    return {
      ok: false,
      lines: [answer.text, JSON.stringify({ stale: true, board: answer.board?.id, base: answer.base, rev: answer.rev })],
      data: { stale: true, base: answer.base, rev: answer.rev, board: answer.board, canvas: answer.canvas },
    };
  }
  if (!answer?.ok) return { ok: false, usage: answer?.code === 2, lines: [answer?.text ?? answer?.error ?? 'Studio did not say how it went'] };
  /* which board this conversation works on, among the project's (boards.mjs boardFor): said, so it names another when the person means one */
  const on = answer.board ? `canvas ${answer.board.id}${answer.board.name ? ` ("${answer.board.name}")` : ''}` : 'the canvas';
  const others = (answer.boards ?? []).filter((/** @type {{ id: string }} */ b) => b.id !== answer.board?.id);
  const also = others.length ? ` The project's other canvases: ${others.map((/** @type {{ id: string, name?: string }} */ b) => `${b.id}${b.name ? ` ("${b.name}")` : ''}`).join(', ')}; name one with board to work there.` : '';
  if (ops === undefined) {
    const board = { ...answer.canvas, ...(answer.rev === undefined ? {} : { rev: answer.rev }) };
    return { ok: true, lines: [`On ${on}.${also}`, JSON.stringify(board, null, 1)], data: board };
  }
  const { nodes, edges } = answer.canvas;
  return { ok: true, lines: [`Done on ${on}${answer.added.length ? `: added ${answer.added.join(', ')}` : ''}. It has ${nodes.length} nodes and ${edges.length} wires; the person sees it now.`], data: { added: answer.added, ...(answer.rev === undefined ? {} : { rev: answer.rev }) } };
}

/** The board as JSON, with its rev. @param {{ board?: string }} input @param {Context} context */
export const read = (input, context) => board(undefined, context, input?.board);

/** Steps taken on the board, all or none, over base (the rev read). @param {{ steps: unknown[], board?: string, base?: string }} input @param {Context} context */
export const apply = ({ steps, board: named, base }, context) => board(steps, context, named, base);

/** Files of the project put on its conversation's board, in a row below what is there. @param {{ files: string[], board?: string }} input @param {Context} context */
export async function add({ files, board: named }, context) {
  const read = await board(undefined, context, named);
  if (!read.ok) return read;
  let steps;
  try { steps = await addSteps(/** @type {any} */ (read.data), /** @type {string} */ (context.project), files, { cwd: context.cwd }); }
  catch (e) { return { ok: false, lines: [`add: ${/** @type {Error} */ (e).message}`] }; }
  return board(steps, context, named, /** @type {any} */ (read.data)?.rev);
}
