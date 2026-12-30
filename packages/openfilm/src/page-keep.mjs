// @ts-check
/**
 * Keeping something of a web page in the Library while one is on it: what follows what, for whoever shows the page (the
 * app's own Browser, a browser's extension). What is drawn over the page is page-keeper.mjs, what there is to keep of it
 * is read by page-finds.mjs, and the Library is asked and given things over Studio's own service
 * (studio/server/web-finds.mjs).
 *
 *   const page = pageKeeping(can)
 *   page.ask()          what there is to keep of this page, for the person to choose from
 *   page.keep(way)      one of them straight away: the page's pictures, a part of it, what is in view, all of it, its video,
 *                       or a film like its video
 *   page.one(picture)   one picture of the page, to the folder or board things go to or `into` another
 *   page.watch(on)      a button on the picture under the pointer, and the keys
 *   page.open()         whether something is asked of the person over the page now; `away` puts it away
 */
import { findsOf, pageAsSeen, picturesOf } from './page-finds.mjs';
import { pageKeeper } from './page-keeper.mjs';

/**
 * @typedef {import('./page-keeper.mjs').Place} Place @typedef {import('./page-keeper.mjs').Way} Way
 * @typedef {import('./page-finds.mjs').Finds} Finds @typedef {import('./page-finds.mjs').FoundPicture} FoundPicture @typedef {import('./page-finds.mjs').SeenPicture} SeenPicture
 * @typedef {{ x: number, y: number, w: number, h: number }} Box  on the page as it is seen, in its own pixels
 * @typedef {{ into?: string, late?: string[], marks?: boolean }} Settings
 *   `into`: the folder or board things go to, `late`: those chosen last, that one first; `marks`: whether a picture under the
 *   pointer has a button, and can be carried to one of these
 *
 * What the one that shows the page does for this.
 * @typedef {{
 *   run: (fn: (...args: any[]) => any, ...args: any[]) => Promise<any>,
 *   ask: (path: string, how?: { method?: string, body?: unknown, bytes?: Uint8Array }) => Promise<any>,
 *   picture: (address: string, page: string) => Promise<Uint8Array | null>,
 *   shoot: (more?: boolean) => Promise<any>,
 *   cut: (shots: { at: number, shot: any }[], box: Box & { wide: number, long: number }) => Promise<{ bytes: Uint8Array, small?: string } | null>,
 *   words: () => Record<string, string>,
 *   theme: () => 'light' | 'dark' | undefined,
 *   settings: () => Settings,
 *   set: (settings: Settings) => void,
 *   changed: () => void,
 *   open: (paths: string[]) => void,
 *   follow?: () => ((address: string) => Promise<unknown> | void) | null,
 *   now?: (what: 'reading' | 'asking' | 'taking' | null) => void,
 *   head?: () => string,
 *   boards?: boolean,
 *   places?: () => Place[],
 *   heard?: (places: Place[]) => void,
 * }} Can
 *   `run`: a function run in the page, null when the page is gone. `ask`: Studio's service, which throws when it can not
 *   be reached or says no. `picture`: one as who is signed in there gets it. `shoot`: the page as it is seen now
 *   (`more`: one of several that make one picture).
 *   `cut`: of shots of the page, each `at` how far down it was, the part in the box, as long as `long`, as one picture
 *   (`wide`: how wide the page is, so how large a pixel of it is in a shot); `small`: the same small, as an address.
 *   `changed`: there is something new in the Library. `open`: the Library with these in it shown. `follow`: what begins
 *   a film like the video at an address, in the app; null where that is not to be had. `now`: the page is being read,
 *   something is asked of the person over it, all of it is being gone through, or none of these.
 *   `places`: the folders as they were heard of last, on another page (`heard`), so that none has to be asked for first.
 */

/** How many are got at a time. */
const AT_ONCE = 4;
/** What lasts longer than this is said while it lasts (ms). */
const LASTS = 450;
/** A page is captured to here, however long it goes on: in its own pixels, and in screenfuls. */
const LONGEST = 24_000, MOST_SCREENS = 32;
/** The folder that what was saved to look at went into once: one of the person's now, still under a word for it. */
const LIKED = 'saved/OpenFilm Inspiration';
/** The folders are asked for again after this (ms). */
const KNOWN_MS = 20_000;

/** What was chosen, read out of something kept: only what can be so. @param {any} said @returns {Settings} */
export function settingsOf(said) {
  const destination = (/** @type {unknown} */ path) => typeof path === 'string' && /^(?:saved(?:\/|$)|board:[a-z0-9-]{1,80}$)/.test(path) && path.length < 2000;
  return {
    ...(destination(said?.into) ? { into: said.into } : {}),
    ...(Array.isArray(said?.late) ? { late: said.late.filter(destination).slice(0, 4) } : {}),
    ...(typeof said?.marks === 'boolean' ? { marks: said.marks } : {}),
  };
}

const fill = (/** @type {string | undefined} */ text, /** @type {Record<string, string | number>} */ values) => Object.entries(values).reduce((out, [key, value]) => out.replaceAll(`{${key}}`, () => String(value)), text ?? '');
const wait = (/** @type {number} */ ms) => new Promise((done) => { setTimeout(done, ms); });

/** @param {Can} can */
export function pageKeeping(can) {
  /** @type {{ places: Place[], at: number }} */
  let known = { places: can.places?.() ?? [], at: 0 };

  /** What it can go to, and which of these addresses are in the Library already. @param {string[]} [addresses] @returns {Promise<Map<string, string>>} */
  async function look(addresses = []) {
    const [{ library, folders, had }, list] = await Promise.all([
      can.ask('/api/saved/web/page', { body: { addresses } }),
      can.boards ? can.ask('/api/library/boards', { method: 'GET' }).catch(() => null) : null,
    ]);
    const boards = (list?.boards ?? []).map((/** @type {{ id: string, name: string }} */ board) => ({
      kind: 'board', path: `board:${board.id}`, name: board.name, deep: 0,
    }));
    const w = can.words();
    known = { places: [{ path: library, name: w.library ?? '', deep: 0, kind: 'library' }, ...folders.map((/** @type {Place} */ one) => (one.path === LIKED ? { ...one, name: w.liked ?? one.name } : one)), ...boards], at: Date.now() };
    can.heard?.(known.places);
    return new Map(Object.entries(had));
  }
  const into = (/** @type {string | undefined} */ path = can.settings().into) => known.places.find((place) => place.path === path) ?? known.places[0];
  /** The destination chosen is where the next things go too. @param {string | undefined} to */
  const choose = (to) => {
    if (!to || !known.places.some(place => place.path === to)) return;
    const changed = can.settings().into !== to;
    can.set({ into: to, late: [to, ...(can.settings().late ?? []).filter((one) => one !== to)].slice(0, 4) });
    if (changed && watching.on) void watch(true, true);
  };
  /** What is asked over the page now: only the last one's answer ends it. */
  let asking = 0, asks = 0;
  /** Something shown over the page, answered with what the person did there. @param {Record<string, unknown> & { show: string }} what */
  async function show(what) {
    const given = { words: can.words(), theme: can.theme(), places: known.places, into: into()?.path, ...what };
    if (!/^(?:menu|pictures|area)$/.test(what.show)) return can.run(pageKeeper, given);
    const mine = asking = ++asks;
    can.now?.('asking');
    try { return await can.run(pageKeeper, given); } finally { if (asking === mine) { asking = 0; can.now?.(null); } }
  }
  const say = (/** @type {string | undefined} */ text, /** @type {Record<string, unknown>} */ more = {}) => show({ show: 'said', text: text ?? '', ...more });

  /* ── keeping ── */

  /** @typedef {{ kind: 'picture' | 'video' | 'shot', url: string, or?: string, name: string, page?: string, site?: string, by?: string, length?: number, bytes?: Uint8Array }} One */
  /** One of them got and kept: by the service, or, where the site gives it only to who is signed in, by who shows the page. @param {One} one @param {string} to @returns {Promise<string>} */
  async function take({ bytes, ...one }, to) {
    const asked = { ...one, into: to };
    const sent = async (/** @type {Uint8Array} */ held) => {
      const said = Object.entries(asked).flatMap(([key, value]) => (value === undefined || value === '' ? [] : [[key, String(value)]]));
      return (await can.ask(`/api/saved/web/take?${new URLSearchParams(said)}`, { method: 'PUT', bytes: held })).path;
    };
    if (bytes) return sent(bytes);
    try {
      return (await can.ask('/api/saved/web/take', { body: asked })).path;
    } catch (error) {
      const held = await can.picture(one.or ?? one.url, one.page ?? '').catch(() => null);
      if (!held) throw error;
      return sent(held);
    }
  }

  /**
   * All of them, a few at a time, and said on the page: how far it is while it lasts, then where they are, with another
   * folder for them and the way there. `had`: how many were there already and are left as they are.
   * @param {(One & { existing?: string })[]} all @param {string | undefined} to @param {{ had?: number, picture?: string, note?: string }} [more] @returns {Promise<string[]>}
   */
  async function keep(all, to, { had = 0, picture, note } = {}) {
    const w = can.words(), place = into(to);
    if (!place) return [];
    const requested = to ?? can.settings().into;
    if (requested?.startsWith('board:') && requested !== place.path) { void say(w.boardGone, { error: true }); return []; }
    const board = place.kind === 'board';
    // A board references library files. Never send a board identifier as a folder.
    const folder = board ? known.places[0].path : place.path;
    /** @type {Map<number, string>} */
    const landed = new Map();
    let next = 0, failed = 0, over = false, stopped = false;
    const tell = () => void say(all.length > 1 ? fill(w.keeping, { n: landed.size + failed, of: all.length }) : w.keepingOne, { busy: true }).then((said) => { if (said?.do === 'stop') stopped = true; }, () => {});
    const get = async () => {
      while (next < all.length && !stopped) {
        const at = next++, { existing, ...one } = all[at];
        try { landed.set(at, existing ?? await take(one, folder)); } catch { failed += 1; }
      }
    };
    const work = Promise.all(Array.from({ length: Math.min(AT_ONCE, all.length) }, get)).then(() => { over = true; });
    await Promise.race([work, wait(LASTS)]);
    /* it lasts: said as each one comes, but not faster than one can read */
    while (!over) { tell(); await Promise.race([work, wait(LASTS)]); }
    const paths = [...landed].sort(([a], [b]) => a - b).map(([, path]) => path);
    if (!paths.length) { if (stopped) await show({ show: 'away', what: 'said' }); else void say(failed > 1 ? w.failedMany : w.failed, { error: true }); return []; }
    if (board) {
      try {
        const id = place.path.slice('board:'.length);
        const { added } = await can.ask(`/api/library/boards/${encodeURIComponent(id)}/pictures`, { method: 'POST', body: { paths } });
        const text = fill(failed ? w.keptSome : added ? w.onBoard : w.alreadyOnBoard, { name: place.name, n: added, failed });
        void say(text, { kept: true, places: [], picture, note }).then(said => { if (said?.do === 'open') can.open([place.path]); });
        return paths;
      } catch {
        void say(fill(w.boardFailed, { name: place.name }), { error: true });
        return [];
      } finally { can.changed(); }
    }
    can.changed();
    const text = failed ? fill(w.keptSome, { n: paths.length, name: place.name, failed }) : fill(paths.length > 1 ? w.keptMany : w.kept, { n: paths.length, name: place.name });
    void kept(paths, place, text, note ?? (had ? fill(w.hadSome, { n: had }) : w.from), picture ?? all.find((_, i) => landed.has(i))?.url);
    return paths;
  }

  /** What was kept is said, until it is taken elsewhere, shown, or left. @param {string[]} paths @param {Place} place @param {string} text @param {string | undefined} note @param {string | undefined} picture */
  async function kept(paths, place, text, note, picture) {
    const w = can.words();
    const folders = known.places.filter(one => one.kind !== 'board');
    const said = await say(text, { note, picture, kept: true, into: place.path, places: folders });
    if (said?.do === 'open') { can.open(paths); return; }
    const to = said?.do === 'move' ? folders.find((one) => one.path === said.into) : undefined;
    if (!to) return;
    choose(to.path);
    try {
      const { moved } = await can.ask('/api/saved/files', { method: 'PATCH', body: { moves: paths.map((path) => [path, `${to.path}/${path.slice(path.lastIndexOf('/') + 1)}`]) } });
      can.changed();
      await kept(moved.map((/** @type {{ path: string }} */ one) => one.path), to, fill(w.moved, { name: to.name }), undefined, picture);
    } catch { void say(w.failed, { error: true }); }
  }
  /** It is there already: said where, with the way to it and, as with one just kept, another folder for it. @param {string} path @param {string | undefined} picture */
  async function there(path, picture) {
    const w = can.words(), place = known.places.find((one) => one.path === path.slice(0, path.lastIndexOf('/')));
    if (place) { await kept([path], place, fill(w.hadIn, { name: place.name }), undefined, picture); return; }
    const said = await say(w.hadLong, { kept: true, places: [], picture });
    if (said?.do === 'open') can.open([path]);
  }

  /** @param {Finds} finds */
  const about = ({ url, site, by }) => ({ page: url, site, ...(by ? { by } : {}) });
  /** What a picture is kept as: its own words, else its page's, numbered when there are more. @param {FoundPicture} picture @param {Finds} finds @param {number} [n] @returns {One} */
  const pictureOf = (picture, finds, n = 0) => ({ kind: 'picture', url: picture.url, ...(picture.or ? { or: picture.or } : {}), name: picture.name || (finds.title ? (n ? `${finds.title} ${n}` : finds.title) : can.words().picture ?? ''), ...about(finds) });

  /* ── what there is of the page ── */

  /** The page read, with what of it is had. Null: it is gone, or the Library can not be reached, which is said. @returns {Promise<{ finds: Finds, had: Map<string, string> } | null>} */
  async function read() {
    can.now?.('reading');
    try {
      const seen = await can.run(pageAsSeen);
      if (!seen) return null;
      const finds = findsOf(seen);
      try { return { finds, had: await look([finds.url, ...finds.pictures.map((one) => one.url)]) }; } catch { void say(can.words().away, { error: true }); return null; }
    } finally { can.now?.(null); }
  }

  /** @param {{ finds: Finds, had: Map<string, string> }} of */
  async function pictures({ finds, had }) {
    const w = can.words();
    if (!finds.pictures.length) { void say(w.none, { error: true }); return; }
    const said = await show({ show: 'pictures', site: finds.site, pictures: finds.pictures.map((one) => ({ url: one.url, thumb: one.thumb, ...(one.w ? { w: one.w } : {}), ...(one.h ? { h: one.h } : {}), ...(one.name ? { name: one.name } : {}), had: had.has(one.url) })) });
    if (!said) return;
    choose(said.into);
    if (said.do !== 'keep') return;
    const picked = /** @type {FoundPicture[]} */ (said.picked.map((/** @type {number} */ i) => finds.pictures[i]));
    const board = into(said.into)?.kind === 'board';
    const anew = picked.filter((one) => board || !had.has(one.url));
    if (!anew.length) { await there(/** @type {string} */ (had.get(picked[0]?.url ?? '')), picked[0]?.thumb); return; }
    await keep(anew.map((one, i) => ({ ...pictureOf(one, finds, anew.length > 1 ? i + 1 : 0), existing: had.get(one.url) })), said.into, { had: picked.length - anew.length, picture: /** @type {FoundPicture} */ (anew[0]).thumb });
  }

  /** @param {{ finds: Finds, had: Map<string, string> }} of */
  async function video({ finds, had }) {
    const one = finds.video, path = had.get(finds.url), w = can.words();
    if (path) { await there(path, one?.orCover ?? one?.cover); return; }
    if (!one?.cover) { void say(w.noCover, { error: true }); return; }
    await keep([{ kind: 'video', url: one.cover, ...(one.orCover ? { or: one.orCover } : {}), name: one.title, ...about(finds), ...(one.by ? { by: one.by } : {}), length: one.length ?? 0 }], undefined, { picture: one.orCover ?? one.cover, note: w.videoNote });
  }

  /** A film like the page's video: the rest is said in the app. @param {{ finds: Finds }} of */
  async function follow({ finds }) {
    try { await can.follow?.()?.(finds.url); } catch { void say(can.words().away, { error: true }); }
  }

  /* ── a picture of the page itself ── */

  /** @param {string | undefined} to @param {{ bytes: Uint8Array, small?: string } | null} shot @param {string} [note] */
  async function keepShot(to, shot, note) {
    const seen = await can.run(pageAsSeen), w = can.words();
    if (!shot || !seen) { void say(w.noShot, { error: true }); return; }
    const finds = findsOf(seen);
    await keep([{ kind: 'shot', url: finds.url, name: finds.title || finds.site || (w.picture ?? ''), page: finds.url, site: finds.site, bytes: shot.bytes }], to, { ...(shot.small ? { picture: shot.small } : {}), ...(note ? { note } : {}) });
  }
  /** @param {string | undefined} to */
  async function part(to) {
    /* what was said last does not lie over what is chosen now */
    await show({ show: 'away', what: 'said' });
    const box = await show({ show: 'area' });
    if (!box) return;
    await show({ show: 'away' });
    const wide = await can.run(() => innerWidth), shot = await can.shoot();
    await keepShot(to, shot && await can.cut([{ at: 0, shot }], { ...box, wide, long: box.h }));
  }
  /** @param {string | undefined} to */
  async function seen(to) {
    await show({ show: 'away' });
    const size = await can.run(() => new Promise((done) => { requestAnimationFrame(() => requestAnimationFrame(() => done({ w: innerWidth, h: innerHeight }))); setTimeout(() => done({ w: innerWidth, h: innerHeight }), 200); }));
    const shot = size && await can.shoot();
    await keepShot(to, shot && await can.cut([{ at: 0, shot }], { x: 0, y: 0, ...size, wide: size.w, long: size.h }));
  }
  /** From its top to its end, a screenful at a time. @param {string | undefined} to */
  async function whole(to) {
    await show({ show: 'away' });
    const first = await show({ show: 'shot', to: 'top' });
    if (!first) return;
    can.now?.('taking');
    const shots = [];
    let at = 0, long = first.long, cut = false;
    try {
      for (;;) {
        const shot = await can.shoot(true);
        if (!shot) break;
        shots.push({ at, shot });
        const end = at + first.h;
        if (end >= long - 1) break;
        if (end >= LONGEST || shots.length >= MOST_SCREENS) { cut = true; break; }
        const now = await show({ show: 'shot', to: end });
        if (!now || now.at <= at) break;
        at = now.at;
        /* it grows as its pictures come; one that never ends is taken to where it ended at first, and half as much again */
        long = Math.min(now.long, Math.max(first.long * 1.5, first.h * 4));
      }
    } finally {
      await show({ show: 'shot', to: 'back' });
      can.now?.(null);
    }
    const last = shots.at(-1);
    await keepShot(to, last ? await can.cut(shots, { x: first.x, y: first.y, w: first.w, h: first.h, wide: first.wide, long: last.at + first.h }) : null, cut ? can.words().wholeLong : undefined);
  }

  /** @param {string} way @param {{ finds: Finds, had: Map<string, string> }} [of] */
  async function go(way, of) {
    if (way === 'pictures' || way === 'video' || way === 'follow') { const page = of ?? await read(); if (page) await { pictures, video, follow }[way](page); return; }
    if (!of && Date.now() - known.at > KNOWN_MS) { try { await look(); } catch { void say(can.words().away, { error: true }); return; } }
    // Another tab can change the shared default while an area is being selected or a long page captured.
    const to = can.settings().into ?? known.places[0]?.path;
    try {
      if (way === 'part') await part(to);
      else if (way === 'seen') await seen(to);
      else if (way === 'whole') await whole(to);
    } finally {
      /* the button on a picture was taken away, so as not to be in it */
      if (watching.on) void watch(true, true);
    }
  }

  /** @type {{ on: boolean, turn: number }} */
  const watching = { on: false, turn: 0 };
  /** @param {boolean} on @param {boolean} [again] */
  async function watch(on, again = false) {
    const turn = ++watching.turn;
    if (!on) { if (watching.on) await show({ show: 'away', what: 'watch' }); watching.on = false; return; }
    watching.on = true;
    if (!known.places.length) { try { await look(); } catch { /* the Library is not there: it is said when something is kept */ } }
    if (turn !== watching.turn) return;
    /* a page in front all day is told of the few that were chosen last, and until there are, of the first there are */
    const late = (can.settings().late ?? []).map((path) => known.places.find((one) => one.path === path));
    const near = [...new Set([known.places[0], into(), ...late, ...known.places.filter((one) => !one.kind && !one.deep)])].flatMap((one) => one ?? []).slice(0, 4);
    const said = await show({ show: 'watch', marks: can.settings().marks !== false, still: again, places: near });
    if (turn !== watching.turn || !said) return;
    void watch(true, true);
    if (said.do !== 'one') { await go(said.do); return; }
    // A different tab may have picked another default since this button was drawn.
    const paths = await one(said.picture, said.into, !said.mark).catch(() => []);
    await show({ show: 'kept', at: said.picture.at, into: said.into, kept: paths.length > 0 });
  }

  /** @param {SeenPicture} picture @param {string} [to] @returns {Promise<string[]>} */
  async function one(picture, to, remember = true) {
    const target = to ?? can.settings().into;
    const seenPage = await can.run(pageAsSeen);
    if (!seenPage) return [];
    const finds = findsOf(seenPage);
    /* as it is, even when it is small: this one was meant */
    const found = picturesOf({ url: finds.url, pictures: [picture] })[0] ?? { url: picture.at, thumb: picture.at };
    let had;
    try { had = (await look([found.url])).get(found.url); } catch { void say(can.words().away, { error: true }); return []; }
    if (had && !target?.startsWith('board:')) { void there(had, found.thumb); return [had]; }
    if (remember) choose(to);
    return keep([{ ...pictureOf(found, finds), existing: had }], target, { picture: found.thumb });
  }

  return {
    /** What there is to keep of this page, for the person to choose from. */
    async ask() {
      const page = await read();
      if (!page) return;
      const { finds, had } = page, film = finds.video;
      const cover = film?.orCover ?? film?.cover;
      const said = await show({ show: 'menu', count: finds.pictures.length, marks: can.settings().marks !== false, ...(can.head ? { head: can.head() } : {}), ...(film ? { video: { title: film.title, ...(cover ? { cover } : {}), ...(film.length ? { length: film.length } : {}), ...(film.by ? { by: film.by } : {}), had: had.has(finds.url), follow: Boolean(can.follow?.()) } } : {}) });
      if (!said) return;
      const marks = can.settings().marks !== false;
      if (said.into !== can.settings().into) choose(said.into);
      can.set({ marks: said.marks });
      if (said.marks !== marks && watching.on) void watch(true);
      if (said.do === 'open') can.open([/** @type {string} */ (had.get(finds.url))]);
      else if (said.do !== 'away') await go(said.do, page);
    },
    keep: (/** @type {Way} */ way) => go(way),
    one,
    watch: (/** @type {boolean} */ on) => watch(on),
    /** The picture at a place of the page. @returns {Promise<SeenPicture | null>} */
    at: (/** @type {number} */ x, /** @type {number} */ y) => show({ show: 'at', x, y }),
    /** The folders something can go to, as last heard; asked for again behind it. */
    async places() {
      const anew = Date.now() - known.at > KNOWN_MS ? look().catch(() => {}) : null;
      if (!known.places.length) await anew;
      return { places: known.places, into: into()?.path };
    },
    open: () => asking > 0,
    away: () => show({ show: 'away' }),
  };
}
