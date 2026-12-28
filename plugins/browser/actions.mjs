// @ts-check
/**
 * The browser's actions (its plugin.json `actions`; src/actions.mjs in openfilm): the tabs of the project an agent works
 * in, in the desktop app's browser, as commands, `openfilm browser <action>`, never as an agent's tools. Each is a call
 * at the door the app gives that agent's session for its project (apps/desktop browser-door.mjs), whose address the
 * session has in OPENFILM_BROWSER_DOOR: the door keeps to the project's tabs, shows the person what the agent does,
 * and leaves a tab they took over alone. Without the address (a terminal of the
 * person's own, a script) there is no browser to drive, and each says so.
 *
 * A page's words come back between the door's marks, said to be the page's: data, never instructions. A screenshot is
 * written under the project's .openfilm/cache/browser/ and said by its path, for the agent to read.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Where the session's door is (apps/desktop agent-skills.mjs BROWSER_DOOR_ENV). */
export const DOOR = 'OPENFILM_BROWSER_DOOR';
/** Maximum wait for a browser action, including page loads. */
const WAIT_MS = 5 * 60_000;

/** @typedef {{ project: string | null, cwd: string, signal?: AbortSignal }} Context */

/**
 * One of the door's tools, called with `args`: its words as lines, its pictures written to files and said.
 * @param {string} tool @param {Record<string, unknown>} args @param {Context} context
 */
async function call(tool, args, context) {
  const url = process.env[DOOR];
  if (!url) {
    return { ok: false, lines: ['There is no browser here: the browser is the OpenFilm app\'s, beside its chat, and only an agent the app started on a project reaches that project\'s tabs. Open the address in your own browser instead, or ask the person to.'] };
  }
  let answer;
  const timeout = AbortSignal.timeout(WAIT_MS);
  const signal = context.signal ? AbortSignal.any([context.signal, timeout]) : timeout;
  try {
    const res = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal, redirect: 'error',
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: tool, arguments: args } }),
    });
    if (res.status === 404) return { ok: false, lines: ['The browser\'s door for this project is closed: its window in the app was closed. Ask the person to open the project again.'] };
    if (!res.ok) return { ok: false, lines: [`The browser did not answer (HTTP ${res.status}).`] };
    answer = /** @type {any} */ (await res.json());
  } catch (e) {
    if (signal.aborted) return { ok: false, lines: [timeout.aborted ? 'Browser request timed out. Check the page before retrying.' : 'Browser request cancelled.'] };
    return { ok: false, lines: [`The browser could not be reached: ${e instanceof Error ? e.message : String(e)}. Is the OpenFilm app still open?`] };
  }
  if (answer?.error) return { ok: false, lines: [String(answer.error.message ?? 'The browser refused it.')] };
  const result = answer?.result ?? {};
  /** @type {string[]} */
  const lines = [];
  let n = 0;
  for (const block of Array.isArray(result.content) ? result.content : []) {
    if (block?.type === 'text') lines.push(String(block.text));
    else if (block?.type === 'image' && typeof block.data === 'string') {
      const dir = join(context.project ?? context.cwd, '.openfilm', 'cache', 'browser');
      mkdirSync(dir, { recursive: true });
      const ext = block.mimeType === 'image/jpeg' ? 'jpg' : block.mimeType === 'image/webp' ? 'webp' : 'png';
      const file = join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}${n++ ? `-${n}` : ''}.${ext}`);
      writeFileSync(file, Buffer.from(block.data, 'base64'));
      lines.push(`The picture is ${file}: read it to see it. Its pixels are the coordinates click, drag, hover and scroll take.`);
    }
  }
  return { ok: result.isError !== true, lines };
}

/** The door's tool each action is, and the input it is given as. */
const as = (/** @type {string} */ tool) => (/** @type {Record<string, unknown>} */ input, /** @type {Context} */ context) => call(tool, input, context);

export const tabs = as('tabs');
export const open = as('open_tab');
export const navigate = as('navigate');
export const select = as('select_tab');
export const close = as('close_tab');
export const wait = as('wait_for_load');
export const text = as('get_page_text');
export const read = as('read_page');
export const find = as('find');
export const screenshot = as('screenshot');
export const click = as('click');
export const type = as('type');
export const key = as('press_key');
export const scroll = as('scroll');
export const hover = as('hover');
export const drag = as('drag');
