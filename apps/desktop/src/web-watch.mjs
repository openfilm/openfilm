// @ts-check
/**
 * A video of the web played through once where nobody sees or hears it, so that an agent can learn how it is made
 * (Studio's `follow-video`). A page of the app's browser plays it (browser.mjs `watch` makes it, and lets go of it), so
 * it plays as it does for who is signed in there, and what plays is taken down as it goes (web-recorder.mjs). Where the
 * page plays a plain file, that file is got the way the page gets it, which is sooner than playing it. One that is copy
 * protected is said to be: nothing here goes around that.
 *
 * While it is played the video alone fills the page, its shape kept, and at the page's foot a strip is white while the
 * picture runs and black while it waits: with it, what was taken down can be cut to the film and nothing else, picture
 * and sound alike (studio/server/watched.mjs). A spot in the strip changes all the time, so that the picture is taken
 * down as steadily as the sound, however still the film.
 *
 * Reads no Electron module (the page, and what takes it down, are given), so a test can stand a page in for it.
 */
import { findsOf, pageAsSeen } from 'openfilm/kernel/page-finds';
import { WORLD } from './browser-drive.mjs';

/** The page is as large as a film of either shape needs, and the strip under it. */
export const SIDE = 1280;
export const FOOT = 16;

/** how much of a film is played: what one can learn from is in that */
const MOST_MS = 180_000;
/** and how long one may be that is got as a file */
const WHOLE_MS = 15 * 60_000;
/** how long a page may take until its video is there; one that has none and does not say it is of one, less */
const THERE_MS = 25_000;
const NONE_MS = 9_000;
/** how long one may seem to have no end: a player says how long it is only once it knows */
const ENDLESS_MS = 8_000;
/** how long something else (what is shown before it) may play first; and how long one that is over is waited after for another */
const BEFORE_MS = 90_000;
const NEXT_MS = 6_000;
/** how long a video may stand still without an end */
const STILL_MS = 20_000;
/** how often it is looked at */
const EACH_MS = 200;
/** how long one look may take */
const LOOK_MS = 4_000;
/** how often one that stopped by itself is played on */
const AGAIN = 5;
/** so many pictures of it are told while it is played */
const STILLS = 24;

const CSS = `
[data-openfilm-film]{position:fixed!important;inset:0 0 auto 0!important;width:100vw!important;height:calc(100vh - ${FOOT}px)!important;min-width:0!important;min-height:0!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;transform:none!important;translate:none!important;scale:none!important;rotate:none!important;object-fit:contain!important;object-position:center!important;background:#000!important;opacity:1!important;visibility:visible!important;filter:none!important;clip-path:none!important;mask:none!important;display:block!important;transition:none!important}
[data-openfilm-foot]{position:fixed!important;inset:auto 0 0 0!important;width:100vw!important;height:${FOOT}px!important;margin:0!important;padding:0!important;border:0!important;background:#000!important;display:block!important;overflow:hidden!important}
[data-openfilm-foot][data-on]{background:#fff!important}
[data-openfilm-foot]>i{position:absolute!important;right:0!important;top:0!important;width:32px!important;height:${FOOT}px!important;animation:openfilm-tick .1s steps(1) infinite!important}
@keyframes openfilm-tick{0%{background:#000}50%{background:#777}}`;

/* ── what runs in the page, in a world of its own ── */

/** The film of the page: the largest video there is a picture of. */
const FIND = `(${() => {
  /** @type {HTMLVideoElement[]} */
  const all = [];
  const look = (/** @type {Document | ShadowRoot} */ root) => {
    for (const el of root.querySelectorAll('*')) {
      if (el.shadowRoot) look(el.shadowRoot);
      if (el instanceof HTMLVideoElement) all.push(el);
    }
  };
  look(document);
  const size = (/** @type {HTMLVideoElement} */ el) => { const box = el.getBoundingClientRect(); return box.width * box.height; };
  const [film] = all.filter((el) => el.videoWidth && el.readyState >= 1).sort((a, b) => size(b) - size(a) || b.duration - a.duration);
  if (!film) {
    /* one that waits for a press is told to come */
    for (const el of all.slice(0, 4)) if (el.readyState === 0 && el.networkState !== el.NETWORK_LOADING) { el.muted = true; void el.play().catch(() => {}); }
    return { locked: all.some((el) => el.mediaKeys), some: all.length > 0 };
  }
  Object.assign(globalThis, { openfilmFilm: film });
  return { at: film.currentSrc, w: film.videoWidth, h: film.videoHeight, length: Number.isFinite(film.duration) ? film.duration * 1000 : 0, endless: film.duration === Infinity, ended: film.ended, locked: Boolean(film.mediaKeys) };
}})()`;
/** What stands before it plays on, unheard. */
const ON = '(() => { const film = globalThis.openfilmFilm; film.muted = true; if (film.paused && !film.ended) void film.play().catch(() => {}); })()';

/** The film alone on the page, at its beginning. */
const FRONT = `(${async () => {
  /** @type {HTMLVideoElement} */
  const film = /** @type {any} */ (globalThis).openfilmFilm;
  Object.assign(globalThis, { openfilmWas: { muted: film.muted, volume: film.volume } });
  film.pause();
  Object.assign(film, { loop: false, controls: false, playbackRate: 1, muted: false, volume: 1 });
  film.setAttribute('data-openfilm-film', '');
  /* over everything there is, whatever its own box would have it do */
  film.popover = 'manual';
  if (!film.matches(':popover-open')) film.showPopover();
  const foot = document.createElement('div');
  foot.setAttribute('data-openfilm-foot', '');
  foot.append(document.createElement('i'));
  foot.popover = 'manual';
  document.documentElement.append(foot);
  foot.showPopover();
  Object.assign(globalThis, { openfilmFoot: foot });
  const until = (/** @type {() => boolean} */ is, /** @type {number} */ ms) => new Promise((done) => { const ends = Date.now() + ms, look = () => (is() || Date.now() > ends ? done(undefined) : setTimeout(look, 40)); look(); });
  if (film.currentTime > 0.01) film.currentTime = 0;
  await until(() => !film.seeking && film.readyState >= 3, 6000);
  return { w: film.videoWidth, h: film.videoHeight };
}})()`;

/** It plays; the strip says when its picture runs. */
const PLAY = `(${async () => {
  const { openfilmFilm: film, openfilmFoot: foot } = /** @type {any} */ (globalThis);
  const now = { ended: false };
  Object.assign(globalThis, { openfilmNow: now });
  const off = () => foot.removeAttribute('data-on');
  const on = () => film.requestVideoFrameCallback(() => { if (!film.paused && !film.ended && !film.seeking) foot.setAttribute('data-on', ''); });
  film.addEventListener('playing', on);
  for (const what of ['waiting', 'pause', 'seeking', 'emptied']) film.addEventListener(what, off);
  film.addEventListener('ended', () => { now.ended = true; off(); });
  await film.play().catch(() => {});
}})()`;
const AGAINST = '(() => { const film = globalThis.openfilmFilm; void film.play().catch(() => {}); })()';
const STATE = `(${() => {
  const { openfilmFilm: film, openfilmNow: now } = /** @type {any} */ (globalThis);
  return { at: film.currentTime * 1000, length: Number.isFinite(film.duration) ? film.duration * 1000 : 0, ended: now?.ended || film.ended, paused: film.paused, gone: !film.isConnected, locked: Boolean(film.mediaKeys) };
}})()`;
/** Left as it was: a site keeps how loud its player is. */
const LEAVE = `(${() => {
  const { openfilmFilm: film, openfilmFoot: foot, openfilmWas: was } = /** @type {any} */ (globalThis);
  foot?.removeAttribute('data-on');
  film?.pause();
  if (film && was) Object.assign(film, was);
}})()`;

/**
 * What is known while it goes on: the page's own words for it; that something else is shown before it; how far it is,
 * and now and then a small picture (a data address) of what is there.
 * @typedef {{ do: 'seen', finds: import('openfilm/kernel/page-finds').Finds } | { do: 'before' } | { do: 'watching', at: number, length: number, still?: string }} Now
 * Why there is nothing: no video there, one that is copy protected, one with no end, one its site did not play on, a
 * page that did not come, given up.
 * @typedef {'none' | 'locked' | 'endless' | 'stopped' | 'away' | 'left'} Why
 * @typedef {{ finds?: import('openfilm/kernel/page-finds').Finds } & ({ file: string, whole: boolean, w: number, h: number, length: number, part?: boolean } | { failed: Why })} Watched
 *   `whole`: the file itself, not taken down from the page; `part`: only its beginning was played
 * The video of a page: where it is from (a plain file's address, or one of the page's own making), its size, ms.
 * @typedef {{ at: string, w: number, h: number, length: number, endless: boolean, ended: boolean, locked: boolean }} Film
 * What takes the page down: from `start` to `stop`, which says where that is (null: nothing came of it).
 * @typedef {{ start: () => Promise<boolean>, stop: () => Promise<string | null>, still?: () => Promise<string | null> }} Recorder
 */

/**
 * @param {any} page the page it is played in (Electron's WebContents) @param {string} address
 * @param {{ signal: AbortSignal, now?: (now: Now) => void, record: (film: { w: number, h: number }) => Promise<Recorder>,
 *   take?: (at: string, of: string, told: (share: number) => void) => Promise<string | null>, most?: number, there?: number, each?: number, before?: number, next?: number, still?: number, endless?: number }} o
 *   `take`: a plain file got as the page `of` gets it, or null
 * @returns {Promise<Watched>}
 */
export async function watchThrough(page, address, { signal, now = () => {}, record, take, most = MOST_MS, there = THERE_MS, each = EACH_MS, before = BEFORE_MS, next = NEXT_MS, still = STILL_MS, endless = ENDLESS_MS }) {
  const over = () => signal.aborted || page.isDestroyed();
  /** @type {() => void} */
  let givenUp = () => {};
  const stopped = new Promise((done) => { givenUp = () => done(null); });
  signal.addEventListener('abort', givenUp, { once: true });
  const wait = (/** @type {number} */ ms) => {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    return Promise.race([new Promise((done) => { timer = setTimeout(done, ms); }), stopped]).finally(() => clearTimeout(timer));
  };
  /** @param {string} code @param {{ press?: boolean, ms?: number }} [how] `press`: as if someone had pressed something there */
  const run = async (code, { press = false, ms = LOOK_MS } = {}) => Promise.race([
    page.executeJavaScriptInIsolatedWorld(WORLD, [{ code }], press).catch(() => null),
    wait(ms).then(() => null),
  ]);
  let answer = 0, came = false, failed = false;
  page.on('did-navigate', (/** @type {unknown} */ _event, /** @type {string} */ _address, /** @type {number} */ code) => { answer = code; came = true; });
  page.on('did-fail-load', (/** @type {unknown} */ _event, /** @type {number} */ code, /** @type {string} */ _text, /** @type {string} */ _address, /** @type {boolean} */ main) => { if (main && code !== -3 && !came) failed = true; });
  /* once for each page it is sent on to */
  page.on('dom-ready', () => { void Promise.resolve(page.insertCSS(CSS, { cssOrigin: 'user' })).catch(() => {}); });

  /** @type {import('openfilm/kernel/page-finds').Finds | undefined} */
  let finds;
  /** @type {Recorder | null} */
  let taking = null;
  let fronted = false;
  const seen = async () => {
    const read = await run(`(${pageAsSeen})()`);
    if (!read) return;
    const is = findsOf(read);
    /* said once there is a name for it, and again when more is known */
    if (is.title && JSON.stringify([is.title, is.video]) !== JSON.stringify([finds?.title, finds?.video])) { finds = is; now({ do: 'seen', finds: is }); }
  };
  const with_ = (/** @type {any} */ said) => /** @type {Watched} */ ({ ...(finds ? { finds } : {}), ...said });
  try {
    void Promise.resolve(page.loadURL(address)).catch(() => { /* said by did-fail-load */ });

    /* ── its film ── */
    /** @type {Film | null} */
    let found = null;
    let cameAt = 0, foundAt = 0;
    for (const ends = Date.now() + there; !found && !over() && !failed && Date.now() < ends;) {
      await wait(each);
      if (answer === 404 || answer === 410) break;
      if (!came || over()) continue;
      cameAt ||= Date.now();
      const is = await run(FIND, { press: true });
      await seen();
      if (is?.locked) return with_({ failed: 'locked' });
      if (is?.w) {
        foundAt ||= Date.now();
        if (!is.endless || finds?.video?.length || Date.now() - foundAt > endless) found = is;
      } else if (!is?.some && !finds?.video && Date.now() - cameAt > Math.min(there, NONE_MS)) break;
    }
    if (over()) return with_({ failed: 'left' });
    if (!found) return with_({ failed: failed || !came || answer >= 400 ? 'away' : 'none' });
    /** @type {Film} */
    let film = found;
    if (film.endless && !finds?.video?.length) return with_({ failed: 'endless' });

    /* ── something before it ── */
    /* shorter by far than the page says its video is: that is not it, and is let play out. Where nothing comes after it,
       it is as much of it as there is to see here */
    const lasts = finds?.video?.length ?? 0;
    const other = () => lasts > 20_000 && film.length > 0 && film.length < lasts * 0.6;
    let some = false;
    if (other()) {
      now({ do: 'before' });
      let outAt = 0;
      for (const ends = Date.now() + before; other() && !over() && Date.now() < ends;) {
        await run(ON, { press: true });
        await wait(each * 2);
        const is = await run(FIND, { press: true });
        if (is?.locked) return with_({ failed: 'locked' });
        if (is?.w) film = is;
        outAt = is?.ended ? outAt || Date.now() : 0;
        if (outAt && Date.now() - outAt > next) { some = true; break; }
      }
      if (over()) return with_({ failed: 'left' });
      if (other() && !some) return with_({ failed: 'stopped' });
    }

    /* ── a plain file ── */
    const length = () => Math.min(film.length || lasts, most);
    /* an hour of one is not waited for: its beginning is played */
    if (take && /^https?:/i.test(film.at) && film.length <= WHOLE_MS) {
      const file = await take(film.at, page.getURL(), (share) => now({ do: 'watching', at: share * length(), length: length() }));
      if (over()) return with_({ failed: 'left' });
      if (file) return with_({ file, whole: true, w: film.w, h: film.h, length: film.length, ...(some ? { part: true } : {}) });
    }

    /* ── played ── */
    fronted = true;
    const box = await run(FRONT, { press: true, ms: 8000 });
    if (over()) return with_({ failed: 'left' });
    if (!box) return with_({ failed: 'none' });
    taking = await record({ w: box.w || film.w, h: box.h || film.h });
    if (over()) return with_({ failed: 'left' });
    if (!await taking.start()) return with_({ failed: 'stopped' });
    void run(PLAY, { press: true });
    /* `whole`: it was played to its end; `left`: its site let go of it before that */
    let at = 0, moved = Date.now(), tries = 0, whole = !some, left = false, lastSeen = 0, stills = 0;
    for (;;) {
      await wait(each);
      if (over()) return with_({ failed: 'left' });
      const is = await run(STATE);
      if (over()) return with_({ failed: 'left' });
      if (is?.locked) return with_({ failed: 'locked' });
      if (!is || is.gone) { left = true; break; }
      /* it is over, or begins again */
      if (is.ended || (is.length && is.at >= is.length - 40) || is.at < at - 1500) break;
      if (is.at > at + 20) { at = is.at; moved = Date.now(); }
      if (at >= most) { whole = false; break; }
      if (is.paused && Date.now() - moved > 600) { if (tries >= AGAIN) { left = true; break; } tries += 1; moved = Date.now(); await run(AGAINST, { press: true }); }
      if (Date.now() - moved > still) { left = true; break; }
      if (Date.now() - lastSeen < 250) continue;
      lastSeen = Date.now();
      const all = Math.min(is.length || lasts, most);
      const due = at > 100 && all > 0 && at >= (stills * all) / STILLS;
      if (due) stills = Math.floor((at * STILLS) / all) + 1;
      const picture = due ? await taking.still?.() : null;
      now({ do: 'watching', at, length: all, ...(picture ? { still: picture } : {}) });
    }
    await run(LEAVE);
    fronted = false;
    await wait(120);
    const file = await taking.stop();
    taking = null;
    if (over()) return with_({ failed: 'left' });
    /* too little of it to learn anything from */
    if (!file || at < 1000 || (left && at < Math.min(5000, (film.length || 5000) * 0.8))) return with_({ failed: 'stopped' });
    return with_({ file, whole: false, w: box.w || film.w, h: box.h || film.h, length: at, ...(whole && !left ? {} : { part: true }) });
  } finally {
    signal.removeEventListener('abort', givenUp);
    /* given up: it is left as it was all the same */
    if (fronted && !page.isDestroyed()) await Promise.race([page.executeJavaScriptInIsolatedWorld(WORLD, [{ code: LEAVE }]).catch(() => null), new Promise((done) => { setTimeout(done, 200); })]);
    if (taking) await taking.stop().catch(() => null);
  }
}
