// @ts-check
/**
 * The connectors an agent's session has as commands, never as tools: `openfilm <connector>` lists what it does,
 * `openfilm <connector> <tool> --help` says what one takes, and `openfilm <connector> <tool> …` calls it. A connector
 * is a service's remote MCP server the person signed in to in the desktop app (a plugin with an `mcp.json`, Notion's,
 * Dropbox's), or an app's own on this computer the app runs (Blender's); the app gives each agent's session a door to each one signed in (apps/desktop connectors.mjs
 * `forSession`), listed in OPENFILM_CONNECTORS (JSON: `[{ name, plugin, title, url }]`), which holds the person's
 * credentials so no agent does, and only exposes the tools of an active connection.
 *
 * So an agent's every request carries no connector's tools: their descriptions are read when a task needs them, as a
 * skill's are (internal plugin-spec §15.7, step 3). Words as an action's (src/actions.mjs inputFromWords): `--field
 * value`, `--json '{…}'` the input whole. What a tool answers goes to standard output; a picture it gives is written
 * under the project's .openfilm/cache/connectors/ and said by its path. Exit status 0 done, 1 it failed, 2 a wrong
 * command.
 */
import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { isDeepStrictEqual } from 'node:util';
import { flagField } from './actions.mjs';
import { projectAround } from './project-folder.mjs';

/** The variable a session's connectors are in. */
export const CONNECTORS_ENV = 'OPENFILM_CONNECTORS';
const VERSION = '2025-06-18';
/** How long a call is waited for: a service, or the person asked whether it may change something there. */
const WAIT_MS = 5 * 60_000;

/** @typedef {{ name: string, plugin: string, title?: string, url: string }} Connector */
/** @typedef {(progress: { progress: number, total?: number, message?: string }) => void} OnProgress */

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
 * @param {NonNullable<Response['body']>} body @param {number} id @param {OnProgress} [onProgress]
 */
async function streamAnswer(body, id, onProgress) {
  const input = Readable.fromWeb(/** @type {any} */ (body));
  const lines = createInterface({ input, crlfDelay: Infinity });
  /** @type {string[]} */
  const data = [];
  const take = () => {
    if (!data.length) return;
    const event = data.join('\n');
    data.length = 0;
    let m;
    try { m = JSON.parse(event); } catch { return; }
    if (m?.id === id && !('method' in m)) return m;
    if (m?.method === 'notifications/progress' && m.params?.progressToken === id && Number.isFinite(m.params.progress)) onProgress?.(m.params);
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
 * @param {string} url @param {AbortSignal} [signal] @param {OnProgress} [onProgress] @param {typeof fetch} [doFetch]
 */
export async function mcpClient(url, signal, onProgress, doFetch = fetch) {
  /** @type {string | null} */
  let session = null;
  let version = VERSION;
  let id = 0;
  const post = async (/** @type {any} */ message) => {
    const timeout = AbortSignal.timeout(WAIT_MS);
    const res = await doFetch(url, {
      method: 'POST', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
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
    const answer = type.toLowerCase().includes('text/event-stream')
      ? await streamAnswer(res.body, message.id, message.method === 'tools/call' ? onProgress : undefined)
      : await res.json();
    if (answer?.id !== message.id || 'method' in answer) throw new Error('the service sent no answer for this request');
    return answer;
  };
  const request = async (/** @type {string} */ method, /** @type {any} */ params) => {
    const requestId = ++id;
    if (method === 'tools/call' && onProgress) params = { ...params, _meta: { ...params?._meta, progressToken: requestId } };
    const answer = await post({ jsonrpc: '2.0', id: requestId, method, params });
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

// Use the live schema, including any restrictions applied by the connector host.
/** @param {any} tool */
function signature(tool) {
  const keys = tool.inputSchema?.required;
  const flags = Array.isArray(keys) ? keys.map((key) => {
    const type = tool.inputSchema.properties?.[key]?.type;
    return ` --${key} <${typeof type === 'string' ? type : 'value'}>`;
  }).join('') : '';
  return (tool.name + flags).padEnd(24);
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
    const [flag, inline] = word.slice(2).split(/=(.*)/s);
    const key = flagField(props, flag) ?? flag;
    if (key === 'json') {
      const value = JSON.parse(inline ?? words[++i] ?? 'null');
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('--json takes an object');
      input = { ...input, ...value };
      continue;
    }
    const type = [props[key]?.type].flat().find((t) => t !== 'null');
    if (inline === undefined && (words[i + 1] === undefined || words[i + 1].startsWith('--'))) {
      if (type && type !== 'boolean') throw new Error(`--${key} takes a value`);
      input[key] = true;
      continue;
    }
    const text = inline ?? words[++i];
    if (type === 'boolean' && text !== 'true' && text !== 'false') throw new Error(`--${key} takes true or false`);
    if ((type === 'integer' || type === 'number') && (!text.trim() || !(type === 'integer' ? Number.isSafeInteger : Number.isFinite)(Number(text)))) {
      throw new Error(`--${key} takes a valid ${type}`);
    }
    input[key] = type === 'number' || type === 'integer' ? Number(text) : type === 'boolean' ? text === 'true' : type === 'object' || type === 'array' ? JSON.parse(text) : text;
  }
  return input;
}

/**
 * Run `words` as a connector's command. Null: they name no connector of this session.
 * @param {string[]} words @param {string} run how `openfilm` is typed here
 * @param {{ cwd?: string, env?: NodeJS.ProcessEnv, out?: (line: string) => void, say?: (line: string) => void, signal?: AbortSignal, onProgress?: OnProgress }} [o]
 * @returns {Promise<number | null>}
 */
export async function runConnectorCommand(words, run, { cwd = process.cwd(), env = process.env, out = (line) => console.log(line), say = (line) => console.error(line), signal, onProgress } = {}) {
  const [first, second, ...rest] = words;
  const connectors = sessionConnectors(env);
  const connector = connectors.find((c) => c.plugin === first) ?? connectors.find((c) => c.name === first);
  if (!connector) return null;
  const help = (/** @type {string | undefined} */ w) => w === '--help' || w === '-h';
  let client;
  let lastProgress = 0;
  /** @type {OnProgress} */
  const report = ({ progress, total, message }) => {
    if (Date.now() - lastProgress < 1000 && progress !== total) return;
    lastProgress = Date.now();
    const label = typeof message === 'string' ? message.replace(/\s+/g, ' ').slice(0, 240) : '';
    say(`${first} ${second} ${progress}${Number.isFinite(total) ? `/${total}` : ''}${label ? ` ${label}` : ''}`);
  };
  try { client = await mcpClient(connector.url, signal, onProgress ?? report); } catch (e) {
    say(`${run} ${first}: ${connector.title ?? connector.plugin} could not be reached: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }
  try {
    const tools = await toolsOf(client);
    if (!second || help(second)) {
      out([
        `${run} ${first} <tool> …: ${connector.title ?? connector.plugin}, a service or app the person connected in OpenFilm. Its available tools run directly while connected.`,
        ...(client.instructions ? ['', client.instructions.trim()] : []),
        '', ...tools.map((t) => `  ${signature(t)} ${String(t.description ?? t.title ?? '').replace(/\s+/g, ' ').slice(0, 140)}${t.annotations?.readOnlyHint ? '' : '  [may change]'}`),
        '', `  \`${run} ${first} <tool> --help\` lists optional fields and the full schema.`,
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
    let structured = result.structuredContent;
    for (const block of Array.isArray(result?.content) ? result.content : []) {
      if (block?.type === 'text') {
        out(String(block.text));
        // Some services send the same JSON as text, others just a summary of the results.
        if (structured) {
          try { if (isDeepStrictEqual(JSON.parse(block.text), structured)) structured = undefined; } catch { /* plain text */ }
        }
      }
      else if (((block?.type === 'image' || block?.type === 'audio') && typeof block.data === 'string')
        || (block?.type === 'resource' && typeof block.resource?.blob === 'string')) {
        const media = block.type === 'resource' ? block.resource : block;
        const dir = join(projectAround(cwd) ?? cwd, '.openfilm', 'cache', 'connectors');
        mkdirSync(dir, { recursive: true });
        const ext = String(media.mimeType ?? '').split(';')[0].split('/')[1]?.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 24) || 'bin';
        const file = join(dir, `${connector.plugin.replace(/[^a-z0-9_-]/gi, '_')}-${randomUUID()}.${ext}`);
        writeFileSync(file, Buffer.from(block.type === 'resource' ? media.blob : media.data, 'base64'), { mode: 0o600, flag: 'wx' });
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
