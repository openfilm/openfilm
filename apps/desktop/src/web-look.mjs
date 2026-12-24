// @ts-check
/**
 * A page of the web looked at out of sight, for what there is to keep of it (openfilm/kernel/page-finds). Many a page
 * has nothing in its HTML but scripts: it is opened, left to draw itself, gone down once, and closed again. It is a page
 * of the app's browser (browser.mjs `look` makes it, and lets go of it), so a site the person is signed in to there
 * shows what it shows them.
 *
 * Reads no Electron module (the page's WebContents is given), so a test can stand a page in for it.
 */
import { findsOf, pageAsSeen, togetherOf } from 'openfilm/kernel/page-finds';
import { WORLD } from './browser-drive.mjs';

/** the longest a page is looked at, all in all, and waited for before there is anything of it */
const MOST_MS = 12_000;
const THERE_MS = 8_000;
/** how long it is left to draw what comes, once it is there and after each step down it */
const DRAWS_MS = 500;
/** how long a look may take */
const LOOK_MS = 4_000;
/** the most steps down a page */
const STEPS = 14;
/** as many pictures one still chooses among: no more are waited for */
const ENOUGH = 200;
/** how often in a row nothing more may come before it is taken to be all there is: with nothing yet, it may still be getting it */
const STILL = 3;
const STILL_EMPTY = 10;

const SEEN = `(${pageAsSeen})()`;
/** One step down it: the page, or what in it goes up and down where the page itself does not. */
const DOWN = `(${() => {
  const more = (/** @type {Element} */ el) => el.scrollHeight - el.clientHeight;
  /** @type {Element | null} */
  let box = document.scrollingElement;
  if (!box || more(box) < 40) {
    let most = 40;
    box = null;
    for (const el of document.querySelectorAll('main, section, div')) {
      if (more(el) > most && el.clientHeight > innerHeight / 2 && /auto|scroll/.test(getComputedStyle(el).overflowY)) { box = el; most = more(el); }
    }
  }
  box?.scrollBy({ top: box.clientHeight * 0.9, behavior: 'instant' });
}})()`;

const samePage = (/** @type {string} */ one, /** @type {string} */ other) => {
  try { const a = new URL(one), b = new URL(other); return a.origin === b.origin && a.pathname === b.pathname; } catch { return false; }
};

/**
 * What a page has once it has drawn itself; null when it is not to be had (it is gone, its site shows it to nobody, it
 * did not come in time) or the looking was given up.
 * @param {any} contents @param {string} address
 * @param {{ signal: AbortSignal, most?: number, draws?: number }} o
 * @returns {Promise<import('openfilm/kernel/page-finds').PageSeen | null>}
 */
export async function lookThrough(contents, address, { signal, most = MOST_MS, draws = DRAWS_MS }) {
  const ends = Date.now() + most;
  const over = () => signal.aborted || contents.isDestroyed() || Date.now() >= ends;
  /** @type {() => void} */
  let givenUp = () => {};
  const stopped = new Promise((done) => { givenUp = () => done(null); });
  signal.addEventListener('abort', givenUp, { once: true });
  const wait = (/** @type {number} */ ms) => {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    return Promise.race([new Promise((done) => { timer = setTimeout(done, ms); }), stopped]).finally(() => clearTimeout(timer));
  };
  const run = async (/** @type {string} */ code) => Promise.race([
    contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code }], false).catch(() => null),
    wait(LOOK_MS).then(() => null),
  ]);
  /* what its site answered for the page that is there now */
  let answer = 0;
  contents.on('did-navigate', (/** @type {unknown} */ _event, /** @type {string} */ _address, /** @type {number} */ code) => { answer = code; });
  const there = new Promise((done) => {
    contents.once('dom-ready', done);
    /* -3: given up for another one, which it was sent on to */
    contents.on('did-fail-load', (/** @type {unknown} */ _event, /** @type {number} */ code, /** @type {string} */ _text, /** @type {string} */ _address, /** @type {boolean} */ main) => { if (main && code !== -3) done(null); });
  });
  try {
    void Promise.resolve(contents.loadURL(address)).catch(() => { /* said by did-fail-load */ });
    await Promise.race([there, wait(Math.min(THERE_MS, most))]);
    /** @type {import('openfilm/kernel/page-finds').PageSeen[]} */
    let looks = [];
    let had = 0, still = 0;
    for (let step = 0; step <= STEPS + STILL_EMPTY && !over(); step += 1) {
      /* not there at all: nothing of it is still to come, as it is with a site that first looks at who asks */
      if (answer === 404 || answer === 410) break;
      await wait(draws);
      if (over()) break;
      const seen = await run(SEEN);
      /* it went on by itself: what was there before was only the way to it */
      if (seen) looks = [...looks.filter(({ url }) => samePage(url, seen.url)), seen];
      const finds = looks.length ? findsOf(togetherOf(looks)) : null;
      const count = finds?.pictures.length ?? 0;
      if (finds?.video?.cover || count >= ENOUGH || step >= STEPS && count) break;
      still = count > had ? 0 : still + 1;
      had = count;
      if (still >= (count ? STILL : STILL_EMPTY)) break;
      /* gone down only once it has something: what is still to come first comes at its top */
      if (count) await run(DOWN);
    }
    return signal.aborted || answer >= 400 || !looks.length ? null : togetherOf(looks);
  } finally { signal.removeEventListener('abort', givenUp); }
}
