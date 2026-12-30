// @ts-check
/**
 * `openfilm mcp`: OpenFilm as an agent's tools, by the Model Context Protocol over standard input and output (JSON-RPC,
 * a message a line). An agent's host starts it (`claude mcp add openfilm -- openfilm mcp`, or a config naming the same
 * command), and the agent has two kinds of tool:
 *
 * - the actions of the plugins on (src/actions.mjs): `film_look`, `film_export`, `cut_add`, `canvas_apply`… each takes
 *   the action's input schema, and answers with the lines the action gives (an error when it failed);
 * - what an agent with no shell cannot do for itself (src/mcp-tools.mjs): open a project, read the skills, the project's
 *   files.
 *
 * Only for an agent with no shell: the desktop app's agents, and any with a shell, run the same actions as commands
 * (`openfilm <plugin> <action>`), so their every request carries no plugin's tools.
 *
 * It works on the project around the folder it runs in, until `open` names another: a host that runs it nowhere in
 * particular starts with none. Pictures a tool makes are given whole, as an agent here may not be able to open a path.
 * What a long one says meanwhile (a render, an export) goes to a host that asks for progress. As a host gives an answer
 * up after a time of its own (a minute, for many), one that takes longer is answered with how far it is and goes on, and
 * `wait` gives its answer; one the host cancels stops.
 *
 * The annotations identify read-only actions and actions that send or spend. Outside the app, a host must
 * supply `_confirmed: true` for the latter. In the app, Studio resolves the enabled plugin in the project.
 * The tools are read anew each time they are listed, so a plugin turned on or off is seen on the next list.
 * Standard output carries the protocol alone: what anything else prints goes to standard error.
 */
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { actionTable, externalAction, runAction, tellWritten } from './actions.mjs';
import { checkJson } from './json-schema.mjs';
import { manual, OWN_TOOLS, picturesOf, Refused } from './mcp-tools.mjs';
import { projectAround } from './project-folder.mjs';
import { whereNow } from './system-prompt.mjs';

const VERSION = /** @type {string} */ (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
/** The protocol versions this answers in, the newest first. */
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];
/** The most pictures one answer brings: a sheet or two is what a look draws. */
const PICTURES = 8;
/** How long a tool is waited for before it is said to go on: less than the minute many hosts wait. */
const PATIENCE = 50_000;

/** An action's tool name: `<plugin>_<action>`, what no tool name may hold made `-`. @param {import('./actions.mjs').Action} a */
export const toolName = (a) => `${a.plugin}_${a.name}`.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64);

/** An action as a tool. @param {import('./actions.mjs').Action} a */
export function toolOf(a) {
  const asks = externalAction(a) && whereNow() === 'terminal';
  const input = asks ? { ...a.input, properties: { ...(a.input.properties ?? {}), _confirmed: { type: 'boolean', description: a.effects === 'spend' ? 'The person said yes to it.' : 'Sending it is meant: the work you were given.' } } } : a.input;
  return {
    name: toolName(a), title: a.title.en ?? a.name,
    description: `${a.description}${asks ? ` It ${a.effects === 'spend' ? 'costs money: ask the person first, then call it with _confirmed: true.' : 'sends something out: call it with _confirmed: true when sending it is the work you were given.'}` : ''}`,
    inputSchema: input,
    annotations: { title: a.title.en ?? a.name, readOnlyHint: a.effects === 'read', destructiveHint: false, idempotentHint: a.effects === 'read', openWorldHint: externalAction(a) },
  };
}

/** @typedef {{ name: string, said: string, answer: Promise<object>, stop: () => void }} Going a tool that was answered before it was done, and what it said last */
/** @type {import('./mcp-tools.mjs').Tool} what is done here, as it is about the calls themselves */
const WAIT = {
  name: 'wait', title: 'Wait for what goes on', effects: 'read',
  description: 'The answer of a tool that said it is still going (a long render or export): waits for it, or says how far it is now.',
  input: { type: 'object', properties: {}, additionalProperties: false },
  run: async () => ({ ok: true, lines: [] }),
};

/** The actions that work for an agent here: none of those only the app's own agents have. @param {{ home?: string, project: string | null }} where */
const offered = async (where) => (await actionTable(where)).filter((a) => !a.where || a.where === whereNow());

/** One of OpenFilm's own (src/mcp-tools.mjs) as a tool. @param {import('./mcp-tools.mjs').Tool} t */
const ownTool = (t) => ({
  name: t.name, title: t.title, description: t.description, inputSchema: t.input,
  annotations: { title: t.title, readOnlyHint: t.effects === 'read', destructiveHint: t.overwrites === true, idempotentHint: t.effects === 'read', openWorldHint: false },
});

/**
 * A tool's answer as the protocol gives it: its lines, then its pictures, then what the person changed in Studio
 * meanwhile, once (an action that says it itself has it in its lines: nothing is left to say here).
 * @param {{ ok: boolean, lines: string[], pictures?: string[] }} answer @param {string} base the folder worked in, which a picture's path is from
 * @param {{ skipKeptNote?: boolean }} [options]
 */
async function resultOf(answer, base, { skipKeptNote = false } = {}) {
  const pictures = await picturesOf((answer.pictures ?? []).slice(0, PICTURES).map((file) => resolve(base, file)));
  let note = null;
  if (!skipKeptNote) {
    const { keptNote } = await import('../studio/client.mjs');
    note = await keptNote(base).catch(() => null);
    await note?.said();
  }
  return {
    content: [{ type: 'text', text: answer.lines.join('\n') || (answer.ok ? 'Done.' : 'It failed.') }, ...pictures, ...(note ? [{ type: 'text', text: note.line }] : [])],
    isError: !answer.ok,
  };
}

const failed = (/** @type {string} */ text) => ({ content: [{ type: 'text', text }], isError: true });
const told = (/** @type {string} */ text) => ({ content: [{ type: 'text', text }], isError: false });

/** `work`'s answer, or null when it is not there in time. @template T @param {Promise<T>} work @param {number} ms @returns {Promise<T | null>} */
async function within(work, ms) {
  /** @type {NodeJS.Timeout | undefined} */
  let timer;
  try { return await Promise.race([work, new Promise((/** @type {(none: null) => void} */ done) => { timer = setTimeout(done, ms, null); })]); }
  finally { clearTimeout(timer); }
}

const goesOn = (/** @type {Going[]} */ going) => told(`Still going: ${going.map((g) => `${g.name}${g.said ? ` (${g.said})` : ''}`).join(', ')}. Call wait for the answer; other tools may be used meanwhile.`);

/** `wait`: the first answer there is of what goes on. @param {Set<Going>} going @param {AbortSignal | undefined} signal @param {number} patience */
async function waited(going, signal, patience) {
  if (!going.size) return told('Nothing is still going.');
  /* the person stopped the agent while it waited: what it waited for stops */
  signal?.addEventListener('abort', () => { for (const g of going) g.stop(); }, { once: true });
  const done = await within(Promise.race([...going].map((g) => g.answer.then((answer) => ({ g, answer })))), patience);
  if (!done) return goesOn([...going]);
  going.delete(done.g);
  return going.size ? { ...done.answer, content: [.../** @type {any} */ (done.answer).content, ...goesOn([...going]).content] } : done.answer;
}

/**
 * Answer one message of the protocol: a request's answer, or null for a notification (none is sent).
 * @param {any} message
 * @param {{ cwd: string, home?: string, run: string, say: (line: string) => void, enter?: (folder: string) => void, tell?: (message: object) => void, signal?: AbortSignal, going?: Set<Going>, patience?: number }} where
 *   `enter`: a project was opened, and is the one worked in; `tell`: send the host a message of its own (progress);
 *   `signal`: the host takes the request back; `going`: what goes on after its tool was answered
 * @returns {Promise<object | null>}
 */
export async function answerMcp(message, { cwd, home, run, say, enter = () => {}, tell, signal, going = new Set(), patience = PATIENCE }) {
  const { id, method, params } = message ?? {};
  const reply = (/** @type {unknown} */ result) => ({ jsonrpc: '2.0', id, result });
  const fail = (/** @type {number} */ code, /** @type {string} */ text) => ({ jsonrpc: '2.0', id, error: { code, message: text } });
  if (id === undefined || id === null) return null;
  const project = projectAround(cwd);
  switch (method) {
    case 'initialize': {
      const asked = params?.protocolVersion;
      return reply({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'openfilm', title: 'OpenFilm', version: VERSION },
        instructions: await manual({ project, home }),
      });
    }
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: [...[...OWN_TOOLS, WAIT].map(ownTool), ...(await offered({ home, project })).map(toolOf)] });
    case 'tools/call': {
      const name = params?.name;
      const given = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      /* what it says meanwhile, told to a host that asked for progress: how far, by how many times it spoke */
      const token = params?._meta?.progressToken;
      let spoke = 0;
      const stopped = new AbortController();
      /** @type {Going} */
      const mine = { name, said: '', answer: Promise.resolve({}), stop: () => stopped.abort() };
      const saying = (/** @type {string} */ line) => {
        say(line);
        mine.said = line.trim();
        if (token !== undefined && !going.has(mine)) tell?.({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: token, progress: ++spoke, message: mine.said } });
      };
      const own = [...OWN_TOOLS, WAIT].find((t) => t.name === name);
      const action = own ? null : (await offered({ home, project })).find((a) => toolName(a) === name);
      if (!own && !action) return fail(-32602, `There is no tool ${String(name)}: a plugin that has it is off, or it is not one.`);
      const wrong = own ? checkJson(given, own.input) : [];
      if (wrong.length) return reply(failed(wrong.map((w) => `${name}: ${w}`).join('\n')));
      if (own === WAIT) return reply(await waited(going, signal, patience));
      const work = async () => {
        try {
          if (own) return await resultOf(await own.run(given, { cwd, project, home, run, say: saying, enter, signal: stopped.signal }), cwd);
          const { _confirmed, ...input } = given;
          const answer = await runAction(/** @type {import('./actions.mjs').Action} */ (action), input, { project, cwd, run, say: saying, confirmed: _confirmed === true, signal: stopped.signal });
          await tellWritten(answer, project);
          const skipKeptNote = action?.plugin === 'film' && (action.name === 'look' || action.name === 'render') && input.noStudio === true;
          return await resultOf(answer, cwd, { skipKeptNote });
        } catch (e) { return failed(e instanceof Refused ? e.message : `${name}: ${e instanceof Error ? e.message : String(e)}`); }
      };
      signal?.addEventListener('abort', mine.stop, { once: true });
      mine.answer = work();
      const answer = await within(mine.answer, patience);
      if (answer) return reply(answer);
      going.add(mine);
      return reply(goesOn([mine]));
    }
    default: return fail(-32601, `No method ${String(method)}`);
  }
}

/**
 * Serve the protocol over standard input and output until the input ends.
 * @param {{ run?: string, cwd?: string, home?: string }} [o]
 */
export async function serveMcp({ run = 'openfilm', cwd = process.cwd(), home } = {}) {
  /* the protocol alone on standard output: anything else printed there is said on standard error */
  const write = process.stdout.write.bind(process.stdout);
  process.stdout.write = /** @type {typeof process.stdout.write} */ (process.stderr.write.bind(process.stderr));
  const say = (/** @type {string} */ line) => { process.stderr.write(`${line}\n`); };
  const tell = (/** @type {object} */ message) => { write(`${JSON.stringify(message)}\n`); };
  /** @type {Set<Going>} */
  const going = new Set();
  const where = { cwd, home, run, say, tell, going, enter: (/** @type {string} */ folder) => {
    where.cwd = folder;
    /* the film's look and render work on the folder they run in */
    process.chdir(folder);
  } };
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  /** @type {Promise<unknown>[]} */
  const pending = [];
  /** the requests not answered yet, by their ids: the host may take one back @type {Map<unknown, AbortController>} */
  const asked = new Map();
  /* what is asked after a project is opened is about that project, sent before the answer or not; and the first answer
     is the one that begins the conversation */
  /** @type {Promise<unknown>} */
  let first = Promise.resolve();
  /** One message's answer; null: none is due. @param {any} message @returns {Promise<object | null>} */
  const answered = (message) => {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return Promise.resolve({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
    if (message.method === 'notifications/cancelled') asked.get(message.params?.requestId)?.abort();
    if (message.id === undefined || message.id === null) return Promise.resolve(null);
    const mine = new AbortController();
    asked.set(message.id, mine);
    const answering = (message.method === 'ping' ? Promise.resolve() : first)
      .then(() => answerMcp(message, { ...where, signal: mine.signal }))
      .catch((e) => ({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: e instanceof Error ? e.message : String(e) } }))
      /* one taken back is not answered */
      .then((answer) => { asked.delete(message.id); return mine.signal.aborted ? null : answer; });
    if (message.method === 'initialize' || (message.method === 'tools/call' && message.params?.name === 'open')) first = answering;
    return answering;
  };
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try { message = JSON.parse(line); } catch { tell({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }); continue; }
    /* several in one (the protocol of 2025-03-26) are answered in one */
    pending.push(Array.isArray(message) && message.length
      ? Promise.all(message.map(answered)).then((answers) => { const due = answers.filter((a) => a !== null); if (due.length) tell(due); })
      : answered(message).then((answer) => { if (answer) tell(answer); }));
  }
  await Promise.all(pending);
  for (const g of going) g.stop();
}
