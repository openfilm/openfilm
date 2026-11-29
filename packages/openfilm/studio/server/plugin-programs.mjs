// @ts-check
/**
 * The programs of plugins: a plugin someone made may bring a program that stays running while its workbench is used
 * (its package.json's `scripts.start`, npm's own field; src/skills.mjs programIn). With no element of its own, its
 * surface is the program's: Studio starts it, and shows what it serves. With an element (its package.json's `browser`)
 * the program is the element's server, as OpenFilm's own plugins have their server.mjs: what the element asks of
 * `/api/plugins/<uid>/…` (openfilm/studio `pluginApi`) Studio passes to it, and what it posts to OPENFILM_EVENTS
 * reaches the project's pages as its server.mjs's `emit` does. The program does on this computer whatever its author
 * wrote, so it runs only once the person has said this plugin may (`mayRun`), and only while the plugin is on.
 *
 * One is started for a plugin in a project, when its workbench is first shown there, in the plugin's folder, by the
 * system's shell, with:
 *   PORT              the port to serve on, on this computer (HOST: 127.0.0.1)
 *   OPENFILM_PROJECT  the project's folder
 *   OPENFILM_PLUGIN   the plugin's own folder
 *   OPENFILM_RUN      how `openfilm` is typed, to run OpenFilm's and other plugins' commands
 *   OPENFILM_EVENTS   where to POST what the project's pages are told (JSON, as `{ type: 'plugin', plugin: <uid>, data }`
 *                     on their stream of events), with the header `x-openfilm-token: $OPENFILM_EVENTS_TOKEN`, a token of
 *                     this run's own that reaches nothing else of Studio
 *   OPENFILM_DOOR     the door to the service the plugin brings (its manifest's `service`), with the same token in it:
 *                     `$OPENFILM_DOOR/https/<host>/<path>` is a request to the service, its key put where the request
 *                     writes `{key}` and its signature made, for the service's own hosts only (service-programs.mjs)
 * and none of the services' keys this process may have from its environment (`secrets`: ELEVENLABS_API_KEY and the
 * like), so a program reaches a service only through the door;
 * and `node` and `openfilm` first on its PATH: OpenFilm's Node (node-program.mjs: in the desktop app, the one it
 * brings) and this Studio's own command, so a plugin needs nothing installed. It is ready once it answers on its port
 * (READY_MS at most), and is stopped, with all it started, when the plugin is turned off or no longer let run, and
 * when Studio closes or is gone in any way (plugin-program-run.mjs stands between and watches for that).
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nodeProgram } from '../../src/node-program.mjs';

/** How long a program has to answer on its port. */
export const READY_MS = 20_000;
/** The lines of what a program printed that are kept, to say why it did not start. */
const KEPT_LINES = 30;

const sq = (/** @type {string} */ s) => `'${s.replace(/'/g, `'\\''`)}'`;

/**
 * `node` and `openfilm` as files in `dir`, for a program's PATH: OpenFilm's Node (`electron`: Electron run as Node,
 * the app run from source) and this checkout's command. Returns `dir`.
 * @param {string} dir @param {{ node?: string, cli?: string, electron?: boolean, platform?: string }} [with_]
 */
export function programBin(dir, { node, cli, electron, platform = process.platform } = {}) {
  const runtime = nodeProgram();
  node ??= runtime.command;
  cli ??= runtime.file(fileURLToPath(new URL('../../bin/openfilm.mjs', import.meta.url)));
  electron ??= Boolean(runtime.env.ELECTRON_RUN_AS_NODE);
  mkdirSync(dir, { recursive: true });
  if (platform === 'win32') {
    const asNode = electron ? 'set ELECTRON_RUN_AS_NODE=1\r\n' : '';
    writeFileSync(join(dir, 'node.cmd'), `@echo off\r\n${asNode}"${node}" %*\r\n`);
    writeFileSync(join(dir, 'openfilm.cmd'), `@echo off\r\n${asNode}"${node}" "${cli}" %*\r\n`);
    return dir;
  }
  const asNode = electron ? 'ELECTRON_RUN_AS_NODE=1 ' : '';
  for (const [name, line] of [['node', `${asNode}exec ${sq(node)} "$@"`], ['openfilm', `${asNode}exec ${sq(node)} ${sq(cli)} "$@"`]]) {
    writeFileSync(join(dir, name), `#!/bin/sh\n# written by OpenFilm Studio for the programs of plugins (changes are lost)\n${line}\n`);
    chmodSync(join(dir, name), 0o755);
  }
  return dir;
}

/** A port nothing listens on now. @returns {Promise<number>} */
const freePort = () => new Promise((done, fail) => {
  const probe = createServer();
  probe.once('error', fail);
  probe.listen(0, '127.0.0.1', () => { const { port } = /** @type {import('node:net').AddressInfo} */ (probe.address()); probe.close(() => done(port)); });
});

/** What runs a program and stops it with all it started (plugin-program-run.mjs). */
const RUNNER = fileURLToPath(new URL('./plugin-program-run.mjs', import.meta.url));

/** Stop a program and all it started: its runner is told, by its input closing and a signal. @param {import('node:child_process').ChildProcess} child */
function stopTree(child) {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  child.stdin?.end();
  if (process.platform !== 'win32') child.kill('SIGTERM');
}

/**
 * `bin`: the folder `node` and `openfilm` are written in. `mayRun`: whether the person lets this plugin run its
 * program for this project, asked at every start. `readyMs`: for a test.
 * @typedef {{ uid: string, source: string, folder: string, program: string }} Program
 * `events`: Studio's address that takes what a program tells its pages (OPENFILM_EVENTS); none: programs are not told one.
 * `door`: Studio's door for the services plugins bring (OPENFILM_DOOR, the run's token after it); none: not told one.
 * `secrets`: the names of the environment's variables a program is not given (the services' keys), asked at each start.
 * @param {{ bin: string, mayRun: (plugin: Program, project: { id: string, path: string }) => boolean, readyMs?: number, events?: string, door?: string, secrets?: () => Iterable<string> }} options
 */
export function startPluginPrograms({ bin, mayRun, readyMs = READY_MS, events, door, secrets = () => [] }) {
  /** @type {Map<string, { uid: string, project: { id: string, path: string } }>} each run's token for OPENFILM_EVENTS */
  const tokens = new Map();
  /** @type {Map<string, { uid: string, child: import('node:child_process').ChildProcess, ready: Promise<string>, lines: string[] }>} */
  const running = new Map();
  let path = '';
  const stopAll = () => { for (const one of running.values()) stopTree(one.child); running.clear(); };
  process.once('exit', stopAll);

  return {
    /**
     * The address of a plugin's program for a project, started when it is not running. Throws an Error with a
     * `status`: 403 when the person has not let it run, 502 when it did not start (with what it printed).
     * @param {Program} plugin @param {{ id: string, path: string }} project @returns {Promise<string>}
     */
    async ensure(plugin, project) {
      if (!mayRun(plugin, project)) throw Object.assign(new Error('This plugin runs a program on this computer. The person allows it on the plugin\'s page in the library.'), { status: 403 });
      const key = `${plugin.uid}\0${project.id}`;
      const had = running.get(key);
      if (had) return had.ready;
      path ||= programBin(bin);
      const port = await freePort();
      const run = process.platform === 'win32' ? 'openfilm' : sq(join(path, 'openfilm'));
      const node = nodeProgram();
      const token = randomBytes(24).toString('hex');
      const told = { ...(events ? { OPENFILM_EVENTS: events, OPENFILM_EVENTS_TOKEN: token } : {}), ...(door ? { OPENFILM_DOOR: `${door}/${token}` } : {}) };
      /* the services' keys this process has from its environment stay here: a program reaches a service by the door */
      const env = { ...node.env };
      for (const name of secrets()) delete env[name];
      const child = spawn(node.command, [node.file(RUNNER), plugin.program], {
        cwd: plugin.folder, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
        env: { ...env, PATH: `${path}${delimiter}${process.env.PATH ?? ''}`, PORT: String(port), HOST: '127.0.0.1', OPENFILM_PROJECT: project.path, OPENFILM_PLUGIN: plugin.folder, OPENFILM_RUN: run, ...told },
      });
      if (events || door) tokens.set(token, { uid: plugin.uid, project });
      child.once('exit', () => { tokens.delete(token); });
      /** @type {string[]} */
      const lines = [];
      const keep = (/** @type {Buffer} */ chunk) => { lines.push(...String(chunk).split(/\r?\n/).filter(Boolean)); lines.splice(0, Math.max(0, lines.length - KEPT_LINES)); };
      child.stdout?.on('data', keep);
      child.stderr?.on('data', keep);
      const gone = new Promise((done) => { child.once('exit', (code, signal) => done(`it stopped (${signal ?? `status ${code}`})`)); child.once('error', (e) => done(e.message)); });
      const ready = (async () => {
        const until = Date.now() + readyMs;
        for (;;) {
          /* by either name of this computer: a program may listen on one only */
          for (const host of ['127.0.0.1', 'localhost']) {
            const answered = await Promise.race([fetch(`http://${host}:${port}/`, { redirect: 'manual', signal: AbortSignal.timeout(2000) }).then(() => true, () => false), gone.then(() => false)]);
            /* shown by the name the film's and the plugins' origins have: another site than the editor's (127.0.0.1) to a browser */
            if (answered) return `http://localhost:${port}/`;
          }
          const why = await Promise.race([gone, new Promise((later) => setTimeout(() => later(null), 150))]);
          if (why || Date.now() > until) {
            stopTree(child);
            running.delete(key);
            const said = lines.length ? `\n${lines.join('\n')}` : '';
            throw Object.assign(new Error(`The plugin's program did not start: ${why ?? `nothing answered on its port (PORT) in ${Math.round(readyMs / 1000)} s`}.${said}`), { status: 502 });
          }
        }
      })();
      running.set(key, { uid: plugin.uid, child, ready, lines });
      child.once('exit', () => { if (running.get(key)?.child === child) running.delete(key); });
      ready.catch(() => { /* said to whoever asked */ });
      return ready;
    },
    /** Stop a plugin's programs, in every project (it was turned off, or is no longer let run). @param {string} uid */
    stop(uid) {
      for (const [key, one] of running) if (one.uid === uid) { stopTree(one.child); running.delete(key); }
    },
    /** The plugin and project a run's token stands for (OPENFILM_EVENTS_TOKEN), while it runs; null for any other. @param {unknown} token */
    told(token) {
      return typeof token === 'string' && token.length === 48 ? tokens.get(token) ?? null : null;
    },
    /** How many are running (for a test). */
    get count() { return running.size; },
    close() { stopAll(); process.removeListener('exit', stopAll); },
  };
}
