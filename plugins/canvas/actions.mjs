// @ts-check
/**
 * The canvas's actions (its plugin.json `actions`; src/actions.mjs in openfilm): the project's canvas read (`read`, what
 * `openfilm canvas` runs), steps taken on it (`apply`), and files put on it in a row (`add`), through the Studio running
 * (started when needed), by the plugin's own route (`agent`, server.mjs). An agent runs them as commands
 * (`openfilm canvas`, `openfilm canvas apply`, `openfilm canvas add`, `openfilm canvas save-library`). What an agent adds is marked as its own (agentWho).
 */
import { existsSync, realpathSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { agentWho, ensureStudio, post } from 'openfilm/plugin-command';
import { addSteps } from './add.mjs';
import { homeOf } from './home.mjs';
import { checkSaveLibraryInput, saveLibraryProjectPaths } from './save-library.mjs';

/** @typedef {{ project: string | null, cwd: string, say: (line: string) => void }} Context */
/** @typedef {{ ok: boolean, lines: string[], data?: unknown, usage?: boolean }} Answer */

/**
 * The board, or steps taken on it, all or none (boards.mjs applyCanvasOps): Studio shows them on the board at once.
 * @param {unknown[] | undefined} ops @param {Context} context @param {string} [named] the board, by its id or name
 * @param {string} [base] the rev the steps were made on (boards.mjs agentCanvasRoute)
 * @param {boolean} [flush] wait for the visible version before copying a node
 * @returns {Promise<Answer>}
 */
async function board(ops, { project, say }, named, base, flush = false) {
  if (!project) return { ok: false, usage: true, lines: ['the canvas is a project\'s: run it in a film\'s folder; `openfilm open` makes one'] };
  const by = agentWho();
  const run = await ensureStudio(say);
  /* named in the address too: its server code answers it for that project (server.mjs) */
  const answer = await post(run, `/api/plugins/canvas/agent?project=${encodeURIComponent(project)}`, { folder: project, ...(flush ? { flush } : {}), ...(ops === undefined ? {} : { ops, ...(base !== undefined ? { base } : {}) }), ...(by ? { by } : {}), ...(named ? { board: named } : {}) });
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

/**
 * A GET to Studio with the key this caller runs with (`ensureStudio` already gave an agent the agents' key, never the
 * person's when it runs as one). Answers JSON or throws with Studio's reason.
 * @param {{ origin: string, key: string }} run @param {string} route
 */
async function getJson(run, route) {
  const res = await fetch(`${run.origin}${route}`, { headers: { 'x-studio-key': run.key } });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.error ?? `Studio answered ${res.status}`);
  return body;
}

/**
 * Save project files (or the files canvas nodes currently show) into the person's library (Saved), as copies, the
 * same as the canvas's right-click Save to Library: Studio's `POST /api/projects/<id>/saved` does the copy, and a
 * library folder named in `into` must already exist (it is never created here). Nothing is sent until every file and
 * the target folder check out, so a bad item saves none.
 * Passed on the command line as repeated --files / --nodes (or a JSON list each); positional words are refused so
 * an extra bare word never overwrites part of the list.
 * @param {{ files?: string[], nodes?: string[], into?: string, board?: string }} input
 * @param {Context} context
 * @returns {Promise<Answer>}
 */
export async function saveLibrary(input, context) {
  const { project, cwd, say } = context;
  if (!project) return { ok: false, usage: true, lines: ['the canvas is a project\'s: run it in a film\'s folder; `openfilm open` makes one'] };
  /** @type {ReturnType<typeof checkSaveLibraryInput>} */
  let plan;
  try { plan = checkSaveLibraryInput(input ?? {}); }
  catch (e) { return { ok: false, usage: true, lines: [`save-library: ${e instanceof Error ? e.message : String(e)}`] }; }

  try {
    const run = await ensureStudio(say);
    const home = homeOf(project);
    let canvas;
    if (plan.nodes) {
      const read = await board(undefined, context, plan.board, undefined, true);
      if (!read.ok) return read;
      canvas = /** @type {{ nodes?: any[] }} */ (read.data);
    }
    let files;
    try { files = saveLibraryProjectPaths(plan, { cwd, home, canvas }); }
    catch (e) { return { ok: false, lines: [`save-library: ${e instanceof Error ? e.message : String(e)} (nothing was saved)`] }; }

    const missing = [];
    for (const rel of files) {
      const st = await stat(join(home.root, ...rel.split('/'))).catch(() => null);
      if (!st?.isFile()) missing.push(rel);
      else if (!st.size) return { ok: false, lines: [`save-library: the file is empty: ${rel} (nothing was saved)`] };
    }
    if (missing.length) return { ok: false, lines: [`save-library: no file in the project at ${missing.join(', ')} (nothing was saved)`] };

    if (plan.into !== undefined) {
      const loc = await getJson(run, '/api/locations');
      const savedRoot = loc?.saved?.path;
      if (typeof savedRoot !== 'string') return { ok: false, lines: ['save-library: Studio did not say where the library folder is (nothing was saved)'] };
      const parts = plan.into.split('/').slice(1);
      const dir = join(savedRoot, ...parts);
      const st = await stat(dir).catch(() => null);
      /* A bundle folder (it has saved.json) holds one saved clip or page, not loose files of its own. */
      if (!st?.isDirectory() || parts.some((_, i) => existsSync(join(savedRoot, ...parts.slice(0, i + 1), 'saved.json')))) {
        return { ok: false, lines: [`save-library: ${plan.into} is not an existing folder in the library (nothing was saved). Pick an existing folder, create one in Library first, or omit --into for the default place.`] };
      }
    }

    const list = await getJson(run, '/api/projects?all=1');
    const rootReal = realpathSync(home.root);
    const found = (Array.isArray(list?.projects) ? list.projects : []).find((/** @type {any} */ p) => {
      try { return p && typeof p.path === 'string' && realpathSync(resolve(p.path)) === rootReal; } catch { return false; }
    });
    let projectId = found?.id;
    if (typeof projectId !== 'string' || !projectId) {
      /* A project folder Studio has not listed yet (e.g. a fresh canvas project): open it as a project without touching any window. */
      const opened = await post(run, '/api/projects', { path: home.root, create: false });
      projectId = opened?.project?.id;
    }
    if (typeof projectId !== 'string' || !projectId) {
      return { ok: false, lines: [`save-library: Studio does not know the project at ${home.root}; run openfilm open there first (nothing was saved)`] };
    }

    const answer = await post(run, `/api/projects/${encodeURIComponent(projectId)}/saved`, {
      files: files.map((path) => ({ path, name: posix.basename(path) })),
      ...(plan.into !== undefined ? { into: plan.into } : {}),
    });
    const paths = Array.isArray(answer?.paths) ? answer.paths.filter((/** @type {unknown} */ p) => typeof p === 'string') : null;
    if (!paths || paths.length !== files.length) {
      return { ok: false, lines: [`save-library: ${answer?.error ?? 'Studio did not save all the files to the library; check the library folder and try again'}`] };
    }
    return {
      ok: true,
      lines: [`Saved ${paths.length} to the library (independent copies; the project's files are unchanged):`, ...paths.map((p) => `  ${p}`)],
      data: { paths },
    };
  } catch (e) {
    return { ok: false, lines: [`save-library: ${e instanceof Error ? e.message : String(e)}`] };
  }
}
