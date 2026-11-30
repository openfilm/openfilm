// @ts-check
/**
 * `openfilm mcp`: the actions of the plugins on (src/actions.mjs) as an agent's tools, by the Model Context Protocol
 * over standard input and output (JSON-RPC, a message a line), for the project around the folder it runs in. An agent's
 * host starts it (`claude mcp add openfilm -- openfilm mcp`, a Codex or Gemini config naming the same command); the
 * desktop app's agents are given the same tools by Studio over HTTP instead (`/api/mcp`, studio/server/server.mjs), and the
 * agent calls `film_look`, `cut_add`, `canvas_apply`… as it calls its own tools: each takes the action's input schema,
 * and answers with the lines the action gives (an error when it failed).
 *
 * What each does is said to the host (`annotations`): read only (`read`), or not; one that spends or sends is open to
 * the world, and runs only once the person said yes: the agent asks them, then calls it with `_confirmed: true`.
 * The tools are read anew each time they are listed, so a plugin turned on or off is seen on the next list.
 * Standard output carries the protocol alone: what anything else prints goes to standard error.
 */
import { createInterface } from 'node:readline';
import { readFileSync } from 'node:fs';
import { actionTable, runAction } from './actions.mjs';
import { projectAround } from './project-folder.mjs';

const VERSION = /** @type {string} */ (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
/** The protocol versions this answers in, the newest first. */
const PROTOCOLS = ['2025-06-18', '2025-03-26', '2024-11-05'];

/** An action's tool name: `<plugin>_<action>`, what no tool name may hold made `-`. @param {import('./actions.mjs').Action} a */
export const toolName = (a) => `${a.plugin}_${a.name}`.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 64);

/** An action as a tool. @param {import('./actions.mjs').Action} a */
export function toolOf(a) {
  const asks = a.effects === 'spend' || a.effects === 'send';
  const input = asks ? { ...a.input, properties: { ...(a.input.properties ?? {}), _confirmed: { type: 'boolean', description: 'The person said yes to it.' } } } : a.input;
  return {
    name: toolName(a), title: a.title.en ?? a.name,
    description: `${a.description}${asks ? ` It ${a.effects === 'spend' ? 'costs money' : 'sends something out'}: ask the person first, then call it with _confirmed: true.` : ''}`,
    inputSchema: input,
    annotations: { title: a.title.en ?? a.name, readOnlyHint: a.effects === 'read', destructiveHint: false, idempotentHint: a.effects === 'read', openWorldHint: asks },
  };
}

/**
 * Answer one message of the protocol: a request's answer, or null for a notification (none is sent). `apart`: each
 * action in a process of its own, in `cwd` (Studio's door, which serves the protocol over HTTP for a project's agents).
 * @param {any} message @param {{ cwd: string, home?: string, run: string, say: (line: string) => void, apart?: boolean }} where
 * @returns {Promise<object | null>}
 */
export async function answerMcp(message, { cwd, home, run, say, apart = false }) {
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
        instructions: `OpenFilm's plugins' actions for ${project ?? 'no project (run it in a film\'s folder)'}: each tool is one, as \`${run} <plugin> <action>\` runs it.`,
      });
    }
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: (await actionTable({ home, project })).map(toolOf) });
    case 'tools/call': {
      const name = params?.name;
      const action = (await actionTable({ home, project })).find((a) => toolName(a) === name);
      if (!action) return fail(-32602, `There is no tool ${String(name)}: a plugin that has it is off, or it is not one.`);
      const { _confirmed, ...input } = params?.arguments && typeof params.arguments === 'object' ? params.arguments : {};
      try {
        const answer = await runAction(action, input, { project, cwd, run, say, confirmed: _confirmed === true, apart });
        return reply({ content: [{ type: 'text', text: answer.lines.join('\n') || (answer.ok ? 'Done.' : 'It failed.') }], isError: !answer.ok });
      } catch (e) {
        return reply({ content: [{ type: 'text', text: `${action.id}: ${e instanceof Error ? e.message : String(e)}` }], isError: true });
      }
    }
    default: return fail(-32601, `No method ${String(method)}`);
  }
}

/**
 * Serve the protocol over standard input and output until the input ends.
 * @param {{ run?: string, cwd?: string, home?: string }} [o]
 */
export async function serveMcp({ run = 'openfilm', cwd = process.cwd(), home } = {}) {
  /* the protocol alone on standard output: anything an action prints is said on standard error */
  const write = process.stdout.write.bind(process.stdout);
  console.log = (...args) => { process.stderr.write(`${args.map(String).join(' ')}\n`); };
  const say = (/** @type {string} */ line) => { process.stderr.write(`${line}\n`); };
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  /** @type {Promise<unknown>[]} */
  const pending = [];
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message;
    try { message = JSON.parse(line); } catch { write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`); continue; }
    pending.push(answerMcp(message, { cwd, home, run, say }).then((answer) => { if (answer) write(`${JSON.stringify(answer)}\n`); }));
  }
  await Promise.all(pending);
}
