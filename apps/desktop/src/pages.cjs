/**
 * The export's unseen windows, a process of their own (native/openfilm-pages.m), started by the render
 * (packages/openfilm/src/macos-pages.mjs). A window draws a page off screen and hands over each picture where it lies in the graphics
 * chip's memory. Playwright, on another pipe, opens the pages and sets their time; what is asked for here is windows,
 * and their pictures.
 *
 * A window's pictures come as they are drawn and do not say what of. So there is a mark over the picture's corner
 * (pages-mark.cjs) while the page is set to a moment. Asked for its picture, the page takes the mark away: that is drawn
 * after all the page had changed before, so the first picture without it is of that moment.
 *
 * One line of JSON each way: `{ id, do, … }`, answered with `{ id, r }` or `{ id, error }`, with `page` where that page
 * alone is at fault.
 */
const { app, BrowserWindow, nativeImage, powerSaveBlocker, session } = require('electron');
const { join } = require('node:path');
const net = require('node:net');

/* Electron would say what went wrong in a box on the person's screen; the render draws in the headless browser then */
process.on('uncaughtException', () => app.exit(3));

/** The mark: so many squares of so many pixels. */
const CELLS = 8, CELL = 4;
/** How long a picture may take, and how often it is looked after meanwhile (ms). */
const PICTURE_MS = 20_000, AGAIN_MS = 1000;
/** So many times without a picture, and one may have been lost: the page is asked for its mark again, which draws it. */
const LOST = 5;
/** So many times with a picture, and never the mark, which the page has put up: something of the page is over it, or changes
 * it (a filter of the whole document), and it will not be seen. */
const BARE = 4;
/** What another film's page would not fail at. @param {string} why */
const ofThePage = (why) => Object.assign(new Error(why), { page: true });

/** @type {{ room(index: number, name: string, bytes: number): void, forget(name: string): void, marked(picture: Buffer, cell: number, cells: number): boolean,
 *   copy(picture: Buffer, width: number, height: number, room: number, offset: number, stride: number): void, bytes(picture: Buffer, width: number, height: number): Buffer }} */
const native = /** @type {any} */ (process)._linkedBinding('openfilm_pages');

const folder = app.commandLine.getSwitchValue('openfilm-data');
app.setPath('userData', folder);
app.setPath('sessionData', folder);
/* pages are told the browser they are drawn in elsewhere (openfilm film look, a thumbnail), not the app's */
app.userAgentFallback = `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/${process.versions.chrome} Safari/537.36`;
app.on('window-all-closed', () => { /* the next page opens the next */ });

const pipe = new net.Socket({ fd: 5 });
const say = (/** @type {unknown} */ message) => { pipe.write(`${JSON.stringify(message)}\n`); };
/* the render ended, or was ended: so does this */
pipe.on('close', () => app.exit(0));
pipe.on('error', () => app.exit(0));
/* a chip that was reset may have left a page without its canvases */
app.on('child-process-gone', (_event, { type, reason }) => { if (type === 'GPU') say({ gone: `its graphics ended (${reason})` }); });

/** One window. */
class Pages {
  /** The mark: `none`, not up since the last picture, or not known to be; `rising` and `falling`, asked for and not seen
   * yet. @type {'none' | 'rising' | 'marked' | 'falling'} */
  phase = 'none';
  /** @type {Electron.OffscreenSharedTexture | null} the first picture without the mark, until the page has answered */
  held = null;
  answered = false;
  tries = 0;
  /** Whether the page has put the mark up, whether it was drawn since without it, and how often it was. */
  up = false;
  without = false;
  bare = 0;
  /** How long nothing was asked of the page, and how often it was asked once more. */
  still = 0;
  asked = 0;
  /** @type {{ use: (picture: Buffer) => unknown, done: (value: unknown) => void, failed: (error: Error) => void } | null} */
  wanted = null;
  /** @type {number | undefined} */
  room;

  /** @param {number} id @param {{ w: number, h: number, scale: number, transparent: boolean }} how */
  constructor(id, { w, h, scale, transparent }) {
    this.id = id;
    this.scale = scale;
    this.width = Math.round(w * scale);
    this.height = Math.round(h * scale);
    const own = session.fromPartition(`film-${id}`);
    /* nothing a page asks for may show anything on the person's screen */
    own.setPermissionRequestHandler((_contents, _permission, answer) => answer(false));
    own.setPermissionCheckHandler(() => false);
    own.on('will-download', (event) => event.preventDefault());
    this.window = new BrowserWindow({
      width: this.width, height: this.height, useContentSize: true, enableLargerThanScreen: true,
      show: false, frame: false, focusable: false, skipTaskbar: true, transparent,
      webPreferences: {
        session: own, preload: join(__dirname, 'pages-mark.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false,
        offscreen: { useSharedTexture: true, deviceScaleFactor: 1 }, backgroundThrottling: false, disableDialogs: true, spellcheck: false,
      },
    });
    this.window.setContentSize(this.width, this.height);
    const contents = this.window.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.setAudioMuted(true);
    /* as many pictures as the pages give: they are drawn as fast as the render asks for them */
    contents.setFrameRate(1000);
    contents.ipc.on('mark', (_event, on, there) => {
      if (on) { this.up = true; return; }
      if (this.phase !== 'falling') return;
      if (!there) { this.again(); return; }
      this.answered = true;
      this.finish();
    });
    contents.on('paint', (event) => this.painted(event.texture));
    contents.on('render-process-gone', (_event, { reason }) => this.fail(new Error(`its page ended (${reason})`)));
  }

  /** @param {Electron.OffscreenSharedTexture | undefined} texture */
  painted(texture) {
    if (!texture) return;
    let kept = false;
    try {
      /* one drawn before the window had its size */
      const { width, height } = texture.textureInfo.codedSize;
      if (width !== this.width || height !== this.height) return;
      const marked = native.marked(texture.textureInfo.handle.ioSurface, CELL, CELLS);
      if (marked && (this.phase === 'rising' || this.phase === 'none')) {
        this.phase = 'marked';
        this.without = false;
        this.bare = 0;
        if (this.wanted) this.lower();
      } else if (!marked && this.phase === 'rising') {
        this.without = this.up;
      } else if (!marked && this.phase === 'marked') {
        /* the page took it away */
        this.raise();
      } else if (!marked && this.phase === 'falling' && !this.held) {
        this.held = texture;
        kept = true;
        this.finish();
      }
    } catch (error) {
      this.fail(/** @type {Error} */ (error));
    } finally {
      if (!kept) texture.release();
    }
  }

  raise() {
    this.phase = 'rising';
    this.up = this.without = false;
    this.mark(true);
  }
  lower() {
    this.phase = 'falling';
    this.answered = false;
    this.mark(false);
  }
  /** @param {boolean} on */
  mark(on) {
    this.still = 0;
    this.window.webContents.send('mark', on, CELL / this.scale, CELLS, this.asked);
  }
  again() {
    this.drop();
    this.tries += 1;
    if (this.tries > 3) this.fail(ofThePage('its page keeps rewriting its document'));
    else this.raise();
  }
  drop() {
    this.held?.release();
    this.held = null;
  }
  finish() {
    if (!this.held || !this.answered || !this.wanted) return;
    const { use, done } = this.wanted;
    let value;
    try { value = use(this.held.textureInfo.handle.ioSurface); } catch (error) { this.fail(/** @type {Error} */ (error)); return; }
    this.drop();
    this.wanted = null;
    this.phase = 'none';
    done(value);
  }
  /** @param {Error} error */
  fail(error) {
    this.drop();
    this.phase = 'none';
    const wanted = this.wanted;
    this.wanted = null;
    wanted?.failed(error);
  }

  /** The picture of the page as it is now. @param {(picture: Buffer) => unknown} use */
  picture(use) {
    if (this.wanted) return Promise.reject(new Error('one picture at a time'));
    this.tries = this.bare = 0;
    /* waited for so many times, not until some hour: the computer may sleep meanwhile */
    let waits = PICTURE_MS / AGAIN_MS;
    return new Promise((resolve, reject) => {
      const timer = setInterval(() => {
        if (this.without) this.bare += 1;
        if (this.bare >= BARE) this.fail(ofThePage('its page draws over its corner'));
        else if (--waits <= 0) this.fail(new Error(`its picture did not come within ${PICTURE_MS / 1000} s (${this.phase})`));
        else if (++this.still >= LOST || this.without) {
          this.asked += 1;
          this.drop();
          this.raise();
        }
      }, AGAIN_MS);
      this.wanted = {
        use,
        done: (value) => { clearInterval(timer); resolve(value); },
        failed: (error) => { clearInterval(timer); reject(error); },
      };
      if (this.phase === 'marked') this.lower();
      else if (this.phase !== 'rising') this.raise();
    });
  }

  close() {
    this.fail(new Error('its page was closed'));
    if (this.room !== undefined) { native.room(this.room, '', 0); rooms.delete(this.room); }
    this.window.destroy();
  }
}

/** @type {Map<number, Pages>} */
const windows = new Map();
/** @type {Set<number>} */
const rooms = new Set();
const of = (/** @type {number} */ id) => {
  const pages = windows.get(id);
  if (!pages) throw new Error('its page is closed');
  return pages;
};

/** @type {Record<string, (message: any) => unknown>} */
const does = {
  async open({ page, ...how }) {
    const pages = new Pages(page, how);
    windows.set(page, pages);
    await pages.window.loadURL(`about:blank#film-${page}`);
    return pages.window.webContents.getOSProcessId();
  },
  size({ page, w, h }) {
    const pages = of(page);
    pages.width = Math.round(w * pages.scale);
    pages.height = Math.round(h * pages.scale);
    pages.window.setContentSize(pages.width, pages.height);
  },
  /** Memory the encoder reads too, for the pictures to come. */
  room({ page, name, bytes }) {
    const pages = of(page);
    if (pages.room === undefined) {
      let index = 0;
      while (rooms.has(index)) index += 1;
      native.room(index, name, bytes);
      pages.room = index;
      rooms.add(index);
    } else native.room(pages.room, name, bytes);
  },
  forget({ name }) { native.forget(name); },
  /** The page's picture there. */
  take({ page, offset, stride }) {
    const pages = of(page);
    return pages.picture((picture) => { native.copy(picture, pages.width, pages.height, pages.room ?? -1, offset, stride); });
  },
  /** The page's picture as a file: a PNG, or a JPEG of this quality, in base64; `width`: that wide. */
  async picture({ page, quality, width }) {
    const pages = of(page);
    const bytes = /** @type {Buffer} */ (await pages.picture((picture) => native.bytes(picture, pages.width, pages.height)));
    let image = nativeImage.createFromBitmap(bytes, { width: pages.width, height: pages.height });
    if (width && width !== pages.width) image = image.resize({ width, quality: 'best' });
    return (quality ? image.toJPEG(quality) : image.toPNG()).toString('base64');
  },
  close({ page }) {
    windows.get(page)?.close();
    windows.delete(page);
  },
};

let rest = '';
app.whenReady().then(() => {
  powerSaveBlocker.start('prevent-app-suspension');
  pipe.on('data', (data) => {
    rest += data;
    for (let end = rest.indexOf('\n'); end >= 0; end = rest.indexOf('\n')) {
      const message = JSON.parse(rest.slice(0, end));
      rest = rest.slice(end + 1);
      Promise.resolve().then(() => does[message.do](message)).then(
        (r) => say({ id: message.id, r }),
        (/** @type {any} */ error) => say({ id: message.id, error: error instanceof Error ? error.message : String(error), page: error?.page }));
    }
  });
  say({ ready: 1, chrome: process.versions.chrome, electron: process.versions.electron });
}).catch(() => app.exit(3));
