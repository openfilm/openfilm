// @ts-check
/**
 * Something of a tab's page kept in the Library: what follows what is openfilm/kernel/page-keep, what is drawn over the
 * page too. Here is what only the app can do for it: call a function in the page, see the page as it is drawn, and put a
 * picture together out of what was seen. The tab (browser.mjs) is a web page like any other: nothing of this can be
 * reached from it, as its functions run in a world of their own, and what they are told is only words and folders.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { setImmediate as breath } from 'node:timers/promises';
import { keepWords } from 'openfilm/kernel/i18n/page-keep';
import { pageKeeping, settingsOf } from 'openfilm/kernel/page-keep';
import { signingIn } from './browser-signin.mjs';

/** The world of a page these functions run in: neither the page's nor the one agents' reading runs in (browser-drive.mjs). */
export const KEEP_WORLD = 1078;
/** The most pixels a picture of a page has, and the most it may be long: a long page is made smaller to that. */
const MOST_PIXELS = 30e6;
const LONGEST = 65_000;
const NOT_THERE = 'openfilm:not there';
/** A value as it is written into code a page runs: JSON, without the signs a page or an old engine reads as its own. @param {unknown} value */
const inCode = (value) => (JSON.stringify(value) ?? 'undefined').replace(/[<>\u2028\u2029]/g, (sign) => `\\u${sign.charCodeAt(0).toString(16).padStart(4, '0')}`);

/**
 * @typedef {Pick<import('electron').WebContents, 'executeJavaScriptInIsolatedWorld' | 'isDestroyed'> & { on: (event: any, listener: () => void) => any }} Page
 * @typedef {import('openfilm/kernel/page-keep').Settings} Settings
 * @typedef {{ x: number, y: number, w: number, h: number, wide: number, long: number }} Cut
 */

/**
 * Functions called in a page: each is sent there once and then called by its name, as one may be waited for as long as
 * the page is there. Null when the page has gone, or could not be asked.
 * @param {Page} page @returns {(fn: (...args: any[]) => any, ...args: any[]) => Promise<any>}
 */
export function inPage(page) {
  /** @type {(answer: null) => void} */
  let left = () => {};
  /** @type {Promise<null>} */
  let gone = new Promise((done) => { left = done; });
  const turn = () => { left(null); gone = new Promise((done) => { left = done; }); };
  for (const event of ['did-navigate', 'render-process-gone', 'destroyed']) page.on(event, turn);
  return async (fn, ...args) => {
    const here = gone, given = args.map(inCode).join(',');
    const call = (/** @type {string} */ code) => (page.isDestroyed() || signingIn.has(page) ? null : Promise.race([page.executeJavaScriptInIsolatedWorld(KEEP_WORLD, [{ code }], false), here]).catch(() => null));
    if (!fn.name) return call(`(${fn})(${given})`);
    const name = inCode(fn.name);
    const named = `(() => { const one = globalThis.openfilmPage?.[${name}]; return one ? one(${given}) : ${inCode(NOT_THERE)}; })()`;
    const said = await call(named);
    if (said !== NOT_THERE) return said ?? null;
    await call(`((globalThis.openfilmPage ??= {})[${name}] = ${fn}, null)`);
    const again = await call(named);
    return again === NOT_THERE ? null : again ?? null;
  };
}

/**
 * Of shots of a page, each `at` how far down it was, the part in the box, one below the other, as one picture (`long`:
 * how long it is altogether). What is in one screen stays as sharp as it is seen; a long page is as large as it may be.
 * @param {Pick<typeof import('electron').nativeImage, 'createFromBitmap'>} images
 * @param {{ at: number, shot: import('electron').NativeImage }[]} shots @param {Cut} box
 * @returns {Promise<{ bytes: Uint8Array, small: string } | null>}
 */
export async function cutOut(images, shots, { x, y, w, h, wide, long }) {
  const first = shots[0]?.shot;
  const seen = first?.getSize();
  if (!first || !seen?.width || !(w >= 1 && h >= 1 && wide >= 1)) return null;
  /* how many of its pixels one of the page's is */
  const sharp = seen.width / wide;
  const small = (/** @type {import('electron').NativeImage} */ of) => `data:image/jpeg;base64,${of.resize({ width: Math.min(160, of.getSize().width), quality: 'good' }).toJPEG(82).toString('base64')}`;
  const left = Math.round(x * sharp), top = Math.round(y * sharp);
  const screen = first.crop({ x: left, y: top, width: Math.max(1, Math.min(seen.width - left, Math.round(w * sharp))), height: Math.max(1, Math.min(seen.height - top, Math.round(h * sharp))) });
  if (shots.length === 1) return { bytes: screen.toPNG(), small: small(screen) };
  const scale = Math.min(sharp, Math.sqrt(MOST_PIXELS / (w * long)), LONGEST / long);
  const width = Math.floor(Math.min(w, wide - x) * scale), height = Math.floor(long * scale);
  /* white where nothing was seen */
  const whole = Buffer.alloc(width * height * 4, 255);
  let done = 0;
  for (const { at, shot } of shots) {
    const fits = scale === sharp ? shot : shot.resize({ width: Math.round(wide * scale), quality: 'good' });
    const size = fits.getSize(), dots = fits.toBitmap(), row = size.width * 4;
    const from = Math.round((y - at) * scale), start = Math.round(x * scale) * 4;
    for (const upto = Math.min(height, Math.round((at + h) * scale)); done < upto; done++) {
      const line = done + from;
      if (line < 0 || line >= size.height) continue;
      dots.copy(whole, done * width * 4, line * row + start, Math.min(line * row + start + width * 4, (line + 1) * row));
    }
    /* the app's other work gets its turn */
    await breath();
  }
  return { bytes: images.createFromBitmap(whole, { width, height }).toJPEG(90), small: small(screen) };
}

/** What the person chose of it, kept in a file: where things go, and whether a picture under the pointer has a button. @param {string} file @param {(line: string) => void} [log] */
export function keepSettings(file, log = () => {}) {
  let now = settingsOf((() => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } })());
  return {
    get: () => now,
    set(/** @type {Settings} */ next) {
      const anew = { ...now, ...settingsOf(next) };
      if (JSON.stringify(anew) === JSON.stringify(now)) return;
      now = anew;
      try { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, `${JSON.stringify(now, null, 1)}\n`); } catch (error) { log(`browser: how pages are kept from was not kept (${error instanceof Error ? error.message : error})\n`); }
    },
  };
}

/**
 * Keeping things of one tab's page.
 * @param {{
 *   page: Page & Pick<import('electron').WebContents, 'capturePage'>,
 *   images: Pick<typeof import('electron').nativeImage, 'createFromBitmap'>,
 *   settings: ReturnType<typeof keepSettings>,
 *   language: () => string,
 *   dark: () => boolean,
 *   library: { ask: (path: string, how?: { method?: string, body?: unknown, bytes?: Uint8Array }) => Promise<any>, changed: () => void },
 *   picture: (address: string, page: string) => Promise<Uint8Array | null>,
 *   open: (paths: string[]) => void,
 *   follow: (address: string) => void,
 *   now: (what: 'reading' | 'asking' | 'taking' | null) => void,
 * }} o
 */
export const keepingOf = ({ page, images, settings, language, dark, library, picture, open, follow, now }) => pageKeeping({
  run: inPage(page),
  ask: library.ask,
  boards: true,
  picture,
  shoot: async () => {
    if (page.isDestroyed() || signingIn.has(page)) return null;
    const shot = await page.capturePage().catch(() => null);
    return shot && !shot.isEmpty() && !signingIn.has(page) ? shot : null;
  },
  cut: (shots, box) => cutOut(images, shots, box),
  words: () => keepWords(language()),
  theme: () => (dark() ? 'dark' : 'light'),
  settings: settings.get,
  set: settings.set,
  changed: library.changed,
  open,
  follow: () => follow,
  now,
});
