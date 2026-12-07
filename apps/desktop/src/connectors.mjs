/**
 * The connectors' sign-in and their door for agents. A connector (openfilm/plugins: a plugin with a `.mcp.json`) is a
 * service's own remote MCP server; the person signs in to it here once, in their browser, and every agent the app runs
 * (its own Pi, Claude Code, Codex…) uses it from then on, none of them holding the person's credentials.
 *
 * Signing in is the MCP authorization flow (OAuth 2.1 with PKCE; OpenFilm registers itself with the service's
 * authorization server, RFC 7591, as the six official connectors' servers allow), with a loopback redirect on this
 * computer (RFC 8252): `connect` opens the service's page in the browser and waits for the answer. What it gets (the
 * client registered, the tokens, the tools the server offers) is kept per connector in `<dataDir>/connectors/<id>.json`,
 * sealed with the system's keychain (main.mjs seal). Tokens are refreshed when they run out; a refresh refused means
 * signing in again, said in `states`, never by opening the browser unasked.
 *
 * The door: a server on 127.0.0.1 that agents reach a connector through, `http://127.0.0.1:<port>/<secret>/<id>`, as a
 * Streamable HTTP MCP server. It forwards each request to the service with the person's token (refreshed, and once more
 * on a 401) and streams the answer back. `forSession` gives a session the connectors on and signed in, at their door.
 * A call of a tool that may change something in the service (one its server does not mark read-only) waits here for the
 * person (`confirm`: allow once, always while the app runs, or not), whatever the agent's own permissions are (the app
 * runs Claude Code and Codex with theirs open), so no agent changes the person's Notion or Dropbox unasked.
 *
 * A connector whose server takes a key in place of a sign-in (its mcp.json's headers put `${user_config.<name>}`:
 * openfilm/user-config, as GitHub's takes a personal access token and Epidemic Sound's its MCP key) is connected by the
 * person pasting it on its page: `connect` with the values checks them by reading what the server offers, keeps them as
 * a sign-in's tokens are (sealed, for that address alone), and the door sends them in its headers. One its service
 * refuses is said in `states` as a sign-in run out (`expired`), to be put in again.
 *
 * A connector on this computer (`local`: an app's own MCP server, a program, Blender's, DaVinci Resolve's;
 * internal/plugin-spec.md §16.4) is at the same door. Connecting it is no sign-in: its app is looked for and checked
 * (its version, what its server runs on), the person says yes once to what the agent may then do in it
 * (`confirmLocal`), what readies it runs (its add-on put in), and its program is started once to read its tools. From
 * then on its program is started when an agent first calls it and stopped when idle (local-programs.mjs); the door
 * answers an agent's MCP requests itself, from what was kept and from the program, and asks the person before a tool
 * that may change something as for any connector, but for those the yes covered (its `allow`).
 * Reads no Electron module (the browser, the seal and the plugins are passed in), so `node --test` can use it.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { McpClient, StreamableHttpTransport } from '@earendil-works/pi-mcp';
import { McpOAuthProvider, OAuthCallbackServer, adaptOAuthProvider, authorizeMcp } from '@earendil-works/pi-mcp/oauth';
import { headersWith, valuesFor } from 'openfilm/user-config';
import { createPrograms, findApp, installNeed, runOf, setUp } from './local-programs.mjs';

/**
 * @typedef {{ id: string, title?: string, url?: string, headers?: Record<string, string>,
 *   asks?: Record<string, import('openfilm/user-config').Ask>, local?: import('openfilm/connectors').Local }} ConnectorDef  a
 *   connector and its server: its first remote one's address (what its requests carry, and what of that the person
 *   gives: `asks`), or its program (`local`)
 * @typedef {{ name: string, title: string, description: string, readOnly: boolean }} ConnectorTool
 * @typedef {{ name: string } & import('openfilm/user-config').Ask} ConnectorAsk
 * @typedef {{ id: string, connected: boolean, signingIn: boolean, expired: boolean, error?: string, download?: string,
 *   server?: string, tools: ConnectorTool[], connectedAt?: number, local?: true, version?: string, running?: boolean,
 *   key?: true, asks?: ConnectorAsk[] }} ConnectorState
 *   `download`: where to get what a local one lacks; `version`: its app's; `running`: its program, now; `key`: one
 *   connected by what the person puts in (`asks`), not a sign-in
 */

/* how long the browser's answer is waited for */
const SIGN_IN_MS = 5 * 60_000;
/* how long a local program's tool is waited for (connector-cli waits as long) */
const CALL_MS = 5 * 60_000;
/* the MCP versions the door speaks for a local program */
const VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
/* a token this close to running out is refreshed first */
const EARLY_MS = 60_000;

/**
 * Whether a service's sign-in page may be opened in the person's browser: a web page over https, or over http on this
 * computer (a service under test). Its address is what the service's server says (its authorization endpoint), and
 * the system opens whatever it is handed: a `file:` or `smb:` address, or another app's scheme, could start a program
 * the person never allowed, so anything else is refused (as CVE-2025-6514 was mcp-remote's).
 * @param {URL} url
 */
export const signInPage = (url) => url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
/* what a request to the service carries on from the agent, and what its answer carries back */
const ASKED = ['accept', 'content-type', 'mcp-session-id', 'mcp-protocol-version', 'last-event-id'];
const ANSWERED = ['content-type', 'mcp-session-id', 'mcp-protocol-version', 'cache-control'];
/* a connector's id (openfilm/connectors connectorId): OpenFilm's by its name, anyone else's `owner--name` */
const ID = /^[a-z0-9][a-z0-9_-]{0,129}$/;

/** The page the browser shows once it has answered: plain words in the app's style, to close and go back. */
function callbackPage(page) {
  const [title, words] = page.ok ? ['Connected', 'You can close this tab and go back to OpenFilm.'] : ['Not connected', page.message];
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  return `<!doctype html><meta charset="utf-8"><title>OpenFilm · ${esc(title)}</title><body style="font:15px system-ui;background:#1e1e1e;color:#eee;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h1 style="font-size:22px">${esc(title)}</h1><p style="color:#aaa">${esc(words)}</p></div>`;
}

/** A tool as a connector's page lists it. @param {any} t @returns {ConnectorTool} */
const toolOf = (t) => ({ name: t.name, title: t.title ?? t.annotations?.title ?? t.name, description: (t.description ?? '').slice(0, 400),
  readOnly: t.annotations?.readOnlyHint === true });

/**
 * `env`: what a local connector's program runs with (the login shell's, as a terminal's); `confirmLocal`: the person's
 * yes to a local connector (its app, what the agent may do in it, its command), none: never connected; `idleMs`: how
 * long a program is kept with no call; `platform`: the system's (tests).
 * @param {{ dataDir: string, seal: (text: string) => Buffer, unseal: (data: Buffer) => string,
 *   openExternal: (url: string) => void | Promise<void>, defs: (o?: { fresh?: boolean }) => ConnectorDef[] | Promise<ConnectorDef[]>,
 *   onChange?: () => void, log?: (line: string) => void, fetch?: typeof fetch, callbackHost?: string,
 *   confirm?: (ask: { id: string, title: string, tool: string, toolTitle: string, input: unknown }) => Promise<'once' | 'always' | 'no'>,
 *   env?: () => Record<string, string> | Promise<Record<string, string>>, idleMs?: number, platform?: string,
 *   confirmLocal?: (ask: { id: string, title: string, app: string, consent?: Record<string, string>, command: string, setup: boolean, installs?: string }) => Promise<boolean> }} o
 */
export function createConnectors(o) {
  const dir = join(o.dataDir, 'connectors');
  const doFetch = o.fetch ?? fetch;
  const log = o.log ?? (() => {});
  /** @type {Map<string, { cancel: () => void }>} */
  const signing = new Map();
  /** @type {Map<string, { error: string, download?: string }>} the last sign-in's failure, by connector */
  const failed = new Map();
  /** @type {Map<string, Promise<string | null>>} a refresh under way, shared by the requests waiting for it */
  const refreshing = new Map();
  /** @type {Set<string>} tools the person allowed always while the app runs, `<connector>/<tool>` */
  const allowed = new Set();
  const changed = () => { try { o.onChange?.(); } catch { /* a listener's own trouble */ } };

  /* a connector's id names its file, encoded: a name in the folder whatever the id holds, never a path out of it
     (an official id, letters and dashes, is its own name) */
  const file = (id) => join(dir, `${encodeURIComponent(String(id))}.json`);
  /** what is kept of a connector: its OAuth state and what its server offers */
  const read = (id) => {
    try { return JSON.parse(o.unseal(readFileSync(file(id)))); } catch { return null; }
  };
  const write = (id, value) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(file(id), o.seal(JSON.stringify(value)), { mode: 0o600 });
  };
  /* one not among those read a moment ago is looked for again (just installed or added) */
  const defOf = async (id) => (await o.defs()).find((d) => d.id === id) ?? (await o.defs({ fresh: true })).find((d) => d.id === id) ?? null;
  /** Whether a connector is connected by what the person puts in (a key), not a sign-in. @param {ConnectorDef} def */
  const keyed = (def) => Boolean(!def.local && def.asks && Object.keys(def.asks).length);
  /**
   * What is kept of a connector, for its server as it is now: a sign-in is kept with the address it was got for (`url`)
   * and is never sent anywhere else, so a connector whose address changed, or another that came to have its id, is
   * signed in to again (one kept before addresses were, by an id only OpenFilm's own had, is that one's). A key is kept
   * with its address always, and is no sign-in's (nor a sign-in a key's).
   */
  const keptFor = (def) => {
    const kept = read(def.id);
    if (!kept) return null;
    if (def.local) return kept.local ? kept : null;
    if (kept.local || keyed(def) !== Boolean(kept.values)) return null;
    return (keyed(def) ? kept.url === def.url : !kept.url || kept.url === def.url) ? kept : null;
  };
  /** Whether a connector is connected: a local one once its program was read, a remote one signed in (or its key put in) and not run out. */
  const isConnected = (def, kept) => (def.local ? Boolean(kept?.connectedAt)
    : keyed(def) ? Boolean(kept?.values && kept.connectedAt) && !kept.expired : Boolean(kept?.oauth?.tokens?.access_token) && !kept.expired);
  /** What a connector's requests carry besides the agent's: its headers, with the person's values put in. */
  const headersOf = (def, kept) => headersWith(def.headers, kept?.values ?? {});
  /** What a connector asks for, as its page lists it. @param {ConnectorDef} def @returns {ConnectorAsk[]} */
  const asksList = (def) => Object.entries(def.asks ?? {}).map(([name, ask]) => ({ name, ...ask }));

  /* the local connectors' programs (local-programs.mjs); what one offers is kept again each time it starts */
  const envOf = async () => Object.fromEntries(Object.entries((await o.env?.()) ?? process.env)
    .filter(([k, v]) => typeof v === 'string' && !k.startsWith('OPENFILM_')));
  const where = o.platform ? { platform: o.platform } : {};
  const programs = createPrograms({ log, ...(o.idleMs ? { idleMs: o.idleMs } : {}), onStart: (id, offered) => {
    const kept = read(id);
    if (!kept?.local) return;
    const list = offered.tools;
    if (JSON.stringify(list) === JSON.stringify(kept.list) && offered.instructions === kept.instructions) return;
    write(id, { ...kept, list, tools: list.map(toolOf), server: offered.server?.title ?? offered.server?.name ?? kept.server, instructions: offered.instructions ?? '' });
    changed();
  } });
  /**
   * A local connector's program as it runs: with its app where it was found, else (moved, updated) found again.
   * @param {ConnectorDef & { local: NonNullable<ConnectorDef['local']> }} def
   */
  const runFor = async (def) => {
    const env = await envOf();
    const kept = read(def.id);
    const quick = runOf(def.local, kept?.app ?? null, { env, ...where });
    if (quick.ok && (!kept?.app || existsSync(kept.app))) return quick.run;
    const found = await findApp(def.local, { env, ...where });
    if (!found.ok) throw new Error(found.error);
    write(def.id, { ...read(def.id), app: found.app, ...(found.version ? { version: found.version } : {}) });
    return found.run;
  };

  /** The OAuth provider of one connector, its state in the kept file (`opened`: the browser may be opened by it). */
  const providerOf = (def, redirectUrl, opened) => {
    const store = {
      load: () => read(def.id)?.oauth,
      save: (state) => { const kept = read(def.id) ?? {}; write(def.id, { ...kept, url: def.url, redirectUrl, oauth: state }); },
    };
    return new McpOAuthProvider({
      serverUrl: def.url, redirectUrl,
      clientMetadata: { client_name: 'OpenFilm', client_uri: 'https://openfilm.dev', grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'], token_endpoint_auth_method: 'none' },
      store,
      onRedirect: (url) => {
        if (!opened.value) throw new Error('signed out');
        /* the page is the service's to name: one that is not a web page is never handed to the system to open */
        if (!signInPage(url)) throw new Error(`The service's sign-in page is not a web address (${url.protocol}), so OpenFilm did not open it.`);
        return o.openExternal(url.href);
      },
    });
  };

  /** The tools a connected server offers, as its page lists them (read-only ones apart from those that change things). */
  const toolsOf = async (def, provider) => {
    const client = new McpClient({ name: 'OpenFilm', version: '1' });
    await client.connect(new StreamableHttpTransport({ url: def.url, headers: headersOf(def, null), authProvider: adaptOAuthProvider(provider), openGetStream: false, fetch: doFetch }));
    try {
      const tools = await client.listTools({ timeoutMs: 20_000 });
      return { server: client.serverInfo?.title ?? client.serverInfo?.name, tools: tools.map(toolOf) };
    } finally { await client.close().catch(() => {}); }
  };

  /**
   * A fresh access token for a connector signed in (refreshed first when it runs out, or `force`d after a 401), or
   * null when it is not signed in or its refresh was refused (then it says so in `states`).
   */
  const token = async (def, force = false) => {
    const id = def.id;
    const kept = keptFor(def);
    const tokens = kept?.oauth?.tokens;
    if (!tokens?.access_token) return null;
    const runsOut = kept.oauth.tokensExpireAt ?? Infinity;
    if (!force && runsOut - EARLY_MS > Date.now()) return tokens.access_token;
    if (!refreshing.has(id)) {
      refreshing.set(id, (async () => {
        if (!kept.oauth.tokens.refresh_token) { write(id, { ...kept, expired: true }); changed(); return null; }
        /* refreshed in place: the flow uses the refresh token, never the browser here */
        write(id, { ...kept, oauth: { ...kept.oauth, tokensExpireAt: 0 } });
        const provider = providerOf(def, kept.redirectUrl, { value: false });
        try {
          const done = await authorizeMcp(provider, { serverUrl: def.url, fetch: doFetch });
          if (done !== 'AUTHORIZED') throw new Error('signed out');
          return read(id)?.oauth?.tokens?.access_token ?? null;
        } catch (e) {
          log(`connector ${id}: refresh refused (${e instanceof Error ? e.message : e})`);
          write(id, { ...(read(id) ?? kept), expired: true });
          changed();
          return null;
        }
      })().finally(() => refreshing.delete(id)));
    }
    return refreshing.get(id);
  };

  /* the door: one server, a secret in every path, each connector at its id */
  const secret = randomBytes(18).toString('base64url');
  /** @type {Promise<string> | null} */
  let door = null;
  /** @type {import('node:http').Server | null} */
  let server = null;
  const openDoor = () => (door ??= new Promise((done, fail) => {
    server = createServer((req, res) => { void pass(req, res); });
    server.on('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server?.address();
      done(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}/${secret}`);
    });
  }));

  /** One request of an agent to a connector, carried on to its service with the person's token. */
  async function pass(req, res) {
    const [, key, id] = (req.url ?? '').split('?')[0].split('/');
    if (key !== secret || !ID.test(id ?? '')) { res.writeHead(404).end(); return; }
    const def = await defOf(id);
    if (!def) { res.writeHead(404).end(); return; }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    let message = null;
    try { message = body ? JSON.parse(body.toString()) : null; } catch { /* not JSON: the service's to answer */ }
    if (def.local) { await passLocal(/** @type {any} */ (def), req, res, message, Boolean(body)); return; }
    /* a tool that may change something: the person says first (none asked: refused) */
    const refusal = await refuse(def, message);
    if (refusal) { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(refusal)); return; }
    const send = async (bearer, kept = null) => {
      if (!def.url) throw new Error('it has no address');
      const headers = new Headers(headersOf(def, kept));
      for (const h of ASKED) { const v = req.headers[h]; if (typeof v === 'string') headers.set(h, v); }
      if (bearer) headers.set('authorization', `Bearer ${bearer}`);
      return doFetch(def.url, { method: req.method ?? 'POST', headers, ...(body && req.method !== 'GET' ? { body } : {}) });
    };
    if (keyed(def)) { await passKeyed(def, req, res, send); return; }
    let bearer = await token(def);
    if (!bearer) { res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: `Sign in to ${def.title ?? id} in OpenFilm first.` })); return; }
    let answer;
    try {
      answer = await send(bearer);
      if (answer.status === 401) {
        await answer.body?.cancel().catch(() => {});
        bearer = await token(def, true);
        if (!bearer) { res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: `Sign in to ${def.title ?? id} in OpenFilm again.` })); return; }
        answer = await send(bearer);
      }
    } catch (e) {
      res.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify({ error: `${def.title ?? id} could not be reached: ${e instanceof Error ? e.message : e}` }));
      return;
    }
    answerWith(req, res, answer);
  }

  /** A service's answer, streamed back to the agent with the headers it may see. @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {Response} answer */
  function answerWith(req, res, answer) {
    const headers = {};
    for (const h of ANSWERED) { const v = answer.headers.get(h); if (v) headers[h] = v; }
    res.writeHead(answer.status, headers);
    if (!answer.body) { res.end(); return; }
    const stream = Readable.fromWeb(/** @type {any} */ (answer.body));
    req.on('close', () => stream.destroy());
    stream.on('error', () => res.end());
    stream.pipe(res);
  }

  /**
   * One request of an agent to a connector connected by its key: carried on with the key in its headers. A key the
   * service refuses (401) is said as run out, on its page and to the agent, to be put in again; never tried again here.
   * @param {ConnectorDef} def @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res
   * @param {(bearer: string | null, kept: any) => Promise<Response>} send
   */
  async function passKeyed(def, req, res, send) {
    const name = def.title ?? def.id;
    const json = (status, value) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    const kept = keptFor(def);
    if (!isConnected(def, kept)) { json(401, { error: kept?.expired ? `${name} refused its key: put a new one in OpenFilm (Library › Connectors › ${name}).` : `Connect ${name} in OpenFilm first: it needs its key.` }); return; }
    let answer;
    try { answer = await send(null, kept); } catch (e) {
      json(502, { error: `${name} could not be reached: ${e instanceof Error ? e.message : e}` });
      return;
    }
    if (answer.status === 401) {
      await answer.body?.cancel().catch(() => {});
      log(`connector ${def.id}: its key was refused`);
      write(def.id, { ...kept, expired: true });
      changed();
      json(401, { error: `${name} refused its key: put a new one in OpenFilm (Library › Connectors › ${name}).` });
      return;
    }
    answerWith(req, res, answer);
  }

  /**
   * One MCP request (or a batch) of an agent's to a local connector, answered here: what it offers from what was kept
   * (no program started to list it), a tool's call by its program, started if it is not. Plain JSON answers; a
   * notification only taken.
   * @param {ConnectorDef & { local: NonNullable<ConnectorDef['local']> }} def
   * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {any} message @param {boolean} sent
   */
  async function passLocal(def, req, res, message, sent) {
    const json = (status, value) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (req.method === 'DELETE') { res.writeHead(200).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST, DELETE' }).end(); return; }
    if (!message || typeof message !== 'object') { json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: sent ? 'Parse error' : 'Empty request' } }); return; }
    const kept = keptFor(def);
    if (!isConnected(def, kept)) { json(401, { error: `Connect ${def.title ?? def.id} in OpenFilm first.` }); return; }
    const asked = (Array.isArray(message) ? message : [message]).filter((m) => m && typeof m === 'object' && typeof m.method === 'string' && m.id !== undefined && m.id !== null);
    if (!asked.length) { res.writeHead(202).end(); return; }
    const answers = await Promise.all(asked.map((m) => answerLocal(def, kept, m)));
    json(200, Array.isArray(message) ? answers : answers[0]);
  }

  /** One request to a local connector, answered. @param {ConnectorDef & { local: NonNullable<ConnectorDef['local']> }} def @param {any} kept @param {any} m */
  async function answerLocal(def, kept, m) {
    const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    const name = def.title ?? def.id;
    switch (m.method) {
      case 'initialize': {
        /* what its server says, then where its app is here, for what an agent runs itself (a render in the background) */
        const where = kept.app ? `${def.local.app}${kept.version ? ` ${kept.version}` : ''} on this computer: ${kept.app}` : '';
        const instructions = [kept.instructions?.trim(), where].filter(Boolean).join('\n\n');
        return ok({ protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0],
          capabilities: { tools: {} }, serverInfo: { name: kept.server ?? name, version: '1' }, ...(instructions ? { instructions } : {}) });
      }
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: kept.list ?? [] });
      case 'tools/call': {
        if (typeof m.params?.name !== 'string') return { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'Which tool?' } };
        const refusal = await refuse(def, m);
        if (refusal) return refusal;
        try {
          const args = m.params.arguments && typeof m.params.arguments === 'object' ? m.params.arguments : {};
          return ok(await programs.call(def.id, await runFor(def), m.params.name, args, CALL_MS));
        } catch (e) {
          log(`connector ${def.id}: ${m.params.name} failed (${e instanceof Error ? e.message : e})`);
          return ok({ isError: true, content: [{ type: 'text', text: `${name}: ${e instanceof Error ? e.message : String(e)}` }] });
        }
      }
      default: return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `${name} here answers tools only (not ${m.method}).` } };
    }
  }

  /**
   * A call of a tool not read-only, asked of the person; the answer the agent gets when they refuse (a tool's error, as
   * MCP says a tool failed), else null to go on. A local connector's tools the person's yes to it covered are not asked.
   */
  async function refuse(def, message) {
    const calls = (Array.isArray(message) ? message : [message]).filter((m) => m?.method === 'tools/call' && typeof m.params?.name === 'string');
    for (const call of calls) {
      const name = call.params.name;
      const kept = keptFor(def);
      const tool = (kept?.tools ?? []).find((t) => t.name === name);
      if (tool?.readOnly || allowed.has(`${def.id}/${name}`) || (def.local && kept?.allow?.includes(name))) continue;
      const answer = o.confirm
        ? await o.confirm({ id: def.id, title: def.title ?? def.id, tool: name, toolTitle: tool?.title ?? name, input: call.params.arguments ?? {} }).catch(() => 'no')
        : 'no';
      if (answer === 'always') { allowed.add(`${def.id}/${name}`); continue; }
      if (answer === 'once') continue;
      log(`connector ${def.id}: ${name} not allowed by the person`);
      const said = { jsonrpc: '2.0', id: call.id, result: { isError: true, content: [{ type: 'text',
        text: `The person did not allow ${tool?.title ?? name} in ${def.title ?? def.id} this time. Do not try it again unasked; say what you would have done.` }] } };
      return Array.isArray(message) && !def.local ? [said] : said;
    }
    return null;
  }

  /**
   * Connect a connector by what the person put in (its key): the values checked, what its server offers read with them
   * (a key the service refuses is said so), then kept as a sign-in's tokens are, for its address alone.
   * @param {ConnectorDef} def @param {unknown} given
   * @returns {Promise<{ ok: true } | { ok: false, error: string, cancelled?: boolean, refused?: true }>}
   */
  async function connectKey(def, given) {
    const id = def.id;
    const name = def.title ?? id;
    signing.get(id)?.cancel();
    failed.delete(id);
    let cancelled = false;
    signing.set(id, { cancel: () => { cancelled = true; } });
    changed();
    const client = new McpClient({ name: 'OpenFilm', version: '1' });
    try {
      if (!def.url) throw new Error(`${name} has no address.`);
      const values = valuesFor(def.asks ?? {}, given);
      await client.connect(new StreamableHttpTransport({ url: def.url, headers: headersWith(def.headers, values), openGetStream: false, fetch: doFetch }));
      const tools = await client.listTools({ timeoutMs: 20_000 });
      if (cancelled) throw new Error('cancelled');
      write(id, { url: def.url, values, server: client.serverInfo?.title ?? client.serverInfo?.name, tools: tools.map(toolOf), connectedAt: Date.now(), expired: false });
      log(`connector ${id}: connected by its key, ${tools.length} tools`);
      return { ok: true };
    } catch (e) {
      const said = e instanceof Error ? e.message : String(e);
      /* the service's own no (pi-mcp McpHttpError): the key wrong, run out, or not allowed what was asked */
      const status = /** @type {{ status?: unknown }} */ (e)?.status;
      const refused = !cancelled && (status === 401 || status === 403);
      const error = cancelled ? 'cancelled' : refused ? `${name} did not take this key: check it, and what it may do, then try again.` : said;
      if (!cancelled) { failed.set(id, { error }); log(`connector ${id}: not connected (${said})`); }
      return { ok: false, error, ...(cancelled ? { cancelled: true } : {}), ...(refused ? { refused: /** @type {const} */ (true) } : {}) };
    } finally {
      await client.close().catch(() => {});
      signing.delete(id);
      changed();
    }
  }

  /**
   * Connect a connector on this computer: its app looked for and checked, the person's yes, what readies it run, its
   * program started to read what it offers. Nothing is put in or started before the yes.
   * @param {ConnectorDef & { local: NonNullable<ConnectorDef['local']> }} def
   * @returns {Promise<{ ok: true } | { ok: false, error: string, cancelled?: boolean, download?: string }>}
   */
  async function connectLocal(def) {
    const id = def.id;
    signing.get(id)?.cancel();
    failed.delete(id);
    const abort = new AbortController();
    signing.set(id, { cancel: () => abort.abort() });
    changed();
    /** @type {string | undefined} */
    let download;
    try {
      const env = await envOf();
      const platform = o.platform ?? process.platform;
      let found = await findApp(def.local, { env, ...where });
      /* the app there but a program it runs on not (uv): put in by its maker's own installer, once the person said yes */
      const missing = !found.ok && found.need ? def.local.needs?.find((n) => n.command === found.need && n.install?.[/** @type {'darwin' | 'win32' | 'linux'} */ (platform)]?.length) : undefined;
      if (!found.ok && !missing) { download = found.download; throw new Error(found.error); }
      if (abort.signal.aborted) throw new Error('cancelled');
      const command = found.ok ? [found.run.command, ...found.run.args] : [def.local.server.command.replaceAll('${APP}', found.app ?? def.local.app), ...(def.local.server.args ?? [])];
      const yes = o.confirmLocal ? await o.confirmLocal({ id, title: def.title ?? id, app: def.local.app, ...(def.local.consent ? { consent: def.local.consent } : {}),
        command: command.join(' '), setup: Boolean(def.local.setup?.length), ...(missing ? { installs: missing.name } : {}) }).catch(() => false) : false;
      if (!yes) abort.abort();
      if (abort.signal.aborted) throw new Error('cancelled');
      if (missing) {
        const put = await installNeed(def.local, missing.command, { env, platform, signal: abort.signal, log });
        if (!put.ok) { download = put.download; throw new Error(put.error); }
        found = await findApp(def.local, { env, ...where });
        if (!found.ok) { download = found.download; throw new Error(found.error); }
      }
      if (!found.ok) throw new Error(found.error);
      const ready = await setUp(def.local, found.app, { env: found.run.env, signal: abort.signal, log });
      if (!ready.ok) throw new Error(ready.error);
      /* started afresh, with what was just put in */
      await programs.stop(id);
      const { tools, client } = await programs.ready(id, found.run);
      if (abort.signal.aborted) { await programs.stop(id); throw new Error('cancelled'); }
      write(id, { local: true, app: found.app, ...(found.version ? { version: found.version } : {}), list: tools, tools: tools.map(toolOf),
        server: client.serverInfo?.title ?? client.serverInfo?.name, instructions: client.instructions ?? '', allow: def.local.allow ?? [], connectedAt: Date.now() });
      log(`connector ${id}: connected, ${found.app ?? found.run.command}${found.version ? ` ${found.version}` : ''}, ${tools.length} tools`);
      return { ok: true };
    } catch (e) {
      const cancelled = abort.signal.aborted;
      const error = cancelled ? 'cancelled' : e instanceof Error ? e.message : String(e);
      if (!cancelled) { failed.set(id, { error, ...(download ? { download } : {}) }); log(`connector ${id}: not connected (${error})`); }
      return { ok: false, error, ...(cancelled ? { cancelled: true } : {}), ...(download && !cancelled ? { download } : {}) };
    } finally {
      signing.delete(id);
      changed();
    }
  }

  return {
    /** Every connector with whether it is signed in, signing in, run out, or failed, and the tools it offers. */
    async states() {
      return (await o.defs()).map((def) => {
        const kept = keptFor(def);
        const connected = isConnected(def, kept);
        const failure = failed.get(def.id);
        return { id: def.id, connected, signingIn: signing.has(def.id), expired: Boolean(kept?.expired),
          ...(failure ? { error: failure.error, ...(failure.download ? { download: failure.download } : {}) } : {}), ...(kept?.server ? { server: kept.server } : {}),
          tools: connected ? kept?.tools ?? [] : [], ...(kept?.connectedAt ? { connectedAt: kept.connectedAt } : {}),
          ...(def.local ? { local: /** @type {const} */ (true), running: programs.running(def.id), ...(kept?.version ? { version: kept.version } : {}) } : {}),
          ...(keyed(def) ? { key: /** @type {const} */ (true), asks: asksList(def) } : {}) };
      });
    },

    /**
     * Sign in to a connector: its service's page opened in the browser, its answer waited for (five minutes), then
     * what the server offers read. Any sign-in kept before is let go first. One connected by its key is connected with
     * the `values` the person put in; asked with none, it says what it needs (`needsKey`, its `asks`), for its page to
     * ask them.
     * @param {string} id @param {{ values?: unknown }} [given]
     * @returns {Promise<{ ok: true } | { ok: false, error: string, cancelled?: boolean, refused?: true, needsKey?: true, title?: string, asks?: ConnectorAsk[] }>}
     */
    async connect(id, given = {}) {
      const def = await defOf(id);
      if (!def) return { ok: false, error: `There is no connector "${id}".` };
      if (def.local) return connectLocal(/** @type {any} */ (def));
      if (keyed(def)) {
        if (given.values === undefined) return { ok: false, error: `${def.title ?? id} needs its key.`, needsKey: true, title: def.title ?? id, asks: asksList(def) };
        return connectKey(def, given.values);
      }
      if (!def.url) return { ok: false, error: `${def.title ?? id} has no address.` };
      signing.get(id)?.cancel();
      failed.delete(id);
      const abort = new AbortController();
      let callback = null;
      signing.set(id, { cancel: () => { abort.abort(); void callback?.close(); } });
      changed();
      try {
        callback = await OAuthCallbackServer.listen({ host: '127.0.0.1', ...(o.callbackHost ? { redirectHost: o.callbackHost } : {}), timeoutMs: SIGN_IN_MS, renderPage: callbackPage });
        rmSync(file(id), { force: true });
        const provider = providerOf(def, callback.redirectUrl, { value: true });
        const first = await authorizeMcp(provider, { serverUrl: def.url, fetch: doFetch, signal: abort.signal });
        if (first === 'REDIRECT') {
          const answer = await callback.waitForCallback(await provider.state());
          if (abort.signal.aborted) throw new Error('cancelled');
          const done = await authorizeMcp(provider, { serverUrl: def.url, authorizationCode: answer.code, ...(answer.iss ? { iss: answer.iss } : {}), fetch: doFetch, signal: abort.signal });
          if (done !== 'AUTHORIZED') throw new Error('The service did not let OpenFilm in.');
        }
        const offered = await toolsOf(def, provider);
        write(id, { ...read(id), url: def.url, ...offered, connectedAt: Date.now(), expired: false });
        log(`connector ${id}: signed in, ${offered.tools.length} tools`);
        return { ok: true };
      } catch (e) {
        const cancelled = abort.signal.aborted;
        const error = cancelled ? 'cancelled' : e instanceof Error ? e.message : String(e);
        if (!cancelled) { failed.set(id, { error }); log(`connector ${id}: sign-in failed (${error})`); }
        return { ok: false, error, ...(cancelled ? { cancelled: true } : {}) };
      } finally {
        signing.delete(id);
        await callback?.close().catch(() => {});
        changed();
      }
    },

    /** A sign-in waiting for the browser, given up. */
    cancel(id) { signing.get(id)?.cancel(); },

    /** Signed out: what was kept of it let go (the service's own grant stays until revoked there); a local one's program stopped. */
    disconnect(id) {
      if (!ID.test(id)) return;
      signing.get(id)?.cancel();
      failed.delete(id);
      void programs.stop(id);
      for (const key of allowed) if (key.startsWith(`${id}/`)) allowed.delete(key);
      rmSync(file(id), { force: true });
      changed();
    },

    /**
     * The connectors a session is given: of those on (openfilm/plugins connectorServers), the ones signed in, each at
     * its door here, as a remote MCP server with no credentials of its own.
     * @param {Array<{ name: string, plugin: string, type: string }>} servers
     */
    async forSession(servers) {
      const defs = await o.defs();
      const on = servers.filter((s) => {
        const def = defs.find((d) => d.id === s.plugin);
        return def && s.type === (def.local ? 'stdio' : 'http') && isConnected(def, keptFor(def));
      });
      if (!on.length) return [];
      const base = await openDoor();
      return on.map((s) => ({ name: s.name, plugin: s.plugin, title: defs.find((d) => d.id === s.plugin)?.title ?? s.name, type: 'http', url: `${base}/${s.plugin}` }));
    },

    /** The door, opened if it is not (for tests and the agents' own processes). */
    door: openDoor,

    async close() {
      for (const s of signing.values()) s.cancel();
      await programs.close();
      await new Promise((done) => (server ? server.close(() => done(undefined)) : done(undefined)));
    },
  };
}

/**
 * The page's way to the connectors (preload.cjs `connectors`):
 *   desktop:connectors:list        → [ConnectorState]
 *   desktop:connectors:connect     { id, values? } → { ok } | { ok: false, error, cancelled?, needsKey?, asks? }   signed in,
 *                                  in the browser, or connected by what the person put in (`values`: its key)
 *   desktop:connectors:cancel      { id }   a sign-in waiting for the browser, given up
 *   desktop:connectors:disconnect  { id }   signed out
 *   desktop:connectors:add         { url, title?, key? } → { id }   one of the person's own, by its server's address (`key`: it takes one)
 *                                  (`add`: openfilm/connectors addConnector), to sign in to next
 * and `desktop:connectors` sent to the pages with every change.
 * @param {import('electron').IpcMain} ipcMain
 * @param {ReturnType<typeof createConnectors>} connectors
 * @param {{ trusted: (event: unknown) => boolean, log?: (line: string) => void,
 *   add?: (given: { url: string, title?: string, key?: boolean }) => { id: string } | Promise<{ id: string }> }} o
 */
export function registerConnectorsIpc(ipcMain, connectors, o) {
  const handle = (channel, fn) => ipcMain.handle(channel, async (event, opts) => {
    if (!o.trusted(event)) throw new Error('not the window\'s page');
    try { return await fn(opts ?? {}); } catch (e) { o.log?.(`${channel}: ${e instanceof Error ? e.message : e}\n`); throw e; }
  });
  const idOf = (opts) => (typeof opts.id === 'string' && ID.test(opts.id) ? opts.id : (() => { throw new Error('no such connector'); })());
  handle('desktop:connectors:list', () => connectors.states());
  handle('desktop:connectors:connect', (opts) => connectors.connect(idOf(opts), opts.values && typeof opts.values === 'object' ? { values: opts.values } : {}));
  handle('desktop:connectors:cancel', (opts) => { connectors.cancel(idOf(opts)); return { ok: true }; });
  handle('desktop:connectors:disconnect', (opts) => { connectors.disconnect(idOf(opts)); return { ok: true }; });
  handle('desktop:connectors:add', async (opts) => {
    if (!o.add) throw new Error('connectors cannot be added here');
    if (typeof opts.url !== 'string') throw new Error('give the connector\'s address');
    const { id } = await o.add({ url: opts.url.slice(0, 600), ...(typeof opts.title === 'string' ? { title: opts.title.slice(0, 60) } : {}), ...(opts.key === true ? { key: true } : {}) });
    return { id };
  });
}
