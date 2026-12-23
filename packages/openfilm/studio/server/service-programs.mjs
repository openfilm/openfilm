// @ts-check
/**
 * The services plugins bring, OpenFilm's own and anyone's alike (internal/plugin-spec.md §16.2, §17.6): what Studio
 * knows of each is its plugin's manifest (`service`, src/service-manifest.mjs: what it makes and with which models,
 * how its key is used, its pages), and its code is its plugin's server.mjs's `service` export, a Provider
 * (providers/contract.mjs) made with `service()` of `openfilm/service`, which runs in the plugin host
 * (plugin-host-main.mjs), never in Studio. Settings lists it, the person adds its key there, and
 * `openfilm media get --via <it>` and the canvas use it.
 *
 * A run of it here (`hostedProvider`) asks the host to run it (`POST /s/run`, plugin-host-main.mjs) with what the run
 * was given but the key: the host gives its code a door (`ctx.door`) whose requests that carry the key (`{key}` in a
 * header or the address, or one the service signs) come through Studio's door (`doorRoute`), which alone has the key,
 * puts it where the request writes `{key}`, signs it, sends it only to the service's own hosts and blanks it out of
 * what comes back; a request that carries no key (a result fetched from a CDN) goes straight from the host. What the
 * run reads of the project (`ctx.read`) and the job it keeps (`ctx.checkpoint`) the host asks Studio for
 * (`serviceRunRoute`). What it made stays in the host until Studio lands it: each file is written in place by the host
 * (`commit`), not sent here and back; its `complete` and `cleanup` are asked of it there too.
 *
 *   POST /s/run     { run, verb, args, model, root, key, account, keyless, about?, recoverOnly?, resume?, checkpoint? }
 *                   → NDJSON lines as it runs: `{ said }`, blank lines while it works (so a run of minutes is not cut
 *                   off), and last `{ done: { files: [{ path, size } | { path, url, type? }], index, receipt, cost?,
 *                   complete? } }` or `{ failed: { message, status?, code?, limit?, rejected?, answered?, unreached?,
 *                   mediaUncertain? } }`
 *   POST /s/land    { run, file, target } → {}   a file it made written at `target` (an absolute path Studio chose)
 *   POST /s/finish  { run, complete? } → {}   its `complete` (when asked), then its `cleanup`; the run let go
 *   POST /s/look    { verb, args, key, account, keyless } → { finds, more }   what a search finds, to be looked at (`look`)
 *   POST /s/check   { account } → {}, or 400 with why   what was pasted beside the key, held to its `checkAccount`
 *
 * A plugin someone made runs once the person lets it (403 until they do), as a workbench's does; OpenFilm's own always.
 */
import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';
import { checkPasted, mayCarry, openDoor, parseKey } from './providers/door.mjs';
import { keeps, listSkills, revocationOf, skillsOff } from '../../src/skills.mjs';
import { HttpError, json, readJson } from './http.mjs';

/**
 * @typedef {import('./providers/contract.mjs').Provider} Provider
 * @typedef {import('./providers/contract.mjs').RunContext} RunContext
 * @typedef {import('../../src/service-manifest.mjs').ServiceDecl} ServiceDecl
 * @typedef {import('./plugin-host.mjs').HostedPlugin} HostedPlugin
 * @typedef {{ fetch: (plugin: HostedPlugin, project: { id: string, path: string } | null, path: string, init?: RequestInit) => Promise<Response>,
 *   projectOf: (root: string) => Promise<{ id: string, path: string } | null> }} Programs
 * @typedef {Provider & { host: HostedPlugin, plugin?: string, title?: Record<string, string>, summary?: Record<string, string>, appIcon?: string }} HostedProvider
 *   a service whose code the plugin host runs: `host`, its plugin as the host knows it; `plugin`, `title`, `summary`
 *   and `appIcon` for one a plugin of the person's brings (OpenFilm's own are told by their manifests, PLUGINS)
 */

/** How a run reaches the plugins' code: Studio's plugin host (server.mjs useServicePrograms), none outside it. */
let programs = /** @type {Programs | null} */ (null);
/** Studio's plugin host, for the services plugins bring. @param {Programs | null} next */
export const useServicePrograms = (next) => { programs = next; };

/** The runs in the host now, by their id: whose, and the context the run was given here (what the host asks back of it). */
const runs = /** @type {Map<string, { uid: string, ctx: RunContext }>} */ (new Map());
/** What a run's error may say of itself that a caller reads (get.mjs: paid or not, the account's balance, cut off). */
const SAID = /** @type {const} */ (['status', 'code', 'limit', 'rejected', 'answered', 'unreached', 'mediaUncertain']);

/**
 * Ask the host something of a service's own (`s/<what>`), JSON both ways. Throws what the host answered (an HttpError
 * with its words) or why it could not be asked.
 * @param {HostedPlugin} plugin @param {{ id: string, path: string } | null} project @param {string} what @param {unknown} body @param {AbortSignal} [signal]
 */
async function ask(plugin, project, what, body, signal) {
  if (!programs) throw new Error('A service plugin\'s code runs in Studio\'s plugin host: there is none here.');
  const res = await programs.fetch(plugin, project, `s/${what}`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body), ...(signal ? { signal } : {}) });
  const said = /** @type {any} */ (await res.json().catch(() => ({})));
  if (!res.ok) throw new HttpError(res.status, typeof said?.error === 'string' ? said.error : `the plugins' host answered ${res.status}`);
  return said;
}

/** The project a run is for, as the host is told: the person's listed one, or the folder alone. @param {string} root */
async function projectAt(root) {
  if (!root || !programs) return null;
  return await programs.projectOf(root) ?? { id: `folder-${createHash('sha256').update(root).digest('hex').slice(0, 16)}`, path: root };
}

/**
 * A service a plugin brings, as Studio runs it: what its manifest declares (`decl`), and a `run` and a `checkKey` that
 * ask its code in the plugin host. `id`: the service's id (its plugin's name). `shown`: what Settings says of one a
 * plugin of the person's brings.
 * @param {{ id: string, plugin: HostedPlugin, decl: ServiceDecl, shown?: { uid: string, title: Record<string, string>, summary: Record<string, string>, appIcon?: string } }} o
 * @returns {HostedProvider}
 */
export function hostedProvider({ id, plugin, decl, shown }) {
  const name = decl.name;
  /** @type {HostedProvider} */
  const provider = {
    id,
    name,
    env: decl.key.env ?? '',
    key: decl.key,
    keysUrl: decl.links.keys ?? '',
    billingUrl: decl.links.billing ?? decl.links.keys ?? '',
    ...(decl.links.pricing ? { pricingUrl: decl.links.pricing } : {}),
    verbs: /** @type {import('./providers/contract.mjs').Verb[]} */ (decl.verbs),
    models: /** @type {Provider['models']} */ (Object.fromEntries(Object.entries(decl.models).map(([verb, list]) => [verb, list.map(({ linkedSpec: _, ...m }) => m)]))),
    /* what a model makes where its files can be linked (OpenFilm's service runs it), as its manifest says */
    ...(Object.values(decl.models).some((list) => list.some((m) => m.linkedSpec)) ? {
      modelSpec: (/** @type {string} */ verb, /** @type {string} */ model) => /** @type {any} */ (decl.models[verb]?.find((m) => m.id === model)?.linkedSpec),
    } : {}),
    ...(decl.keyless ? { keyless: true } : {}),
    ...(decl.takes ? { takes: /** @type {Provider['takes']} */ (decl.takes) } : {}),
    ...(decl.speechFormat ? { speechFormat: decl.speechFormat } : {}),
    ...(decl.clones ? { clones: /** @type {const} */ (true) } : {}),
    ...(decl.libraryVoices ? { libraryVoices: decl.libraryVoices } : {}),
    ...(decl.samples ? { samples: decl.samples } : {}),
    host: plugin,
    /* what it finds, looked at first: nothing is written and nothing is paid, so it is a plain question */
    ...(decl.looks ? {
      look: (/** @type {string} */ verb, /** @type {any} */ args, /** @type {RunContext} */ ctx) =>
        ask(plugin, null, 'look', { verb, args, key: decl.key, account: ctx.door.account, keyless: ctx.door.keyless }, ctx.signal),
    } : {}),
    ...(shown ? { plugin: shown.uid, title: shown.title, summary: shown.summary, ...(shown.appIcon ? { appIcon: shown.appIcon } : {}) } : {}),
    /* the key's shape and pattern held here; what is pasted beside it (a region) by its code, which is given that alone */
    async checkKey(value) {
      checkPasted({ key: decl.key }, value);
      if (!decl.checksAccount) return;
      try {
        await ask(plugin, null, 'check', { account: parseKey(decl.key, value).account });
      } catch (e) {
        if (e instanceof HttpError && e.status === 400) throw new Error(e.message);
        /* its code could not be asked: the key is kept, and what it says of it comes at its first run */
      }
    },
    async run(verb, args, ctx) {
      const project = await projectAt(ctx.root);
      const run = randomBytes(12).toString('hex');
      runs.set(run, { uid: plugin.uid, ctx });
      /* not let run, or no host: its code never ran, so nothing was sent to the service; a job it took before is as it was */
      const notRun = (/** @type {string} */ why, /** @type {number} */ status) =>
        Object.assign(new Error(`${name}: ${why}`), ctx.resume === undefined ? { rejected: true, status } : { mediaUncertain: true });
      /** @type {any} */
      let done = null;
      try {
        let res;
        try {
          if (!programs) throw new HttpError(503, 'A service plugin\'s code runs in Studio\'s plugin host: there is none here.');
          res = await programs.fetch(plugin, project, 's/run', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/x-ndjson' },
            body: JSON.stringify({ run, verb, args, model: ctx.model ?? null, root: ctx.root, key: decl.key, account: ctx.door.account, keyless: ctx.door.keyless,
              ...(ctx.about ? { about: ctx.about } : {}), ...(ctx.recoverOnly ? { recoverOnly: true } : {}), ...(ctx.resume !== undefined ? { resume: ctx.resume } : {}),
              ...(ctx.checkpoint ? { checkpoint: true } : {}), ...(ctx.fresh ? { fresh: true } : {}), ...(ctx.networkTimeoutMs ? { networkTimeoutMs: ctx.networkTimeoutMs } : {}), ...(ctx.patience ? { patience: ctx.patience } : {}) }),
            signal: ctx.signal });
        } catch (e) {
          if (ctx.signal.aborted) throw e;
          if (e instanceof HttpError) throw notRun(e.message, e.status);
          throw Object.assign(new Error(`${name}: the plugins' host could not be asked (${e instanceof Error ? e.message : String(e)}).`), { mediaUncertain: true });
        }
        if (!res.ok || !res.body) {
          const said = /** @type {any} */ (await res.json().catch(() => ({})));
          throw notRun(typeof said?.error === 'string' ? said.error : `the plugins' host answered ${res.status}`, res.status);
        }
        /** @type {any} */
        let failed = null;
        let rest = '';
        try {
          for await (const chunk of /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (res.body.pipeThrough(new TextDecoderStream())))) {
            rest += chunk;
            let at;
            while ((at = rest.indexOf('\n')) >= 0) {
              const line = rest.slice(0, at).trim();
              rest = rest.slice(at + 1);
              if (!line) continue;
              const said = JSON.parse(line);
              if (typeof said?.said === 'string') ctx.say(said.said.slice(0, 500));
              else if (said?.done) done = said.done;
              else if (said?.failed) failed = said.failed;
            }
          }
        } catch (e) {
          if (ctx.signal.aborted) throw e;
          /* the host stopped while it ran: what the service was asked, and paid, is not known */
          throw Object.assign(new Error(`${name}: the plugins' host stopped while it ran (${e instanceof Error ? e.message : String(e)}).`), { mediaUncertain: true });
        }
        if (failed) {
          const error = Object.assign(new Error(typeof failed.message === 'string' ? failed.message : `${name} failed.`), Object.fromEntries(SAID.flatMap((k) => (failed[k] === undefined ? [] : [[k, failed[k]]]))));
          if (failed.name === 'AbortError') error.name = 'AbortError';
          throw error;
        }
        if (!done) throw Object.assign(new Error(`${name}: the plugins' host stopped before it said what the run made.`), { mediaUncertain: true });
      } finally {
        runs.delete(run);
      }
      const finish = (/** @type {boolean} */ complete) => ask(plugin, project, 'finish', { run, complete }).then(() => {});
      return {
        files: (Array.isArray(done.files) ? done.files : []).map((/** @type {any} */ f, /** @type {number} */ i) => (typeof f?.url === 'string'
          ? { path: String(f.path), url: f.url, ...(typeof f.type === 'string' ? { type: f.type } : {}) }
          /* written in place by the host, where Studio lands it (get.mjs land) */
          : { path: String(f?.path), commit: (/** @type {string} */ target) => ask(plugin, project, 'land', { run, file: i, target }).then(() => {}) })),
        index: Array.isArray(done.index) ? done.index : [],
        receipt: done.receipt && typeof done.receipt === 'object' ? done.receipt : {},
        ...(done.cost && typeof done.cost === 'object' ? { cost: done.cost } : {}),
        ...(done.complete ? { complete: () => finish(true) } : {}),
        /* always: what it made is let go in the host */
        cleanup: () => finish(false).catch(() => {}),
      };
    },
  };
  return provider;
}

/**
 * The services plugins someone made bring, as Providers: each plugin of the person's (their Skills folder, and those
 * got from the Community) that is on, brings a `service` and server code, and is not withdrawn; one whose name is taken
 * (`taken`: the ids there are) is left out, and why is kept in `problems` (by its uid).
 * @param {ReadonlySet<string>} taken @param {Map<string, string>} problems
 */
export function programServices(taken, problems) {
  const off = new Set(skillsOff());
  /** @type {HostedProvider[]} */
  const found = [];
  for (const skill of listSkills()) {
    if (!skill.service || skill.source === 'project') continue;
    if (!skill.program) { problems.set(skill.uid, 'its service has no server code to run it (its server.mjs, whose `service` export runs it)'); continue; }
    if (keeps(off, skill) || revocationOf(skill)) continue;
    if (taken.has(skill.name) || found.some((p) => p.id === skill.name)) { problems.set(skill.uid, `its name "${skill.name}" is another service's`); continue; }
    found.push(hostedProvider({ id: skill.name, plugin: { uid: skill.uid, source: skill.source, folder: skill.folder }, decl: skill.service,
      shown: { uid: skill.uid, title: skill.shown?.title ?? { en: skill.service.name }, summary: skill.shown?.summary ?? {}, ...(skill.appIcon ? { appIcon: skill.appIcon } : {}) } }));
  }
  return found;
}

/**
 * What the host asks back of a run it is running (`rest`: `<run>/<what>` after `/api/plugin-studio/run/`), by the
 * plugin's own token (`told`: whom it stands for): only of a run of that plugin's.
 *   GET  <run>/read?path=   → a project file's bytes, as the run reads it (ctx.read: a recording's speech alone, …)
 *   POST <run>/checkpoint   { job } → {}   the job the service took, kept so a restart waits for it (ctx.checkpoint)
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} rest @param {URL} url
 * @param {{ uid: string }} told
 */
export async function serviceRunRoute(req, res, rest, url, told) {
  const [id, what, ...more] = rest.split('/');
  const run = runs.get(id ?? '');
  if (!run || run.uid !== told.uid || more.length) throw new HttpError(404, 'no such run');
  if (what === 'read' && req.method === 'GET') {
    const bytes = await run.ctx.read(url.searchParams.get('path') ?? '');
    res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': String(bytes.byteLength) });
    return res.end(bytes);
  }
  if (what === 'checkpoint' && req.method === 'POST' && run.ctx.checkpoint) {
    const { job } = /** @type {{ job?: unknown }} */ ((await readJson(req, 4 << 20)) ?? {});
    await run.ctx.checkpoint(job);
    return json(res, 200, {});
  }
  throw new HttpError(404, 'no such API');
}

/** What a request to the service carries on from the program, and what its answer carries back: all but what is the connection's own. */
const HOP = new Set(['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'host', 'content-length', 'accept-encoding']);
const BACK = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-encoding', 'content-length']);
/** An answer whose words may say the key back (a service echoing it in an error), blanked out as it passes. */
const TEXT = /^(?:text\/|application\/(?:[\w.+-]*\+)?(?:json|xml|x-ndjson|javascript|x-www-form-urlencoded)\b)/i;
/**
 * The most a request the door reads whole may carry: one it must sign (it is signed whole), and one that says it is no
 * larger (an API's request: a stream's answered 401 is a network error to fetch, as the spec has it); a larger upload
 * streams through.
 */
const MAX_WHOLE = 64 << 20;

/**
 * Studio's door for a plugin's code: `/door/<its token>/<scheme>/<host>/<path>` (plugin-host-main.mjs `ctx.door` and
 * `studio.door`). `rest` is the path after `/door/`, as it was sent. What the door itself refuses is answered with
 * `x-openfilm-door: refused` (and `{ error }`), told apart from what the service answers.
 * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} rest @param {string} search
 * @param {{ told: (token: unknown) => { uid: string, project: { id: string, path: string } | null } | null,
 *   provider: (uid: string) => Promise<Provider | null>, keyOf: (provider: Provider) => Promise<string> }} with_
 */
export async function doorRoute(req, res, rest, search, with_) {
  try {
    await throughDoor(req, res, rest, search, with_);
  } catch (e) {
    if (!(e instanceof HttpError) || res.headersSent) throw e;
    req.resume();
    res.writeHead(e.status, { 'content-type': 'application/json', 'x-openfilm-door': 'refused' });
    res.end(JSON.stringify({ error: e.message }));
  }
}

/** @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {string} rest @param {string} search @param {Parameters<typeof doorRoute>[4]} with_ */
async function throughDoor(req, res, rest, search, { told, provider: providerOf, keyOf }) {
  const [token, scheme, host, ...path] = rest.split('/');
  const run = told(token);
  if (!run) throw new HttpError(403, 'not a plugin that runs');
  const provider = await providerOf(run.uid);
  if (!provider?.key) throw new HttpError(404, 'this plugin brings no service');
  if ((scheme !== 'https' && scheme !== 'http') || !host) throw new HttpError(400, 'the door is $OPENFILM_DOOR/https/<host>/<path>');
  const target = `${scheme}://${host}/${path.join('/')}${search}`;
  if (!mayCarry(provider.key, target)) throw new HttpError(403, `${provider.name}'s door leads to its own hosts only (${provider.key.hosts.join(', ') || 'none'})`);
  const door = openDoor({ name: provider.name, spec: provider.key, value: await keyOf(provider), redirect: 'manual' });
  /** @type {Record<string, string>} */
  const headers = {};
  for (const [name, value] of Object.entries(req.headers)) if (!HOP.has(name) && typeof value === 'string') headers[name] = value;
  const method = (req.method ?? 'GET').toUpperCase();
  /** @type {RequestInit & { duplex?: 'half' }} */
  const init = { method, headers };
  if (method !== 'GET' && method !== 'HEAD') {
    const said = Number(req.headers['content-length'] ?? NaN);
    if (provider.key.sign || (Number.isFinite(said) && said <= MAX_WHOLE)) {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > MAX_WHOLE) throw new HttpError(413, `a signed request carries at most ${MAX_WHOLE >> 20} MB`); chunks.push(chunk); }
      init.body = Buffer.concat(chunks);
    } else {
      init.body = /** @type {any} */ (Readable.toWeb(req));
      init.duplex = 'half';
    }
  }
  let answer;
  try { answer = await door.fetch(target, init); } catch (e) {
    throw new HttpError(502, `${provider.name} could not be reached through the door: ${door.hide(e instanceof Error ? e.message : String(e))}`);
  }
  /** @type {Record<string, string>} */
  const back = {};
  answer.headers.forEach((value, name) => { if (!BACK.has(name)) back[name] = name === 'location' || name === 'set-cookie' ? value : door.hide(value); });
  res.writeHead(answer.status, back);
  if (!answer.body || method === 'HEAD') return res.end();
  const body = TEXT.test(answer.headers.get('content-type') ?? '') ? answer.body.pipeThrough(door.hideStream()) : answer.body;
  for await (const chunk of /** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (body))) res.write(chunk);
  res.end();
}
