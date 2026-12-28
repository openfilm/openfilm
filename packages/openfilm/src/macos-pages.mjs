// @ts-check
/**
 * The app's own browser, unseen, for an export on a Mac. A page drawn in the headless shell (browser.mjs) is handed back
 * as a picture file, 30 to 50 ms a frame. A window of this one hands over each picture where it lies in the graphics
 * chip's memory, a few ms a frame, and draws pages with the engine they are previewed with.
 *
 * `OpenFilm Pages` (apps/desktop/native) runs it: the app's Chromium a second time, without a Dock icon, its windows
 * opened by apps/desktop/src/pages.cjs. Playwright drives it through a pipe as it drives the headless shell, so a film is
 * opened, and set to a time, the same way in either (the film plugin's FilmPage). Only the picture is taken another way.
 */
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MEMORY_MAX_MB, graphicsMax, guard, sharedMemory } from './browser-memory.mjs';
import { engineArgs } from './engine.mjs';

/** How long it may take to start (ms): it is there in a tenth of a second, and a busy computer may take a few. */
const START_MS = 10_000;
/** What it ends with inside an agent's sandbox, where no browser starts (openfilm-pages.m). */
const SANDBOXED = 4;
/** What a window's pictures are told it by: its address before a page is opened in it. */
const EMPTY = 'about:blank#film-';
/** The bytes a row of a picture, and a picture, are rounded up to: what the graphics chip reads in place. */
const ROW = 256, PLACE = 16_384;

/** The program, where there is one: in the installed app, or what a checkout made of it (apps/desktop/native/pages.mjs),
 * which the app says. None elsewhere: the openfilm package alone, another system. `OPENFILM_PAGES=0`: not to be used.
 * @param {NodeJS.ProcessEnv} [env] @param {{ platform: string, arch: string }} [machine] */
export function pagesProgram(env = process.env, { platform, arch } = process) {
  if (platform !== 'darwin' || arch !== 'arm64' || env.OPENFILM_PAGES === '0') return null;
  const program = env.OPENFILM_PAGES || (env.OPENFILM_INSTALL_DIR ? join(env.OPENFILM_INSTALL_DIR, 'Contents', 'MacOS', 'OpenFilm Pages') : '');
  return program && existsSync(program) ? program : null;
}

/** The switches the headless shell is started with, Playwright's and ours (browser.mjs launch), as far as they decide how
 * a page draws or keep a browser no one sees quiet, and what a window no one points at says of the pointer there. */
const SWITCHES = [
  '--openfilm-pages', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars', '--mute-audio', '--lang=en-US',
  '--use-angle=metal', '--force_high_performance_gpu', '--force-color-profile=srgb', '--disable-checker-imaging', '--disable-field-trial-config',
  '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-back-forward-cache',
  '--disable-ipc-flooding-protection', '--disable-hang-monitor', '--disable-popup-blocking', '--allow-pre-commit-input',
  '--disable-breakpad', '--disable-background-networking', '--disable-component-update', '--no-first-run', '--use-mock-keychain', '--password-store=basic',
  `--disable-features=${['AvoidUnnecessaryBeforeUnloadCheckSync', 'HttpsUpgrades', 'PaintHolding', 'ThirdPartyStoragePartitioning', 'BlockOriginHeaderModificationOnRedirect',
    'AvoidCorsURLLoaderRestartOnRedirect', 'Translate', 'OptimizationHints', 'NetworkTimeServiceQuerying', 'MediaRouter', 'DialMediaRouteProvider',
    'GlobalMediaControls', 'HardwareMediaKeyHandling', 'MediaSessionService'].join(',')}`,
  '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
  '--remote-debugging-pipe',
];

/**
 * A window's pictures (FilmPage takes them from here).
 * @typedef {{ size(): { width: number, height: number }, picture(how?: { quality?: number, width?: number }): Promise<Buffer>, room(slots: number): Promise<Room> }} Unseen
 * Room for `slots` of its pictures in memory the encoder reads too: `memory` is what the encoder is told of it, `take` puts
 * the page's picture as it is now in one of them, `forget` is for an encoder that never came for it.
 * @typedef {{ memory: { memory: string, slots: number, place: number, stride: number }, take(slot: number): Promise<void>, forget(): Promise<void> }} Room
 */

/** Rooms made by this process, all its browsers': each has a name of its own. */
let rooms = 0;

/** The browser itself: its process, its windows, and what is asked of them. */
class Hidden {
  /** Why it is of no more use: it ended, or a window gave no picture. `failure` (the film plugin's render-retry.mjs) where
   * that says nothing of the computer. @type {Error & { failure?: 'memory' | 'passing' } | null} */
  failed = null;
  events = new EventEmitter();
  open = true;
  windows = 0;
  /** How many of them are open now. */
  drawing = 0;
  /** What the one process that draws all their pictures holds, in MB, as last read; 0: little. */
  graphics = 0;
  asked = 0;
  /** @type {Map<number, { resolve: (value: any) => void, reject: (error: Error) => void }>} */
  waiting = new Map();

  /** @param {string} program */
  constructor(program) {
    this.events.setMaxListeners(0);
    this.marker = `--openfilm-browser=${randomUUID()}`;
    this.data = mkdtempSync(join(tmpdir(), 'openfilm-pages-'));
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:ELECTRON|NODE)_/.test(name)));
    const child = this.child = spawn(program, [...SWITCHES, ...engineArgs(), `--openfilm-data=${this.data}`, this.marker],
      { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe', 'pipe'], env });
    const [, , , to, from, line] = /** @type {any[]} */ (child.stdio);
    this.line = /** @type {import('node:net').Socket} */ (line);
    for (const stream of [to, from, line]) stream.on('error', () => {});
    /* this process may be ended in the middle of an export: nothing of the browser stays */
    const sweep = () => { child.kill('SIGKILL'); rmSync(this.data, { recursive: true, force: true }); };
    process.once('exit', sweep);
    /** @type {Promise<void>} */
    this.ended = new Promise((resolve) => {
      const end = (/** @type {string} */ why, sandboxed = false) => {
        if (!this.open) return;
        this.open = false;
        process.off('exit', sweep);
        this.fail(Object.assign(new Error(`the export's browser ended (${why})`), sandboxed && { failure: 'passing' }));
        rmSync(this.data, { recursive: true, force: true });
        this.events.emit('disconnected');
        this.transport.onclose?.();
        resolve();
      };
      child.once('error', (e) => end(e.message));
      child.once('exit', (code, signal) => end(signal ?? `exit ${code}`, code === SANDBOXED));
    });
    this.transport = {
      /** @type {((message: object) => void) | undefined} */
      onmessage: undefined,
      /** @type {((reason?: string) => void) | undefined} */
      onclose: undefined,
      send(/** @type {object} */ message) { to.write(`${JSON.stringify(message)}\0`); },
      close: () => { void this.close(); },
    };
    /** @type {Buffer[]} */
    let parts = [];
    from.on('data', (/** @type {Buffer} */ data) => {
      let at = 0;
      for (let end = data.indexOf(0); end >= 0; end = data.indexOf(0, at)) {
        parts.push(data.subarray(at, end));
        const message = JSON.parse(Buffer.concat(parts).toString());
        parts = [];
        at = end + 1;
        /* each in a turn of its own: what one answers must be done with before the next is told, or that is missed */
        setImmediate(() => this.transport.onmessage?.(message));
      }
      if (at < data.length) parts.push(data.subarray(at));
    });
    /** @type {Promise<{ chrome: string }>} */
    this.ready = new Promise((resolve, reject) => {
      const late = setTimeout(() => { reject(new Error(`the export's browser did not start within ${START_MS / 1000} s`)); }, START_MS);
      this.events.once('failed', reject);
      let rest = '';
      line.setEncoding('utf8');
      line.on('data', (/** @type {string} */ data) => {
        const lines = (rest + data).split('\n');
        rest = lines.pop() ?? '';
        for (const text of lines) {
          const { id, r, error, page, ready, gone, chrome } = JSON.parse(text);
          if (ready) { clearTimeout(late); resolve({ chrome }); continue; }
          if (gone) { this.fail(new Error(`the export's browser: ${gone}`)); continue; }
          const ask = this.waiting.get(id);
          this.waiting.delete(id);
          if (error === undefined) ask?.resolve(r); else ask?.reject(Object.assign(new Error(`the export's browser: ${error}`), page && { failure: 'passing' }));
        }
      });
      this.events.once('disconnected', () => clearTimeout(late));
    });
    this.ready.catch(() => {});
  }

  /** Whatever it was asked fails from now on. @param {Error} error */
  fail(error) {
    if (this.failed) return;
    this.failed = error;
    this.events.emit('failed', error);
    for (const { reject } of this.waiting.values()) reject(error);
    this.waiting.clear();
  }

  /** @param {{ do: string, [word: string]: unknown }} message @returns {Promise<any>} */
  ask(message) {
    if (this.failed) return Promise.reject(this.failed);
    const id = ++this.asked;
    return new Promise((resolve, reject) => {
      this.waiting.set(id, { resolve, reject });
      this.line.write(`${JSON.stringify({ id, ...message })}\n`);
    });
  }

  /** What only this browser can fail at: from the first time it does, it is of no more use. @template T @param {Promise<T>} asked */
  async must(asked) {
    try { return await asked; } catch (error) {
      this.fail(/** @type {Error} */ (error));
      throw error;
    }
  }

  async start() {
    const { chromium } = await import('playwright-core');
    this.chrome = (await this.ready).chrome;
    /* its windows' own sizes and answers stay as they are: what a page is told of the screen is said per window */
    const browser = await chromium.connectOverCDP(/** @type {any} */ (this.transport), /** @type {any} */ ({ noDefaults: true }));
    this.context = browser.contexts()[0];
    /* one page growing without end is ended with all of them, as in any browser that draws one */
    guard(/** @type {any} */ ({ on: (/** @type {string} */ name, /** @type {() => void} */ f) => this.events.on(name, f), close: () => this.close('its pages took more memory than this computer can spare', 'memory') }),
      this.marker, { read: async (marker) => {
        const { graphics, others } = await sharedMemory(marker, MEMORY_MAX_MB / 2);
        this.graphics = graphics;
        /* it draws for all the windows: as much is too much for it as for the processes of so many browsers */
        return [...others, graphics * MEMORY_MAX_MB / graphicsMax(this.drawing)];
      } });
  }

  /** @param {string} [why] what was wrong with it, where something was @param {'memory' | 'passing'} [failure] */
  async close(why = 'it was closed', failure = 'passing') {
    if (!this.open) return;
    this.fail(Object.assign(new Error(`the export's browser: ${why}`), { failure }));
    this.line.end();
    const late = setTimeout(() => this.child.kill('SIGKILL'), 3000);
    await this.ended;
    clearTimeout(late);
  }
}

/**
 * One window as a browser context: what FilmPage, and what else draws a page for an export, asks of one.
 * @param {Hidden} hidden @param {{ viewport?: { width: number, height: number } | null, deviceScaleFactor?: number, transparent?: boolean }} [how]
 */
function windowContext(hidden, { viewport, deviceScaleFactor: scale = 1, transparent = false } = {}) {
  const all = /** @type {import('playwright-core').BrowserContext} */ (hidden.context);
  const id = ++hidden.windows;
  let { width, height } = viewport ?? { width: 1280, height: 720 };
  /** @type {import('playwright-core').Page | undefined} */
  let page;
  /** @type {[any, any][]} */
  const scripts = [];
  /** @type {[string, (...args: any[]) => void][]} */
  const listeners = [];
  /* Laid out at the page's own size and drawn `scale` times as large, as the headless shell is asked to: a window that is
     itself that many pixels to one lays text out by its larger pixels, and a 4K export's words stood half a pixel off */
  const metrics = (/** @type {number} */ w, /** @type {number} */ h) => ({ width: w, height: h, deviceScaleFactor: scale, mobile: false, screenWidth: w, screenHeight: h, scale, dontSetVisibleSize: true });
  /** @type {Unseen} */
  const unseen = {
    size: () => ({ width: Math.round(width * scale), height: Math.round(height * scale) }),
    async picture({ quality, width: wide } = {}) {
      return Buffer.from(await hidden.must(hidden.ask({ do: 'picture', page: id, quality, width: wide })), 'base64');
    },
    async room(slots) {
      const size = unseen.size(), stride = Math.ceil(size.width * 4 / ROW) * ROW, place = Math.ceil(stride * size.height / PLACE) * PLACE;
      const memory = `/openfilm-${process.pid}-${++rooms}`; // macOS takes 31 bytes at the most
      await hidden.must(hidden.ask({ do: 'room', page: id, name: memory, bytes: place * slots }));
      return {
        memory: { memory, slots, place, stride },
        take: (slot) => hidden.must(hidden.ask({ do: 'take', page: id, offset: slot * place, stride })),
        forget: () => hidden.ask({ do: 'forget', name: memory }).catch(() => {}),
      };
    },
  };
  const context = {
    unseen,
    on(/** @type {string} */ name, /** @type {(...args: any[]) => void} */ listener) {
      /* the other windows' are the others' */
      if (name === 'page') { if (page) listener(page); else listeners.push([name, listener]); }
      else if (name === 'serviceworker') { all.on(name, listener); listeners.push([name, listener]); }
      else if (page) page.on(/** @type {any} */ (name), listener);
      else listeners.push([name, listener]);
      return context;
    },
    async addInitScript(/** @type {any} */ script, /** @type {any} */ arg) {
      if (page) await page.addInitScript(script, arg); else scripts.push([script, arg]);
    },
    async newPage() {
      if (page) throw new Error('a window of the export holds one page');
      const opened = all.waitForEvent('page', { predicate: (p) => p.url() === EMPTY + id, timeout: 20_000 });
      opened.catch(() => {});
      await hidden.must(hidden.ask({ do: 'open', page: id, w: width, h: height, scale, transparent }));
      const made = await hidden.must(opened);
      page = made;
      hidden.drawing += 1;
      const session = await all.newCDPSession(made);
      const resize = async (/** @type {{ width: number, height: number }} */ size) => {
        ({ width, height } = size);
        await hidden.must(hidden.ask({ do: 'size', page: id, w: width, h: height }));
        await session.send('Emulation.setDeviceMetricsOverride', metrics(width, height));
      };
      made.setViewportSize = resize;
      made.viewportSize = () => ({ width, height });
      await session.send('Emulation.setDeviceMetricsOverride', metrics(width, height));
      await made.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference', forcedColors: 'none', contrast: 'no-preference' });
      for (const [script, arg] of scripts) await made.addInitScript(script, arg);
      for (const [name, listener] of listeners) if (name === 'page') listener(made); else if (name !== 'serviceworker') made.on(/** @type {any} */ (name), listener);
      return made;
    },
    pages: () => (page ? [page] : []),
    route: (/** @type {any[]} */ ...args) => /** @type {any} */ (page).route(...args),
    async newCDPSession(/** @type {any} */ of) {
      const session = await all.newCDPSession(of), send = session.send.bind(session);
      session.send = /** @type {any} */ ((/** @type {any} */ method, /** @type {any} */ params) => send(method, method === 'Emulation.setDeviceMetricsOverride' ? metrics(params.width, params.height) : params));
      return session;
    },
    async close() {
      for (const [name, listener] of listeners) if (name === 'serviceworker') all.off('serviceworker', listener);
      if (!page) return;
      await hidden.ask({ do: 'close', page: id }).catch(() => {});
      hidden.drawing -= 1;
    },
  };
  return context;
}

/** @param {Hidden} hidden */
function share(hidden) {
  /** @type {Set<ReturnType<typeof windowContext>>} */
  const contexts = new Set();
  let closed = false;
  const browser = {
    /** What its pages' pictures are asked of: `context.unseen`. */
    unseen: true,
    version: () => `${hidden.chrome} app`,
    isConnected: () => !closed && hidden.open,
    contexts: () => [...contexts],
    on(/** @type {string} */ name, /** @type {() => void} */ listener) { hidden.events.on(name, listener); return browser; },
    off(/** @type {string} */ name, /** @type {() => void} */ listener) { hidden.events.off(name, listener); return browser; },
    async newContext(/** @type {Parameters<typeof windowContext>[1]} */ how) {
      if (closed) throw new Error("the export's browser was closed");
      const context = windowContext(hidden, how), close = context.close;
      contexts.add(context);
      context.close = async () => { if (contexts.delete(context)) await close(); };
      return context;
    },
    async newPage(/** @type {Parameters<typeof windowContext>[1]} */ how) {
      const context = await browser.newContext(how), page = await context.newPage();
      page.close = () => context.close();
      return page;
    },
    async close() {
      closed = true;
      await Promise.all([...contexts].map((context) => context.close()));
    },
  };
  return browser;
}

/** How full its graphics process is kept, of what it may hold. */
const FULL = 0.7;
/** How long, in ms, before a window that went is seen in its memory. */
const RELIEF_MS = 2500;

/**
 * Start it. `share()`: a browser as the headless shell's are to an export's code, as many as are asked for, all the same
 * process; closing one closes its windows. `failed`: why it is of no more use, once it is. One process holds what all the
 * windows draw with: `room()`: how many windows that has room for, each of as much as it holds now; `crowded()`: whether
 * one should go.
 * @param {string} program @param {AbortSignal} [signal]
 */
export async function launchPages(program, signal) {
  signal?.throwIfAborted();
  const hidden = new Hidden(program);
  const cancel = () => { void hidden.close(); };
  signal?.addEventListener('abort', cancel, { once: true });
  try { await hidden.start(); } catch (error) {
    await hidden.close();
    signal?.throwIfAborted();
    throw error;
  } finally { signal?.removeEventListener('abort', cancel); }
  let relieved = 0;
  return {
    async room() {
      const { graphics } = await sharedMemory(hidden.marker);
      let windows = 1;
      while (windows < 16 && (windows + 1) * graphics < FULL * graphicsMax(windows + 1)) windows += 1;
      return windows;
    },
    crowded() {
      if (hidden.graphics < FULL * graphicsMax(hidden.drawing) || performance.now() < relieved) return false;
      relieved = performance.now() + RELIEF_MS;
      return true;
    },
    get failed() { return hidden.failed; },
    share: () => /** @type {import('playwright-core').Browser} */ (/** @type {unknown} */ (share(hidden))),
    close: () => hidden.close(),
  };
}
