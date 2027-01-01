/**
 * The connectors' sign-in and their door for agents. A connector (openfilm/plugins: a plugin with a `.mcp.json`) is a
 * service's own remote MCP server; the person signs in to it here once, in their browser, and every agent the app runs
 * (its own Pi, Claude Code, Codex…) uses it from then on, none of them holding the person's credentials.
 *
 * Signing in is the MCP authorization flow (OAuth 2.1 with PKCE; OpenFilm registers itself with the service's
 * authorization server, RFC 7591, as most connectors' servers allow), with a loopback redirect on this computer
 * (RFC 8252): `connect` opens the service's page in the browser and waits for the answer. An authorization server that
 * lets no client register itself but reads a client's metadata document (CIMD) is given OpenFilm's
 * (`CLIENT_DOCUMENT`, on openfilm.dev), whose address is then OpenFilm's client id; such a server checks the redirect
 * against the document's own list, port and all, so that sign-in's answer comes back on one of `DOCUMENT_PORTS`. One
 * that does both but does not register OpenFilm is given the document then, or at once where the connector's plugin
 * says that is its way (`document`); one that will not register it and reads none has turned OpenFilm away
 * (`turnedAway`), which nothing the person does puts right. What it gets (the client
 * registered, the tokens, the tools the server offers) is kept per connector in `<dataDir>/connectors/<id>.json`, sealed
 * with the system's keychain (main.mjs seal). Tokens are refreshed when they run out; a refresh refused means signing in
 * again, said in `states`, never by opening the browser unasked.
 *
 * A server that names no authorization server and answers without a sign-in (Shutterstock's) is connected as it is
 * (`open`): no browser, nothing of the person's sent. One that comes to ask for a sign-in is said as run out, to be
 * connected again, and signed in to then.
 *
 * The door: a server on 127.0.0.1 that agents reach a connector through, `http://127.0.0.1:<port>/<secret>/<id>`, as a
 * Streamable HTTP MCP server. It forwards each request to the service with the person's token (refreshed, and once more
 * on a 401) and streams the answer back. `forSession` gives a session the connectors on and signed in, at their door.
 * Connecting authorizes the visible tools. Application-scoped tools also need a grant for the running app, kept
 * only in that agent session. Disconnecting or replacing a connection revokes pending requests and old secrets.
 *
 * A connector whose server takes a key in place of a sign-in (its mcp.json's headers put `${user_config.<name>}`:
 * openfilm/user-config, as GitHub's takes a personal access token and Epidemic Sound's its MCP key) is connected by the
 * person pasting it on its page: `connect` with the values checks them by reading what the server offers, keeps them as
 * a sign-in's tokens are (sealed, for that address alone), and the door sends them in its headers. One its service
 * refuses is said in `states` as a sign-in run out (`expired`), to be put in again.
 *
 * An app's own server on this computer, at an address (`here`: Figma's, once the person turned it on in the app), asks
 * for no sign-in either and answers only while its app is open: connecting reads what it offers, kept so an agent is told
 * of its tools whether or not the app is open, and each call reaches it then. One that does not answer is said so
 * (`away`): open the app, turn its server on.
 *
 * A connector on this computer (`local`: an app's own MCP server, a program, Blender's, DaVinci Resolve's;
 * internal/plugin-spec.md §16.4) is at the same door. Connecting it is no sign-in: its app is looked for and checked
 * (its version, what its server runs on), the person says yes once to what the agent may then do in it
 * (`confirmLocal`), what readies it runs (its add-on put in), and its program is started once to read its tools. From
 * then on its program is started when an agent first calls it and stopped when idle (local-programs.mjs); the door
 * answers an agent's MCP requests from what was kept and what the running program offers. An app whose maker
 * publishes its server to npm (剪映's) has it fetched here, that one version, after the same yes, and run on the app's
 * own Node (npm-package.mjs): the person needs no Node.js. Another version its plugin names later is fetched when the
 * program next starts.
 * Reads no Electron module (the browser, the seal and the plugins are passed in), so `node --test` can use it.
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { isDeepStrictEqual } from 'node:util';
import { McpClient, StreamableHttpTransport } from '@earendil-works/pi-mcp';
import { McpOAuthProvider, OAuthCallbackServer, OAuthError, OAuthRegistrationError, adaptOAuthProvider, authorizeMcp, discoverOAuthServerInfo, parseWwwAuthenticate, refreshAuthorization, selectResource } from '@earendil-works/pi-mcp/oauth';
import { headersWith, valuesFor } from 'openfilm/user-config';
import { blenderExecutable, createPrograms, findApp, installNeed, runOf, setUp } from './local-programs.mjs';
import { nodeRuntime } from './node-runtime.mjs';
import { fetchPackage } from './npm-package.mjs';
import { targetOf, targetPolicyValid } from './computer-target.mjs';
import { applicationAccess, targetError, targetTools } from './connector-target.mjs';

/**
 * @typedef {{ id: string, title?: string, on?: boolean, external?: true, url?: string, headers?: Record<string, string>,
 *   asks?: Record<string, import('openfilm/user-config').Ask>, open?: true, scopes?: string[], document?: true, here?: true, local?: import('openfilm/connectors').Local }} ConnectorDef  a
 *   connector and its server: its first remote one's address (what its requests carry, and what of that the person
 *   gives: `asks`; `open`: its plugin says it asks for no sign-in; `scopes`: the permissions its sign-in asks for, all
 *   its server offers when none are said; `document`: signed in to by OpenFilm's client document, though its service
 *   registers clients too; `here`: an app's own on this computer), or its program (`local`)
 * @typedef {{ name: string, title: string, description: string, readOnly: boolean }} ConnectorTool
 * @typedef {{ plugins: Map<string, AbortSignal>, programs: ReturnType<typeof createPrograms>, signal?: AbortSignal,
 *   access: ReturnType<typeof applicationAccess> }} AgentDoor
 * @typedef {{ name: string } & import('openfilm/user-config').Ask} ConnectorAsk
 * @typedef {{ id: string, connected: boolean, signingIn: boolean, expired: boolean, error?: string, download?: string,
 *   server?: string, tools: ConnectorTool[], connectedAt?: number, local?: true, version?: string, running?: boolean,
 *   key?: true, asks?: ConnectorAsk[], open?: true, here?: true, turnedAway?: true, away?: true, unavailableStatus?: number }} ConnectorState
 *   `download`: where to get what a local one lacks; `version`: its app's; `running`: its program, now; `key`: one
 *   connected by what the person puts in (`asks`), not a sign-in; `open`: one that asks for no sign-in (connected
 *   without one; before it is, as its plugin says); `here`: an app's own server on this computer; with `error`, what
 *   kind it is: `turnedAway` (the service would not register OpenFilm), `away` (the app does not answer),
 *   `unavailableStatus` (the HTTP 5xx status from MCP initialization)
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
 * OpenFilm's OAuth client metadata document (CIMD, draft-ietf-oauth-client-id-metadata-document), which openfilm.dev
 * serves (the private cloud repository's site Worker). Its address is OpenFilm's client id at an authorization server
 * that reads it; the redirects it names are these ports on this computer, the first one free taken for a sign-in.
 */
export const CLIENT_DOCUMENT = 'https://openfilm.dev/oauth/client-metadata.json';
export const DOCUMENT_PORTS = [47474, 47475, 47476];
/** The redirects the document names, one for each port. */
export const documentRedirects = (ports = DOCUMENT_PORTS) => ports.map((port) => `http://127.0.0.1:${port}/callback`);
/**
 * Whether an authorization server signs OpenFilm in by its document: it reads one and lets no client register itself.
 * One that does both is registered with, as every other is, and signs OpenFilm in by the document only when that fails:
 * what works stays as it is. A connector whose plugin says the document is the way in (`document`) goes by it at once.
 * @param {{ client_id_metadata_document_supported?: boolean, registration_endpoint?: string } | undefined} metadata
 */
export const byDocument = (metadata) => metadata?.client_id_metadata_document_supported === true && !metadata.registration_endpoint;
/* the permission to stay signed in, as authorization servers name it (OpenID Connect) */
const STAY = 'offline_access';
/**
 * What a sign-in asks for: the permissions its plugin names, else all its server does; and to stay signed in, where
 * the authorization server lists that (MCP: a server names none of its own for it, the client asks for it), without
 * which some give nothing to refresh the sign-in with and it ends within the hour. None named anywhere: none asked, the
 * service's own default. Undefined: nothing to ask for. `stay` false: only what is named, for a service that takes no
 * more.
 * @param {string[] | undefined} scopes
 * @param {{ resourceMetadata?: { scopes_supported?: string[] }, authorizationServerMetadata?: { scopes_supported?: string[] } } | null | undefined} info
 * @param {boolean} [stay]
 */
export const permissionsFor = (scopes, info, stay = true) => {
  const named = scopes?.length ? scopes : info?.resourceMetadata?.scopes_supported ?? [];
  if (!named.length) return undefined;
  return (stay && info?.authorizationServerMetadata?.scopes_supported?.includes(STAY) && !named.includes(STAY) ? [...named, STAY] : named).join(' ');
};
/**
 * Whether a service would not register OpenFilm: its own no (an app it does not know, a redirect it does not take), not
 * a moment's trouble (its server's fault, too many asking at once).
 * @param {unknown} e
 */
const wouldNotRegister = (e) => e instanceof OAuthRegistrationError && e.status >= 400 && e.status < 500 && ![408, 425, 429].includes(e.status);

/**
 * Whether a service's sign-in page may be opened in the person's browser: a web page over https, or over http on this
 * computer (a service under test). Its address is what the service's server says (its authorization endpoint), and
 * the system opens whatever it is handed: a `file:` or `smb:` address, or another app's scheme, could start a program
 * the person never allowed, so anything else is refused (as CVE-2025-6514 was mcp-remote's).
 * @param {URL} url
 */
export const signInPage = (url) => url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));

/* where an authorization server describes itself (RFC 8414, OpenID Connect) */
const DESCRIBES = /\/\.well-known\/(oauth-authorization-server|openid-configuration)(\/|$)/;
/**
 * `fetch`, for finding out how a server signs people in: an authorization server that describes itself without
 * `response_types_supported`, which the standard wants said and pi-mcp takes no description without (Tencent
 * Meeting's says all the rest), is read as one that gives a code, the only way an MCP server signs anyone in. One that
 * says what it gives is read as it says; everything else passes as it came.
 * @param {typeof fetch} doFetch @returns {typeof fetch}
 */
export const describing = (doFetch) => async (input, init) => {
  const answer = await doFetch(input, init);
  const at = new URL(typeof input === 'string' ? input : 'url' in input ? input.url : input.href);
  if (!answer.ok || !DESCRIBES.test(at.pathname)) return answer;
  const said = await answer.clone().json().catch(() => null);
  if (!said || typeof said !== 'object' || Array.isArray(said) || (said.response_types_supported ?? null) !== null) return answer;
  return new Response(JSON.stringify({ ...said, response_types_supported: ['code'] }), { status: answer.status, headers: { 'content-type': 'application/json' } });
};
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

/**
 * The tools a server offers an agent: not those it keeps for its own cards' buttons (MCP Apps: `_meta.ui.visibility`
 * without `model`), which no card here presses.
 * @param {any[]} tools @param {string[]} [names]
 */
const forAgents = (tools, names) => tools.filter((t) => (!names || names.includes(t.name))
  && (!Array.isArray(t._meta?.ui?.visibility) || t._meta.ui.visibility.includes('model')));

/** A tool as a connector's page lists it. @param {any} t @returns {ConnectorTool} */
const toolOf = (t) => ({ name: t.name, title: t.title ?? t.annotations?.title ?? t.name, description: (t.description ?? '').slice(0, 400),
  readOnly: t.annotations?.readOnlyHint === true });

/**
 * What a server says of signing in: the authorization server it names, and how that one lets an app in. Where that is
 * described is in its refusal of a request with no sign-in (`resource_metadata`, RFC 9728: Picsart's is nowhere else),
 * else at the standard's own addresses. Also used by the live checks, which stop before registering a client or opening a browser.
 * @param {ConnectorDef} def @param {AbortSignal} signal @param {typeof fetch} [doFetch]
 */
export async function inspectSignIn(def, signal, doFetch = fetch) {
  const refusal = await doFetch(String(def.url), { method: 'POST', signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    headers: { ...headersWith(def.headers, {}), 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: VERSIONS[0], capabilities: {}, clientInfo: { name: 'OpenFilm', version: '1' } } }) }).catch(() => null);
  void refusal?.body?.cancel().catch(() => {});
  const status = refusal?.status;
  // A well-known document can survive a moved or unavailable MCP endpoint.
  // It is not a reason to register a client against a broken address.
  if (!status || status === 404 || status === 429 || status >= 500) return { status, info: null };
  if ((def.asks && Object.keys(def.asks).length) || (def.open && refusal?.ok)) return { status, info: null };
  const { resourceMetadataUrl } = parseWwwAuthenticate(refusal?.headers.get('www-authenticate') ?? null);
  const look = (/** @type {URL} */ at) => discoverOAuthServerInfo(String(def.url), { ...(at ? { resourceMetadataUrl: at } : {}), fetch: describing(doFetch), signal }).catch(() => null);
  const named = resourceMetadataUrl ? await look(resourceMetadataUrl) : null;
  const info = named?.resourceMetadata ? named : await look();
  if (info?.resourceMetadata) selectResource(String(def.url), info.resourceMetadata);
  return { status, info };
}

/**
 * `env`: what a local connector's program runs with (the login shell's, as a terminal's); `confirmLocal`: the person's
 * yes to a local connector (its app, what the agent may do in it, its command), none: never connected; `idleMs`: how
 * long a program is kept with no call; `platform`: the system's (tests); `node`: the Node an npm package's program runs
 * on, the app's own unless given.
 * @param {{ dataDir: string, seal: (text: string) => Buffer, unseal: (data: Buffer) => string,
 *   openExternal: (url: string) => void | Promise<void>, defs: (o?: { fresh?: boolean }) => ConnectorDef[] | Promise<ConnectorDef[]>,
 *   onChange?: () => void, log?: (line: string) => void, fetch?: typeof fetch, callbackHost?: string, documentPorts?: number[],
 *   env?: () => Record<string, string> | Promise<Record<string, string>>, idleMs?: number, platform?: string, node?: { command: string, env: Record<string, string> },
 *   locateBlender?: (min: string) => Promise<string | null>,
 *   confirmLocal?: (ask: { id: string, title: string, app: string, consent?: Record<string, string>, command: string, setup: boolean, installs?: string }) => Promise<boolean> } & import('./connector-target.mjs').TargetOptions} o
 */
export function createConnectors(o) {
  const dir = join(o.dataDir, 'connectors');
  const doFetch = o.fetch ?? fetch;
  const log = o.log ?? (() => {});
  /** @type {Map<string, AbortController>} */
  const signing = new Map();
  /** Invalidate requests on disconnect or replacement, even if the old service answers later. @type {Map<string, AbortController>} */
  const sessions = new Map();
  /** @type {Map<string, { error: string, download?: string, turnedAway?: true, away?: true, unavailableStatus?: number }>} the last sign-in's failure, by connector */
  const failed = new Map();
  /** @type {Map<string, Promise<string | null>>} a refresh under way, shared by the requests waiting for it */
  const refreshing = new Map();
  /** @type {Map<string, AgentDoor>} per agent session */
  const doors = new Map();
  const changed = () => { try { o.onChange?.(); } catch { /* a listener's own trouble */ } };
  const begin = (id) => {
    signing.get(id)?.abort();
    failed.delete(id);
    const abort = new AbortController();
    signing.set(id, abort);
    changed();
    return abort;
  };
  const finish = (id, abort) => {
    if (signing.get(id) !== abort) return;
    signing.delete(id);
    changed();
  };
  const forgetSession = (id) => {
    sessions.get(id)?.abort();
    sessions.delete(id);
    refreshing.delete(id);
    for (const agent of doors.values()) {
      agent.access.forget(id);
      void agent.programs.stop(id);
    }
  };
  /** Keep the MCP transport's timeout as well as the person's cancellation. */
  const during = (signal) => (input, init) => doFetch(input, { ...init,
    signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : []), AbortSignal.timeout(CALL_MS)]) });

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
  const saveConnection = (id, abort, value) => {
    abort.signal.throwIfAborted();
    write(id, { ...value, connectedAt: Date.now(), expired: false });
    forgetSession(id);
  };
  /* one not among those read a moment ago is looked for again (just installed or added) */
  const defOf = async (id) => (await o.defs()).find((d) => d.id === id) ?? (await o.defs({ fresh: true })).find((d) => d.id === id) ?? null;
  /** Whether a connector is connected by what the person puts in (a key), not a sign-in. @param {ConnectorDef} def */
  const keyed = (def) => Boolean(!def.local && def.asks && Object.keys(def.asks).length);
  // User-installed and application-scoped programs cannot change policy under a saved grant.
  const localGrant = (def) => def.external || def.local?.target?.scope === 'application' ? createHash('sha256').update(JSON.stringify(def.local) + (targetOf(def, o.platform)?.native?.name ?? '')).digest('hex') : undefined;
  /**
   * What is kept of a connector, for its server as it is now: a sign-in is kept with the address it was got for (`url`)
   * and is never sent anywhere else, so a connector whose address changed, or another that came to have its id, is
   * signed in to again (one kept before addresses were, by an id only OpenFilm's own had, is that one's). A key is kept
   * with its address always, and is no sign-in's (nor a sign-in a key's); so is a server connected as it is (`open`).
   */
  const keptFor = (def) => {
    if (!targetPolicyValid(def, o.platform)) return null;
    const kept = read(def.id);
    if (!kept) return null;
    if (def.local) {
      if (!kept.local || kept.grant !== localGrant(def)) return null;
      if (def.local.tools || def.local.target) {
        kept.list = targetTools(forAgents(kept.list ?? [], def.local.tools), targetOf(def, o.platform));
        kept.tools = kept.list.map(toolOf);
      }
      return kept;
    }
    if (kept.local || keyed(def) !== Boolean(kept.values)) return null;
    return (keyed(def) || kept.open ? kept.url === def.url : !kept.url || kept.url === def.url) ? kept : null;
  };
  /**
   * Whether a connector is connected: a local one once its program was read, a remote one signed in (or its key put
   * in, or its server connected as it is) and not run out.
   */
  const isConnected = (def, kept) => (def.local ? Boolean(kept?.connectedAt) && !kept.expired
    : keyed(def) ? Boolean(kept?.values && kept.connectedAt) && !kept.expired
    : kept?.open ? Boolean(kept.connectedAt) && !kept.expired
    : Boolean(kept?.oauth?.tokens?.access_token && kept.connectedAt) && !kept.expired);
  /** What a connector's requests carry besides the agent's: its headers, with the person's values put in. */
  const headersOf = (def, kept) => headersWith(def.headers, kept?.values ?? {});
  /** What a connector asks for, as its page lists it. @param {ConnectorDef} def @returns {ConnectorAsk[]} */
  const asksList = (def) => Object.entries(def.asks ?? {}).map(([name, ask]) => ({ name, ...ask }));

  /* the local connectors' programs (local-programs.mjs); what one offers is kept again each time it starts */
  const envOf = async () => Object.fromEntries(Object.entries((await o.env?.()) ?? process.env)
    .filter(([k, v]) => typeof v === 'string' && !k.startsWith('OPENFILM_')));
  /* where the npm packages fetched for them are, and the Node those run on */
  const packages = join(o.dataDir, 'connector-programs');
  const where = { ...(o.platform ? { platform: o.platform } : {}), packages, node: o.node ?? nodeRuntime() };
  const newPrograms = () => createPrograms({ log, ...(o.idleMs ? { idleMs: o.idleMs } : {}), onStart: (id, offered) => {
    const kept = read(id);
    if (!kept?.local || kept.expired) return;
    const list = forAgents(offered.tools);
    const same = isDeepStrictEqual(list, kept.list);
    if (same && (offered.instructions ?? '') === kept.instructions) return;
    // A user-installed program changing its tool definitions needs a fresh connection.
    if (kept.grant && !same) {
      write(id, { ...kept, expired: true });
      changed();
      return;
    }
    write(id, { ...kept, list, tools: list.map(toolOf), server: offered.server?.title ?? offered.server?.name ?? kept.server, instructions: offered.instructions ?? '' });
    changed();
  } });
  const programs = newPrograms();
  /**
   * A local connector's program as it runs: with its app where it was found, else (moved, updated) found again.
   * @param {ConnectorDef & { local: NonNullable<ConnectorDef['local']> }} def @param {AbortSignal} signal @param {ReturnType<typeof createPrograms>} pool
   */
  const runFor = async (def, signal, pool) => {
    const env = await envOf();
    signal.throwIfAborted();
    const kept = read(def.id);
    const quick = runOf(def.local, kept?.app ?? null, { env, ...where });
    if (quick.ok && (!kept?.app || existsSync(kept.app))) return quick.run;
    /* its plugin names another version of its program than the one here: the old one stopped, the new one fetched */
    if (!quick.ok && quick.unfetched && def.local.package) {
      await pool.stop(def.id);
      await fetchPackage(packages, def.local.package, { fetch: doFetch, log, signal });
    }
    const found = await findApp(def.local, { env, ...where });
    signal.throwIfAborted();
    if (!found.ok) throw new Error(found.error);
    write(def.id, { ...read(def.id), app: found.app, ...(found.version ? { version: found.version } : {}) });
    return found.run;
  };

  /** Stage the grant in memory until the service has actually returned its tools. */
  const providerOf = (def, attempt, signal) => {
    const { redirectUrl } = attempt;
    const store = {
      load: () => attempt.oauth,
      save: (state) => { attempt.oauth = state; },
    };
    return new McpOAuthProvider({
      serverUrl: def.url, redirectUrl,
      clientMetadata: { client_name: 'OpenFilm', client_uri: 'https://openfilm.dev', grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'], token_endpoint_auth_method: 'none' },
      /* a server that reads OpenFilm's document: its address is the client id, its redirect the one listened on (a
         refresh asks for none); so is one that did not register it (`document`, kept with the sign-in) */
      clientMetadataDocument: (metadata) => (byDocument(metadata) || attempt.document ? { url: CLIENT_DOCUMENT, redirectUrl } : undefined),
      store,
      onRedirect: (url) => {
        signal.throwIfAborted();
        /* the page is the service's to name: one that is not a web page is never handed to the system to open */
        if (!signInPage(url)) throw new Error(`The service's sign-in page is not a web address (${url.protocol}), so OpenFilm did not open it.`);
        return o.openExternal(url.href);
      },
    });
  };

  /**
   * Where a sign-in's answer comes back on this computer: any free port, or for a sign-in by OpenFilm's document the
   * first of its ports that is free (its server takes no other).
   * @param {boolean} document
   */
  const listenForAnswer = async (document) => {
    const given = { host: '127.0.0.1', timeoutMs: SIGN_IN_MS, renderPage: callbackPage };
    if (!document) return OAuthCallbackServer.listen({ ...given, ...(o.callbackHost ? { redirectHost: o.callbackHost } : {}) });
    const ports = o.documentPorts ?? DOCUMENT_PORTS; // a local test issuer can have its own document
    for (const port of ports) {
      try { return await OAuthCallbackServer.listen({ ...given, port }); } catch (e) {
        if (!['EADDRINUSE', 'EACCES'].includes(e?.code)) throw e;
      }
    }
    throw Object.assign(new Error(`The sign-in ports on this computer (${ports.join(', ')}) are busy or unavailable. Finish any other sign-ins, then try again.`), { code: 'DOCUMENT_PORTS_UNAVAILABLE' });
  };

  /**
   * The tools a connected server offers, as its page lists them (read-only ones apart from those that change things):
   * read with the person's sign-in, or with none from a server that asks for none.
   */
  const toolsOf = async (def, provider, signal) => {
    const client = new McpClient({ name: 'OpenFilm', version: '1' });
    try {
      await client.connect(new StreamableHttpTransport({ url: def.url, headers: headersOf(def, null),
        ...(provider ? { authProvider: adaptOAuthProvider(provider) } : {}), openGetStream: false, fetch: during(signal) }));
      const tools = forAgents(await client.listTools({ timeoutMs: 20_000 }));
      return { server: client.serverInfo?.title ?? client.serverInfo?.name, tools: tools.map(toolOf) };
    } finally { await client.close().catch(() => {}); }
  };

  /** A late 401 belongs to the token actually sent. A sibling request may have replaced it already. */
  const token = async (def, session, rejected = undefined) => {
    const id = def.id;
    const kept = keptFor(def);
    const tokens = kept?.oauth?.tokens;
    if (!isConnected(def, kept) || !tokens?.access_token || session.aborted) return null;
    const runsOut = kept.oauth.tokensExpireAt ?? Infinity;
    if (rejected ? rejected !== tokens.access_token : runsOut - (tokens.refresh_token ? EARLY_MS : 0) > Date.now()) return tokens.access_token;
    if (!refreshing.has(id)) {
      refreshing.set(id, (async () => {
        const expire = () => { write(id, { ...kept, expired: true }); changed(); return null; };
        if (!tokens.refresh_token) return expire();
        // Refresh only. A full authorization flow may try to register another client or
        // open a browser after a temporary outage. Keep the grant until explicitly refused.
        const signal = AbortSignal.any([session, AbortSignal.timeout(20_000)]);
        const provider = providerOf(def, kept, signal);
        try {
          const info = await provider.discoveryState() ?? await discoverOAuthServerInfo(def.url, { fetch: describing(doFetch), signal });
          const metadata = info.authorizationServerMetadata;
          const client = await provider.clientInformation() ?? provider.clientMetadataDocument?.(metadata);
          if (!client) return session.aborted ? null : expire();
          const next = await refreshAuthorization(info.authorizationServerUrl, {
            clientInformation: 'client_id' in client ? client : { client_id: client.url }, metadata,
            resource: selectResource(def.url, info.resourceMetadata), refreshToken: tokens.refresh_token, fetch: doFetch, signal,
          });
          await provider.saveTokens({ ...next, scope: next.scope ?? tokens.scope });
          if (session.aborted) return null;
          write(id, kept);
          return next.access_token;
        } catch (e) {
          if (session.aborted) return null;
          if (e instanceof OAuthError && ['invalid_grant', 'invalid_client', 'unauthorized_client', 'access_denied'].includes(e.code)) return expire();
          throw new Error('The service could not refresh the sign-in. Try again later.');
        }
      })().finally(() => { if (!session.aborted) refreshing.delete(id); }));
    }
    return refreshing.get(id);
  };

  /**
   * An app's own server on this computer (`here`), reached and its tools read, by a connection of its own each time: the
   * app may have been closed and opened since. One that does not answer (`away`) is closed, or its server is not on.
   * @param {ConnectorDef} def @param {AbortSignal} signal
   */
  const reachHere = async (def, signal) => {
    const client = new McpClient({ name: 'OpenFilm', version: '1' });
    try {
      await client.connect(new StreamableHttpTransport({ url: String(def.url), headers: headersOf(def, null), openGetStream: false, fetch: during(signal) }));
      const tools = forAgents(await client.listTools({ timeoutMs: 20_000 }));
      return { client, tools, offered: { list: tools, tools: tools.map(toolOf), server: client.serverInfo?.title ?? client.serverInfo?.name, instructions: client.instructions ?? '' } };
    } catch (e) {
      await client.close().catch(() => {});
      /* its own no has a status (pi-mcp McpHttpError); without one, nothing answered */
      if (typeof (/** @type {{ status?: unknown }} */ (e)?.status) === 'number') throw e;
      throw Object.assign(new Error('it does not answer on this computer: open it, turn on its MCP server, then try again'), { away: true });
    }
  };
  /** One call of a tool of an app's own server on this computer; what it offers now is kept again when it changed. */
  const callHere = async (def, name, args, { beforeCall, signal, onProgress }) => {
    const { client, offered } = await reachHere(def, signal);
    try {
      signal.throwIfAborted();
      const kept = keptFor(def);
      if (kept && !isDeepStrictEqual(kept.list, offered.list)) {
        if (def.external) {
          write(def.id, { ...kept, expired: true });
          changed();
          throw new Error(`Reconnect ${def.title ?? def.id} in OpenFilm first.`);
        }
        write(def.id, { ...kept, ...offered });
        changed();
      }
      await beforeCall(offered.list);
      return await client.callTool(name, args, { timeoutMs: CALL_MS, signal, onProgress });
    } finally { await client.close().catch(() => {}); }
  };

  /* One loopback server shared by all sessions. The address alone grants no access. */
  /** @type {Promise<string> | null} */
  let door = null;
  /** @type {import('node:http').Server | null} */
  let server = null;
  const openDoor = () => (door ??= new Promise((done, fail) => {
    server = createServer((req, res) => {
      void pass(req, res).catch(() => {
        if (res.destroyed) return;
        if (res.headersSent) { res.destroy(); return; }
        res.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'The connector could not complete the request.' }));
      });
    });
    server.on('error', fail);
    server.listen(0, '127.0.0.1', () => {
      const address = server?.address();
      done(`http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}`);
    });
  }));

  /** One request of an agent to a connector, carried on to its service with the person's token. */
  async function pass(req, res) {
    const [, key, id] = (req.url ?? '').split('?')[0].split('/');
    const agent = doors.get(key);
    if (!agent?.plugins.has(id) || !ID.test(id ?? '')) { res.writeHead(404).end(); return; }
    const def = await defOf(id);
    if (!def || def.on === false || !targetPolicyValid(def, o.platform)) { forgetSession(id); res.writeHead(404).end(); return; }
    const session = agent.plugins.get(id);
    if (!session || session.aborted) {
      res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: `Connect ${def.title ?? id} in OpenFilm first.` }));
      return;
    }
    const downstream = new AbortController();
    res.once('close', () => downstream.abort());
    const signal = AbortSignal.any([session, downstream.signal, ...(agent.signal ? [agent.signal] : [])]);
    signal.throwIfAborted();
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    let message = null;
    try { message = body ? JSON.parse(body.toString()) : null; } catch { /* not JSON: the service's to answer */ }
    if (def.local || def.here) { await passLocal(def, req, res, message, Boolean(body), signal, agent); return; }
    const kept = keptFor(def);
    // Check the entire batch before forwarding any part, including calls made directly by name.
    const calls = (Array.isArray(message) ? message : [message]).filter((m) => m?.method === 'tools/call');
    for (const call of calls) {
      if (!isConnected(def, kept)) { res.writeHead(401).end(); return; }
      const refusal = toolError(def, call, kept.tools ?? []);
      if (refusal) {
        const said = { jsonrpc: '2.0', id: call.id, result: { isError: true, content: [{ type: 'text', text: refusal }] } };
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(Array.isArray(message) ? [said] : said));
        return;
      }
    }
    signal.throwIfAborted();
    const send = async (bearer, kept = null) => {
      if (!def.url) throw new Error('it has no address');
      const headers = new Headers(headersOf(def, kept));
      for (const h of ASKED) { const v = req.headers[h]; if (typeof v === 'string') headers.set(h, v); }
      if (bearer) headers.set('authorization', `Bearer ${bearer}`);
      const answer = await doFetch(def.url, { method: req.method ?? 'POST', headers, signal, ...(body && req.method !== 'GET' ? { body } : {}) });
      signal.throwIfAborted();
      return answer;
    };
    if (keyed(def)) { await passKeyed(def, signal, res, send); return; }
    if (kept?.open) { await passOpen(def, kept, signal, res, send); return; }
    let answer;
    try {
      let bearer = await token(def, session);
      if (!bearer) { res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: `Sign in to ${def.title ?? id} in OpenFilm first.` })); return; }
      answer = await send(bearer);
      if (answer.status === 401) {
        await answer.body?.cancel().catch(() => {});
        signal.throwIfAborted();
        bearer = await token(def, session, bearer);
        if (!bearer) { res.writeHead(401, { 'content-type': 'application/json' }).end(JSON.stringify({ error: `Sign in to ${def.title ?? id} in OpenFilm again.` })); return; }
        answer = await send(bearer);
        if (answer.status === 401) {
          const current = keptFor(def);
          if (current?.oauth?.tokens?.access_token === bearer && !session.aborted) { write(id, { ...current, expired: true }); changed(); }
        }
      }
    } catch (e) {
      res.writeHead(502, { 'content-type': 'application/json' }).end(JSON.stringify({ error: `${def.title ?? id} could not be reached: ${e instanceof Error ? e.message : e}` }));
      return;
    }
    answerWith(res, answer);
  }

  /** A service's answer, streamed back to the agent with the headers it may see. @param {import('node:http').ServerResponse} res @param {Response} answer */
  function answerWith(res, answer) {
    const headers = {};
    for (const h of ANSWERED) { const v = answer.headers.get(h); if (v) headers[h] = v; }
    res.writeHead(answer.status, headers);
    if (!answer.body) { res.end(); return; }
    const stream = Readable.fromWeb(/** @type {any} */ (answer.body));
    res.once('close', () => stream.destroy());
    stream.on('error', () => res.destroy());
    stream.pipe(res);
  }

  /**
   * One request of an agent to a connector connected by its key: carried on with the key in its headers. A key the
   * service refuses (401) is said as run out, on its page and to the agent, to be put in again; never tried again here.
   * @param {ConnectorDef} def @param {AbortSignal} signal @param {import('node:http').ServerResponse} res
   * @param {(bearer: string | null, kept: any) => Promise<Response>} send
   */
  async function passKeyed(def, signal, res, send) {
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
      signal.throwIfAborted();
      write(def.id, { ...kept, expired: true });
      changed();
      json(401, { error: `${name} refused its key: put a new one in OpenFilm (Library › Connectors › ${name}).` });
      return;
    }
    answerWith(res, answer);
  }

  /**
   * One request of an agent to a connector whose server asks for no sign-in: carried on as it is, nothing of the
   * person's on it. A server that comes to ask for one (401) is said as run out, to be connected again (and signed in
   * to then); never tried again here.
   * @param {ConnectorDef} def @param {any} kept @param {AbortSignal} signal @param {import('node:http').ServerResponse} res
   * @param {(bearer: string | null, kept: any) => Promise<Response>} send
   */
  async function passOpen(def, kept, signal, res, send) {
    const name = def.title ?? def.id;
    const json = (status, value) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    const again = `${name} now asks for a sign-in: connect it again in OpenFilm (Library › Connectors › ${name}).`;
    if (!isConnected(def, kept)) { json(401, { error: again }); return; }
    let answer;
    try { answer = await send(null, null); } catch (e) {
      json(502, { error: `${name} could not be reached: ${e instanceof Error ? e.message : e}` });
      return;
    }
    if (answer.status === 401) {
      await answer.body?.cancel().catch(() => {});
      log(`connector ${def.id}: its server now asks for a sign-in`);
      signal.throwIfAborted();
      write(def.id, { ...kept, expired: true });
      changed();
      json(401, { error: again });
      return;
    }
    answerWith(res, answer);
  }

  /**
   * One MCP request (or a batch) of an agent's to a connector on this computer, answered here: what it offers from what
   * was kept (no program started, no app asked to list it), a tool's call by its program, started if it is not, or by its
   * app's own server (`here`). Plain JSON unless the caller asks for progress and the tool reports some.
   * @param {ConnectorDef} def @param {AgentDoor} agent
   * @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res @param {any} message @param {boolean} sent @param {AbortSignal} signal
   */
  async function passLocal(def, req, res, message, sent, signal, agent) {
    const json = (status, value) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(value));
    if (req.method === 'DELETE') { res.writeHead(200).end(); return; }
    if (req.method !== 'POST') { res.writeHead(405, { allow: 'POST, DELETE' }).end(); return; }
    if (!message || typeof message !== 'object') { json(400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: sent ? 'Parse error' : 'Empty request' } }); return; }
    const kept = keptFor(def);
    if (!isConnected(def, kept)) {
      if (def.local?.target?.scope === 'application') forgetSession(def.id);
      json(401, { error: `Connect ${def.title ?? def.id} in OpenFilm first.` });
      return;
    }
    const asked = (Array.isArray(message) ? message : [message]).filter((m) => m && typeof m === 'object' && typeof m.method === 'string' && m.id !== undefined && m.id !== null);
    if (!asked.length) { res.writeHead(202).end(); return; }
    const token = message.params?._meta?.progressToken;
    const event = (value) => `data: ${JSON.stringify(value)}\n\n`;
    /** @type {import('@earendil-works/pi-mcp').McpRequestOptions['onProgress']} */
    const onProgress = (typeof token === 'string' || typeof token === 'number') && req.headers.accept?.includes('text/event-stream')
      ? (progress) => {
        if (signal.aborted || res.writableNeedDrain) return;
        if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.write(event({ jsonrpc: '2.0', method: 'notifications/progress', params: { ...progress, progressToken: token } }));
      } : undefined;
    const answers = await Promise.all(asked.map((m) => answerLocal(def, kept, m, signal, agent, onProgress)));
    if (res.headersSent) res.end(event(answers[0]));
    else json(200, Array.isArray(message) ? answers : answers[0]);
  }

  /** One request to a connector on this computer, answered. @param {ConnectorDef} def @param {any} kept @param {any} m @param {AbortSignal} signal
   * @param {AgentDoor} agent @param {import('@earendil-works/pi-mcp').McpRequestOptions['onProgress']} onProgress */
  async function answerLocal(def, kept, m, signal, agent, onProgress) {
    const ok = (result) => ({ jsonrpc: '2.0', id: m.id, result });
    const name = def.title ?? def.id;
    switch (m.method) {
      case 'initialize': {
        /* what its server says, then where its app is here, for what an agent runs itself (a render in the background) */
        const where = def.local && kept.app ? `${def.local.app}${kept.version ? ` ${kept.version}` : ''} on this computer: ${kept.app}` : '';
        // An unrestricted server manual may advertise tools or target aliases the host has hidden.
        const instructions = [def.local?.tools || def.local?.target ? '' : kept.instructions?.trim(), where].filter(Boolean).join('\n\n');
        return ok({ protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0],
          capabilities: { tools: {} }, serverInfo: { name: kept.server ?? name, version: '1' }, ...(instructions ? { instructions } : {}) });
      }
      case 'ping': return ok({});
      case 'tools/list': return ok({ tools: kept.list ?? [] });
      case 'tools/call': {
        if (typeof m.params?.name !== 'string') return { jsonrpc: '2.0', id: m.id, error: { code: -32602, message: 'Which tool?' } };
        // The app may have restarted or changed what it offers. Authorize against the running server's list.
        const beforeCall = async (tools) => {
          const visible = targetTools(forAgents(tools, def.local?.tools), targetOf(def, o.platform));
          signal.throwIfAborted();
          if ((def.external || def.local?.target?.scope === 'application') && (!isConnected(def, keptFor(def)) || !isDeepStrictEqual(visible, kept.list))) {
            throw new Error(`Reconnect ${name} in OpenFilm first.`);
          }
          const refusal = toolError(def, m, visible);
          if (refusal) throw new Error(refusal);
        };
        try {
          // Reject an invalid name or conflicting target before starting a program, then recheck live tools.
          const error = toolError(def, m, kept.list ?? []);
          if (error) throw new Error(error);
          const args = m.params.arguments && typeof m.params.arguments === 'object' ? m.params.arguments : {};
          const options = { beforeCall, signal, onProgress };
          if (def.here) return ok(await callHere(def, m.params.name, args, options));
          // Stateful tools (e.g. a desktop app's element references) must not cross the session boundary.
          const pool = def.local?.target ? agent.programs : programs;
          const target = targetOf(def, o.platform);
          if (target?.scope === 'application') {
            const request = { id: def.id, title: name, tool: m.params.name, query: args[target.key], signal };
            return ok(await agent.access.run(request, async (scoped, authorize) => {
              const check = async () => {
                const current = (await o.defs({ fresh: true })).find(d => d.id === def.id);
                if (!current || current.on === false || !isDeepStrictEqual(current.local, def.local)) {
                  forgetSession(def.id);
                  throw new Error('The connector was disabled or changed.');
                }
              };
              if (target.native) {
                await beforeCall(target.native.tools);
                const { application } = await authorize(check);
                const text = await target.native.call(application, m.params.name, args, scoped);
                return { content: [{ type: 'text', text }] };
              }
              const run = await runFor(/** @type {any} */ (def), scoped, pool);
              const bound = { ...args };
              return pool.call(def.id, run, m.params.name, bound, CALL_MS, {
                signal: scoped, onProgress, beforeCall: async tools => {
                  await beforeCall(tools);
                  bound[target.key] = (await authorize(check)).canonical;
                },
              });
            }));
          }
          const run = await runFor(/** @type {any} */ (def), signal, pool);
          return ok(await pool.call(def.id, run, m.params.name, args, CALL_MS, options));
        } catch (e) {
          log(`connector ${def.id}: ${m.params.name} failed (${e instanceof Error ? e.message : e})`);
          return ok({ isError: true, content: [{ type: 'text', text: `${name}: ${e instanceof Error ? e.message : String(e)}` }] });
        }
      }
      default: return { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: `${name} here answers tools only (not ${m.method}).` } };
    }
  }

  // Read-only annotations describe tools for display. Only the exposed list and target policy grant access.
  function toolError(def, call, tools) {
    const name = call.params?.name;
    const tool = tools.find((t) => t.name === name);
    if (typeof name !== 'string' || !tool) {
      return 'This tool is not available to the agent. List the connector’s tools again.';
    }
    return targetError(call.params.arguments, targetOf(def, o.platform), tool);
  }

  /**
   * Connect a connector by what the person put in (its key): the values checked, what its server offers read with them
   * (a key the service refuses is said so), then kept as a sign-in's tokens are, for its address alone.
   * @param {ConnectorDef} def @param {unknown} given @param {AbortController} abort
   * @returns {Promise<{ ok: true } | { ok: false, error: string, cancelled?: boolean, refused?: true }>}
   */
  async function connectKey(def, given, abort) {
    const id = def.id;
    const name = def.title ?? id;
    const client = new McpClient({ name: 'OpenFilm', version: '1' });
    try {
      if (!def.url) throw new Error(`${name} has no address.`);
      const values = valuesFor(def.asks ?? {}, given);
      await client.connect(new StreamableHttpTransport({ url: def.url, headers: headersWith(def.headers, values), openGetStream: false, fetch: during(abort.signal) }));
      const tools = forAgents(await client.listTools({ timeoutMs: 20_000 }));
      saveConnection(id, abort, { url: def.url, values, server: client.serverInfo?.title ?? client.serverInfo?.name, tools: tools.map(toolOf) });
      log(`connector ${id}: connected by its key, ${tools.length} tools`);
      return { ok: true };
    } catch (e) {
      const cancelled = abort.signal.aborted;
      const said = e instanceof Error ? e.message : String(e);
      /* the service's own no (pi-mcp McpHttpError): the key wrong, run out, or not allowed what was asked */
      const status = /** @type {{ status?: unknown }} */ (e)?.status;
      const refused = !cancelled && (status === 401 || status === 403);
      const error = cancelled ? 'cancelled' : refused ? `${name} did not take this key: check it, and what it may do, then try again.` : said;
      if (!cancelled) { failed.set(id, { error }); log(`connector ${id}: not connected (${said})`); }
      return { ok: false, error, ...(cancelled ? { cancelled: true } : {}), ...(refused ? { refused: /** @type {const} */ (true) } : {}) };
    } finally {
      await client.close().catch(() => {});
    }
  }

  /**
   * Connect a connector whose app answers on this computer by itself (`here`: Figma's, once the person turned it on in
   * the app): what it offers read, no sign-in and nothing put in.
   * @param {ConnectorDef} def @param {AbortController} abort
   * @returns {Promise<{ ok: true } | { ok: false, error: string, cancelled?: boolean, away?: true }>}
   */
  async function connectHere(def, abort) {
    const id = def.id;
    try {
      const { client, tools, offered } = await reachHere(def, abort.signal);
      await client.close().catch(() => {});
      saveConnection(id, abort, { url: def.url, open: true, ...offered });
      log(`connector ${id}: connected on this computer, ${tools.length} tools`);
      return { ok: true };
    } catch (e) {
      const cancelled = abort.signal.aborted;
      const said = e instanceof Error ? e.message : String(e);
      const away = !cancelled && /** @type {{ away?: unknown }} */ (e)?.away === true ? { away: /** @type {const} */ (true) } : {};
      const error = cancelled ? 'cancelled' : away.away ? `${def.title ?? id}: ${said}.` : said;
      if (!cancelled) { failed.set(id, { error, ...away }); log(`connector ${id}: not connected (${said})`); }
      return { ok: false, error, ...(cancelled ? { cancelled: true } : {}), ...away };
    }
  }

  /**
   * Connect a connector on this computer: its app looked for and checked, the person's yes, what readies it run, its
   * program started to read what it offers. Nothing is put in or started before the yes.
   * @param {ConnectorDef & { local: NonNullable<ConnectorDef['local']> }} def @param {AbortController} abort
   * @returns {Promise<{ ok: true } | { ok: false, error: string, cancelled?: boolean, download?: string }>}
   */
  async function connectLocal(def, abort) {
    const id = def.id;
    /** @type {string | undefined} */
    let download;
    try {
      const platform = o.platform ?? process.platform;
      const target = targetOf(def, platform);
      if (target?.native) {
        const { name: app, command, probe, tools } = target.native;
        const yes = await o.confirmLocal?.({ id, title: def.title ?? id, app, command, setup: false, consent: def.local.consent });
        if (!yes) abort.abort();
        abort.signal.throwIfAborted();
        await probe(abort.signal);
        const list = targetTools(forAgents(tools, def.local.tools), target);
        saveConnection(id, abort, { local: true, grant: localGrant(def), list, tools: list.map(toolOf), server: app });
        return { ok: true };
      }
      const env = await envOf();
      /** @type {string | undefined} */
      let selected;
      const lookup = () => findApp(def.local, { env, ...where, selected });
      let found = await lookup();
      /* Only the native picker can supply a path. Recheck that exact copy after installing any prerequisites. */
      if (!found.ok && !found.need && !found.unfetched && id === 'blender' && def.local.app === 'Blender'
        && def.local.version && o.locateBlender && !abort.signal.aborted) {
        const picked = await o.locateBlender(def.local.version.min);
        if (abort.signal.aborted) throw new Error('cancelled');
        if (picked) {
          const file = blenderExecutable(picked, platform);
          if (!file) throw new Error('Select the Blender application or its executable.');
          selected = file;
          found = await lookup();
        }
      }
      /* the app there but a program it runs on not (uv): put in by its maker's own installer, once the person said yes */
      const missing = !found.ok && found.need ? def.local.needs?.find((n) => n.command === found.need && n.install?.[/** @type {'darwin' | 'win32' | 'linux'} */ (platform)]?.length) : undefined;
      if (!found.ok && !missing && !found.unfetched) { download = found.download; throw new Error(found.error); }
      if (abort.signal.aborted) throw new Error('cancelled');
      /* a package's as its plugin says it (npx and its name): where OpenFilm puts it says nothing to the person */
      const command = found.ok && !def.local.package ? [found.run.command, ...found.run.args] : [def.local.server.command.replaceAll('${APP}', found.app ?? def.local.app), ...(def.local.server.args ?? [])];
      const yes = o.confirmLocal ? await o.confirmLocal({ id, title: def.title ?? id, app: def.local.app, ...(!def.external && def.local.consent ? { consent: def.local.consent } : {}),
        command: command.join(' '), setup: Boolean(def.local.setup?.length), ...(missing ? { installs: missing.name } : {}) }).catch(() => false) : false;
      if (!yes) abort.abort();
      if (abort.signal.aborted) throw new Error('cancelled');
      if (missing) {
        const put = await installNeed(def.local, missing.command, { env, platform, signal: abort.signal, log });
        if (!put.ok) { download = put.download; throw new Error(put.error); }
        found = await lookup();
        if (!found.ok && !found.unfetched) { download = found.download; throw new Error(found.error); }
      }
      /* its own program, an npm package, not here yet (or another version of it is) */
      if (!found.ok && found.unfetched && def.local.package) {
        await fetchPackage(packages, def.local.package, { fetch: doFetch, signal: abort.signal, log });
        found = await lookup();
      }
      if (!found.ok) throw new Error(found.error);
      const ready = await setUp(def.local, found.app, { env: found.run.env, signal: abort.signal, log });
      if (!ready.ok) throw new Error(ready.error);
      /* started afresh, with what was just put in */
      abort.signal.throwIfAborted();
      await programs.stop(id);
      abort.signal.throwIfAborted();
      const stop = () => { void programs.stop(id); };
      abort.signal.addEventListener('abort', stop, { once: true });
      const { tools: all, client } = await programs.ready(id, found.run).finally(() => abort.signal.removeEventListener('abort', stop));
      const tools = forAgents(all);
      saveConnection(id, abort, { local: true, grant: localGrant(def), app: found.app, ...(found.version ? { version: found.version } : {}), list: tools, tools: tools.map(toolOf),
        server: client.serverInfo?.title ?? client.serverInfo?.name, instructions: client.instructions ?? '' });
      if (def.local.target) await programs.stop(id);
      log(`connector ${id}: connected, ${found.app ?? found.run.command}${found.version ? ` ${found.version}` : ''}, ${tools.length} tools`);
      return { ok: true };
    } catch (e) {
      const cancelled = abort.signal.aborted;
      const error = cancelled ? 'cancelled' : e instanceof Error ? e.message : String(e);
      if (!cancelled) { failed.set(id, { error, ...(download ? { download } : {}) }); log(`connector ${id}: not connected (${error})`); }
      return { ok: false, error, ...(cancelled ? { cancelled: true } : {}), ...(download && !cancelled ? { download } : {}) };
    }
  }

  return {
    /** Every connector with whether it is signed in, signing in, run out, or failed, and the tools it offers. */
    async states() {
      const defs = await o.defs({ fresh: true });
      for (const id of sessions.keys()) {
        if (!defs.some(d => d.id === id && d.on !== false && targetPolicyValid(d, o.platform))) forgetSession(id);
      }
      return defs.map((def) => {
        const kept = keptFor(def);
        const connected = isConnected(def, kept);
        if (!connected && def.local?.target?.scope === 'application' && sessions.has(def.id)) forgetSession(def.id);
        const failure = failed.get(def.id);
        return { id: def.id, connected, signingIn: signing.has(def.id), expired: Boolean(kept?.expired),
          ...(failure ?? {}), ...(kept?.server ? { server: kept.server } : {}),
          tools: connected ? kept?.tools ?? [] : [], ...(kept?.connectedAt ? { connectedAt: kept.connectedAt } : {}),
          ...(def.local ? { local: /** @type {const} */ (true), running: programs.running(def.id) || [...doors.values()].some((agent) => agent.programs.running(def.id)), ...(kept?.version ? { version: kept.version } : {}) } : {}),
          ...(keyed(def) ? { key: /** @type {const} */ (true), asks: asksList(def) } : {}),
          /* what was done wins: connected without a sign-in, or by one; before either, its plugin's word */
          ...((kept?.connectedAt ? kept.open : def.open || def.here) ? { open: /** @type {const} */ (true) } : {}),
          ...(def.here ? { here: /** @type {const} */ (true) } : {}) };
      });
    },

    /**
     * Sign in to a connector: its service's page opened in the browser, its answer waited for (five minutes), then
     * what the server offers read. A working sign-in stays until the new one is checked. One connected by its key is connected with
     * the `values` the person put in; asked with none, it says what it needs (`needsKey`, its `asks`), for its page to
     * ask them. One whose service did not register OpenFilm is signed in to by its document when the service reads one,
     * else the service has turned it away (`turnedAway`).
     * @param {string} id @param {{ values?: unknown }} [given]
     * @returns {Promise<{ ok: true } | { ok: false, error: string, cancelled?: boolean, refused?: true, turnedAway?: true, away?: true, unavailableStatus?: number, needsKey?: true, title?: string, asks?: ConnectorAsk[] }>}
     */
    async connect(id, given = {}) {
      const abort = begin(id);
      /** @type {Awaited<ReturnType<typeof listenForAnswer>> | null} */
      let callback = null;
      let title = id;
      try {
        const def = await defOf(id);
        if (abort.signal.aborted) return { ok: false, error: 'cancelled', cancelled: true };
        if (!def) return { ok: false, error: `There is no connector "${id}".` };
        if (!targetPolicyValid(def, o.platform)) return { ok: false, error: 'Update Computer Use to enable application permissions.' };
        if (def.local) return await connectLocal(/** @type {any} */ (def), abort);
        if (keyed(def)) {
          if (given.values === undefined) return { ok: false, error: `${def.title ?? id} needs its key.`, needsKey: true, title: def.title ?? id, asks: asksList(def) };
          return await connectKey(def, given.values, abort);
        }
        if (!def.url) return { ok: false, error: `${def.title ?? id} has no address.` };
        if (def.here) return await connectHere(def, abort);
        title = def.title ?? id;
        abort.signal.addEventListener('abort', () => { void callback?.close().catch(() => {}); }, { once: true });
        // Only the anonymous handshake and public metadata may retry a reset.
        // Do not apply this to registration, token exchange or a tool request.
        const discoverySignal = AbortSignal.any([abort.signal, AbortSignal.timeout(45_000)]);
        const { status, info } = await inspectSignIn(def, discoverySignal, async (input, init) => {
          try { return await doFetch(input, init); }
          catch (error) {
            const code = error?.cause?.code ?? error?.code;
            if (code !== 'ECONNRESET' && code !== 'UND_ERR_SOCKET') throw error;
            const signal = init?.signal ?? discoverySignal;
            await delay(300, undefined, { signal });
            signal.throwIfAborted();
            return doFetch(input, init);
          }
        });
        abort.signal.throwIfAborted();
        if (!info?.authorizationServerMetadata && !info?.resourceMetadata) {
          if (!status) throw new Error(`Could not reach ${def.title ?? id} at its MCP address. Check your connection and try again.`);
          if (status >= 500) {
            const failure = { error: `${title} is temporarily unavailable (HTTP ${status}). Try again later.`, unavailableStatus: status };
            failed.set(id, failure);
            log(`connector ${id}: sign-in failed (${failure.error})`);
            return { ok: false, ...failure };
          }
          if (status === 404 || status === 429) throw new Error(`${title} answered HTTP ${status} at its MCP address. Try again later or check the address.`);
          /* none named: a server that answers without a sign-in is connected as it is */
          const offered = await toolsOf(def, null, abort.signal).catch(() => null);
          if (abort.signal.aborted) throw new Error('cancelled');
          if (offered) {
            saveConnection(id, abort, { url: def.url, open: true, ...offered });
            log(`connector ${id}: connected with no sign-in, ${offered.tools.length} tools`);
            return { ok: true };
          }
        }
        const metadata = info?.authorizationServerMetadata;
        const documents = metadata?.client_id_metadata_document_supported === true;
        /* a sign-in for these permissions, from its page to its answer. `document`: by OpenFilm's */
        const signIn = async (/** @type {boolean} */ document, /** @type {string | undefined} */ scope) => {
          const answers = callback = await listenForAnswer(document || byDocument(metadata));
          if (abort.signal.aborted) throw new Error('cancelled');
          const attempt = { url: def.url, redirectUrl: answers.redirectUrl, ...(document ? { document: true } : {}) };
          const provider = providerOf(def, attempt, abort.signal);
          /* the flow goes by what was just found, not a second look that might find otherwise */
          if (info?.authorizationServerMetadata) await provider.saveDiscoveryState(info);
          /* asked for both when the page opens and when its answer is taken */
          const asking = { serverUrl: def.url, ...(scope ? { scope } : {}), fetch: during(abort.signal), signal: abort.signal };
          if (await authorizeMcp(provider, asking) !== 'REDIRECT') return { provider, attempt };
          const sent = await provider.state();
          /* given up while the browser was opening: nothing listens for its answer any more, so none is waited for */
          if (abort.signal.aborted) throw new Error('cancelled');
          const answer = await answers.waitForCallback(sent);
          if (abort.signal.aborted) throw new Error('cancelled');
          const done = await authorizeMcp(provider, { ...asking, authorizationCode: answer.code, ...(answer.iss ? { iss: answer.iss } : {}) });
          if (done !== 'AUTHORIZED') throw new Error('The service did not let OpenFilm in.');
          return { provider, attempt };
        };
        const wanted = def.document === true && documents;
        const scope = permissionsFor(def.scopes, info);
        const { provider, attempt } = await signIn(wanted, scope).catch(async (e) => {
          // Some Windows installations reserve all the document's ports. Only a service
          // that also offers registration can accept an ephemeral loopback redirect.
          if (wanted && e?.code === 'DOCUMENT_PORTS_UNAVAILABLE' && metadata?.registration_endpoint && !abort.signal.aborted) {
            return signIn(false, scope);
          }
          /* once more, where there is another way: by OpenFilm's document, the service not having registered it; or for
             no more than it names, its no (to registering, or to the permissions) perhaps to keeping the person signed in */
          const document = wanted || (documents && e instanceof OAuthRegistrationError);
          const less = document === wanted && (wouldNotRegister(e) || /scope/i.test(String(e?.message)));
          const again = less ? permissionsFor(def.scopes, info, false) : scope;
          if (abort.signal.aborted || (document === wanted && again === scope)) throw e;
          log(`connector ${id}: ${String(e?.message)}; asked again ${less ? 'for no more than it names' : "by OpenFilm's document"}`);
          await callback?.close().catch(() => {});
          return signIn(document, again);
        });
        const offered = await toolsOf(def, provider, abort.signal);
        saveConnection(id, abort, { ...attempt, ...offered });
        log(`connector ${id}: signed in, ${offered.tools.length} tools`);
        return { ok: true };
      } catch (e) {
        const cancelled = abort.signal.aborted;
        const said = e instanceof Error ? e.message : String(e);
        const no = !cancelled && wouldNotRegister(e) ? { turnedAway: /** @type {const} */ (true) } : {};
        const error = cancelled ? 'cancelled' : no.turnedAway ? `${title} does not let OpenFilm sign in for now. Nothing on your side needs fixing.` : said;
        if (!cancelled) { failed.set(id, { error, ...no }); log(`connector ${id}: sign-in failed (${said})`); }
        return { ok: false, error, ...(cancelled ? { cancelled: true } : {}), ...no };
      } finally {
        await callback?.close().catch(() => {});
        finish(id, abort);
      }
    },

    /** A sign-in waiting for the browser, given up. */
    cancel(id) { signing.get(id)?.abort(); },

    /** Stop existing sessions while keeping the saved connection. */
    disable: forgetSession,

    targets(owner) { return [...doors.values()].flatMap(agent => agent.access.targets(owner)); },
    controlTarget(owner, handle, action) {
      return [...doors.values()].some(agent => agent.access.control(owner, handle, action));
    },

    /** Signed out: what was kept of it let go (the service's own grant stays until revoked there); a local one's program stopped. */
    disconnect(id) {
      if (!ID.test(id)) return;
      signing.get(id)?.abort();
      failed.delete(id);
      void programs.stop(id);
      forgetSession(id);
      rmSync(file(id), { force: true });
      changed();
    },

    /**
     * The connectors a session is given: of those on (openfilm/plugins connectorServers), the ones signed in, each at
     * its door here, as a remote MCP server with no credentials of its own.
     * @param {Array<{ name: string, plugin: string, type: string }>} servers @param {AbortSignal} [signal]
     * @param {import('./connector-target.mjs').TargetContext} [context]
     */
    async forSession(servers, signal, context = {}) {
      const defs = await o.defs({ fresh: true });
      const on = servers.filter((s) => {
        const def = defs.find((d) => d.id === s.plugin);
        return def && def.on !== false && s.type === (def.local ? 'stdio' : 'http') && isConnected(def, keptFor(def));
      });
      if (!on.length) return [];
      const plugins = new Map();
      for (const { plugin } of on) {
        if (!sessions.has(plugin)) sessions.set(plugin, new AbortController());
        plugins.set(plugin, sessions.get(plugin).signal);
      }
      const base = await openDoor();
      if (signal?.aborted) return [];
      const key = randomBytes(24).toString('base64url');
      const privatePrograms = newPrograms();
      const access = applicationAccess(o, context, (id) => { void privatePrograms.stop(id); });
      doors.set(key, { plugins, programs: privatePrograms, signal, access });
      signal?.addEventListener('abort', () => { access.forget(); doors.delete(key); void privatePrograms.close(); }, { once: true });
      return on.map((s) => ({ name: s.name, plugin: s.plugin, title: defs.find((d) => d.id === s.plugin)?.title ?? s.name, type: 'http', url: `${base}/${key}/${s.plugin}` }));
    },

    async close() {
      for (const s of signing.values()) s.abort();
      for (const session of sessions.values()) session.abort();
      sessions.clear();
      const closing = [...doors.values()].map((agent) => { agent.access.forget(); return agent.programs.close(); });
      doors.clear();
      server?.closeAllConnections();
      await Promise.all([...closing, programs.close()]);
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
