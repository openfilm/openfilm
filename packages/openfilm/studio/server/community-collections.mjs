/**
 * A maker's collections of their own films, in the order they play, as a YouTube channel's playlists (River,
 * 2026-12-06): everyone's as the Community's index carries them (`collections`: each with a film listed, those films
 * alone; read with the rest of the index, examples.mjs), and the person's own, every one, made, changed and deleted
 * on OpenFilm's service (`/v1/community/collections`), the index read again after each so the change shows at once.
 */
import { HttpError } from './http.mjs';
import { accountKey, ask, signInFirst } from './community-share.mjs';
import { forgetIndex } from './examples.mjs';

/**
 * A collection: its id, its maker, its words, its films by entry (`example:<owner>/<name>`, in the order they play),
 * when it was made and last changed (ISO).
 * @typedef {{ id: string, owner: string, title: string, description: string, films: string[], at: string, updated: string }} Collection
 */

const ID = /^[a-z0-9]{10}$/;
const OWNER = /^[a-z0-9][a-z0-9_-]{0,38}$/;
const FILM = /^example:[a-z0-9][\w.-]{0,99}\/[a-z0-9][\w.-]{0,99}$/i;
const LIMITS = { title: 80, description: 300, films: 200 };

/** One collection as the service or the index says it; null when it is not one. @param {any} c @returns {Collection | null} */
function collectionOf(c) {
  if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !ID.test(c.id) || typeof c.owner !== 'string' || !OWNER.test(c.owner)
    || typeof c.title !== 'string' || !c.title.trim() || !Array.isArray(c.films)) return null;
  const date = (/** @type {unknown} */ v) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? new Date(v).toISOString() : '');
  return {
    id: c.id, owner: c.owner, title: c.title.trim().slice(0, LIMITS.title),
    description: typeof c.description === 'string' ? c.description.slice(0, LIMITS.description) : '',
    films: c.films.filter((/** @type {unknown} */ f) => typeof f === 'string' && FILM.test(f)).slice(0, LIMITS.films),
    at: date(c.at), updated: date(c.updated) || date(c.at),
  };
}

/** The collections an index carries, those well formed with a film. @param {any} raw @returns {Collection[]} */
export function readCollections(raw) {
  const list = Array.isArray(raw?.collections) ? raw.collections : [];
  return list.map(collectionOf).filter((/** @type {Collection | null} */ c) => c !== null && c.films.length > 0);
}

/** What a write asks for, only what the service reads. @param {unknown} body */
function asked(body) {
  const b = /** @type {Record<string, unknown>} */ (body && typeof body === 'object' ? body : {});
  return {
    ...(typeof b.title === 'string' ? { title: b.title } : {}),
    ...(typeof b.description === 'string' ? { description: b.description } : {}),
    ...(Array.isArray(b.films) ? { films: b.films.filter((f) => typeof f === 'string') } : {}),
  };
}

const idOf = (/** @type {unknown} */ id) => {
  if (typeof id !== 'string' || !ID.test(id)) throw new HttpError(404, 'You have no such collection.');
  return id;
};

/**
 * The person's own collections, the newest first, each film they hold (listed or not yet). Not signed in: none.
 * @param {{ fetch?: typeof fetch }} [o] @returns {Promise<{ signedIn: boolean, collections: Collection[] }>}
 */
export async function myCollections({ fetch: get } = {}) {
  const key = await accountKey();
  if (!key) return { signedIn: false, collections: [] };
  const { collections } = await ask('GET', '/v1/community/collections/mine', { key, fetch: get, timeoutMs: 10_000 });
  return { signedIn: true, collections: (Array.isArray(collections) ? collections : []).map(collectionOf).filter((c) => c !== null) };
}

/**
 * A new collection of the person's own films (`id` null), or one of theirs changed: its title, description and films.
 * @param {string | null} id @param {unknown} body @param {{ fetch?: typeof fetch }} [o] @returns {Promise<{ collection: Collection }>}
 */
export async function saveCollection(id, body, { fetch: get } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  const { collection } = id === null
    ? await ask('POST', '/v1/community/collections', { key, fetch: get, body: asked(body), timeoutMs: 15_000 })
    : await ask('PUT', `/v1/community/collections/${idOf(id)}`, { key, fetch: get, body: asked(body), timeoutMs: 15_000 });
  forgetIndex();
  const shown = collectionOf(collection);
  if (!shown) throw new HttpError(502, 'OpenFilm\'s service answered with no collection.');
  return { collection: shown };
}

/** One of the person's collections, gone (its films stay). @param {string} id @param {{ fetch?: typeof fetch }} [o] */
export async function removeCollection(id, { fetch: get } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  await ask('DELETE', `/v1/community/collections/${idOf(id)}`, { key, fetch: get, timeoutMs: 15_000 });
  forgetIndex();
  return { ok: true };
}
