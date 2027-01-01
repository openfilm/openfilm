// @ts-check
/**
 * The Community's pictures (a film's poster, an article's cover) as Studio keeps them on this computer.
 *
 * OpenFilm's service answers each with a short-lived address, a new one every time (an article's cover only after the
 * whole article is read), so a browser never kept them: every card waited seconds for its picture, dark until then, on
 * every visit (measured 2026-11-29: 3.7 s a cover the first time, 1.0 s again; 2.1 s and 0.85 s a poster). Here each is
 * fetched once, drawn at most 1280 wide as a JPEG, and kept by what it is and its version, then served from here at
 * once, offline too; one asked for without a version is read again in the background at most every six hours. With
 * each is kept its look, for a card to show at once while the picture comes: its
 * colour, itself 16 wide (a few hundred bytes, shown blurred) and its shape (its width over its height: a post's cover
 * is shown in its own, so its card is laid out at once). What a list shows is fetched ahead, two at a time,
 * once the list is read, so the next time it is shown its pictures are here.
 *
 *   communityPictures(folder)  Studio's pictures, kept in its shared home's cache, until `close()`:
 *     picture(key, address, o)   its JPEG, kept (fetched and drawn the first time); null when it cannot be had
 *     keptOrAt(key, address, o)  its JPEG when kept; else, for a film a list gave its own address on the Community's
 *                                media, that address (the browser fetches it from there at once) while it is fetched
 *                                and kept behind; else as picture
 *     lookOf(key)                its colour and small self, when it is kept; else null
 *     warm(pictures)             fetches ahead those not kept yet, in the background
 *     withFilmPictures(films)    films as their cards show them: where their posters are kept here, their looks
 *     withTutorialPictures(list) articles as their cards show them: their covers' looks
 *     close()                    stops what is being fetched and drawn and waits for it to be gone: nothing is written
 *                                in its folder after, and no program holds a file there (on Windows a file ffmpeg reads
 *                                cannot be removed: the folder of a test's home was not, 2026-12-05)
 *
 * `address`: where it is fetched from, or what finds that out (an article's cover: reading the article). A film's poster
 * has an address of its own on the Community's media too (its index names it: beside the film's playback,
 * `picture-<sha256>.jpg`), a CDN's, which never changes: it is fetched from there first, without asking the service
 * where it is, and the service is asked only when it is not there yet (the service copies it there the first time it
 * is asked). A poster not kept yet is not waited for by a card: Studio answered each only once it was fetched and drawn,
 * each holding one of the six connections a browser opens to Studio, so a first visit's twenty posters took 8 s and kept
 * every other read waiting (2026-12-11); a card now fetches it from the CDN itself, all of them over one connection.
 * At most DRAWING are drawn at once, the rest waiting their turn: twenty at once were sixty ffmpegs.
 */
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sharedHome } from '../../src/locations.mjs';
import { writeAtomic } from './atomic.mjs';
import { tutorialCoverAddress } from './fetch-hosted.mjs';
import { serviceFetch } from './service-fetch.mjs';

/** @typedef {{ color: string, lqip: string, shape?: number }} PictureLook */

/** A JPEG's width over its height, from its frame header (SOF); null when it has none. @param {Uint8Array} jpeg */
export function jpegShape(jpeg) {
  let at = 2;
  while (at + 9 < jpeg.length) {
    if (jpeg[at] !== 0xff) { at += 1; continue; }
    const marker = jpeg[at + 1] ?? 0;
    const length = ((jpeg[at + 2] ?? 0) << 8) | (jpeg[at + 3] ?? 0);
    /* SOF0 to SOF15, other than DHT (C4), JPG (C8) and DAC (CC): height then width */
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = ((jpeg[at + 5] ?? 0) << 8) | (jpeg[at + 6] ?? 0);
      const width = ((jpeg[at + 7] ?? 0) << 8) | (jpeg[at + 8] ?? 0);
      return width && height ? Math.round((width / height) * 1000) / 1000 : null;
    }
    at += 2 + length;
  }
  return null;
}
/** @typedef {string | (() => Promise<string | null | undefined>)} PictureAddress */

/* wide enough for the largest place a picture is shown (a featured film, on a screen of twice the pixels) */
const WIDTH = 1280;
const FRESH_MS = 6 * 3600_000;
const MAX_BYTES = 25 * 1024 * 1024;
const sha256 = (/** @type {Uint8Array} */ bytes) => createHash('sha256').update(bytes).digest('hex');
/* fetched ahead at once: over the one connection to the Community's media, drawn DRAWING at a time */
const AHEAD = 6;
/* how many pictures are drawn at once (three ffmpegs each) */
const DRAWING = 3;

/* ffmpeg's answer as bytes, or null when it gave none; stopped (killed) when `signal` is, answering once it has ended */
function ffmpeg(/** @type {string[]} */ args, /** @type {AbortSignal} */ signal) {
  if (signal.aborted) return Promise.resolve(null);
  return /** @type {Promise<Buffer | null>} */ (new Promise((resolve) => {
    /* A partial JPEG can produce a full frame padded with green and an exit code of zero. */
    execFile('ffmpeg', ['-v', 'error', '-err_detect', 'explode', ...args], { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, windowsHide: true, timeout: 30_000, signal },
      (error, stdout, stderr) => resolve(error || stderr.length || !(stdout instanceof Buffer) || !stdout.length ? null : stdout));
  }));
}

/* what `going` answers, or undefined as soon as `signal` is aborted (what it waits on then ends by itself, unheard) */
function unless(/** @type {Promise<any>} */ going, /** @type {AbortSignal} */ signal) {
  if (signal.aborted) { going.catch(() => {}); return Promise.resolve(undefined); }
  return new Promise((resolve, reject) => {
    const stop = () => resolve(undefined);
    signal.addEventListener('abort', stop, { once: true });
    going.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/**
 * Studio's Community pictures, kept in `folder` (its shared home's cache/community-pictures), each fetched at most once
 * however often it is asked for, until `close()`. @param {string} [folder]
 */
export function communityPictures(folder = join(sharedHome(), 'cache', 'community-pictures')) {
  const fileOf = (/** @type {string} */ key) => join(folder, createHash('sha256').update(key).digest('hex').slice(0, 40));
  /* stopped with Studio: what is fetched is aborted, ffmpeg killed, and nothing new is begun */
  const stopping = new AbortController();
  const { signal } = stopping;
  /* each picture coming and each ffmpeg listens to it: a list's two dozen at once is no leak (Node 22 warns past 10) */
  setMaxListeners(0, signal);

  /** @type {Map<string, { cardSha256: string, look: PictureLook | null }>} */
  const records = new Map();
  /** @type {Map<string, Promise<Buffer | null>>} what is being fetched, so one is fetched once however often it is asked for */
  const fetching = new Map();
  /** @type {Array<{ key: string, address: PictureAddress }>} */
  const queue = [];
  let running = 0;
  /** @type {Map<string, string>} a film's poster's own address on the Community's media, by its key, as a list said it */
  const directs = new Map();
  /* the drawings going, and those waiting their turn */
  let drawing = 0;
  /** @type {Array<() => void>} */
  const drawWaiting = [];
  const drawTurn = () => (drawing < DRAWING ? (drawing += 1, Promise.resolve()) : new Promise((/** @type {(v?: void) => void} */ go) => drawWaiting.push(() => { drawing += 1; go(); })));
  const drawDone = () => { drawing -= 1; drawWaiting.shift()?.(); };

  /* a picture as a card shows it (at most 1280 wide), and its look: its colour (itself one pixel) and itself 16 wide;
     the file ffmpeg reads it from is gone when this answers, ffmpeg having ended (killed when Studio closes) */
  async function drawn(/** @type {Buffer} */ raw) {
    await drawTurn();
    if (signal.aborted) { drawDone(); return null; }
    const from = join(folder, `.raw-${randomUUID()}`);
    try {
      await mkdir(folder, { recursive: true });
      await writeFile(from, raw);
      const card = await ffmpeg(['-i', from, '-frames:v', '1', '-vf', `scale='min(${WIDTH},iw)':-2`, '-f', 'image2pipe', '-vcodec', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', '4', '-'], signal);
      if (!card) return null;
      const small = await ffmpeg(['-i', from, '-frames:v', '1', '-vf', 'scale=16:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', '6', '-'], signal);
      const pixel = await ffmpeg(['-i', from, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], signal);
      const color = pixel && pixel.length >= 3 ? `#${[...pixel.subarray(0, 3)].map((n) => n.toString(16).padStart(2, '0')).join('')}` : null;
      /** @type {number | null} */
      const shape = jpegShape(card);
      const look = color && small && small.length < 4096 ? { color, lqip: `data:image/jpeg;base64,${small.toString('base64')}`, ...(shape ? { shape } : {}) } : null;
      return { card, look };
    } finally {
      /* on Windows a file another program has just let go of may still be held a moment (an antivirus reading it) */
      await rm(from, { force: true, recursive: true, maxRetries: 5, retryDelay: 50 }).finally(drawDone);
    }
  }

  /* Compare the original bytes, before ffmpeg changes them. A decoded response may have a compressed wire length. */
  async function bytesFrom(/** @type {string} */ at, /** @type {string | undefined} */ expected) {
    const res = await serviceFetch(at, { redirect: 'follow', signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]) });
    const length = res.headers.has('content-encoding') ? null : res.headers.get('content-length');
    if (res.status !== 200 || res.headers.has('content-range') || Number(length) > MAX_BYTES) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    const raw = Buffer.from(await res.arrayBuffer());
    if (!raw.length || raw.length > MAX_BYTES || (length !== null && raw.length !== Number(length))) return null;
    if (expected && sha256(raw) !== expected) return null;
    /* Older indexes have no digest. Even a clean cut between JPEG scans can decode without an error. */
    if (raw[0] === 0xff && raw[1] === 0xd8 && !raw.includes(Buffer.from([0xff, 0xd9]))) return null;
    return raw;
  }

  /* Try the CDN first, then the service. Without a CDN address, retry a broken transfer once. */
  async function fetchAndDraw(/** @type {string} */ key, /** @type {PictureAddress} */ address) {
    const direct = directs.get(key);
    const expected = /@([a-f0-9]{64})$/.exec(key)?.[1];
    for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
      const at = attempt === 0 && direct ? direct : typeof address === 'string' ? address : await unless(address(), signal);
      if (!at || signal.aborted) return null;
      const raw = await unless(bytesFrom(at, expected), signal).catch(() => null);
      if (!raw || signal.aborted) continue;
      const made = await drawn(raw);
      if (made) return made;
    }
    return null;
  }

  /* fetched, drawn and kept: the JPEG, null when it cannot be had or Studio closed meanwhile */
  async function fetched(/** @type {string} */ key, /** @type {PictureAddress} */ address) {
    /* waiting for it is given up at once when Studio closes: it holds no file */
    const made = await fetchAndDraw(key, address);
    if (!made || signal.aborted) return null;
    const file = fileOf(key);
    const record = { cardSha256: sha256(made.card), look: made.look };
    await writeAtomic(`${file}.jpg`, made.card);
    await writeAtomic(`${file}.json`, JSON.stringify({ key, ...record, at: new Date().toISOString() }));
    records.set(key, record);
    return made.card;
  }

  function fetchOnce(/** @type {string} */ key, /** @type {PictureAddress} */ address) {
    if (signal.aborted) return Promise.resolve(null);
    let going = fetching.get(key);
    if (!going) {
      going = fetched(key, address).catch(() => null).finally(() => fetching.delete(key));
      fetching.set(key, going);
    }
    return going;
  }

  /* Old thumbnails can be valid JPEGs of a failed decode, including their blurred placeholders. Only reuse
     records written after the source was checked. An interrupted write of either file is a cache miss too. */
  async function recordOf(/** @type {string} */ key) {
    const known = records.get(key);
    if (known) return known;
    const said = await readFile(`${fileOf(key)}.json`, 'utf8').then((s) => JSON.parse(s)).catch(() => null);
    if (said?.key !== key || typeof said.cardSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(said.cardSha256)) return null;
    const look = typeof said.look?.color === 'string' && typeof said.look.lqip === 'string' ? said.look : null;
    const record = { cardSha256: said.cardSha256, look };
    records.set(key, record);
    return record;
  }

  /** @param {string} key @param {PictureAddress} address @param {boolean} versioned */
  async function readKept(key, address, versioned) {
    const file = `${fileOf(key)}.jpg`;
    const [record, kept] = await Promise.all([recordOf(key), readFile(file).catch(() => null)]);
    if (!record || !kept || sha256(kept) !== record.cardSha256) {
      records.delete(key);
      return null;
    }
    if (!versioned && Date.now() - ((await stat(file).catch(() => null))?.mtimeMs ?? 0) > FRESH_MS) void fetchOnce(key, address);
    return kept;
  }

  /**
   * A picture kept, or fetched and kept the first time: its JPEG; null when it cannot be had. `versioned`: its key
   * names its version, so what is kept is never stale; else one kept longer than six hours is read again in the
   * background (the kept one served meanwhile). @param {string} key @param {PictureAddress} address
   * @param {{ versioned?: boolean }} [o] @returns {Promise<Buffer | null>}
   */
  async function picture(key, address, { versioned = false } = {}) {
    return await readKept(key, address, versioned) ?? fetchOnce(key, address);
  }

  /**
   * A picture kept: its JPEG. Else, when a list gave its own address on the Community's media, that address, while it
   * is fetched and kept behind (the next time, it is here); else fetched and kept first, as picture. Null when it
   * cannot be had. @param {string} key @param {PictureAddress} address @param {{ versioned?: boolean }} [o]
   * @returns {Promise<{ jpeg: Buffer } | { at: string } | null>}
   */
  async function keptOrAt(key, address, { versioned = false } = {}) {
    const kept = await readKept(key, address, versioned);
    if (kept) return { jpeg: kept };
    const at = directs.get(key);
    if (at) { void fetchOnce(key, address); return { at }; }
    const jpeg = await fetchOnce(key, address);
    return jpeg ? { jpeg } : null;
  }

  /** A kept picture's look (its colour, itself 16 wide, its shape); null when none is kept yet. @param {string} key @returns {Promise<PictureLook | null>} */
  async function lookOf(key) {
    return (await recordOf(key))?.look ?? null;
  }

  /** Fetches ahead, two at a time, the pictures given that are not kept yet: the next time they are shown, they are here. @param {Array<{ key: string, address: PictureAddress }>} pictures */
  function warm(pictures) {
    if (signal.aborted) return;
    for (const p of pictures) if (!fetching.has(p.key) && !queue.some((q) => q.key === p.key)) queue.push(p);
    pump();
  }

  function pump() {
    while (running < AHEAD && queue.length && !signal.aborted) {
      const next = /** @type {{ key: string, address: PictureAddress }} */ (queue.shift());
      running += 1;
      void picture(next.key, next.address, { versioned: true }).finally(() => { running -= 1; pump(); });
    }
  }

  /**
   * Films as their cards show them: each with where Studio keeps its poster (`picture`, naming its version, so a browser
   * keeps it too) and, once it is kept, its look; the first of them not kept yet are fetched ahead.
   * Each film's poster's own address on the Community's media (`posterFile`, as its index says it) is kept for keptOrAt,
   * and given as `pictureAt` while it is not kept here: a card fetches it from there itself (over HTTP/2), then asks
   * Studio for it so it is kept. Through Studio (HTTP/1.1) a browser had a few at a time in flight, each until its
   * bytes came from the CDN: the first time, a screen's posters came in waves, the last 4.8 s after (2026-12-11).
   * @template {{ id: string, owner?: string | null | undefined, url?: string | undefined, shared?: boolean | undefined, posterFile?: string | null | undefined, posterSha256?: string }} F
   * @param {F[]} films @param {(owner: string, name: string) => string} posterAt where each poster is fetched from
   * @returns {Promise<Array<F & { picture?: string, pictureAt?: string, look?: PictureLook }>>}
   */
  async function withFilmPictures(films, posterAt) {
    /** @type {Array<{ key: string, address: PictureAddress }>} */
    const ahead = [];
    const out = await Promise.all(films.map(async (film, i) => {
      if (!film.shared || !film.owner || !film.id.startsWith(`${film.owner}.`)) return film;
      const owner = film.owner;
      const name = film.id.slice(owner.length + 1);
      const key = filmPictureKey(film);
      const v = key.slice(key.lastIndexOf('@') + 1);
      if (typeof film.posterFile === 'string') directs.set(key, film.posterFile);
      const look = await lookOf(key);
      if (!look && i < AHEAD_OF_LIST) ahead.push({ key, address: posterAt(owner, name) });
      const at = typeof film.posterFile === 'string' && !existsSync(`${fileOf(key)}.jpg`) ? film.posterFile : null;
      return { ...film, picture: `/api/community/films/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/poster?v=${v}`, ...(at ? { pictureAt: at } : {}), ...(look ? { look } : {}) };
    }));
    warm(ahead);
    return out;
  }

  /**
   * Articles as their cards show them: each with its cover's look once it is kept (its cover is asked for by its
   * version, `cover?v=`); the first of them not kept yet are fetched ahead (reading each, which says where its cover is).
   * @template {{ owner: string, name: string, version?: number | undefined, coverSha256?: string }} T
   * @param {T[]} tutorials @param {(owner: string, name: string) => Promise<string | null | undefined>} coverAt
   * @returns {Promise<Array<T & { look?: PictureLook }>>}
   */
  async function withTutorialPictures(tutorials, coverAt) {
    /** @type {Array<{ key: string, address: PictureAddress }>} */
    const ahead = [];
    const out = await Promise.all(tutorials.map(async (t, i) => {
      /* a post of words only: no cover to fetch */
      if ('cover' in t && t.cover === false) return t;
      const key = tutorialPictureKey(t.owner, t.name, t.coverSha256 ?? t.version);
      const look = await lookOf(key);
      if (!look && i < AHEAD_OF_LIST) ahead.push({ key, address: () => coverAt(t.owner, t.name) });
      return look ? { ...t, look } : t;
    }));
    warm(ahead);
    return out;
  }

  /**
   * Stops: what waits to be fetched is dropped, what is being fetched aborted, ffmpeg killed; answers once all of it has
   * ended and its files are gone. Nothing is fetched after.
   */
  async function close() {
    queue.length = 0;
    stopping.abort();
    /* those waiting to draw go on, to find it stopped */
    for (const go of drawWaiting.splice(0)) go();
    await Promise.all([...fetching.values()]);
  }

  return { picture, keptOrAt, lookOf, warm, withFilmPictures, withTutorialPictures, close };
}

/**
 * Where an article's cover is fetched from: OpenFilm's service's address for it alone (sending on to where anyone
 * fetches it); from a service that has none yet, where reading the article (`read`) says it is.
 * @param {string} owner @param {string} name @param {(owner: string, name: string) => Promise<{ cover?: string } | null | undefined>} read
 */
export async function tutorialCover(owner, name, read) {
  const direct = tutorialCoverAddress(owner, name);
  const asked = await serviceFetch(direct, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (asked && asked.status >= 300 && asked.status < 400 && asked.headers.get('location')) return direct;
  /* a post of words only has none ('') */
  return (await read(owner, name))?.cover || null;
}

/**
 * The original digest doubles as the version. It reaches a cold Studio even when a saved card asks before
 * the index arrives. Both forms give the browser a new URL to bypass older immutable responses.
 * @param {{ id: string, url?: string, posterFile?: string | null, posterSha256?: string }} film
 */
export function filmPictureKey(film) {
  const digest = film.posterSha256 ?? /\/picture-([a-f0-9]{64})\.jpg$/.exec(film.posterFile ?? '')?.[1];
  const version = digest && /^[a-f0-9]{64}$/.test(digest) ? digest : versionOf(`checked ${film.url} ${film.posterFile ?? ''}`);
  return `film:${film.id}@${version}`;
}

/** An article's cover: kept by its owner, name and version. @param {string} owner @param {string} name @param {number | string | null | undefined} version */
export function tutorialPictureKey(owner, name, version) {
  return `tutorial:${owner}/${name}@${version ?? ''}`;
}

/* a version as an address can carry: what names the film's version (its manifest's address), shortened */
const versionOf = (/** @type {unknown} */ said) => createHash('sha256').update(String(said ?? '')).digest('hex').slice(0, 16);
/* how many of a list's pictures are fetched ahead once it is read: the first screens of it */
const AHEAD_OF_LIST = 24;
