// @ts-check
/**
 * Studio's side of the plugin host (plugin-host-main.mjs; internal/plugin-spec.md §17.6, as VS Code's extension host):
 * one Node apart from Studio in which the server code of every plugin that is not a library runs, OpenFilm's own and
 * anyone's, each plugin's `server.mjs` loaded the first time it is asked something. Started when a plugin is first
 * asked, directly (no shell, nothing between), with:
 *
 *   the IPC channel   Studio's say (`remove`, `stop`) and its `ready`; when the channel closes, however Studio ended,
 *                     the host stops with every process a plugin started (the head of its own group of processes)
 *   PATH              `node` and `openfilm` first (programBin): OpenFilm's Node, with OpenFilm's public names, and this
 *                     Studio's command, for what a plugin starts of its own (a heavy job in a process of its own, as a
 *                     VS Code extension starts a language server)
 *   OPENFILM_RUN      how `openfilm` is typed
 *   the environment   Studio's, without the services' keys (`secrets`: a plugin reaches a service through the door,
 *                     service-programs.mjs) and without a project of Studio's own (OPENFILM_PROJECT)
 *
 * Each request names its plugin and the token that stands for it (`told`: what Studio's helpers, the pages' events
 * and the door know it by), and is let only while the person lets that plugin run in that project (`mayRun`), asked
 * each time. A plugin turned off, or no longer let run, is told to the host (`stop`): its `close` is called and it is
 * asked nothing more. A plugin whose server.mjs changed since the host loaded it (updated, or edited while it is made)
 * starts the host anew at its next request, as VS Code starts its extension host anew: a module once loaded cannot be
 * unloaded. A host that stopped by itself starts again at the next request; three times in five minutes, it is not
 * started again until a plugin is turned off and on, or Studio starts anew (VS Code's rule too).
 */
import { spawn } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { Agent, request as httpRequest } from 'node:http';
import { delimiter, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { nodeProgram } from '../../src/node-program.mjs';
import { HttpError } from './http.mjs';

/** How long the host has to say it listens. */
export const READY_MS = 20_000;
/** The lines of what the host printed that are kept, to say why it did not start. */
const KEPT_LINES = 30;
/** How many times the host may stop by itself within CRASH_WINDOW_MS before it is not started again. */
const CRASHES = 3;
const CRASH_WINDOW_MS = 5 * 60_000;
/** How long the host has to stop when Studio closes before it is stopped. */
const STOP_MS = 4000;

/** What of a request a plugin's code is given (pipe): what it is and which part; never Studio's key or cookies. */
const ASKED = ['accept', 'accept-language', 'content-type', 'content-length', 'range', 'if-range', 'if-none-match', 'if-modified-since'];
/** What of its answer the page is given: what it is, its part, its caching; never a cookie of Studio's origin. */
const ANSWERED = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified', 'cache-control', 'content-disposition', 'content-encoding', 'vary'];
/** How long a plugin may say nothing while it answers (a video made inside one request says nothing for minutes). */
const IDLE_MS = 30 * 60_000;
/** A conversation of the app's, as `openfilm` names it (server.mjs `x-openfilm-session`). */
const SESSION = /^[\w:.-]{1,120}$/;

const MAIN = fileURLToPath(new URL('./plugin-host-main.mjs', import.meta.url));
const sq = (/** @type {string} */ s) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * `node` and `openfilm` as files in `dir`, for the PATH of what a plugin starts: OpenFilm's Node (`electron`: Electron
 * run as Node, the app run from source), which imports `names` first (OpenFilm's public names, src/kernel-names.mjs),
 * and this checkout's command. Returns `dir`.
 * @param {string} dir @param {{ node?: string, cli?: string, names?: string, electron?: boolean, platform?: string }} [with_]
 */
export function programBin(dir, { node, cli, names, electron, platform = process.platform } = {}) {
  const runtime = nodeProgram();
  node ??= runtime.command;
  cli ??= runtime.file(fileURLToPath(new URL('../../bin/openfilm.mjs', import.meta.url)));
  names ??= pathToFileURL(runtime.file(fileURLToPath(new URL('../../src/kernel-names.mjs', import.meta.url)))).href;
  electron ??= Boolean(runtime.env.ELECTRON_RUN_AS_NODE);
  mkdirSync(dir, { recursive: true });
  if (platform === 'win32') {
    const asNode = electron ? 'set ELECTRON_RUN_AS_NODE=1\r\n' : '';
    writeFileSync(join(dir, 'node.cmd'), `@echo off\r\n${asNode}"${node}" --import "${names}" %*\r\n`);
    writeFileSync(join(dir, 'openfilm.cmd'), `@echo off\r\n${asNode}"${node}" "${cli}" %*\r\n`);
    return dir;
  }
  const asNode = electron ? 'ELECTRON_RUN_AS_NODE=1 ' : '';
  for (const [name, line] of [['node', `${asNode}exec ${sq(node)} --import ${sq(names)} "$@"`], ['openfilm', `${asNode}exec ${sq(node)} ${sq(cli)} "$@"`]]) {
    writeFileSync(join(dir, name), `#!/bin/sh\n# written by OpenFilm Studio for what plugins start (changes are lost)\n${line}\n`);
    chmodSync(join(dir, name), 0o755);
  }
  return dir;
}

/**
 * @typedef {{ uid: string, source: string, folder: string }} HostedPlugin   a plugin whose server code the host runs:
 *   `source` where it is (src/skills.mjs SKILL_SOURCES; `shipped`, one of OpenFilm's own that comes with the app)
 * @typedef {{ id: string, path: string }} Project
 * @typedef {{ uid: string, source: string, project: Project | null }} Told   whom a token stands for: a plugin, and the
 *   project for one a project brings (its code is that project's alone)
 * @typedef {{ name: string, url: string, line: number, ms: number }} Frame
 * @typedef {{ ms: number, plugin: string | null, share: number, where?: Frame, top: Frame[] }} Stuck   the watchdog's word
 *   (plugin-host-watchdog.mjs): how long the host answered nothing, the plugin it ran (its share of a second recorded),
 *   the plugin's function it was in, and the functions that took the most themselves
 */

/**
 * `bin`: the folder `node` and `openfilm` are written in. `studio`: Studio's origin, which the plugins' helpers, events
 * and door are asked at. `mayRun`: whether the person lets this plugin run on this computer for this project (null:
 * for none), asked at each request. `secrets`: the names of the environment's variables the host is not given (the
 * services' keys). `cache`: a folder for Node's compile cache. `onStuck`: the host's watchdog says a plugin held it.
 * @param {{ bin: string, studio: string, mayRun: (plugin: HostedPlugin, project: Project | null) => boolean, secrets?: () => Iterable<string>,
 *   cache?: string, readyMs?: number, onStuck?: (stuck: Stuck) => void }} options
 */
export function startPluginHost({ bin, studio, mayRun, secrets = () => [], cache, readyMs = READY_MS, onStuck = () => {} }) {
  const secret = randomBytes(24).toString('hex');
  /* a folder as the host's Node reads it: the installed app's own Node reads no app.asar, so OpenFilm's own plugins in it
     are read where the app unpacked them (node-program.mjs) */
  const { file: readable } = nodeProgram();
  /** Each plugin the host was asked for, by its key: its token, and its server.mjs's revision as the host loaded it. */
  /** @type {Map<string, { token: string, uid: string, revision: string, generation: number }>} */
  const keys = new Map();
  /** @type {Map<string, Told>} */
  const tokens = new Map();
  /**
   * @typedef {{ child: import('node:child_process').ChildProcess, ready: Promise<number>, generation: number, lines: string[], stopping?: boolean }} Running
   *   the host running, or starting: its process, its port once it listens, which start of it this is
   */
  /** @type {Running | null} */
  let host = null;
  let generation = 0;
  /** @type {number[]} when the host stopped by itself, lately */
  let crashes = [];
  let closed = false;
  let path = '';
  /* one connection kept to the host for its requests, not one each */
  const agent = new Agent({ keepAlive: true, maxSockets: 64 });

  /** The host's process group stopped at once (Studio exits). */
  const killNow = () => {
    const pid = host?.child.pid;
    if (!pid || host?.child.exitCode !== null) return;
    if (process.platform === 'win32') { try { host.child.kill(); } catch { /* gone */ } return; }
    try { process.kill(-pid, 'SIGKILL'); } catch { try { host.child.kill('SIGKILL'); } catch { /* gone */ } }
  };
  process.once('exit', killNow);

  /** The host, started when it is not running. → its port. */
  function ensureHost() {
    if (closed) return Promise.reject(new HttpError(503, 'Studio is closing.'));
    if (host) return host.ready;
    const now = Date.now();
    crashes = crashes.filter((at) => now - at < CRASH_WINDOW_MS);
    if (crashes.length >= CRASHES) {
      return Promise.reject(new HttpError(503, `The plugins' host stopped ${CRASHES} times in ${CRASH_WINDOW_MS / 60_000} minutes: it starts again when a plugin is turned off and on, or when Studio starts anew.`));
    }
    path ||= programBin(bin);
    const node = nodeProgram();
    const env = { ...node.env };
    for (const name of secrets()) delete env[name];
    /* its plugins' projects are named with each request, never Studio's own */
    delete env.OPENFILM_PROJECT;
    const windows = process.platform === 'win32';
    const child = spawn(node.command, [node.file(MAIN)], {
      cwd: bin, windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      env: {
        ...env, PATH: `${path}${delimiter}${process.env.PATH ?? ''}`, OPENFILM_RUN: windows ? 'openfilm' : sq(join(path, 'openfilm')),
        OPENFILM_HOST_SECRET: secret, OPENFILM_HOST_STUDIO: studio, ...(windows ? {} : { OPENFILM_HOST_GROUP: '1' }),
        ...(cache ? { NODE_COMPILE_CACHE: cache } : {}),
      },
    });
    const mine = ++generation;
    /** @type {string[]} */
    const lines = [];
    /* what it prints is Studio's log too, each line said to be the host's */
    const keep = (/** @type {NodeJS.WriteStream} */ to) => (/** @type {Buffer} */ chunk) => {
      const said = String(chunk).split(/\r?\n/).filter(Boolean);
      lines.push(...said);
      lines.splice(0, Math.max(0, lines.length - KEPT_LINES));
      for (const line of said) to.write(`[plugin host] ${line}\n`);
    };
    child.stdout?.on('data', keep(process.stdout));
    child.stderr?.on('data', keep(process.stderr));
    const ready = new Promise((done, fail) => {
      const late = setTimeout(() => fail(new HttpError(502, `The plugins' host did not start: it said nothing in ${Math.round(readyMs / 1000)} s.${lines.length ? `\n${lines.join('\n')}` : ''}`)), readyMs);
      child.on('message', (/** @type {any} */ m) => {
        if (m?.type === 'ready' && Number.isInteger(m.port)) { clearTimeout(late); done(m.port); }
      });
      child.once('error', (e) => { clearTimeout(late); fail(new HttpError(502, `The plugins' host did not start: ${e.message}`)); });
      child.once('exit', (code, signal) => { clearTimeout(late); fail(new HttpError(502, `The plugins' host stopped (${signal ?? `status ${code}`}).${lines.length ? `\n${lines.join('\n')}` : ''}`)); });
    });
    /** @type {Running} */
    const started = { child, ready: /** @type {Promise<number>} */ (ready), generation: mine, lines };
    host = started;
    child.once('exit', () => {
      if (host === started) {
        host = null;
        if (!closed && !started.stopping) crashes.push(Date.now());
      }
    });
    started.ready.catch(() => { if (host === started) { host = null; stopGroup(child); } });
    return started.ready;
  }

  /** A host process stopped, with all it started. @param {import('node:child_process').ChildProcess} child */
  function stopGroup(child) {
    if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    try { child.send({ type: 'stop' }); } catch { /* its channel is gone already */ }
    try { child.disconnect(); } catch { /* the same */ }
    const pid = child.pid;
    setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
      else try { process.kill(-pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); }
    }, STOP_MS).unref();
  }

  /** The host started anew (a plugin's code changed): what it runs now stops, as it would were Studio closed. */
  function restart() {
    const was = host;
    if (!was) return;
    was.stopping = true;
    host = null;
    stopGroup(was.child);
  }

  /** A plugin's server.mjs's revision: its size and time, so an updated or edited one is told apart. @param {string} folder */
  const revisionOf = (folder) => {
    try { const s = statSync(join(folder, 'server.mjs')); return `${s.size}:${s.mtimeMs}`; } catch { return ''; }
  };

  /**
   * What a request to the host for this plugin and project carries, the host started (anew, if the plugin's code
   * changed since it loaded it). Throws an HttpError: 403 while the person does not let it run.
   * @param {HostedPlugin} plugin @param {Project | null} project
   */
  async function prepare(plugin, project) {
    if (!mayRun(plugin, project)) throw new HttpError(403, 'This plugin runs code of its own on this computer. The person allows it on the plugin\'s page in the library.');
    if (plugin.source === 'project' && !project) throw new HttpError(400, 'A plugin a project brings works in that project: name it.');
    const key = plugin.source === 'project' ? `${plugin.uid}@${/** @type {Project} */ (project).id}` : plugin.uid;
    let known = keys.get(key);
    if (!known) {
      const token = randomBytes(24).toString('hex');
      known = { token, uid: plugin.uid, revision: '', generation: 0 };
      keys.set(key, known);
      tokens.set(token, { uid: plugin.uid, source: plugin.source, project: plugin.source === 'project' ? project : null });
    }
    const revision = revisionOf(readable(plugin.folder));
    if (known.generation && known.generation === host?.generation && known.revision !== revision) restart();
    const port = await ensureHost();
    known.revision = revision;
    known.generation = /** @type {Running | null} */ (host)?.generation ?? 0;
    /** @type {Record<string, string>} */
    const headers = {
      'x-openfilm-host': secret,
      'x-openfilm-plugin': encodeURIComponent(JSON.stringify({ key, uid: plugin.uid, source: plugin.source, folder: readable(plugin.folder), token: known.token })),
      ...(project ? { 'x-openfilm-project': project.id, 'x-openfilm-folder': encodeURIComponent(project.path) } : {}),
    };
    return { port, headers };
  }

  return {
    /**
     * Ask a plugin's code something of the host's own (`path`: `h/<hook>` a kernel's question, `r/<route>` one of its
     * routes), as fetch does. Throws an HttpError when it may not run (403) or the host does not start (502, 503).
     * @param {HostedPlugin} plugin @param {Project | null} project @param {string} path @param {RequestInit & { session?: string }} [init]
     * @returns {Promise<Response>}
     */
    async fetch(plugin, project, path, init = {}) {
      const { port, headers } = await prepare(plugin, project);
      const { session, ...rest } = init;
      return fetch(`http://127.0.0.1:${port}/${path}`, {
        ...rest, headers: { ...Object.fromEntries(new Headers(init.headers ?? {})), ...headers, ...(session && SESSION.test(session) ? { 'x-openfilm-session': session } : {}) },
      });
    },
    /**
     * A page's request to one of a plugin's routes (`rest`, after `/api/plugins/<id>/`) answered by its code in the
     * host, anything both ways as it comes (JSON, a file, a video's ranges), with its project and the agent's
     * conversation it came from, never Studio's key or cookies.
     * @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res @param {HostedPlugin} plugin
     * @param {Project | null} project @param {string[]} rest @param {URL} url
     */
    async pipe(req, res, plugin, project, rest, url) {
      const { port, headers } = await prepare(plugin, project);
      for (const name of ASKED) { const value = req.headers[name]; if (typeof value === 'string') headers[name] = value; }
      const session = req.headers['x-openfilm-session'];
      if (typeof session === 'string' && SESSION.test(session)) headers['x-openfilm-session'] = session;
      await new Promise((done, fail) => {
        const asked = httpRequest({ host: '127.0.0.1', port, agent, method: req.method, path: `/r/${rest.map(encodeURIComponent).join('/')}${url.search}`, headers, timeout: IDLE_MS }, (answer) => {
          /** @type {Record<string, string | string[]>} */
          const sent = { 'cache-control': 'no-store' };
          for (const name of ANSWERED) { const value = answer.headers[name]; if (value !== undefined) sent[name] = value; }
          res.writeHead(answer.statusCode ?? 502, sent);
          answer.on('error', fail);
          answer.pipe(res).on('finish', () => done(undefined));
        });
        asked.on('timeout', () => asked.destroy(new Error(`it said nothing for ${IDLE_MS / 60_000} minutes`)));
        asked.on('error', (e) => fail(new HttpError(502, `The plugin did not answer: ${e.message}`)));
        /* the page gone (a video's range no longer wanted): the plugin's answer is let go too */
        res.on('close', () => { if (!res.writableFinished) { asked.destroy(); done(undefined); } });
        req.pipe(asked);
      });
    },
    /** A plugin turned off, or no longer let run, in every project: asked nothing more, its `close` called. @param {string} uid */
    stop(uid) {
      for (const [key, known] of keys) {
        if (known.uid !== uid) continue;
        keys.delete(key);
        tokens.delete(known.token);
      }
      /* turned off and on, a host that stopped too often is started again */
      crashes = [];
      try { host?.child.send({ type: 'remove', uid }); } catch { /* not running */ }
    },
    /** The plugin (and the project, one a project brings) a token stands for, while it may run; null for any other. @param {unknown} token */
    told(token) {
      return typeof token === 'string' && token.length === 48 ? tokens.get(token) ?? null : null;
    },
    /** Whether a request comes from the host (its secret: the watchdog's word). @param {unknown} given */
    isHost(given) {
      const a = Buffer.from(typeof given === 'string' ? given : ''), b = Buffer.from(secret);
      return a.length === b.length && timingSafeEqual(a, b);
    },
    /** The watchdog's word: a plugin held the host. @param {Stuck} stuck */
    stuck(stuck) { onStuck(stuck); },
    /** Whether the host has a plugin's code loaded for a project (asked it something since it started). @param {string} uid @param {string} projectId */
    running(uid, projectId) {
      if (!host) return false;
      return [...keys].some(([key, known]) => known.uid === uid && known.generation === host?.generation && (key === uid || key === `${uid}@${projectId}`));
    },
    /** The host's process (for a test), null while none runs. */
    get pid() { return host?.child.pid ?? null; },
    /** Stop the host and all it started; resolves once it is gone. */
    async close() {
      closed = true;
      process.removeListener('exit', killNow);
      agent.destroy();
      const was = host;
      host = null;
      if (!was || was.child.exitCode !== null || was.child.signalCode !== null) return;
      const gone = new Promise((done) => was.child.once('exit', done));
      stopGroup(was.child);
      await Promise.race([gone, new Promise((done) => setTimeout(done, STOP_MS + 1000).unref())]);
    },
  };
}
