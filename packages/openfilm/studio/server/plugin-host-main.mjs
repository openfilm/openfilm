// @ts-check
/**
 * The plugin host (internal/plugin-spec.md §17.6): one Node apart from Studio, started by
 * it (plugin-host.mjs), in which the server code of every plugin that is not a library runs, OpenFilm's own and
 * anyone's alike: its folder's `server.mjs`, written as OpenFilm's own plugins' server code always was (plugin-servers.mjs:
 * its default export called with `studio`, returning its routes; `history`, `made`, `notes` and `close` its other
 * exports). A plugin's code is loaded the first time it is asked something, so one never used costs nothing; it does on
 * this computer what Studio could: what keeps people safe is the Community's review,
 * and the person letting anyone's plugin run here first (src/skills.mjs pluginRuns), which Studio checks at each request.
 *
 * Studio asks it over HTTP on this computer, each request with the host's secret (`x-openfilm-host`, which no plugin
 * sees: it is taken out of the environment before any is loaded) and the plugin it is for (`x-openfilm-plugin`: its
 * key, uid, source, folder and token, as JSON, URI-encoded):
 *
 *   /r/<path>      one of the plugin's routes, as its page asked `/api/plugins/<id>/<path>` (server.mjs pluginRoute)
 *   POST /h/<name> one of the kernel's questions (program-hooks.mjs): merge, summary, made, notes, notes-said
 *   POST /s/<what> the service it brings, its server.mjs's `service` export (service-programs.mjs): a run of it
 *                  (`run`), a file the run made written in place (`land`), the run let go (`finish`), what was pasted
 *                  beside its key held to its rules (`check`), and what a search of it finds (`look`)
 *
 * each with the project it is for (`x-openfilm-project`, its id; `x-openfilm-folder`, its folder, URI-encoded) and the
 * agent's conversation it came from (`x-openfilm-session`). The plugin's `studio` asks Studio for what only Studio
 * does (program-studio.mjs: translate, transcribe, open, cover, prefs, example, folder; what it writes, told as it is
 * put in place so a turn's record keeps it; what its pages are told; the door to the service it brings) with the
 * plugin's own token, which stands for that plugin alone.
 *
 * Over the IPC channel Studio tells it `{ type: 'remove', uid }` (the plugin turned off or no longer let run: its
 * `close` called and its code no longer asked), and it says `{ type: 'ready', port }` once it listens. When the channel
 * closes, however Studio ended, it calls the plugins' `close` and stops, with every process a plugin started (it is the
 * head of its own group of processes). A plugin's error that nothing caught is said and kept, not the end of the host.
 * A watchdog thread (plugin-host-watchdog.mjs) tells Studio which plugin holds the host when it answers nothing for
 * several seconds.
 */
import '../../src/kernel-names.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn } from 'node:child_process';
import { timingSafeEqual } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { enableCompileCache } from 'node:module';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { tellWrites, writingFor } from './atomic.mjs';
import { mayCarry } from './providers/door.mjs';
import { HttpError, errorText, json, readJson } from './http.mjs';
import { inside, readable } from './project-paths.mjs';
import { readPrefs } from './prefs.mjs';
import { projectById } from './projects.mjs';
import { projectMissing } from './project-presence.mjs';
import { routeFor, routesOf } from './plugin-routes.mjs';
import { namesPath, outerProject } from '../../src/project-folder.mjs';
import { recordProblem } from '../../src/problems.mjs';

/* plugins' code compiles once for all starts of the host (Node's cache, in a folder Studio names) */
if (process.env.NODE_COMPILE_CACHE) enableCompileCache?.(process.env.NODE_COMPILE_CACHE);

/* what Studio gave the host alone, taken out of the environment before any plugin is loaded: what a plugin starts never has it */
const SECRET = Buffer.from(process.env.OPENFILM_HOST_SECRET ?? '');
const STUDIO = process.env.OPENFILM_HOST_STUDIO ?? '';
/* the head of a group of processes of its own (Studio started it so, POSIX): stopping, it stops the group */
const GROUP = process.env.OPENFILM_HOST_GROUP === '1';
delete process.env.OPENFILM_HOST_SECRET;
delete process.env.OPENFILM_HOST_STUDIO;
delete process.env.OPENFILM_HOST_GROUP;
if (!SECRET.length || !STUDIO || !process.send) {
  console.error('This is OpenFilm Studio\'s plugin host: Studio starts it.');
  process.exit(2);
}

/** How long the plugins' `close` may take when the host stops. */
const CLOSE_MS = 3000;
/** The most of a file's bytes told to Studio as it is written (a text's, which a turn's record keeps): past it, none. */
const TOLD_BYTES = 8 << 20;

/**
 * @typedef {{ key: string, uid: string, source: string, folder: string, token: string }} Who   the plugin a request is
 *   for, as Studio names it: `key` its uid (and its project's id, for one a project brings: a plugin of each project's
 *   own), `token` what it asks Studio with
 * @typedef {{ who: Who, module: Record<string, any>, routes: import('./plugin-routes.mjs').PluginRoute[] }} Loaded
 * @typedef {{ who: Who, folder?: string }} Asked   a request being answered: whose, and the project's folder it names
 */

/** The request being answered, through everything it does. @type {AsyncLocalStorage<Asked>} */
const asked = new AsyncLocalStorage();

/** A path in a folder, or null. @param {string} root @param {string} path */
const within = (root, path) => {
  if (!isAbsolute(path)) return null;
  const rel = relative(root, path);
  return rel && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel) ? rel : null;
};

/**
 * One of Studio's helpers for a plugin (program-studio.mjs), JSON both ways (bytes, for `wrote`), asked with its token.
 * @param {string} token @param {'GET' | 'POST'} method @param {string} helper @param {Record<string, unknown> | Buffer} [body]
 * @param {string} [query] @returns {Promise<any>}
 */
async function askStudio(token, method, helper, body, query = '') {
  const bytes = Buffer.isBuffer(body);
  const answer = await fetch(`${STUDIO}/api/plugin-studio/${helper}${query}`, {
    method, headers: { 'x-openfilm-token': token, accept: 'application/json', ...(body ? { 'content-type': bytes ? 'application/octet-stream' : 'application/json' } : {}) },
    ...(body ? { body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body) } : {}),
  });
  const said = await answer.json().catch(() => ({}));
  if (!answer.ok) throw new HttpError(answer.status, said?.error ?? `Studio answered ${answer.status}`, said?.code ? { code: said.code } : undefined);
  return said;
}

/** `?project=` for a project named (its folder or id), else the request's. @param {string | undefined} [project] */
const naming = (project) => {
  const named = project ?? asked.getStore()?.folder;
  return named ? `?project=${encodeURIComponent(named)}` : '';
};

/** The plugin's name in what is said: OpenFilm's own by its id, anyone's by its uid. @param {Who} who */
const nameOf = (who) => (who.source === 'shipped' ? basename(who.folder) : who.uid);

/**
 * What a plugin's server code is given (plugin-servers.mjs PluginStudio), the same as Studio gives its libraries, and
 * besides: `projectOf(req)` the project's folder a request names (null: none, the person's own things), `door(url)`
 * the service's address through Studio's door. `folderOf` and `open` are answered as promises here (Studio is asked).
 * @param {Who} who @returns {import('./plugin-servers.mjs').PluginStudio & { projectOf: (req: import('node:http').IncomingMessage) => string | null, door: (url: string) => string }}
 */
function studioFor(who) {
  const id = nameOf(who);
  const said = (/** @type {unknown[]} */ words) => [`plugin ${id}:`, ...words];
  const ask = (/** @type {'GET' | 'POST'} */ method, /** @type {string} */ helper, /** @type {Record<string, unknown> | undefined} */ body, /** @type {string} */ query) => askStudio(who.token, method, helper, body, query);
  return {
    id, folder: who.folder,
    async project(projectId) {
      const { id: found, name, path } = await projectById(projectId);
      if (projectMissing(path) === 'folder') throw new HttpError(410, 'This project’s folder is not there any more: it was moved, renamed or deleted.', { code: 'missing' });
      return { id: found, name, path };
    },
    inside, readable,
    emit(root, data) {
      fetch(`${STUDIO}/api/plugin-events${naming(root)}`, {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-openfilm-token': who.token }, body: JSON.stringify(data ?? null),
      }).then((answer) => { if (!answer.ok) throw new Error(`Studio answered ${answer.status}`); })
        .catch((e) => console.warn(...said([`what it told the pages did not reach them (${e.message})`])));
    },
    projectCoverChanged: (projectId) => { ask('POST', 'cover', {}, naming(projectId)).catch(() => {}); },
    exampleFolder: async (exampleId) => (await ask('GET', 'example', undefined, `?id=${encodeURIComponent(exampleId)}`)).folder,
    prefs: readPrefs,
    translator: /** @type {any} */ (async (/** @type {string} */ root) => async (/** @type {{ lines: string[], language: string, kind?: 'subtitles' | 'text' }} */ o) =>
      (await ask('POST', 'translate', { lines: o.lines, language: o.language, kind: o.kind ?? 'subtitles' }, naming(root))).lines),
    transcriber: /** @type {any} */ (async () => async (/** @type {string} */ root, /** @type {string} */ path) => { await ask('POST', 'transcribe', { path }, naming(root)); }),
    folderOf: /** @type {any} */ (async (/** @type {{ id: string }} */ project) => (await ask('GET', 'folder', undefined, naming(project.id))).url),
    open: /** @type {any} */ (async (/** @type {string} */ file) => {
      const root = asked.getStore()?.folder;
      await ask('POST', 'open', { path: root && within(root, file) !== null ? relative(root, file) : file }, naming(root));
    }),
    projectOf(req) {
      const named = req.headers['x-openfilm-folder'];
      return typeof named === 'string' && named ? decodeURIComponent(named) : null;
    },
    door(url) {
      const target = new URL(url);
      /* http only for what the service declares so (an address of its own on this computer: the door says) */
      if (target.protocol !== 'https:' && target.protocol !== 'http:') throw new Error('The door takes https addresses.');
      return `${STUDIO}/door/${who.token}/${target.protocol.slice(0, -1)}/${target.host}${target.pathname}${target.search}`;
    },
    log: {
      info: (...words) => console.log(...said(words)),
      warn: (...words) => console.warn(...said(words)),
      error: (...words) => {
        console.error(...said(words));
        recordProblem({ area: 'plugin', step: id, what: words.map((w) => (w instanceof Error ? w.message : String(w))).join(' ') });
      },
    },
    HttpError, json, readJson,
  };
}

/* what a plugin writes of a project through the kernel (atomic.mjs replaceFile, `writeAtomic`) is told to Studio
   before it is in place, as Studio's own writes are (program-studio.mjs `wrote`, `placed`): its turn's record knows it.
   Asked from a part of a project (a timeline's own folder), a write anywhere in the project it is part of is told too:
   a timeline made or copied from another one's tab is the person's, never an agent's turn running in the project */
let warned = false;
const failed = (/** @type {unknown} */ e) => {
  if (!warned) console.warn(`plugin host: a write could not be told to Studio (${e instanceof Error ? e.message : String(e)})`);
  warned = true;
};
tellWrites({
  wants: (path) => { const now = asked.getStore(); return Boolean(now?.folder && within(outerProject(now.folder), path) !== null); },
  async wrote(path, bytes, { follows, session }) {
    const now = asked.getStore();
    if (!now) return;
    const big = !bytes || bytes.length > TOLD_BYTES;
    const query = new URLSearchParams({ path, ...(now.folder ? { project: now.folder } : {}), ...(session ? { session } : {}), ...(follows ? { follows: '1' } : {}), ...(big ? { bytes: '0' } : {}) });
    await askStudio(now.who.token, 'POST', 'wrote', big ? Buffer.alloc(0) : bytes ?? Buffer.alloc(0), `?${query}`).catch(failed);
  },
  async placed(path) {
    const now = asked.getStore();
    if (!now) return;
    await askStudio(now.who.token, 'POST', 'placed', {}, `?${new URLSearchParams({ path, ...(now.folder ? { project: now.folder } : {}) })}`).catch(failed);
  },
});

/** Each plugin's code, by its key, once asked. @type {Map<string, Promise<Loaded>>} */
const loaded = new Map();

/** A plugin's code, loaded the first time it is asked something. @param {Who} who @returns {Promise<Loaded>} */
function load(who) {
  let found = loaded.get(who.key);
  if (!found) {
    found = (async () => {
      const module = /** @type {Record<string, any>} */ (await import(pathToFileURL(join(who.folder, 'server.mjs')).href));
      const routes = typeof module.default === 'function' ? routesOf(nameOf(who), await module.default(studioFor(who))) : [];
      return { who, module, routes };
    })();
    /* one that did not load is tried again at its next request, saying why each time */
    found.catch(() => { if (loaded.get(who.key) === found) loaded.delete(who.key); });
    loaded.set(who.key, found);
    /* known to the watchdog as it starts loading: a plugin that holds the host as it loads is named too */
    if (!loadedNow.some((p) => p.uid === who.uid && p.folder === who.folder)) {
      loadedNow.push({ uid: who.uid, folder: who.folder });
      watched();
    }
  }
  return found;
}

/** A plugin no longer asked anything (turned off, or no longer let run): its `close` called. @param {string} uid */
async function remove(uid) {
  for (const [key, one] of [...loaded]) {
    const plugin = await one.catch(() => null);
    if (plugin && plugin.who.uid !== uid) continue;
    if (loaded.get(key) === one) loaded.delete(key);
    if (typeof plugin?.module.close === 'function') await Promise.resolve().then(() => plugin.module.close()).catch((e) => console.warn(`plugin ${uid}: close failed (${e?.message ?? e})`));
  }
  loadedNow = loadedNow.filter((p) => p.uid !== uid);
  watched();
}

/** The kernel's questions, by name: each given the request's body and the project's folder (program-hooks.mjs). */
const HOOKS = /** @type {Record<string, (module: Record<string, any>, body: any, root: string) => unknown>} */ ({
  async merge(module, { path, base, ours, theirs }) {
    const drivers = module.history?.merge ?? {};
    const pattern = Object.keys(drivers).find((p) => namesPath(p, path));
    return pattern ? (await drivers[pattern](base, ours, theirs, path)) ?? null : null;
  },
  async summary(module, { paths, files }) {
    const file = (/** @type {string} */ p, /** @type {'before' | 'after'} */ when) => Promise.resolve(files?.[p]?.[when] ?? null);
    return (await module.history?.summary?.({ before: (/** @type {string} */ p) => file(p, 'before'), after: (/** @type {string} */ p) => file(p, 'after'), paths })) ?? null;
  },
  made: async (module, _body, root) => (await module.made?.(root)) ?? [],
  notes: async (module, { agent }, root) => (await module.notes?.for?.(root, agent)) ?? null,
  'notes-said': async (module, { id }) => ({ said: module.notes?.said?.(id) === true }),
});

/** How long what a run made is kept for Studio to land it, at most, once the run is over. */
const RESULT_MS = 15 * 60_000;
/** How often a run that is working says so (a blank line), so a run of minutes is not taken for one that stopped. */
const BEAT_MS = 15_000;
/** `{key}` in an address, as written or as URLSearchParams and URL write it (door.mjs). */
const KEY_IN_URL = /\{key\}|%7Bkey%7D/i;
/**
 * What the runs made, by their id, until Studio lands it and lets it go (`finish`), or RESULT_MS after.
 * @type {Map<string, { result: import('./providers/contract.mjs').RunResult, uid: string, timer: NodeJS.Timeout }>}
 */
const results = new Map();

/** The service a plugin's server.mjs brings, its `service` export (a Provider), or why there is none. @param {Loaded} plugin */
function serviceIn(plugin) {
  const provider = plugin.module.service;
  if (!provider || typeof provider.run !== 'function') throw new HttpError(500, `The ${nameOf(plugin.who)} plugin's server.mjs has no service to run: its \`service\` export is one, made with service() of openfilm/service.`);
  return /** @type {import('./providers/contract.mjs').Provider} */ (provider);
}

/**
 * The door a service's code is given here (door.mjs Door), the key never in it: a request that carries the key
 * (`{key}` in a header or the address) or that the service signs goes through Studio's door, which puts the key in and
 * blanks it out of what comes back (`hide` has nothing to blank here); any other (a result on a CDN) goes straight.
 * A redirect is followed as fetch would: to the service's own hosts through the door again, elsewhere straight and
 * without the headers that name the key.
 * @param {Who} who @param {{ key: import('./providers/door.mjs').KeySpec, account: Record<string, string>, keyless: boolean }} o
 * @returns {import('./providers/door.mjs').Door}
 */
function hostDoor(who, { key, account, keyless }) {
  const names = (/** @type {string} */ address, /** @type {Headers} */ headers) => {
    if (KEY_IN_URL.test(address)) return true;
    let found = false;
    headers.forEach((value) => { if (value.includes('{key}')) found = true; });
    return found;
  };
  /** @param {string} address @param {RequestInit} init @param {boolean} first the request its code made, not a redirect's */
  const send = async (address, init, first) => {
    const headers = new Headers(init.headers ?? {});
    const own = mayCarry(key, address);
    /* as Studio's door says it (door.mjs): its key named for an address not its own is not sent anywhere */
    if (!own && first && names(address, headers)) throw new Error(`${nameOf(who)} answered with an address that is not its own; your key was not sent there.`);
    if (!own || (!names(address, headers) && !key.sign)) {
      /* not the service's own: what names the key is not sent there at all */
      if (!own) for (const [name, value] of [...headers]) if (value.includes('{key}')) headers.delete(name);
      return fetch(address, { ...init, headers, redirect: 'manual' });
    }
    const at = new URL(address);
    const answer = await fetch(`${STUDIO}/door/${who.token}/${at.protocol.slice(0, -1)}/${at.host}${at.pathname}${at.search}`, { ...init, headers, redirect: 'manual' });
    if (answer.headers.get('x-openfilm-door') === 'refused') {
      const said = await answer.json().catch(() => ({}));
      throw new Error(typeof said?.error === 'string' ? said.error : `Studio's door answered ${answer.status}`);
    }
    return answer;
  };
  return Object.freeze({
    keyless, account: Object.freeze({ ...account }),
    hide: (/** @type {string} */ text) => text,
    hideStream: () => new TransformStream(),
    /** @param {string | URL} url @param {RequestInit} [init] */
    async fetch(url, init = {}) {
      let address = url instanceof URL ? url.href : String(url);
      let asked = { ...init };
      for (let hops = 0; ; hops += 1) {
        const answer = await send(address, asked, hops === 0);
        const to = answer.headers.get('location');
        if (init.redirect === 'manual' || ![301, 302, 303, 307, 308].includes(answer.status) || !to) return answer;
        if (init.redirect === 'error' || hops >= 20) throw new TypeError(`${address} redirected ${hops >= 20 ? 'too often' : 'where it may not'}`);
        await answer.body?.cancel();
        address = new URL(to, address).href;
        /* as fetch does: a 303, or a POST answered 301 or 302, is asked again as a GET */
        if (answer.status === 303 || ((answer.status === 301 || answer.status === 302) && (asked.method ?? 'GET').toUpperCase() === 'POST')) {
          const { body: _body, ...rest } = asked;
          asked = { ...rest, method: 'GET' };
        }
      }
    },
  });
}

/** What an error a service's run threw says of itself, for Studio (service-programs.mjs SAID). @param {any} e */
const failedOf = (e) => ({
  message: e instanceof Error ? e.message : String(e),
  ...(e?.name === 'AbortError' ? { name: 'AbortError' } : {}),
  ...Object.fromEntries(['status', 'code', 'limit', 'rejected', 'answered', 'unreached', 'mediaUncertain'].flatMap((k) => {
    const v = e?.[k];
    return v === undefined || (typeof v === 'object' && v !== null) || typeof v === 'function' ? [] : [[k, v]];
  })),
});

/**
 * A run of a plugin's service (service-programs.mjs): its code given what Studio gave the run but the key, what it
 * reads and keeps asked of Studio, what it says sent as it says it, and what it made kept here for Studio to land.
 * @param {Loaded} plugin @param {any} body @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res
 */
async function runService(plugin, body, req, res) {
  const provider = serviceIn(plugin);
  const { who } = plugin;
  const run = typeof body?.run === 'string' && /^[0-9a-f]{24}$/.test(body.run) ? body.run : null;
  if (!run || typeof body.verb !== 'string' || !body.key || typeof body.key !== 'object') throw new HttpError(400, 'A run says its id, its verb and its service\'s key (where it goes).');
  const stop = new AbortController();
  /* Studio gone from the run (it was stopped, or Studio stopped): the run is stopped too */
  res.on('close', () => { if (!res.writableFinished) stop.abort(new DOMException('The run was stopped.', 'AbortError')); });
  res.writeHead(200, { 'content-type': 'application/x-ndjson', 'cache-control': 'no-store' });
  const line = (/** @type {unknown} */ value) => { if (!res.writableEnded) res.write(`${JSON.stringify(value)}\n`); };
  const beat = setInterval(() => { if (!res.writableEnded) res.write('\n'); }, BEAT_MS);
  const asking = (/** @type {string} */ what, /** @type {RequestInit} */ init = {}, query = '') =>
    fetch(`${STUDIO}/api/plugin-studio/run/${run}/${what}${query}`, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers ?? {})), 'x-openfilm-token': who.token }, signal: stop.signal })
      .then(async (answer) => {
        if (answer.ok) return answer;
        const said = await answer.json().catch(() => ({}));
        throw Object.assign(new Error(typeof said?.error === 'string' ? said.error : `Studio answered ${answer.status}`), { status: answer.status });
      });
  /** @type {import('./providers/contract.mjs').RunContext} */
  const ctx = {
    door: hostDoor(who, { key: body.key, account: body.account && typeof body.account === 'object' ? body.account : {}, keyless: body.keyless === true }),
    ...(typeof body.model === 'string' ? { model: body.model } : {}),
    root: typeof body.root === 'string' ? body.root : '',
    signal: stop.signal,
    say: (text) => line({ said: String(text) }),
    read: async (path) => new Uint8Array(await (await asking('read', {}, `?${new URLSearchParams({ path: String(path) })}`)).arrayBuffer()),
    ...(body.about && typeof body.about === 'object' ? { about: body.about } : {}),
    ...(body.recoverOnly === true ? { recoverOnly: true } : {}),
    ...(body.resume !== undefined ? { resume: body.resume } : {}),
    ...(body.fresh === true ? { fresh: true } : {}),
    ...(Number.isFinite(body.networkTimeoutMs) ? { networkTimeoutMs: body.networkTimeoutMs } : {}),
    ...(Number.isFinite(body.patience) ? { patience: body.patience } : {}),
    ...(body.checkpoint === true ? { checkpoint: async (/** @type {unknown} */ job) => {
      await asking('checkpoint', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ job: job ?? null }) });
    } } : {}),
  };
  try {
    const result = await provider.run(/** @type {any} */ (body.verb), body.args && typeof body.args === 'object' ? body.args : {}, ctx);
    const files = (Array.isArray(result?.files) ? result.files : []).map((f) => ('url' in f && typeof f.url === 'string'
      ? { path: f.path, url: f.url, ...('type' in f && typeof f.type === 'string' ? { type: f.type } : {}) }
      : { path: f.path, ...('bytes' in f ? { size: f.bytes.byteLength } : {}) }));
    /* what it made, kept for Studio to land and let go; a run that made nothing to land and has nothing to finish, not */
    if (files.some((f) => !('url' in f)) || result.complete || result.cleanup) {
      const timer = setTimeout(() => { void letGo(run, false); }, RESULT_MS);
      timer.unref();
      results.set(run, { result, uid: who.uid, timer });
    }
    line({ done: { files, index: result?.index ?? [], receipt: result?.receipt ?? {}, ...(result?.cost ? { cost: result.cost } : {}), ...(result?.complete ? { complete: true } : {}) } });
  } catch (e) {
    line({ failed: failedOf(e) });
  } finally {
    clearInterval(beat);
    res.end();
  }
}

/** A run's result let go: its `complete` first when asked, then its `cleanup`. @param {string} run @param {boolean} complete */
async function letGo(run, complete) {
  const kept = results.get(run);
  if (!kept) return;
  results.delete(run);
  clearTimeout(kept.timer);
  try {
    if (complete) await kept.result.complete?.();
  } finally {
    await kept.result.cleanup?.();
  }
}

/** A file a run made, written in place where Studio lands it. @param {Who} who @param {any} body */
async function landFile(who, body) {
  const kept = results.get(String(body?.run ?? ''));
  if (!kept || kept.uid !== who.uid) throw new HttpError(404, 'That run made nothing that is kept here.');
  const file = kept.result.files?.[Number(body.file)];
  const target = typeof body.target === 'string' && isAbsolute(body.target) ? body.target : null;
  if (!file || !target) throw new HttpError(400, 'Name the file the run made and where it goes.');
  await mkdir(dirname(target), { recursive: true });
  if ('commit' in file) await file.commit(target);
  else if ('bytes' in file) await writeFile(target, file.bytes);
  else throw new HttpError(400, 'That file is the service\'s to fetch, by its address.');
}

/** The service's questions, by name (service-programs.mjs). */
const SERVICE = /** @type {Record<string, (plugin: Loaded, body: any, req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<unknown>>} */ ({
  run: (plugin, body, req, res) => runService(plugin, body, req, res),
  land: async (plugin, body) => { serviceIn(plugin); await landFile(plugin.who, body); return {}; },
  finish: async (plugin, body) => {
    const kept = results.get(String(body?.run ?? ''));
    if (kept && kept.uid === plugin.who.uid) await letGo(String(body.run), body.complete === true);
    return {};
  },
  look: async (plugin, body, _req, res) => {
    const provider = serviceIn(plugin);
    if (!provider.look || typeof body?.verb !== 'string' || !body.key || typeof body.key !== 'object') throw new HttpError(400, 'This service has nothing to look at.');
    const stop = new AbortController();
    res.on('close', () => { if (!res.writableFinished) stop.abort(new DOMException('No one is looking any more.', 'AbortError')); });
    try {
      return await provider.look(/** @type {any} */ (body.verb), body.args ?? {}, /** @type {any} */ ({
        door: hostDoor(plugin.who, { key: body.key, account: body.account && typeof body.account === 'object' ? body.account : {}, keyless: body.keyless === true }),
        root: '', signal: stop.signal, say: () => {}, read: () => Promise.reject(new Error('A look reads nothing of the project.')),
        /* someone is looking at the page meanwhile: a site that is down is said to be */
        patience: 4000,
      }));
    } catch (e) {
      if (stop.signal.aborted) throw e;
      throw new HttpError(502, e instanceof Error ? e.message : String(e));
    }
  },
  check: async (plugin, body) => {
    const provider = serviceIn(plugin);
    try { provider.checkAccount?.(body?.account && typeof body.account === 'object' ? body.account : {}); } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : String(e));
    }
    return {};
  },
});

/** Whether a request comes from Studio: its secret. @param {unknown} given */
const fromStudio = (given) => {
  const bytes = Buffer.from(typeof given === 'string' ? given : '');
  return bytes.length === SECRET.length && timingSafeEqual(bytes, SECRET);
};

/** The plugin a request names, or null. @param {unknown} header @returns {Who | null} */
function whoOf(header) {
  try {
    const who = JSON.parse(decodeURIComponent(String(header ?? '')));
    return ['key', 'uid', 'source', 'folder', 'token'].every((k) => typeof who?.[k] === 'string' && who[k]) && isAbsolute(who.folder) ? who : null;
  } catch { return null; }
}

const http = createServer((req, res) => {
  if (!fromStudio(req.headers['x-openfilm-host'])) { res.writeHead(403).end(); req.resume(); return; }
  const who = whoOf(req.headers['x-openfilm-plugin']);
  const url = new URL(req.url ?? '/', 'http://localhost');
  const named = req.headers['x-openfilm-folder'];
  const folder = typeof named === 'string' && named ? decodeURIComponent(named) : undefined;
  const session = req.headers['x-openfilm-session'];
  const answering = async () => {
    if (!who) throw new HttpError(400, 'Which plugin: Studio names it.');
    const plugin = await load(who).catch((e) => { throw new HttpError(500, `The ${nameOf(who)} plugin's server code did not load: ${e instanceof Error ? e.message : String(e)}`); });
    const parts = url.pathname.slice(1).split('/').map(decodeURIComponent);
    if (parts[0] === 'h' && parts.length === 2 && req.method === 'POST' && Object.hasOwn(HOOKS, parts[1])) {
      if (!folder) throw new HttpError(400, 'Which project: the kernel names it.');
      return json(res, 200, await HOOKS[parts[1]](plugin.module, await readJson(req, 64 << 20), folder));
    }
    if (parts[0] === 's' && parts.length === 2 && req.method === 'POST' && Object.hasOwn(SERVICE, parts[1])) {
      const out = await SERVICE[parts[1]](plugin, await readJson(req, 64 << 20), req, res);
      if (!res.headersSent) json(res, 200, out ?? {});
      return;
    }
    const found = parts[0] === 'r' ? routeFor(plugin.routes, req.method, parts.slice(1)) : null;
    if (!found) throw new HttpError(404, 'no such API');
    const out = await found.handler({ req, res, params: found.params, url });
    if (!res.headersSent && !res.writableEnded) json(res, 200, out ?? {});
  };
  const now = /** @type {Asked} */ ({ who: who ?? /** @type {Who} */ ({}), ...(folder ? { folder } : {}) });
  asked.run(now, () => writingFor(typeof session === 'string' ? session : null, answering)).catch((/** @type {any} */ e) => {
    const status = typeof e?.status === 'number' ? e.status : 500;
    if (status === 500) console.error('plugin %s:', who ? nameOf(who) : '?', e);
    if (res.headersSent) { res.end(); return; }
    json(res, status, { error: errorText(e), ...(e?.extra ?? {}), ...(e?.code && typeof e.code === 'string' ? { code: e.code } : {}) });
  });
});
/* a plugin's route may make a video inside one request: no limit of the host's own on how long it takes */
http.requestTimeout = 0;
http.headersTimeout = 60_000;
http.keepAliveTimeout = 60_000;

/** The plugin whose code a stack names first, by its folder, or null. @param {unknown} stack */
const whoseStack = (stack) => {
  const text = String(stack ?? '');
  for (const one of loadedNow) if (text.includes(one.folder + sep) || text.includes(pathToFileURL(one.folder).href + '/')) return one.uid;
  return null;
};
/** @type {{ uid: string, folder: string }[]} the plugins loaded, for the watchdog and for what goes wrong */
let loadedNow = [];

/* the watchdog (plugin-host-watchdog.mjs): the host's main thread beats each second; a thread of its own sees when it
   stops beating and finds out which plugin holds it */
const beat = new BigInt64Array(new SharedArrayBuffer(8));
Atomics.store(beat, 0, BigInt(Date.now()));
setInterval(() => Atomics.store(beat, 0, BigInt(Date.now())), 500).unref();
const watchdog = new Worker(fileURLToPath(new URL('./plugin-host-watchdog.mjs', import.meta.url)), {
  workerData: { beat, studio: STUDIO, secret: SECRET.toString() },
  /* the watchdog loads no plugin: none of OpenFilm's names are needed there */
  execArgv: [],
});
watchdog.unref();
watchdog.on('error', (e) => console.warn(`plugin host: its watchdog stopped (${e.message})`));

/** The watchdog is told the plugins loaded now, at once (it reads them while this thread is held). */
function watched() {
  watchdog.postMessage({ type: 'plugins', plugins: loadedNow });
}

/* a plugin's error that nothing caught is said and kept, not the end of every plugin */
const uncaught = (/** @type {string} */ how) => (/** @type {unknown} */ e) => {
  const stack = e instanceof Error ? e.stack ?? e.message : String(e);
  const uid = whoseStack(stack);
  console.error('plugin %s: %s:', uid ?? '(host)', how, stack);
  recordProblem({ area: 'plugin', step: uid ?? 'host', what: `${how}: ${e instanceof Error ? e.message : String(e)}` });
};
process.on('uncaughtException', uncaught('an error nothing caught'));
process.on('unhandledRejection', uncaught('a promise nothing caught'));

/** Stop every process a plugin started, and this one: the group it heads (POSIX), its tree (Windows). */
function stopAll() {
  if (process.platform === 'win32') {
    // The detached helper can outlive the host. Do not keep plugin-bin
    // locked after Studio has observed the host's exit.
    spawn('taskkill', ['/pid', String(process.pid), '/T', '/F'], {
      cwd: dirname(process.execPath), stdio: 'ignore', windowsHide: true, detached: true,
    }).on('error', () => process.exit(0)).unref();
    setTimeout(() => process.exit(0), 2000).unref();
    return;
  }
  if (!GROUP) process.exit(0);
  try { process.kill(-process.pid, 'SIGKILL'); } catch { process.exit(0); }
}

let stopping = false;
/** Studio is gone, or asked it to stop: the plugins' `close`, CLOSE_MS at most, then all of it stops. */
async function stop() {
  if (stopping) return;
  stopping = true;
  http.close();
  setTimeout(stopAll, CLOSE_MS).unref();
  await Promise.allSettled([...loaded.values()].map(async (one) => {
    const plugin = await one;
    if (typeof plugin.module.close === 'function') await plugin.module.close();
  }));
  stopAll();
}
process.on('disconnect', () => { void stop(); });
for (const signal of /** @type {const} */ (['SIGTERM', 'SIGINT', 'SIGHUP'])) process.on(signal, () => { void stop(); });
process.on('message', (/** @type {any} */ message) => {
  if (message?.type === 'remove' && typeof message.uid === 'string') void remove(message.uid);
  if (message?.type === 'stop') void stop();
});

http.listen(0, '127.0.0.1', () => {
  const { port } = /** @type {import('node:net').AddressInfo} */ (http.address());
  process.send?.({ type: 'ready', port });
});
