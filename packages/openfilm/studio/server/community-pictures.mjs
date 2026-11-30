// @ts-check
/**
 * The Community's pictures (a film's poster, an article's cover) as Studio keeps them on this computer.
 *
 * OpenFilm's service answers each with a short-lived address, a new one every time (an article's cover only after the
 * whole article is read), so a browser never kept them: every card waited seconds for its picture, dark until then, on
 * every visit (measured 2026-11-29: 3.7 s a cover the first time, 1.0 s again; 2.1 s and 0.85 s a poster). Here each is
 * fetched once, drawn at most 1280 wide as a JPEG, and kept by what it is and its version, then served from here at
 * once, offline too; one asked for without a version is read again in the background at most every six hours. With
 * each is kept its look, for a card to show at once while the picture comes, as Pinterest's and Medium's cards do: its
 * colour, and itself 16 wide (a few hundred bytes, shown blurred). What a list shows is fetched ahead, two at a time,
 * once the list is read, so the next time it is shown its pictures are here.
 *
 *   picture(key, address, o)   its JPEG, kept (fetched and drawn the first time); null when it cannot be had
 *   lookOf(key)                its colour and small self, when it is kept; else null
 *   warm(pictures)             fetches ahead those not kept yet, in the background
 *   withFilmPictures(films)    films as their cards show them: where their posters are kept here, their looks
 *   withTutorialPictures(list) articles as their cards show them: their covers' looks
 *
 * `address`: where it is fetched from, or what finds that out (an article's cover: reading the article).
 */
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { sharedHome } from '../../src/locations.mjs';
import { tutorialCoverAddress } from './fetch-hosted.mjs';

/** @typedef {{ color: string, lqip: string }} PictureLook */
/** @typedef {string | (() => Promise<string | null | undefined>)} PictureAddress */

/* wide enough for the largest place a picture is shown (a featured film, on a screen of twice the pixels) */
const WIDTH = 1280;
const FRESH_MS = 6 * 3600_000;
const MAX_BYTES = 25 * 1024 * 1024;
const AHEAD = 2;
const dir = () => join(sharedHome(), 'cache', 'community-pictures');
const fileOf = (/** @type {string} */ key) => join(dir(), createHash('sha256').update(key).digest('hex').slice(0, 40));

/** @type {Map<string, PictureLook | null>} each kept one's look, once read (null: it has none) */
const looks = new Map();
/** @type {Map<string, Promise<Buffer | null>>} what is being fetched, so one is fetched once however often it is asked for */
const fetching = new Map();

/* ffmpeg's answer as bytes, or null when it gave none */
function ffmpeg(/** @type {string[]} */ args) {
  return /** @type {Promise<Buffer | null>} */ (new Promise((resolve) => {
    execFile('ffmpeg', ['-v', 'error', ...args], { encoding: 'buffer', maxBuffer: 32 * 1024 * 1024, windowsHide: true, timeout: 30_000 },
      (error, stdout) => resolve(error || !(stdout instanceof Buffer) || !stdout.length ? null : stdout));
  }));
}

/* a picture as a card shows it (at most 1280 wide), and its look: its colour (itself one pixel) and itself 16 wide */
async function drawn(/** @type {Buffer} */ raw) {
  await mkdir(dir(), { recursive: true });
  const from = join(dir(), `.raw-${randomUUID()}`);
  await writeFile(from, raw);
  try {
    const card = await ffmpeg(['-i', from, '-frames:v', '1', '-vf', `scale='min(${WIDTH},iw)':-2`, '-f', 'image2pipe', '-vcodec', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', '4', '-']);
    if (!card) return null;
    const small = await ffmpeg(['-i', from, '-frames:v', '1', '-vf', 'scale=16:-2', '-f', 'image2pipe', '-vcodec', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', '6', '-']);
    const pixel = await ffmpeg(['-i', from, '-frames:v', '1', '-vf', 'scale=1:1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    const color = pixel && pixel.length >= 3 ? `#${[...pixel.subarray(0, 3)].map((n) => n.toString(16).padStart(2, '0')).join('')}` : null;
    /** @type {PictureLook | null} */
    const look = color && small && small.length < 4096 ? { color, lqip: `data:image/jpeg;base64,${small.toString('base64')}` } : null;
    return { card, look };
  } finally {
    await rm(from, { force: true });
  }
}

/* fetched (following where it is sent), drawn and kept: the JPEG, null when it cannot be had */
async function fetched(/** @type {string} */ key, /** @type {PictureAddress} */ address) {
  const at = typeof address === 'string' ? address : await address();
  if (!at) return null;
  const res = await fetch(at, { redirect: 'follow', signal: AbortSignal.timeout(30_000) });
  if (!res.ok) return null;
  const raw = Buffer.from(await res.arrayBuffer());
  if (!raw.length || raw.length > MAX_BYTES) return null;
  const made = await drawn(raw);
  if (!made) return null;
  const file = fileOf(key);
  const part = `${file}.${randomUUID()}.part`;
  await writeFile(part, made.card);
  await rename(part, `${file}.jpg`);
  await writeFile(`${file}.json`, JSON.stringify({ key, look: made.look, at: new Date().toISOString() }));
  looks.set(key, made.look);
  return made.card;
}

function fetchOnce(/** @type {string} */ key, /** @type {PictureAddress} */ address) {
  let going = fetching.get(key);
  if (!going) {
    going = fetched(key, address).catch(() => null).finally(() => fetching.delete(key));
    fetching.set(key, going);
  }
  return going;
}

/**
 * A picture kept, or fetched and kept the first time: its JPEG; null when it cannot be had. `versioned`: its key
 * names its version, so what is kept is never stale; else one kept longer than six hours is read again in the
 * background (the kept one served meanwhile). @param {string} key @param {PictureAddress} address
 * @param {{ versioned?: boolean }} [o] @returns {Promise<Buffer | null>}
 */
export async function picture(key, address, { versioned = false } = {}) {
  const file = `${fileOf(key)}.jpg`;
  const kept = await readFile(file).catch(() => null);
  if (!kept) return fetchOnce(key, address);
  if (!versioned && Date.now() - ((await stat(file).catch(() => null))?.mtimeMs ?? 0) > FRESH_MS) void fetchOnce(key, address);
  return kept;
}

/** A kept picture's look (its colour and itself 16 wide); null when none is kept yet. @param {string} key @returns {Promise<PictureLook | null>} */
export async function lookOf(key) {
  if (looks.has(key)) return looks.get(key) ?? null;
  const said = await readFile(`${fileOf(key)}.json`, 'utf8').then((s) => JSON.parse(s), () => null);
  if (!said) return null;
  const look = typeof said.look?.color === 'string' && typeof said.look?.lqip === 'string' ? { color: said.look.color, lqip: said.look.lqip } : null;
  looks.set(key, look);
  return look;
}

/** @type {Array<{ key: string, address: PictureAddress }>} */
const queue = [];
let running = 0;

/** Fetches ahead, two at a time, the pictures given that are not kept yet: the next time they are shown, they are here. @param {Array<{ key: string, address: PictureAddress }>} pictures */
export function warm(pictures) {
  for (const p of pictures) if (!fetching.has(p.key) && !queue.some((q) => q.key === p.key) && !existsSync(`${fileOf(p.key)}.jpg`)) queue.push(p);
  pump();
}

function pump() {
  while (running < AHEAD && queue.length) {
    const next = /** @type {{ key: string, address: PictureAddress }} */ (queue.shift());
    running += 1;
    void fetchOnce(next.key, next.address).finally(() => { running -= 1; pump(); });
  }
}

/**
 * Where an article's cover is fetched from: OpenFilm's service's address for it alone (sending on to where anyone
 * fetches it); from a service that has none yet, where reading the article (`read`) says it is.
 * @param {string} owner @param {string} name @param {(owner: string, name: string) => Promise<{ cover?: string } | null | undefined>} read
 */
export async function tutorialCover(owner, name, read) {
  const direct = tutorialCoverAddress(owner, name);
  const asked = await fetch(direct, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (asked && asked.status >= 300 && asked.status < 400 && asked.headers.get('location')) return direct;
  /* a post of words only has none ('') */
  return (await read(owner, name))?.cover || null;
}

/** A film's poster: kept by its owner, name and version (its manifest's address). @param {{ owner?: string | null, id: string, url?: string }} film */
export function filmPictureKey(film) {
  return `film:${film.id}@${versionOf(film.url)}`;
}

/** An article's cover: kept by its owner, name and version. @param {string} owner @param {string} name @param {number | string | null | undefined} version */
export function tutorialPictureKey(owner, name, version) {
  return `tutorial:${owner}/${name}@${version ?? ''}`;
}

/* a version as an address can carry: what names the film's version (its manifest's address), shortened */
const versionOf = (/** @type {unknown} */ said) => createHash('sha256').update(String(said ?? '')).digest('hex').slice(0, 16);
/* how many of a list's pictures are fetched ahead once it is read: the first screens of it */
const AHEAD_OF_LIST = 24;

/**
 * Films as their cards show them: each with where Studio keeps its poster (`picture`, naming its version, so a browser
 * keeps it too) and, once it is kept, its look; the first of them not kept yet are fetched ahead.
 * @template {{ id: string, owner?: string | null | undefined, url?: string | undefined, shared?: boolean | undefined }} F
 * @param {F[]} films @param {(owner: string, name: string) => string} posterAt where each poster is fetched from
 * @returns {Promise<Array<F & { picture?: string, look?: PictureLook }>>}
 */
export async function withFilmPictures(films, posterAt) {
  /** @type {Array<{ key: string, address: PictureAddress }>} */
  const ahead = [];
  const out = await Promise.all(films.map(async (film, i) => {
    if (!film.shared || !film.owner || !film.id.startsWith(`${film.owner}.`)) return film;
    const owner = film.owner;
    const name = film.id.slice(owner.length + 1);
    const v = versionOf(film.url);
    const key = filmPictureKey(film);
    const look = await lookOf(key);
    if (!look && i < AHEAD_OF_LIST) ahead.push({ key, address: posterAt(owner, name) });
    return { ...film, picture: `/api/community/films/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/poster?v=${v}`, ...(look ? { look } : {}) };
  }));
  warm(ahead);
  return out;
}

/**
 * Articles as their cards show them: each with its cover's look once it is kept (its cover is asked for by its
 * version, `cover?v=`); the first of them not kept yet are fetched ahead (reading each, which says where its cover is).
 * @template {{ owner: string, name: string, version?: number | undefined }} T
 * @param {T[]} tutorials @param {(owner: string, name: string) => Promise<string | null | undefined>} coverAt
 * @returns {Promise<Array<T & { look?: PictureLook }>>}
 */
export async function withTutorialPictures(tutorials, coverAt) {
  /** @type {Array<{ key: string, address: PictureAddress }>} */
  const ahead = [];
  const out = await Promise.all(tutorials.map(async (t, i) => {
    /* a post of words only: no cover to fetch */
    if ('cover' in t && t.cover === false) return t;
    const key = tutorialPictureKey(t.owner, t.name, t.version);
    const look = await lookOf(key);
    if (!look && i < AHEAD_OF_LIST) ahead.push({ key, address: () => coverAt(t.owner, t.name) });
    return look ? { ...t, look } : t;
  }));
  warm(ahead);
  return out;
}
