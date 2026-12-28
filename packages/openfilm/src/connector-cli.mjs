// @ts-check
/**
 * The connectors an agent's session has as commands, never as tools: `openfilm <connector>` lists what it does,
 * `openfilm <connector> <tool> --help` says what one takes, and `openfilm <connector> <tool> …` calls it. A connector
 * is a service's remote MCP server the person signed in to in the desktop app (a plugin with an `mcp.json`, Notion's,
 * Dropbox's), or an app's own on this computer the app runs (Blender's); the app gives each agent's session a door to each one signed in (apps/desktop connectors.mjs
 * `forSession`), listed in OPENFILM_CONNECTORS (JSON: `[{ name, plugin, title, url }]`), which holds the person's
 * credentials so no agent does, and asks the person before a tool that may change something there.
 *
 * So an agent's every request carries no connector's tools: their descriptions are read when a task needs them, as a
 * skill's are (internal plugin-spec §15.7, step 3). Words as an action's (src/actions.mjs inputFromWords): `--field
 * value`, `--json '{…}'` the input whole. What a tool answers goes to standard output; a picture it gives is written
 * under the project's .openfilm/cache/connectors/ and said by its path. Exit status 0 done, 1 it failed, 2 a wrong
 * command.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';
import { projectAround } from './project-folder.mjs';

/** The variable a session's connectors are in. */
export const CONNECTORS_ENV = 'OPENFILM_CONNECTORS';
const VERSION = '2025-06-18';
/** How long a call is waited for: a service, or the person asked whether it may change something there. */
const WAIT_MS = 5 * 60_000;

/** @typedef {{ name: string, plugin: string, title?: string, url: string }} Connector */

/** The session's connectors, by OPENFILM_CONNECTORS. @param {NodeJS.ProcessEnv} [env] @returns {Connector[]} */
export function sessionConnectors(env = process.env) {
  try {
    const list = JSON.parse(env[CONNECTORS_ENV] ?? '[]');
    return Array.isArray(list) ? list.filter((c) => c && typeof c.url === 'string' && typeof c.plugin === 'string' && typeof c.name === 'string') : [];
  } catch { return []; }
}

/**
 * A service may keep the stream open after its answer. Read one event at a time, leaving the stream as soon
 * as this request is answered. The server's own requests can use the same id.
 * @param {NonNullable<Response['body']>} body @param {number} id
 */
async function streamAnswer(body, id) {
  const input = Readable.fromWeb(/** @type {any} */ (body));
  const lines = createInterface({ input, crlfDelay: Infinity });
  /** @type {string[]} */
  const data = [];
  const take = () => {
    if (!data.length) return;
    const event = data.join('\n');
    data.length = 0;
    try {
      const m = JSON.parse(event);
      if (m?.id === id && !('method' in m)) return m;
    } catch { /* not JSON: not its answer */ }
  };
  try {
    for await (const line of lines) {
      if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
      if (line === '') {
        const answer = take();
        if (answer) return answer;
      }
    }
    return take();
  } finally {
    input.destroy();
  }
}

/**
 * A client of an MCP server over Streamable HTTP (the door): initialized once, then each request in turn.
 * @param {string} url @param {AbortSignal} [signal] @param {typeof fetch} [doFetch]
 */
export async function mcpClient(url, signal, doFetch = fetch) {
  /** @type {string | null} */
  let session = null;
  let version = VERSION;
  let id = 0;
  const post = async (/** @type {any} */ message) => {
    const res = await doFetch(url, {
      method: 'POST', signal: signal ?? AbortSignal.timeout(WAIT_MS),
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-protocol-version': version, ...(session ? { 'mcp-session-id': session } : {}) },
      body: JSON.stringify(message),
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw new Error(res.status === 401 || res.status === 403 ? 'it refused: the person connects it again in OpenFilm (Library › Connectors)' : `the service answered HTTP ${res.status}`);
    }
    session = res.headers.get('mcp-session-id') ?? session;
    if (!('id' in message)) { await res.body?.cancel(); return null; }
    if (!res.body) throw new Error('the service sent no answer');
    const type = res.headers.get('content-type') ?? '';
    const answer = type.toLowerCase().includes('text/event-stream') ? await streamAnswer(res.body, message.id) : await res.json();
    if (answer?.id !== message.id || 'method' in answer) throw new Error('the service sent no answer for this request');
    return answer;
  };
  const request = async (/** @type {string} */ method, /** @type {unknown} */ params) => {
    const answer = await post({ jsonrpc: '2.0', id: ++id, method, params });
    if (answer.error) throw new Error(String(answer.error.message ?? 'the service refused it'));
    if (!answer.result || typeof answer.result !== 'object' || Array.isArray(answer.result)) throw new Error(`the service sent no valid result for ${method}`);
    return answer.result;
  };
  const init = await request('initialize', { protocolVersion: VERSION, capabilities: {}, clientInfo: { name: 'openfilm', version: '1' } });
  if (typeof init?.protocolVersion === 'string') version = init.protocolVersion;
  await post({ jsonrpc: '2.0', method: 'notifications/initialized' });
  return { request, instructions: typeof init?.instructions === 'string' ? init.instructions : '' };
}

/** The most pages of tools read of one connector: a server that never comes to its last is not followed for ever. */
const PAGES = 50;

/**
 * The tools a connector offers an agent, as its page in the app lists them (apps/desktop connectors.mjs): every page of
 * them, for a server that gives many a page at a time (`nextCursor`), and not those it keeps for its own cards' buttons
 * (MCP Apps: `_meta.ui.visibility` without `model`), which no card here presses.
 * @param {{ request: (method: string, params: unknown) => Promise<any> }} client @returns {Promise<any[]>}
 */
export async function toolsOf(client) {
  /** @type {any[]} */
  const tools = [];
  const read = new Set();
  /** @type {string | undefined} */
  let cursor;
  do {
    if (cursor) read.add(cursor);
    const page = await client.request('tools/list', cursor ? { cursor } : {});
    if (!Array.isArray(page?.tools)) throw new Error('the service sent no list of tools');
    tools.push(...page.tools);
    cursor = typeof page?.nextCursor === 'string' ? page.nextCursor : undefined;
  } while (cursor && !read.has(cursor) && read.size < PAGES);
  return tools.filter((t) => !Array.isArray(t?._meta?.ui?.visibility) || t._meta.ui.visibility.includes('model'));
}

/** A tool's input schema as `--field` lines. @param {any} tool */
const optionsOf = (tool) => {
  const props = tool?.inputSchema?.properties ?? {};
  const required = new Set(tool?.inputSchema?.required ?? []);
  return Object.entries(props).map(([f, p]) => `  --${f.padEnd(16)} ${[(/** @type {any} */ (p)).type].flat().filter(Boolean).join('|') || 'value'}${required.has(f) ? ', needed' : ''}${(/** @type {any} */ (p)).description ? `: ${String((/** @type {any} */ (p)).description).replace(/\s+/g, ' ').slice(0, 160)}` : ''}`);
};

/**
 * A command's words as a tool's input: `--field value` (`--field` alone: true; a number, true/false and JSON as such
 * where the schema says so), `--json '{…}'` the input whole.
 * @param {any} tool @param {string[]} words
 */
export function toolInput(tool, words) {
  const props = tool?.inputSchema?.properties ?? {};
  /** @type {Record<string, unknown>} */
  let input = {};
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!word.startsWith('--')) throw new Error(`it takes its input as --field value, or --json '{…}': not ${word}`);
    const [key, inline] = word.slice(2).split(/=(.*)/s);
    if (key === 'json') { input = { ...input, ...JSON.parse(inline ?? words[++i] ?? '{}') }; continue; }
    const type = [props[key]?.type ?? 'string'].flat()[0];
    if (inline === undefined && (words[i + 1] === undefined || words[i + 1].startsWith('--'))) { input[key] = true; continue; }
    const text = inline ?? words[++i];
    input[key] = type === 'number' || type === 'integer' ? Number(text) : type === 'boolean' ? text === 'true' : type === 'object' || type === 'array' ? JSON.parse(text) : text;
  }
  return input;
}

/**
 * Run `words` as a connector's command. Null: they name no connector of this session.
 * @param {string[]} words @param {string} run how `openfilm` is typed here
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, out?: (line: string) => void, say?: (line: string) => void }} [o]
 * @returns {Promise<number | null>}
 */
export async function runConnectorCommand(words, run, { cwd = process.cwd(), env = process.env, out = (line) => console.log(line), say = (line) => console.error(line) } = {}) {
  const [first, second, ...rest] = words;
  const connectors = sessionConnectors(env);
  const connector = connectors.find((c) => c.plugin === first) ?? connectors.find((c) => c.name === first);
  if (!connector) return null;
  const help = (/** @type {string | undefined} */ w) => w === '--help' || w === '-h';
  let client;
  try { client = await mcpClient(connector.url); } catch (e) {
    say(`${run} ${first}: ${connector.title ?? connector.plugin} could not be reached: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
  try {
    const tools = await toolsOf(client);
    if (!second || help(second)) {
      out([
        `${run} ${first} <tool> …: ${connector.title ?? connector.plugin}, a service or app the person connected in OpenFilm; a tool that may change something there is asked of them first.`,
        ...(client.instructions ? ['', client.instructions.trim()] : []),
        '', ...tools.map((t) => `  ${String(t.name).padEnd(24)} ${String(t.description ?? t.title ?? '').replace(/\s+/g, ' ').slice(0, 140)}${t.annotations?.readOnlyHint ? '' : '  [may change]'}`),
        '', `  \`${run} ${first} <tool> --help\` says what one takes.`,
      ].join('\n'));
      return 0;
    }
    const tool = tools.find((t) => t.name === second);
    if (!tool) { say(`${run} ${first}: it has no tool ${second}. \`${run} ${first}\` lists them.`); return 2; }
    if (rest.some(help)) {
      out([`${run} ${first} ${tool.name} [--field value …] [--json '{…}']`, '', `  ${String(tool.description ?? tool.title ?? '').trim()}`, '', ...optionsOf(tool),
        '', `  Its input as JSON Schema: ${JSON.stringify(tool.inputSchema ?? {})}`].join('\n'));
      return 0;
    }
    let input;
    try { input = toolInput(tool, rest); } catch (e) { say(`${run} ${first} ${tool.name}: ${e instanceof Error ? e.message : String(e)}`); return 2; }
    const result = await client.request('tools/call', { name: tool.name, arguments: input });
    let n = 0;
    let structured = result.structuredContent;
    for (const block of Array.isArray(result?.content) ? result.content : []) {
      if (block?.type === 'text') {
        out(String(block.text));
        // Some services send the same JSON as text, others just a summary of the results.
        if (structured) {
          try { if (isDeepStrictEqual(JSON.parse(block.text), structured)) structured = undefined; } catch { /* plain text */ }
        }
      }
      else if ((block?.type === 'image' || block?.type === 'audio') && typeof block.data === 'string') {
        const dir = join(projectAround(cwd) ?? cwd, '.openfilm', 'cache', 'connectors');
        mkdirSync(dir, { recursive: true });
        const ext = String(block.mimeType ?? '').split('/')[1]?.replace(/[^a-z0-9]/g, '') || 'bin';
        const file = join(dir, `${connector.plugin}-${new Date().toISOString().replace(/[:.]/g, '-')}${n++ ? `-${n}` : ''}.${ext}`);
        writeFileSync(file, Buffer.from(block.data, 'base64'));
        out(`It gave a file: ${file}`);
      } else if (block?.type === 'resource_link' || block?.type === 'resource') out(JSON.stringify(block));
    }
    if (structured) out(JSON.stringify(structured, null, 2));
    return result?.isError ? 1 : 0;
  } catch (e) {
    say(`${run} ${first}${second ? ` ${second}` : ''}: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
}

/** The connectors of this session, as `openfilm` alone says them after the skills: none, nothing. @param {string} run @param {NodeJS.ProcessEnv} [env] */
export function connectorsLine(run, env = process.env) {
  const list = sessionConnectors(env);
  if (!list.length) return '';
  return `The person's services and apps connected here (connectors), each a command: ${list.map((c) => `\`${run} ${c.plugin}\` (${c.title ?? c.plugin})`).join(', ')}. Alone it lists what it does; \`${run} <connector> <tool> --help\` says what a tool takes.`;
}
