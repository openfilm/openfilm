// @ts-check
/**
 * The Community's activities: the news of its index that say what one takes part in (an entry's `activity`: what is
 * given, how it goes in Markdown, how one takes part, the tag its films carry, its prizes, the moment it closes, and who won).
 * Those running now, those being judged and those that ended are listed, the newest first; one still to come is not told of. A picture's bytes are read here, and only from
 * the Community's own files: a page is never given a remote address.
 *
 * `activities.json` in OpenFilm's folder on this computer stands before those of the index, written the same way with
 * its pictures beside it: how one looks is seen there before it is published.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { studioHomeDir } from '../../src/locations.mjs';
import { download } from './community-events.mjs';
import { listIndexNews } from './examples.mjs';
import { imageSize } from './providers/common.mjs';
import { serviceFetch } from './service-fetch.mjs';

/** How one takes part: with a film of its tag, with the address of a post made elsewhere, by one press with the account, or at an address; `label`: what the button says.
 * @typedef {{ by: 'film' | 'post' | 'signup' | 'link', label: Record<string, string>, link: string | null }} Join */
/** @typedef {{ id: string, title: Record<string, string>, text: Record<string, string>, reward: Record<string, string>, body: Record<string, string>,
 *   join: Join | null, tag: string | null, prizes: { credits: number, places: number }[], winners: { prize: number, film: string | null, link: string | null, name: string }[],
 *   from: string, until: string | null, closes: string | null, judging: number, state: 'on' | 'judging' | 'over', running: boolean, picture: string | null }} Activity
 * `closes`: the moment it does; `judging`: in how many days after it the winners are named; `running`: it is on */

const ID = /^[a-z0-9][a-z0-9-]{0,79}$/, DAY = /^\d{4}-\d{2}-\d{2}$/, WINNER = /^example:[a-z0-9][\w.-]{0,99}\/[a-z0-9][\w.-]{0,99}$/;
/* the site's own pictures, and the Community's files: those at openfilm.dev, which sends each on, or at the host they are
   kept at, as an index may name them from now on (0.6.0 took the first alone, so an index names that one while it is used) */
const PICTURES = /^https:\/\/(?:openfilm\.dev\/assets\/media\/[a-z0-9_./-]{1,160}\.(?:jpe?g|png|webp)|(?:assets\.)?openfilm\.dev\/library\/community\/v1\/blobs\/[a-f0-9]{64})$/;
const PICTURE_MOST = 6 * 1024 * 1024, KEPT = 24, MOST = 60;

/** A record of one text in several languages; none of it well formed is an empty one. @param {unknown} raw @param {number} most @param {boolean} [lines] */
export function said(raw, most, lines = false) {
  /** @type {Record<string, string>} */
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [language, text] of Object.entries(raw)) {
      if (!/^[a-z]{2}(?:-[A-Z]{2})?$/.test(language) || typeof text !== 'string' || !text.trim()) continue;
      out[language] = (lines ? text.trim() : text.trim().replace(/\s+/g, ' ')).slice(0, most);
    }
  }
  return out;
}

/** An address one is sent to: the web's, or a place of the Community's. */
const PLACE = /^(?:https:\/\/[^\s"'<>\\]{3,500}|openfilm:\/\/community\/[a-z0-9][\w:./-]{0,200})$/;
/** @param {any} raw @param {string | null} tag @returns {Join | null} null: it is only read about */
function joinOf(raw, tag) {
  /* one written before there was a choice: a tag asks for a film */
  if (raw === undefined) return tag ? { by: 'film', label: {}, link: null } : null;
  const label = said(raw?.label, 24), link = typeof raw?.link === 'string' && PLACE.test(raw.link) ? raw.link : null;
  if (raw?.by === 'film') return tag ? { by: 'film', label, link: null } : null;
  if (raw?.by === 'signup' || raw?.by === 'post') return { by: raw.by, label, link: null };
  return raw?.by === 'link' && link ? { by: 'link', label, link } : null;
}

/** What is won in it: credits, and how many win them, the first prize first. @param {any} raw */
const prizesOf = (raw) => (Array.isArray(raw) && raw.length <= 8 && raw.every((p) => Number.isInteger(p?.credits) && p.credits > 0 && Number.isInteger(p.places) && p.places > 0)
  ? raw.map(({ credits, places }) => ({ credits, places })) : []);
/** Who won it, by prize; one with neither a film, a post nor a name is nobody. @param {any} raw @param {number} prizes */
const winnersOf = (raw, prizes) => (Array.isArray(raw) ? raw : []).slice(0, 100).flatMap((w) => {
  const film = WINNER.test(String(w?.film)) ? w.film : null, link = /^https:\/\//.test(String(w?.link)) && PLACE.test(w.link) ? w.link : null, name = typeof w?.name === 'string' ? w.name.trim().slice(0, 80) : '';
  return Number.isInteger(w?.prize) && w.prize >= 0 && w.prize < prizes && (film || link || name) ? [{ prize: w.prize, film, link, name }] : [];
}).sort((a, b) => a.prize - b.prize);

/**
 * @param {unknown} raw the index's news @param {string} [today] YYYY-MM-DD by this computer's clock
 * @param {number} [now] one that says the moment it closes begins and closes at the same moment everywhere @returns {Activity[]}
 */
export function readActivities(raw, today = new Date().toLocaleDateString('sv'), now = Date.now()) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set(), out = /** @type {Activity[]} */ ([]);
  for (const entry of raw) {
    const what = entry?.activity, title = said(entry?.title, 60);
    if (!what || typeof what !== 'object' || typeof entry.id !== 'string' || !ID.test(entry.id) || seen.has(entry.id) || !title.en || !DAY.test(String(entry.from))) continue;
    const closes = typeof what.closes === 'string' && !Number.isNaN(Date.parse(what.closes)) ? new Date(what.closes).toISOString() : null;
    if (closes ? Date.parse(entry.from) > now : entry.from > today) continue;
    seen.add(entry.id);
    const until = DAY.test(String(entry.until)) ? String(entry.until) : null;
    const tag = typeof what.tag === 'string' && /^[^\s,，、#]{1,24}$/.test(what.tag) ? what.tag : null;
    const prizes = prizesOf(what.prizes), winners = winnersOf(what.winners, prizes.length), open = closes ? now < Date.parse(closes) : !until || until >= today;
    const state = open && !winners.length ? 'on' : prizes.length && !winners.length ? 'judging' : 'over';
    out.push({
      id: entry.id, title, text: said(entry.text, 140), reward: said(what.reward, 80), body: said(what.body, 8000, true),
      join: joinOf(what.join, tag), tag, prizes, winners,
      from: entry.from, until, closes, judging: Number.isInteger(what.judging) && what.judging > 0 && what.judging <= 30 ? what.judging : 0, state, running: state === 'on', picture: typeof entry.image === 'string' ? entry.image : null,
    });
    if (out.length >= MOST) break;
  }
  const first = { on: 0, judging: 1, over: 2 };
  return out.sort((a, b) => first[a.state] - first[b.state] || b.from.localeCompare(a.from));
}

/** @param {string} home @returns {unknown[]} */
function trying(home) {
  try { const all = JSON.parse(readFileSync(join(home, 'activities.json'), 'utf8')); return Array.isArray(all) ? all : []; } catch { return []; }
}

/** What a picture's bytes are; null: none a page is given. @param {Buffer} bytes */
export function pictureKind(bytes) {
  if (bytes.length < 32) return null;
  if (bytes.toString('hex', 0, 8) === '89504e470d0a1a0a') return 'image/png';
  if (bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  return bytes.readUIntBE(0, 3) === 0xffd8ff ? 'image/jpeg' : null;
}

/**
 * Reads the pictures the console put up, a few of them kept. Its answer: the bytes of the one at `address`, null when
 * there is none, or none that is right; `folder`: the one it is in, by its name, for one written on this computer.
 * openfilm.dev sends a file of the Community on to the host it is kept at: it is followed there, and taken only when its
 * bytes have the sum its address names.
 * @param {typeof fetch} get @returns {(address: string | null | undefined, folder?: string | null) => Promise<Buffer | null>}
 */
export function consolePictures(get = serviceFetch) {
  /** @type {Map<string, Buffer>} */
  const pictures = new Map();
  return async (address, folder = null) => {
    if (!address) return null;
    if (folder) return /^[\w-]+\.(?:jpe?g|png|webp)$/.test(address) ? checked(readFileSync(join(folder, address))) : null;
    if (!PICTURES.test(address) || address.includes('..')) return null;
    const had = pictures.get(address);
    if (had) return had;
    const sum = /\/blobs\/([a-f0-9]{64})$/.exec(address)?.[1];
    const bytes = checked(await download(get, address, PICTURE_MOST, Boolean(sum)));
    if (!bytes || (sum && createHash('sha256').update(bytes).digest('hex') !== sum)) return null;
    if (pictures.size >= KEPT) pictures.delete(/** @type {string} */ (pictures.keys().next().value));
    pictures.set(address, bytes);
    return bytes;
  };
}

/** @param {{ get?: typeof fetch, home?: string, news?: () => Promise<unknown>, today?: () => string, now?: () => number }} [options] */
export function communityActivities({ get = serviceFetch, home, news = listIndexNews, today, now } = {}) {
  const pictures = consolePictures(get);
  const at = () => home ?? studioHomeDir();
  const all = async () => {
    const own = trying(at()), index = await news().catch(() => null);
    return { own: new Set(own.map((one) => /** @type {any} */ (one)?.id)), all: readActivities([...own, ...(Array.isArray(index) ? index : [])], today?.(), now?.()) };
  };
  return {
    /** @returns {Promise<(Omit<Activity, 'picture'> & { picture: boolean })[]>} */
    list: async () => (await all()).all.map((one) => ({ ...one, picture: Boolean(one.picture) })),
    /** Its picture's bytes; null: it has none, or none that is right. @param {string} id */
    async picture(id) {
      const { own, all: every } = await all();
      return pictures(every.find((one) => one.id === id)?.picture, own.has(id) ? at() : null);
    },
  };
}
/** @param {Buffer | null} bytes */
function checked(bytes) {
  if (!bytes || !pictureKind(bytes)) return null;
  const size = imageSize(bytes);
  return size && size.w > 0 && size.h > 0 && size.w * size.h <= 40_000_000 ? bytes : null;
}
