/**
 * The --window worker of startup.mjs, run as Electron's main entry. Exercise
 * creation of a real hidden BaseWindow up to the site's first show() call.
 * Never launch an unmodified desktop entrypoint or create any renderer.
 */
import { app, session } from 'electron';
import { readFileSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { Socket } from 'node:net';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

async function run() {
  const dir = process.env.OPENFILM_BENCH_DIR;
  if (process.platform !== 'win32' || app.isPackaged || !process.defaultApp ||
      process.env.OPENFILM_DESKTOP_FLAVOR !== 'bench' || !dir ||
      resolve(app.getAppPath()) !== resolve(dir) || process.env.OPENFILM_LIBRARY !== join(dir, 'projects')) {
    throw new Error('Use startup.mjs --window on Windows with source Electron');
  }
  for (const path of ['home', 'appData', 'logs', 'crashDumps']) app.setPath(path, dir);
  for (const path of ['userData', 'sessionData']) app.setPath(path, join(dir, 'data'));
  app.on('web-contents-created', () => app.exit(1));
  app.on('ready', () => {
    session.defaultSession.webRequest.onBeforeRequest((_details, done) => done({ cancel: true }));
  });
  globalThis.fetch = async () => { throw new Error('Offline benchmark'); };
  Socket.prototype.connect = () => { throw new Error('Offline benchmark'); };

  const folder = join(process.env.OPENFILM_BENCH_APP, 'src');
  let source = readFileSync(join(folder, 'main.mjs'), 'utf8').replaceAll('\r', '');
  /* Fail closed if the launch sequence changes. Suppress OS integration,
     background refresh and user environment discovery on both sides. */
  for (const [from, to = ''] of [
    ['if (SCHEME) app.setAsDefaultProtocolClient(SCHEME, ...devArgs);'],
    ['if (SCHEME !== PROTOCOL && app.isDefaultProtocolClient(PROTOCOL, ...devArgs)) app.removeAsDefaultProtocolClient(PROTOCOL, ...devArgs);'],
    ['if (windows) void firstWindowsApps();'],
    ['const shellEnv = await loginShellEnvironment();', 'const shellEnv = { PATH: process.env.PATH };'],
    ['function showTray() {', 'function showTray() { return;'],
    ['agentUpdates.start();'],
    ["win.show();\n  launched('window shown');", 'return globalThis.windowPrepared(win);'],
  ]) {
    if (source.split(from).length !== 2) throw new Error('Review main.mjs before measuring a new launch sequence');
    source = source.replace(from, to);
  }
  const virtual = pathToFileURL(join(folder, 'bench-window-entry.mjs')).href;
  registerHooks({
    resolve(name, ctx, next) {
      return name === virtual ? { url: virtual, shortCircuit: true } : next(name, ctx);
    },
    load(url, ctx, next) {
      return url === virtual ? { format: 'module', source, shortCircuit: true } : next(url, ctx);
    },
  });
  globalThis.windowPrepared = win => {
    const ms = Math.round(performance.now());
    if (!win || win.isDestroyed() || win.isVisible()) throw new Error('Expected a hidden window');
    writeFileSync(join(dir, 'result.json'), JSON.stringify({ ms }));
    app.exit(0);
  };
  await import(virtual);
}

await run().catch(error => {
  console.error(error);
  app.exit(1);
});
