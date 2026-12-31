// @ts-check
/**
 * A plugin's actions: what it does for others, declared once in its manifest (`actions`, openfilm.schema.json), which
 * OpenFilm makes into each way to ask for it: a tool an agent calls (`openfilm mcp`, src/mcp-server.mjs), a command
 * (`openfilm <plugin> <action> …`), and a call from a page or from another
 * plugin (Studio's `/api/actions`). Each way checks the same input by the same schema, runs the same code and gives the
 * same answer, as the code editors and agents' tool protocols do: one declaration, every entry generated from it.
 *
 *   "actions": {
 *     "add": {
 *       "title": { "en": "Put into the film", "zh-CN": "放进片子" },
 *       "description": "What it does and when, said for an agent.",
 *       "effects": "write",
 *       "input": { "type": "object", "properties": { "files": { "type": "array", "items": { "type": "string" } } }, "required": ["files"] },
 *       "args": ["files"],
 *       "run": "add.mjs#add"
 *     }
 *   }
 *
 * - `effects`: what asking for it does. `read`, nothing; `write`, it changes the project (the version history takes it
 *   back); `spend`, it costs money; `send`, it sends something out of the computer. Studio runs the latter two
 *   for a desktop agent within the project where the plugin is enabled. Manual callers supply `confirmed`.
 *   Paid video generation has its own confirmation at the media service boundary.
 * - `input`: a JSON Schema of an object, checked before it runs (src/json-schema.mjs).
 * - `args`: as a command, its words, in order, are these fields of the input (the last an array takes the rest); any
 *   field is `--field value` too, and `--json '{…}'` the input whole.
 * - `run`: a module of its folder and the function it exports (`file.mjs#name`, `default` without one):
 *   `async (input, context) => answer`; `context`: `{ project, folder, cwd, run, say, signal }` (the project around, null
 *   for none; its own folder; where it was asked from; how `openfilm` is typed; a line said meanwhile, on stderr; aborted
 *   when whoever asked no longer wants it, where they can say so). The answer: `{ ok, lines, data?, pictures? }`: lines for a person or an agent, data for a caller that reads it; the
 *   files of the pictures it made, for an agent that cannot open a path (src/mcp-server.mjs shows them to it);
 *   `usage: true` when what was asked is wrong (a command's status 2).
 * - `default`: `openfilm <plugin>` with no action named runs it.
 * - `where`: `terminal`, an action an agent has only in a terminal: in the app the person does it in Studio, so an
 *   agent there has no such command (src/action-cli.mjs). None of OpenFilm's own has it: the film's render was one
 *   (12-08) until people whose Export failed needed an agent in the app to render for them (12-10). `app`, one that works
 *   only for an agent the app started (the browser's: its tabs are beside that agent's chat): an agent outside is not
 *   offered it (src/mcp-server.mjs), nor the skill of a plugin with no other (src/skills.mjs promptSkills).
 *
 * OpenFilm's own plugins' actions run in this process; one someone made runs apart (src/action-run.mjs), only while it
 * is on, as its commands did.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { checkJson } from './json-schema.mjs';
import { nodeProgram } from './node-program.mjs';
import { isName } from './plugin-rules.mjs';
import { whereNow } from './system-prompt.mjs';

/** What asking for an action does. */
export const EFFECTS = /** @type {const} */ (['read', 'write', 'spend', 'send']);

/**
 * @typedef {{
 *   id: string, plugin: string, name: string, title: Record<string, string>, description: string,
 *   effects: 'read' | 'write' | 'spend' | 'send', input: Record<string, any>, args: string[],
 *   run: { file: string, export: string }, default?: true, where?: 'terminal' | 'app', folder: string, own: boolean,
 * }} Action
 *   `id`: `<plugin>.<name>`; `where`: only an agent there has it (the app's own, or one in a terminal or outside); `folder`: its plugin's; `own`: one of OpenFilm's own plugins' (run in this process)
 * @typedef {{ ok: boolean, lines: string[], data?: unknown, usage?: boolean, written?: string[], pictures?: string[] }} Answer
 */

const byLanguage = (/** @type {unknown} */ v) => (typeof v === 'string' && v.trim() ? { en: v.trim().slice(0, 200) }
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k, s]) => /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(k) && typeof s === 'string' && s.trim()).map(([k, s]) => [k, s.trim().slice(0, 200)])) : {});
const RUN = /^(?!.*(^|\/)\.\.(\/|$))[\w./-]{1,200}\.(mjs|js)(#[A-Za-z_$][\w$]*)?$/;

/**
 * A plugin's actions as its manifest says them, each checked; one not as it must be is left out.
 * @param {unknown} raw its manifest's `actions` @param {string} plugin its id or uid @param {string} folder its folder
 * @param {{ own?: boolean }} [o] @returns {Action[]}
 */
export function actionsOf(raw, plugin, folder, { own = false } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return [];
  return Object.entries(/** @type {Record<string, any>} */ (raw)).flatMap(([name, a]) => {
    if (!isName(name) || !a || typeof a !== 'object') return [];
    const title = byLanguage(a.title);
    const description = typeof a.description === 'string' ? a.description.trim().slice(0, 1000) : '';
    if (!Object.keys(title).length || !description || !EFFECTS.includes(a.effects) || typeof a.run !== 'string' || !RUN.test(a.run)) return [];
    const input = a.input && typeof a.input === 'object' && !Array.isArray(a.input) && a.input.type === 'object' ? a.input : { type: 'object', properties: {}, additionalProperties: false };
    const [file, exported = 'default'] = a.run.split('#');
    const args = Array.isArray(a.args) ? a.args.filter((/** @type {unknown} */ f) => typeof f === 'string' && f in (input.properties ?? {})).slice(0, 8) : [];
    /** @type {Action} */
    const action = { id: `${plugin}.${name}`, plugin, name, title, description, effects: a.effects, input, args, run: { file: join(folder, file), export: exported }, folder, own };
    if (a.default === true) action.default = true;
    if (a.where === 'terminal' || a.where === 'app') action.where = a.where;
    return [action];
  });
}

/**
 * The actions there are now: OpenFilm's own plugins' that are on (a library's while a plugin on needs it), then those
 * of the plugins someone made that are on and may run, in their order.
 * @param {{ home?: string, project?: string | null }} [where]
 * @returns {Promise<Action[]>}
 */
export async function actionTable({ home, project = null } = {}) {
  const { pluginStates } = await import('./plugins.mjs');
  const own = pluginStates(home).filter((p) => p.on && p.actions?.length).flatMap((p) => /** @type {Action[]} */ (p.actions));
  const { keeps, listSkills, projectSkillAllowed, revocationOf, skillsOff } = await import('./skills.mjs');
  const off = new Set(skillsOff(home));
  /* a plugin's only: a skill brings none (src/plugin-check.mjs) */
  const others = listSkills({ project: project ?? undefined }).filter((s) => s.manifest).flatMap((s) => {
    const actions = /** @type {{ actions?: Action[] }} */ (s).actions;
    if (!actions?.length || keeps(off, s) || revocationOf(s)) return [];
    if (s.source === 'project' && !projectSkillAllowed(s, project, home)) return [];
    return actions;
  });
  return [...own, ...others];
}

/**
 * The action `words` name, as a command: `<plugin> <action>`, or `<plugin>` (its default). The rest of the words are
 * its own. Null: they name none.
 * @param {readonly Action[]} table @param {readonly string[]} words
 * @returns {{ action: Action, rest: string[] } | { plugin: string, actions: Action[] } | null}
 */
export function actionNamed(table, words) {
  const [first, second, ...more] = words;
  if (!first) return null;
  const of = table.filter((a) => a.plugin === first);
  if (!of.length) return null;
  const named = second && !second.startsWith('-') ? of.find((a) => a.name === second) : undefined;
  if (named) return { action: named, rest: more };
  const fallback = of.find((a) => a.default);
  if (fallback) return { action: fallback, rest: words.slice(1) };
  return { plugin: first, actions: of };
}

/** Why a command's words are not an input: said, a status 2. */
export class InputError extends Error {}

/** A CLI spelling refers to the exact published field first. Never guess between aliases.
 * @param {Record<string, unknown>} props @param {string} key */
export function flagField(props, key) {
  if (Object.hasOwn(props, key)) return key;
  if (!key.includes('-')) return undefined;
  const names = [key.replace(/-([a-z])/g, (_, c) => c.toUpperCase()), key.replaceAll('-', '_')];
  const matched = names.filter((name) => Object.hasOwn(props, name));
  if (matched.length > 1) throw new InputError(`Ambiguous --${key}. Use --${matched.join(' or --')}.`);
  return matched[0];
}

/**
 * Only built-in actions that declare this switch can opt out of Studio's edit notes.
 * Third-party plugins may use the same field name for other purposes.
 * @param {Action} action
 */
export const offersNoStudio = (action) => action.own && action.input.properties?.noStudio?.type === 'boolean';

/** The words a switch is turned on or off with (`--full false`); any other after it is not its value. */
const YES = /^(true|yes|on|1)$/i, NO = /^(false|no|off|0)$/i;

/**
 * A command's words as the action's input: its `args` in order (an array takes the rest), `--field value` (`--field`
 * alone: true; a switch before a word that is no yes or no too), `--json '{…}'` the input whole. A field that is an
 * object or an array is given as JSON, a `.json` file's name, or `-` to read it from standard input. Checked by the
 * action's schema. Numeric lists also accept repeated values or comma-separated numbers.
 * @param {Action} action @param {readonly string[]} words @param {{ cwd?: string, stdin?: () => string }} [o]
 * @returns {Record<string, unknown>}
 */
export function inputFromWords(action, words, { cwd = process.cwd(), stdin = () => readFileSync(0, 'utf8') } = {}) {
  const props = /** @type {Record<string, Record<string, any>>} */ (action.input.properties ?? {});
  /** @type {Record<string, unknown>} */
  let input = {};
  /** @type {string[]} */
  const positional = [];
  const typeOf = (/** @type {string} */ field) => /** @type {string} */ ([props[field]?.type ?? 'string'].flat()[0]);
  const listSource = /^\s*\[|^-$|\.json$/i;
  /** Only split numeric items. Commas in file names and other text are literal. @returns {(string | number)[]} */
  const itemsOf = (/** @type {string} */ field, /** @type {string} */ text) => {
    const type = props[field]?.items?.type;
    if (type !== 'number' && type !== 'integer') return [text];
    return text.split(',').map(word => {
      const n = Number(word);
      if (!word.trim() || !Number.isFinite(n)) throw new InputError(`--${field} needs numbers, got ${text}`);
      return n;
    });
  };
  const valueOf = (/** @type {string} */ field, /** @type {string} */ text) => {
    const type = typeOf(field);
    if (type === 'number' || type === 'integer') {
      /* said as a command says it: what it is and from what to what, before anything starts */
      const n = Number(text);
      const { minimum: lo, maximum: hi } = props[field] ?? {};
      const whole = type === 'integer';
      if (!text.trim() || !Number.isFinite(n) || (whole && !Number.isInteger(n)) || (lo !== undefined && n < lo) || (hi !== undefined && n > hi)) {
        throw new InputError(`--${field} is ${whole ? 'a whole number' : 'a number'}${lo !== undefined && hi !== undefined ? ` from ${lo} to ${hi}` : ''}, not ${text}`);
      }
      return n;
    }
    if (type === 'boolean') return YES.test(text);
    if (type === 'object' || (type === 'array' && listSource.test(text))) {
      const json = text === '-' ? stdin() : /\.json$/i.test(text) && !/^\s*[[{]/.test(text) ? readFileSync(resolve(cwd, text), 'utf8') : text;
      try { return JSON.parse(json); } catch (e) { throw new InputError(`${field} is not JSON: ${/** @type {Error} */ (e).message}`); }
    }
    return text;
  };
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word === '--') { positional.push(...words.slice(i + 1)); break; }
    if (!word.startsWith('--') || word === '-') { positional.push(word); continue; }
    const [key, inline] = word.slice(2).split(/=(.*)/s);
    if (key === 'json') {
      const text = inline ?? words[++i];
      if (text === undefined) throw new InputError('--json is the input as JSON');
      try { input = { ...input, ...JSON.parse(text === '-' ? stdin() : text) }; } catch (e) { throw new InputError(`--json is not JSON: ${/** @type {Error} */ (e).message}`); }
      continue;
    }
    /* a field it names; any other, as text, when its schema takes others (the media's get: a service's own options) */
    const field = flagField(props, key)
      ?? (action.input.additionalProperties !== false && /^[a-z][\w-]*$/i.test(key) ? key : undefined);
    if (!field) throw new InputError(`it has no --${key}`);
    /* a switch: a boolean field (`--4k 3-6`: the word after it is the command's), or one its schema leaves open said
       with no value (`--fresh`, `--force`) */
    const next = words[i + 1];
    const alone = next === undefined || next.startsWith('--');
    /* In `--no-studio 0` the 0 is a time. Use =0 or =1 for an explicit numeric switch value.
       Existing switches still accept a separate 0 or 1, including `--apply 0`. */
    const numericTarget = field === 'noStudio' && offersNoStudio(action) && (next === '0' || next === '1');
    if (inline === undefined && (typeOf(field) === 'boolean' ? alone || numericTarget || !(YES.test(next) || NO.test(next)) : alone && !(field in props))) { input[field] = true; continue; }
    const text = inline ?? words[++i];
    if (text === undefined) throw new InputError(`--${key} needs a value`);
    /* a field its schema leaves open, given twice or more: each, in a list (the media's get takes `--image` so) */
    if (!(field in props)) { input[field] = input[field] === undefined ? text : [...[input[field]].flat(), text]; continue; }
    input[field] = typeOf(field) === 'array' && !listSource.test(text)
      ? [...(/** @type {unknown[]} */ (input[field] ?? [])), ...itemsOf(field, text)] : valueOf(field, text);
  }
  action.args.forEach((field, i) => {
    if (!positional.length) return;
    const last = i === action.args.length - 1;
    if (typeOf(field) === 'array' && last) {
      const rest = positional.splice(0);
      input[field] = rest.length === 1 && listSource.test(rest[0]) ? valueOf(field, rest[0]) : rest.flatMap(text => itemsOf(field, text));
    } else input[field] = valueOf(field, /** @type {string} */ (positional.shift()));
  });
  if (positional.length) throw new InputError(`it takes no more words: ${positional.join(' ')}`);
  return input;
}

/** What is wrong with an input, by the action's schema: each in a line (none: it is right). @param {Action} action @param {unknown} input */
export const inputProblems = (action, input) => checkJson(input, action.input);

/** @param {Action} action */
export const externalAction = (action) => action.effects === 'spend' || action.effects === 'send';

/** Let Studio resolve the project and enabled action again. Never retry a lost response locally.
 * @param {Action} action @param {unknown} input @param {string | null} project
 * @param {(line: string) => void} say @param {AbortSignal} [signal] @returns {Promise<Answer>} */
async function requestAction(action, input, project, say, signal) {
  const { agentHeaders, running } = await import('../studio/client.mjs');
  const studio = project && await running();
  if (!studio || !project) return { ok: false, lines: [`${action.id}: open this project in OpenFilm to run the action.`] };
  const endpoint = new URL(`/api/actions/${action.plugin}/${action.name}`, studio.origin);
  endpoint.searchParams.set('folder', resolve(project));
  try {
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': studio.key, ...agentHeaders() },
      body: JSON.stringify({ input }), signal,
    });
    const result = await response.json();
    if (!response.ok) return { ok: false, lines: [`${action.id}: ${result.error ?? response.statusText}`] };
    for (const line of result.said ?? []) say(line);
    return answerOf(result, action);
  } catch {
    return { ok: false, lines: [`${action.id}: the connection closed. Check the result before trying again.`] };
  }
}

/**
 * Run an action with an input: checked by its schema, confirmed by manual callers when it spends or sends,
 * run as its plugin's code (OpenFilm's own here, anyone else's apart), its answer as it gives it.
 * @param {Action} action @param {unknown} input
 * @param {{ project?: string | null, cwd?: string, run?: string, say?: (line: string) => void, confirmed?: boolean, apart?: boolean, agentSession?: string | null, signal?: AbortSignal }} [context]
 *   `signal`: who asked for it asks it to stop
 *   `apart`: in a process of its own even when it is OpenFilm's own, in `cwd` (Studio runs them so: what works on the
 *   folder it runs in, the film's look, works on the project's)
 * @returns {Promise<Answer>}
 */
export async function runAction(action, input, { project = null, cwd = process.cwd(), run = 'openfilm', say = (line) => console.error(line), confirmed = false, apart = false, agentSession, signal } = {}) {
  const problems = inputProblems(action, input ?? {});
  if (problems.length) return { ok: false, usage: true, lines: problems.map((p) => `${action.id}: ${p}`) };
  // In an isolated shell, let Studio dispatch built-in project actions (including renderers
  // that need a local server). App-only tools keep their own per-session door in the CLI.
  const hosted = process.env.OPENFILM_STUDIO_SESSION && project && action.own && !action.where;
  if (!apart && whereNow() === 'app' && (hosted || externalAction(action))) return requestAction(action, input, project, say, signal);
  if (externalAction(action) && !confirmed) {
    return { ok: false, usage: true, lines: [`${action.id} ${action.effects === 'spend' ? 'costs money: it runs once the person says so (confirmed).' : 'sends something out: it runs once that is said to be meant (confirmed).'}`] };
  }
  if (!existsSync(action.run.file)) return { ok: false, lines: [`${action.id}: its code is not there (${action.run.file})`] };
  const context = { project, folder: action.folder, cwd, run, say, signal };
  if (!action.own || apart) return runApart(action, input ?? {}, context, agentSession);
  const module = await import(pathToFileURL(action.run.file).href);
  const fn = module[action.run.export];
  if (typeof fn !== 'function') return { ok: false, lines: [`${action.id}: ${action.run.file} exports no function ${action.run.export}`] };
  /* the files it writes (through the kernel's atomic writes, as the film library writes film.html): told to Studio by
     the caller as its conversation's (`written`), so two conversations at once are each given their own */
  /** @type {Set<string>} */
  const written = new Set();
  const stop = (await import('../studio/server/atomic.mjs')).noteWrites((path) => written.add(path));
  try {
    const answer = answerOf(await fn(input ?? {}, context), action);
    return written.size ? { ...answer, written: [...written] } : answer;
  } finally { stop(); }
}

/** An answer as an action gives it, kept to its shape. @param {unknown} raw @param {Action} action @returns {Answer} */
function answerOf(raw, action) {
  if (!raw || typeof raw !== 'object') return { ok: false, lines: [`${action.id}: it answered nothing`] };
  const a = /** @type {Record<string, unknown>} */ (raw);
  const lines = Array.isArray(a.lines) ? a.lines.map(String) : [];
  const pictures = Array.isArray(a.pictures) ? a.pictures.filter((p) => typeof p === 'string') : [];
  return { ok: a.ok !== false, lines, ...(a.data !== undefined ? { data: a.data } : {}), ...(a.usage === true ? { usage: true } : {}), ...(pictures.length ? { pictures } : {}) };
}

/**
 * The files an action wrote (an answer's `written`), told to the Studio running as the conversation's of the agent
 * that ran it (OPENFILM_AGENT, `app:<conversation>`): its turn wrote them (studio turn-journal.mjs). Nothing when no
 * agent of the app's ran it, or no Studio runs. Never in the way: a Studio that does not answer is let be.
 * @param {Answer} answer @param {string | null} project
 */
export async function tellWritten(answer, project) {
  if (!answer.written?.length || !project) return;
  const { agentHeaders, running } = await import('../studio/client.mjs');
  const headers = agentHeaders();
  if (!headers['x-openfilm-session']) return;
  const run = await running().catch(() => null);
  if (!run) return;
  await fetch(`${run.origin}/api/touched`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-studio-key': run.key, ...headers },
    body: JSON.stringify({ folder: resolve(project), session: headers['x-openfilm-session'], paths: answer.written }),
    signal: AbortSignal.timeout(3000),
  }).catch(() => {});
}

/**
 * An action of a plugin someone made, run apart in a process of its own (src/action-run.mjs): its input on standard
 * input, its answer on standard output as JSON, what it says meanwhile on standard error.
 * @param {Action} action @param {unknown} input @param {{ project: string | null, folder: string, cwd: string, run: string, say: (line: string) => void, signal?: AbortSignal }} context
 * @param {string | null} [agentSession] The desktop conversation Studio is running this action for.
 * @returns {Promise<Answer>}
 */
function runApart(action, input, context, agentSession) {
  const runner = fileURLToPath(new URL('./action-run.mjs', import.meta.url));
  /* on OpenFilm's Node (node-program.mjs): in the desktop app Studio runs on Electron, which never runs as Node there */
  const node = nodeProgram();
  // Electron sees built-in plugins inside app.asar. The separate Node process reads the unpacked copies.
  const file = action.own ? node.file(action.run.file) : action.run.file;
  const folder = action.own ? node.file(context.folder) : context.folder;
  if (agentSession && action.own) {
    Object.assign(node.env, { OPENFILM_AGENT: `app:${agentSession}`, OPENFILM_HOST_NOTES: '1', OPENFILM_GET_WEB: '1' });
  }
  return new Promise((done) => {
    const child = spawn(node.command, [node.file(runner), file, action.run.export], {
      cwd: context.cwd, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true, signal: context.signal,
      env: { ...node.env, OPENFILM_PROJECT: context.project ?? '', OPENFILM_PLUGIN: folder, OPENFILM_RUN: context.run },
    });
    let out = '';
    /* as text, not bytes: a long answer comes in pieces, and one may end in the middle of a character */
    child.stdout.setEncoding('utf8').on('data', (d) => { out += d; });
    child.stderr.setEncoding('utf8').on('data', (d) => { for (const line of String(d).split('\n')) if (line.trim()) context.say(line); });
    child.on('error', (e) => done({ ok: false, lines: [`${action.id}: it could not be run: ${e.message}`] }));
    child.on('exit', () => {
      try {
        const raw = JSON.parse(out.trim().split('\n').pop() ?? '');
        const answer = answerOf(raw, action);
        /* the files it wrote through the kernel's atomic writes (action-run.mjs) */
        const written = Array.isArray(raw?.written) ? raw.written.filter((/** @type {unknown} */ p) => typeof p === 'string').slice(0, 200) : [];
        done(written.length ? { ...answer, written } : answer);
      } catch { done({ ok: false, lines: [`${action.id}: it answered no JSON`] }); }
    });
    child.stdin.end(JSON.stringify({ input, context: { project: context.project, folder, cwd: context.cwd, run: context.run } }));
  });
}

/**
 * An action's help, as a command's: what it does, its words and options, from its declaration.
 * @param {Action} action @param {string} [run] how `openfilm` is typed here
 */
export function actionHelp(action, run = 'openfilm') {
  const props = /** @type {Record<string, Record<string, any>>} */ (action.input.properties ?? {});
  const required = new Set(/** @type {string[]} */ (action.input.required ?? []));
  const words = action.args.map((f) => (required.has(f) ? `<${f}${[props[f]?.type].flat().includes('array') ? '…' : ''}>` : `[${f}]`)).join(' ');
  const said = `${run} ${action.plugin} ${action.name}`;
  /* each field's whole description, wrapped beside its name: `--help` is where an agent reads what one takes */
  const field = (/** @type {string} */ name, /** @type {Record<string, any>} */ p) => {
    const lines = [''];
    for (const word of String(p.description ?? p.type ?? '').replace(/\s+/g, ' ').trim().split(' ')) {
      const last = lines[lines.length - 1];
      if (last && last.length + word.length >= 96) lines.push(word);
      else lines[lines.length - 1] = last ? `${last} ${word}` : word;
    }
    return lines.map((line, i) => `  ${(i ? '' : name).padEnd(16)} ${line}`.trimEnd()).join('\n');
  };
  const options = [
    ...action.args.filter((f) => props[f]?.description).map((f) => field(`<${f}>`, props[f])),
    ...Object.entries(props).filter(([f]) => !action.args.includes(f)).map(([f, p]) => field(`--${f}`, p)),
  ];
  const effects = { read: '', write: '  It writes files. What it changes in the project can be undone from the version history.', spend: '  It costs money.', send: '  It sends content outside this computer.' }[action.effects];
  const confirm = externalAction(action) && whereNow() === 'terminal' ? ' Use --confirm to proceed.' : '';
  return [`${said}${words ? ` ${words}` : ''}`, '', `  ${action.description}`, ...(effects ? ['', effects + confirm] : []), ...(options.length ? ['', ...options] : []),
    '', `  ${"--json '{…}'".padEnd(16)} the input whole, as JSON (${action.id})`].join('\n');
}
