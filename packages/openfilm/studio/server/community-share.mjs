// @ts-check
/**
 * Sharing the person's own media with the Community, from Studio, with their OpenFilm account and no git.
 *
 * The person picks a name for themselves in the Community once (their profile). Then a file of their library, or
 * several as a pack, is shared in one go: this checks each file against what the Community takes, draws a video's
 * poster, and hands the lot to OpenFilm's service, which keeps the files private until the Community's reviewers have
 * looked at them, under the person's name; `submissions` says how that went.
 *
 *   communityProfile / saveCommunityProfile   the person's name and page in the Community (their account's)
 *   publicProfile(name)                       anyone's page, for the author's page in the Community window
 *   shareable(library, path)                  a library file as it would be shared, or why it cannot be;
 *                                             shareables(library, paths) for several, a folder standing for its files
 *   startShare(library, request)              shares in the background; shareJob(id) says how far it is
 *   mySubmissions()                           what the person shared, and how each review went
 *   withdrawSubmission(id)                    takes back one of them
 *
 * And a film, a whole project others open as their own: the person picks what of it goes. Its edit always (film.html
 * and every file it plays, with how its subtitles look and the timeline's settings); its canvas when they say so (the
 * boards, with the notes and prompts on them, and the files they show); the rest of its media when they say so. Never
 * its history, its conversations, its logs or its cache.
 *
 *   filmShareable(project)                    what each part holds, and what stands in the way
 *   startFilmShare(project, request, how)     shares it in the background, as startShare does
 *
 * Only the files named are sent, and only once the person said they are theirs to share. The account's key goes to
 * OpenFilm's service alone; the upload addresses it answers with take one file each and are not kept.
 */
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { clipKind } from '../../src/media-kind.mjs';
import { filmClosure, folderView } from './closure.mjs';
import { probe } from './derived.mjs';
import { projectFiles } from './exports.mjs';
import { readable } from './files.mjs';
import { HttpError } from './http.mjs';
import { providerKey, readSettings } from './keys.mjs';
import { idleSignal } from './media-transfer.mjs';
import { serviceUrl } from './providers/common.mjs';
import { listProviders } from './providers/index.mjs';
import { LIBRARY, libraryRel } from './saved.mjs';
import { sharedHome } from '../../src/locations.mjs';

const MIB = 1024 * 1024;
/** This OpenFilm's version, said to the Community with each call (`x-openfilm-client`). */
const CLIENT = /** @type {string} */ (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version);

/** A maker's name as the Community has it, in any case the same (`@Mika` is mika); one from before it (a GitHub
 * author's) may have dashes. */
const MAKER = /^(?=[a-z0-9_-]*[a-z])[a-z0-9](?:[a-z0-9_-]{0,37}[a-z0-9])?$/;
/** @param {unknown} asked */
const makerName = (asked) => String(asked ?? '').trim().replace(/^@/, '').toLowerCase();
/** What the Community takes as media (its assets/CONTRIBUTING.md): the kinds, their files, sizes and lengths. */
export const SHARE_MEDIA = /** @type {const} */ ({
  video: { exts: ['mp4', 'mov', 'webm'], maxBytes: 50 * MIB, maxMs: 60_000, codecs: ['h264', 'hevc', 'vp9', 'av1'], maxWidth: 3840, maxHeight: 2160 },
  image: { exts: ['jpg', 'jpeg', 'png', 'webp'], maxBytes: 10 * MIB, maxMs: 0, maxWidth: 8192, maxHeight: 8192 },
  audio: { exts: ['m4a', 'mp3', 'wav'], maxBytes: 20 * MIB, maxMs: 600_000 },
});
/** A poster or a cover: a JPEG of at most this, and no larger than this picture. */
const PICTURE_MAX_BYTES = MIB;
const PICTURE_WIDTHS = [1280, 960, 640];
/** The items one share may hold (the service's own limit). */
export const SHARE_MAX_ITEMS = 40;
const LANGUAGES = ['en', 'zh-CN', 'ja', 'ko', 'es'];
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const api = () => serviceUrl('API', 'https://openfilm.dev');

/** @typedef {{ fetch?: typeof fetch }} Options */
/**
 * @typedef {{ name: string, displayName: string, bio: string, avatar: string | null, since: string, pronouns?: string,
 *   headline?: string, location?: string, links?: string[], followers?: number, following?: number }} Profile
 * Who they are in the Community is `@name`; `id`, the account's number inside OpenFilm, is never shown.
 */
/** @typedef {{ id: string, state: 'uploading' | 'reviewing' | 'approved' | 'declined' | 'rejected' | 'failed' | 'withdrawing' | 'withdrawn', title: string, items: { id: string, title: string, version: number }[], pack?: { id: string, title: string }, film?: { id: string, title: string, version: number }, code?: { id: string, kind: 'skill' | 'workbench' | 'connector', title: string, version: number }, tutorial?: { id: string, title: string, version: number }, review?: string, note?: string, createdAt: string, updatedAt: string }} Submission */
/**
 * @typedef {{ path: string, media: 'video' | 'image' | 'audio' | null, ext: string, bytes: number, durationMs: number, name: string, title: string,
 *   problem?: 'not-media' | 'nested' | 'format' | 'too-big' | 'too-long' | 'codec' | 'too-large', part?: string, shared?: string }} Shareable
 *   `part`: the folder it is in, inside a pack of one's own shared whole: a part of the pack (a tab over what it holds)
 */

/** The account's key, or null when no one is signed in. */
async function accountKey() {
  const provider = listProviders().find((p) => p.id === 'openfilm');
  return provider ? providerKey(provider, await readSettings())?.key ?? null : null;
}

const signInFirst = () => new HttpError(409, 'Sign in to your OpenFilm account first: what you share is published under your name.', { code: 'sign-in' });

/**
 * One call to OpenFilm's service. Its refusals come back as they were said, with their code (`name_taken`,
 * `profile_required`, `not_yours`, `in_progress`, `rate_limited`, `not_configured` …) for the editor's own words.
 * @param {string} method @param {string} path @param {{ key?: string | null, body?: unknown, fetch?: typeof fetch, timeoutMs?: number }} [o]
 */
async function ask(method, path, { key, body, fetch: get = fetch, timeoutMs = 30_000 } = {}) {
  let res;
  try {
    res = await get(`${api()}${path}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      /* which OpenFilm asks: the Community holds one from before its rules (0.4, which says nothing) to what it held it to then */
      headers: { 'x-openfilm-client': CLIENT, ...(key ? { authorization: `Bearer ${key}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new HttpError(502, 'OpenFilm\'s service could not be reached. Check your connection and try again.', { code: 'network' });
  }
  const answer = await res.json().catch(() => null);
  if (res.ok) return answer;
  if (res.status === 401) throw new HttpError(409, 'Your OpenFilm sign-in is no longer valid. Sign in again.', { code: 'sign-in' });
  const { error, message, ...more } = answer && typeof answer === 'object' ? answer : {};
  /* a service with no such route (one from before the Community was OpenFilm's own): not a failure to try again */
  if (res.status === 404 && typeof message === 'string' && /^Cannot (GET|POST|PUT|PATCH|DELETE) \/v1\//.test(message)) {
    throw new HttpError(503, 'This OpenFilm service has no Community yet.', { code: 'unavailable' });
  }
  throw new HttpError(res.status >= 500 ? 502 : res.status, typeof message === 'string' ? message : `OpenFilm's service answered ${res.status}.`, { ...more, code: typeof error === 'string' ? error : 'failed' });
}

/** @type {{ at: number, state: 'available' | 'unavailable' | 'offline' } | null} */
let serviceSeen = null;
/**
 * Whether OpenFilm's service here has the Community (profiles, following, likes, comments, notifications, sharing):
 * `available`; `unavailable`, a service from before it (or none answering for it); `offline`, none reached. Asked of
 * a public route with no key; kept five minutes (offline, half a minute).
 * @param {Options & { now?: number }} [o] @returns {Promise<{ state: 'available' | 'unavailable' | 'offline' }>}
 */
export async function communityService({ fetch: get, now = Date.now() } = {}) {
  if (serviceSeen && now - serviceSeen.at < (serviceSeen.state === 'offline' ? 30_000 : 300_000)) return { state: serviceSeen.state };
  /** @type {'available' | 'unavailable' | 'offline'} */
  let state = 'available';
  try { await ask('GET', '/v1/community/profiles/openfilm', { fetch: get, timeoutMs: 6000 }); } catch (e) {
    const code = e instanceof HttpError ? /** @type {{ code?: string }} */ (e.extra ?? {}).code : null;
    state = code === 'unavailable' ? 'unavailable' : code === 'network' || (e instanceof HttpError && e.status === 502) ? 'offline' : 'available';
  }
  serviceSeen = { at: now, state };
  return { state };
}

/**
 * The person's name and page in the Community. Not signed in: `{ signedIn: false, profile: null }`. Signed in: `id`,
 * their account's number inside OpenFilm (never shown); with no name yet, `profile` null and `suggested`, a free name
 * they could take.
 * @param {Options} [o] @returns {Promise<{ signedIn: boolean, profile: Profile | null, suggested?: string }>}
 */
export async function communityProfile({ fetch: get } = {}) {
  const key = await accountKey();
  if (!key) return { signedIn: false, profile: null };
  const { profile, suggested } = await ask('GET', '/v1/community/profile', { key, fetch: get });
  return { signedIn: true, profile: profile ?? null, ...(typeof suggested === 'string' ? { suggested } : {}) };
}

/** Takes the name (the first time) and writes the page's words. @param {unknown} body @param {Options} [o] */
export async function saveCommunityProfile(body, { fetch: get } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  const { name, displayName, bio, avatar, pronouns, headline, location, links, banner } = /** @type {Record<string, unknown>} */ (body && typeof body === 'object' ? body : {});
  const { profile } = await ask('PUT', '/v1/community/profile', { key, fetch: get, body: { name, displayName, bio, avatar, pronouns, headline, location, links, banner } });
  publicProfiles.delete(profile?.name);
  return { signedIn: true, profile: /** @type {Profile} */ (profile) };
}

/** @type {Map<string, { at: number, profile: Profile | null }>} */
const publicProfiles = new Map();
const PROFILE_MAX_AGE_MS = 60_000;

/**
 * Anyone's page in the Community, or null when no account has that name (a GitHub author's name has none). Kept a
 * minute; a service that cannot be reached answers null and is asked again.
 * @param {string} asked its name, in any case @param {Options & { now?: number }} [o] @returns {Promise<Profile | null>}
 */
export async function publicProfile(asked, { fetch: get, now = Date.now() } = {}) {
  const name = makerName(asked);
  if (!MAKER.test(name)) return null;
  const kept = publicProfiles.get(name);
  if (kept && now - kept.at < PROFILE_MAX_AGE_MS) return kept.profile;
  try {
    const { profile } = await ask('GET', `/v1/community/profiles/${name}`, { fetch: get, timeoutMs: 5000 });
    publicProfiles.set(name, { at: now, profile: profile ?? null });
    return profile ?? null;
  } catch (e) {
    if (e instanceof HttpError && e.status === 404) { publicProfiles.set(name, { at: now, profile: null }); return null; }
    return null;
  }
}

/**
 * Who follows someone in the Community (`followers`), or whom they follow (`following`): the latest first, 50 at a time,
 * read on from `before` (the last answer's `next`). Signed in, each says whether the person follows them, and which is
 * the person themselves.
 * @param {string} asked their name, in any case @param {'followers' | 'following'} which @param {string | null} before @param {Options} [o]
 * @returns {Promise<{ people: Array<{ name: string, displayName: string, avatar: string | null, headline: string | null, following?: boolean, self?: boolean }>, next: string | null, signedIn: boolean }>}
 */
export async function people(asked, which, before = null, { fetch: get } = {}) {
  const name = makerName(asked);
  if (!MAKER.test(name)) throw new HttpError(404, 'No one has that name in the Community.');
  const at = typeof before === 'string' && Number.isFinite(Date.parse(before)) ? `?before=${encodeURIComponent(before)}` : '';
  const { people: list, next } = await ask('GET', `/v1/community/profiles/${name}/${which}${at}`, { fetch: get, timeoutMs: 10_000 });
  const shown = Array.isArray(list) ? list : [];
  const key = await accountKey();
  if (!key || !shown.length) return { people: shown, next: typeof next === 'string' ? next : null, signedIn: Boolean(key) };
  const [{ following }, mine] = await Promise.all([
    ask('GET', `/v1/community/follows?names=${shown.map((p) => p.name).join(',')}`, { key, fetch: get, timeoutMs: 10_000 }).catch(() => ({ following: [] })),
    ask('GET', '/v1/community/profile', { key, fetch: get, timeoutMs: 10_000 }).catch(() => ({ profile: null })),
  ]);
  const followed = new Set(Array.isArray(following) ? following : []);
  const self = mine?.profile?.name ?? null;
  return {
    people: shown.map((p) => ({ ...p, following: followed.has(p.name), ...(p.name === self ? { self: true } : {}) })),
    next: typeof next === 'string' ? next : null, signedIn: true,
  };
}

/**
 * Whether the person follows someone in the Community, and how many do (GET); following them or not (`on`, PUT/DELETE).
 * Not signed in: `{ signedIn: false }`, and following asks them to sign in first.
 * @param {string} asked their name, in any case @param {boolean | null} on null: only ask @param {Options} [o]
 * @returns {Promise<{ signedIn: boolean, following?: boolean, followers?: number }>}
 */
export async function follow(asked, on = null, { fetch: get } = {}) {
  const name = makerName(asked);
  if (!MAKER.test(name)) throw new HttpError(404, 'No one has that name in the Community.');
  const key = await accountKey();
  if (!key) { if (on === null) return { signedIn: false }; throw signInFirst(); }
  const { following, followers } = await ask(on === null ? 'GET' : on ? 'PUT' : 'DELETE', `/v1/community/follows/${name}`, { key, fetch: get, timeoutMs: 10_000 });
  /* their page's count is what was just said; the person's own (how many they follow) is read again */
  const kept = publicProfiles.get(name);
  if (kept?.profile) kept.profile = { ...kept.profile, followers };
  if (on !== null) for (const other of [...publicProfiles.keys()]) if (other !== name) publicProfiles.delete(other);
  return { signedIn: true, following: Boolean(following), followers: Number(followers) || 0 };
}

/* an entry of the Community people like, save and comment on: `skill:…`, `example:…`, `pack:…`, `asset:…` */
const ENTRY = /^(?:skill|example|pack|asset):[a-z0-9][\w.-]{0,99}\/[a-z0-9][\w.-]{0,99}$/i;
const entryOf = (/** @type {unknown} */ id) => {
  if (typeof id !== 'string' || !ENTRY.test(id)) throw new HttpError(400, 'Not an entry of the Community.');
  return id;
};
/** @type {{ at: number, items: Record<string, { likes: number, comments: number }> } | null} */
let counted = null;
const COUNTS_MAX_AGE_MS = 30_000;

/**
 * For each entry of the Community people liked or commented on, how many did; kept half a minute. Unreachable: none.
 * @param {Options & { now?: number }} [o] @returns {Promise<Record<string, { likes: number, comments: number }>>}
 */
export async function socialCounts({ fetch: get, now = Date.now() } = {}) {
  if (counted && now - counted.at < COUNTS_MAX_AGE_MS) return counted.items;
  try {
    const { items } = await ask('GET', '/v1/community/social', { fetch: get, timeoutMs: 8000 });
    counted = { at: now, items: items && typeof items === 'object' ? items : {} };
  } catch { if (!counted) return {}; }
  return counted?.items ?? {};
}

/**
 * What the person liked and saved in the Community. Not signed in: `{ signedIn: false, liked: [], saved: [] }`.
 * @param {Options} [o] @returns {Promise<{ signedIn: boolean, liked: string[], saved: string[] }>}
 */
export async function socialMine({ fetch: get } = {}) {
  const key = await accountKey();
  if (!key) return { signedIn: false, liked: [], saved: [] };
  const { liked, saved } = await ask('GET', '/v1/community/social/mine', { key, fetch: get, timeoutMs: 10_000 });
  return { signedIn: true, liked: Array.isArray(liked) ? liked : [], saved: Array.isArray(saved) ? saved : [] };
}

/**
 * Likes an entry, or not (`on`), with the person's account: whether they like it now, and how many do.
 * @param {unknown} id @param {boolean} on @param {Options} [o] @returns {Promise<{ liked: boolean, likes: number }>}
 */
export async function setLike(id, on, { fetch: get } = {}) {
  const entry = entryOf(id);
  const key = await accountKey();
  if (!key) throw signInFirst();
  const { liked, likes } = await ask(on ? 'PUT' : 'DELETE', `/v1/community/likes?id=${encodeURIComponent(entry)}`, { key, fetch: get, timeoutMs: 10_000 });
  if (counted) counted.items = { ...counted.items, [entry]: { likes: Number(likes) || 0, comments: counted.items[entry]?.comments ?? 0 } };
  return { liked: Boolean(liked), likes: Number(likes) || 0 };
}

/** Saves an entry to come back to, or not. @param {unknown} id @param {boolean} on @param {Options} [o] @returns {Promise<{ saved: boolean }>} */
export async function setSave(id, on, { fetch: get } = {}) {
  const entry = entryOf(id);
  const key = await accountKey();
  if (!key) throw signInFirst();
  const { saved } = await ask(on ? 'PUT' : 'DELETE', `/v1/community/saves?id=${encodeURIComponent(entry)}`, { key, fetch: get, timeoutMs: 10_000 });
  return { saved: Boolean(saved) };
}

/**
 * An entry's comments, the newest first, each with its answers; with no key (anyone reads them).
 * @param {unknown} id @param {Options} [o] @returns {Promise<{ comments: unknown[], count: number }>}
 */
export async function entryComments(id, { fetch: get } = {}) {
  const entry = entryOf(id);
  const { comments, count } = await ask('GET', `/v1/community/comments?id=${encodeURIComponent(entry)}`, { fetch: get, timeoutMs: 10_000 });
  return { comments: Array.isArray(comments) ? comments : [], count: Number(count) || 0 };
}

/**
 * Says something about an entry, or answers one of its comments, signed with the person's name in the Community.
 * @param {unknown} body `{ id, body, parent? }` @param {Options} [o]
 */
export async function addComment(body, { fetch: get } = {}) {
  const { id, body: words, parent } = /** @type {Record<string, unknown>} */ (body && typeof body === 'object' ? body : {});
  const entry = entryOf(id);
  const key = await accountKey();
  if (!key) throw signInFirst();
  const { comment } = await ask('POST', '/v1/community/comments', { key, fetch: get, body: { id: entry, body: typeof words === 'string' ? words : '', ...(typeof parent === 'string' ? { parent } : {}) }, timeoutMs: 10_000 });
  counted = null;
  return { comment };
}

/** Why something can be reported (the Community's own reasons). */
const REPORT_REASONS = ['rights', 'harmful', 'impersonation', 'spam', 'broken', 'other'];

/**
 * A report of something the Community lists, or of one comment on it, or of someone in it (`user:<name>`: their name,
 * picture or words), why and in the person's words, sent with their account; a reviewer reads it within a working day
 * (the Community's admin console).
 * @param {unknown} raw @param {Options} [o]
 */
export async function reportEntry(raw, { fetch: get } = {}) {
  const r = /** @type {Record<string, unknown>} */ (raw && typeof raw === 'object' ? raw : {});
  const someone = typeof r.id === 'string' && /^user:[a-z0-9][a-z0-9_-]{0,99}$/.test(r.id);
  if (typeof r.id !== 'string' || !(someone || /^(?:skill|example|pack|asset|tutorial):[a-z0-9][\w.-]{0,99}\/[a-z0-9][\w.-]{0,99}$/i.test(r.id))) throw wrong('id: something the Community lists, or user:<name>');
  if (r.comment !== undefined && (someone || typeof r.comment !== 'string' || !/^[0-9a-f-]{36}$/i.test(r.comment))) throw wrong('comment: one of its comments');
  if (typeof r.reason !== 'string' || !REPORT_REASONS.includes(r.reason)) throw wrong('reason: rights, harmful, impersonation, spam, broken or other');
  const note = typeof r.note === 'string' ? r.note.trim().slice(0, 1000) : '';
  const key = await accountKey();
  if (!key) throw signInFirst();
  return ask('POST', '/v1/community/reports', { key, body: { id: r.id, ...(r.comment ? { comment: r.comment } : {}), reason: r.reason, ...(note ? { note } : {}) }, fetch: get, timeoutMs: 10_000 });
}

/** Takes the person's own comment back. @param {string} comment @param {Options} [o] */
export async function removeComment(comment, { fetch: get } = {}) {
  if (!/^[0-9a-f-]{36}$/i.test(comment)) throw new HttpError(404, 'No such comment.');
  const key = await accountKey();
  if (!key) throw signInFirst();
  counted = null;
  return ask('DELETE', `/v1/community/comments/${comment}`, { key, fetch: get, timeoutMs: 10_000 });
}

/**
 * What the person is told about in the Community (someone followed them, commented on what they shared, answered their
 * comment), the newest first, and how many are unread. Not signed in: none.
 * @param {Options} [o] @returns {Promise<{ signedIn: boolean, notifications: unknown[], unread: number }>}
 */
export async function notifications({ fetch: get } = {}) {
  const key = await accountKey();
  if (!key) return { signedIn: false, notifications: [], unread: 0 };
  const { notifications: list, unread } = await ask('GET', '/v1/community/notifications', { key, fetch: get, timeoutMs: 10_000 });
  return { signedIn: true, notifications: Array.isArray(list) ? list : [], unread: Number(unread) || 0 };
}

/** How many of the person's notifications are unread (none: not signed in, or the service not reached). @param {Options} [o] */
export async function unreadNotifications({ fetch: get } = {}) {
  const key = await accountKey();
  if (!key) return { signedIn: false, unread: 0 };
  try {
    const { unread } = await ask('GET', '/v1/community/notifications/unread', { key, fetch: get, timeoutMs: 8000 });
    return { signedIn: true, unread: Number(unread) || 0 };
  } catch { return { signedIn: true, unread: 0 }; }
}

/** Marks the person's notifications read: these (`ids`), or all. @param {unknown} body @param {Options} [o] */
export async function readNotifications(body, { fetch: get } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  const ids = Array.isArray(/** @type {any} */ (body)?.ids) ? /** @type {any} */ (body).ids.filter((/** @type {unknown} */ x) => typeof x === 'string').slice(0, 200) : undefined;
  const { unread } = await ask('POST', '/v1/community/notifications/read', { key, fetch: get, body: ids ? { ids } : {}, timeoutMs: 8000 });
  return { unread: Number(unread) || 0 };
}

/** A name for an item from its file's: what of it is Latin letters and digits, as a slug; '' when none of it is. */
export function slugOf(/** @type {string} */ words) {
  return words.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
}

/*
 * What a folder of the library was shared under, kept in it (hidden: never shared itself): its pack's name and its
 * files' names, so that sharing it again, from any computer it is on, is its next version, whatever its titles say now
 * (a name made from a title in no Latin letters, or from a title changed since, would be another work).
 */
const SHARED_AS = '.openfilm-community.json';
/** @returns {Promise<{ pack?: string, items: Record<string, string> }>} */
async function sharedAs(/** @type {string} */ dir) {
  try {
    const kept = JSON.parse(await readFile(join(dir, SHARED_AS), 'utf8'));
    const items = kept?.items && typeof kept.items === 'object' ? Object.fromEntries(Object.entries(kept.items).filter(([, v]) => typeof v === 'string' && SLUG.test(v))) : {};
    return { ...(typeof kept?.pack === 'string' && SLUG.test(kept.pack) ? { pack: kept.pack } : {}), items };
  } catch { return { items: {} }; }
}
/* what a share went out as, kept beside its files (a folder that cannot be written keeps nothing: it is only shared
   again as a new work) */
async function keepSharedAs(/** @type {string} */ dir, /** @type {{ pack?: string, items?: Record<string, string> }} */ patch) {
  const was = await sharedAs(dir);
  const next = { ...was, ...(patch.pack ? { pack: patch.pack } : {}), items: { ...was.items, ...(patch.items ?? {}) } };
  await writeFile(join(dir, SHARED_AS), `${JSON.stringify(next, null, 2)}\n`).catch(() => {});
}

/**
 * A file of the library as it would be shared: what kind of media it is, its size and length, and a name and a title
 * from its file's. `problem` says why the Community would not take it as it is.
 * @param {string} library the library's folder @param {string} path its `saved/…` path @returns {Promise<Shareable>}
 */
export async function shareable(library, path) {
  const rel = libraryRel(path);
  const ext = extname(rel).slice(1).toLowerCase();
  const title = basename(rel, extname(rel)).replace(/[_-]+/g, ' ').trim().slice(0, 60) || 'Untitled';
  /** @type {Shareable} */
  const out = { path, media: null, ext, bytes: 0, durationMs: 0, name: slugOf(basename(rel, extname(rel))), title };
  const info = rel ? await stat(readable(library, rel)).catch(() => null) : null;
  const kind = clipKind(rel);
  const media = kind === 'video' ? 'video' : kind === 'still' ? 'image' : kind === 'sound' ? 'audio' : null;
  /* a folder is a bundle (a clip with what it loads) or a place: neither is a plain media file */
  if (!info?.isFile() || !media) return { ...out, problem: 'not-media' };
  const rule = SHARE_MEDIA[media];
  out.media = media;
  out.bytes = info.size;
  if (!(/** @type {readonly string[]} */ (rule.exts)).includes(ext)) return { ...out, problem: 'format' };
  if (info.size > rule.maxBytes) return { ...out, problem: 'too-big' };
  const facts = await probe(library, rel).catch(() => null);
  if (!facts) return { ...out, problem: 'format' };
  out.durationMs = media === 'image' ? 0 : Math.round((facts.duration ?? 0) * 1000);
  if (media !== 'image' && (out.durationMs < 1 || out.durationMs > rule.maxMs)) return { ...out, problem: out.durationMs < 1 ? 'format' : 'too-long' };
  if (media === 'video' && !(/** @type {readonly string[]} */ (SHARE_MEDIA.video.codecs)).includes(String(facts.codec))) return { ...out, problem: 'codec' };
  if ('maxWidth' in rule && ((facts.width ?? 0) > rule.maxWidth || (facts.height ?? 0) > rule.maxHeight)) return { ...out, problem: 'too-large' };
  return out;
}

/**
 * What a share was asked for, as it would be shared: each file, and for a folder of the library the media files in it
 * and in its folders a level down (a part each). What cannot go is said, not left out: a file that is no picture, video
 * or sound (`not-media`), a folder deeper than that (`nested`); the clips saved in it are not the pack's and are passed
 * over. `folder`: the one folder asked for, a pack's name to start from.
 * `shared`, `pack`: the names they went out as before (SHARED_AS), to go out as again.
 * @param {string} library @param {string[]} paths @returns {Promise<{ items: Shareable[], folder?: string, pack?: string }>}
 */
export async function shareables(library, paths) {
  /** @type {Shareable[]} */
  const items = [];
  let folder;
  for (const path of paths) {
    const rel = libraryRel(path);
    const abs = rel ? readable(library, rel) : library;
    const isFolder = (await stat(abs).catch(() => null))?.isDirectory() && !(await stat(join(abs, 'saved.json')).catch(() => null));
    if (!isFolder) { items.push(await shareable(library, path)); continue; }
    if (paths.length === 1 && rel) folder = basename(rel);
    for (const name of (await readdir(abs)).sort()) {
      if (name.startsWith('.')) continue;
      const one = await shareable(library, `${path}/${name}`);
      if (one.problem !== 'not-media') { items.push(one); continue; }
      const inner = join(abs, name);
      const innerIs = await stat(inner).catch(() => null);
      /* a file that is no picture, video or sound: said, so nothing is left out unseen */
      if (!innerIs?.isDirectory()) { items.push(one); continue; }
      /* a clip saved here (its bundle) is not the pack's */
      if (await stat(join(inner, 'saved.json')).catch(() => null)) continue;
      /* several asked for at once: a folder among them is not looked into */
      if (paths.length !== 1) { items.push({ ...one, problem: 'nested' }); continue; }
      /* the folder asked for alone (a pack of one's own): each folder in it is a part of the pack, its media in it */
      for (const each of (await readdir(inner)).sort()) {
        if (each.startsWith('.')) continue;
        const part = await shareable(library, `${path}/${name}/${each}`);
        if (part.problem !== 'not-media') { items.push({ ...part, part: name }); continue; }
        const deeper = await stat(join(inner, each)).catch(() => null);
        if (deeper?.isDirectory() && await stat(join(inner, each, 'saved.json')).catch(() => null)) continue;
        items.push({ ...part, part: name, ...(deeper?.isDirectory() ? { problem: 'nested' } : {}) });
      }
    }
  }
  /* what each was shared as before (kept beside it), and the pack's, so that this share is their next version */
  const kept = new Map();
  for (const it of items) {
    const rel = libraryRel(it.path);
    const dir = rel ? join(library, rel, '..') : library;
    if (!kept.has(dir)) kept.set(dir, await sharedAs(dir));
    const name = kept.get(dir).items[basename(rel)];
    if (name) it.shared = name;
  }
  const asked = paths.length === 1 && folder ? await sharedAs(readable(library, libraryRel(paths[0] ?? ''))) : null;
  return { items: items.slice(0, 200), ...(folder ? { folder } : {}), ...(asked?.pack ? { pack: asked.pack } : {}) };
}

/** A JPEG of a video's frame a second in (or its first), or of a picture, small enough to be a poster or a cover. */
async function pictureOf(/** @type {string} */ abs, /** @type {'video' | 'image'} */ media, /** @type {number} */ durationMs) {
  for (const width of PICTURE_WIDTHS) {
    for (const quality of ['3', '6']) {
      const args = ['-v', 'error', ...(media === 'video' ? ['-ss', durationMs > 2000 ? '1' : '0'] : []), '-i', abs, '-frames:v', '1',
        '-vf', `scale='min(${width},iw)':-2`, '-f', 'image2pipe', '-vcodec', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', quality, '-'];
      const jpeg = await new Promise((resolve, reject) => {
        execFile('ffmpeg', args, { encoding: 'buffer', maxBuffer: 16 * MIB, windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve(stdout)));
      }).catch(() => null);
      if (jpeg instanceof Buffer && jpeg.length > 0 && jpeg.length <= PICTURE_MAX_BYTES) return jpeg;
    }
  }
  throw new HttpError(422, 'No poster could be drawn from this file.', { code: 'poster' });
}

const sha256Of = (/** @type {Uint8Array} */ bytes) => createHash('sha256').update(bytes).digest('hex');
/** A file's SHA-256, read through once, never held whole. */
async function sha256OfFile(/** @type {string} */ abs) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(abs)) hash.update(chunk);
  return hash.digest('hex');
}

/**
 * @typedef {{ state: 'preparing' | 'uploading' | 'handing' | 'done' | 'failed', sent: number, total: number, submission?: Submission, error?: string, code?: string, item?: string }} ShareJob
 */
/** @type {Map<string, ShareJob & { at: number }>} */
const jobs = new Map();
const JOB_KEPT_MS = 60 * 60_000;

/** How many shares are on their way now (preparing, sending, handing over): quitting or restarting Studio would stop them. */
export const sharesRunning = () => [...jobs.values()].filter((job) => job.state !== 'done' && job.state !== 'failed').length;

/** How far a share is; null for one this Studio does not know (it was restarted since: the submissions say the rest). */
export function shareJob(/** @type {string} */ id) {
  const job = jobs.get(id);
  if (!job) return null;
  const { at: _at, ...shown } = job;
  return shown;
}

const text = (/** @type {unknown} */ v, /** @type {number} */ min, /** @type {number} */ max) => (typeof v === 'string' && v.trim().length >= min && v.trim().length <= max ? v.trim() : null);
const wrong = (/** @type {string} */ message) => new HttpError(400, message, { code: 'invalid' });

/** What the editor asked to share, read strictly: anything not as it should be is said, nothing is guessed. */
function readRequest(/** @type {unknown} */ raw) {
  const r = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' ? raw : {});
  if (r.agreed !== true) throw wrong('Say first that this work is yours to share.');
  if (!LANGUAGES.includes(r.language)) throw wrong('language: the language the words are written in');
  if (!Array.isArray(r.items) || !r.items.length || r.items.length > SHARE_MAX_ITEMS) throw wrong(`Share 1 to ${SHARE_MAX_ITEMS} files at a time.`);
  const names = new Set();
  const items = r.items.map((/** @type {Record<string, any>} */ it) => {
    const title = text(it?.title, 1, 60), about = text(it?.about, 10, 300);
    if (typeof it?.path !== 'string' || !it.path.startsWith(`${LIBRARY}/`)) throw wrong('path: a file of your library');
    if (typeof it.name !== 'string' || !SLUG.test(it.name) || it.name.length > 40) throw wrong('Each item needs a short name of lowercase letters, digits and dashes.');
    if (names.has(it.name)) throw wrong(`Two items are named ${it.name}. Give each its own name.`);
    names.add(it.name);
    if (!title) throw wrong('Each item needs a title of at most 60 characters.');
    if (!about) throw wrong('Each item needs a description of 10 to 300 characters.');
    const source = it.source?.kind === 'own' ? { kind: 'own' }
      : it.source?.kind === 'ai' && text(it.source.tool, 2, 80) ? { kind: 'ai', tool: text(it.source.tool, 2, 80) }
        : it.source?.kind === 'cc0' && typeof it.source.url === 'string' && /^https:\/\/\S+$/.test(it.source.url) && it.source.url.length <= 500 ? { kind: 'cc0', url: it.source.url }
          : null;
    if (!source) throw wrong('Say where each item comes from: your own work, the tool that generated it, or the address of its CC0 source.');
    const words = Array.isArray(it.tags) ? it.tags.filter((/** @type {unknown} */ t) => typeof t === 'string' && t.trim()).map((/** @type {string} */ t) => t.trim()).slice(0, 8) : [];
    /* a search word that is a slug already is a tag; one in any other script goes to the reviewer as it was written */
    const tags = [...new Set(words.filter((/** @type {string} */ t) => SLUG.test(t) && t.length <= 40))].slice(0, 5);
    const keywords = [...new Set(words.filter((/** @type {string} */ t) => !SLUG.test(t)).map((/** @type {string} */ t) => t.slice(0, 40)))];
    /* the folder of the pack it is in, a part of it (a tab over what the pack holds) */
    const part = typeof it.part === 'string' && it.part.trim() ? it.part.trim().slice(0, 40) : null;
    return { path: it.path, name: it.name, title, about, tags, keywords, source, ...(part ? { part } : {}) };
  });
  let pack;
  if (r.pack !== undefined && r.pack !== null) {
    const title = text(r.pack?.title, 1, 60), about = text(r.pack?.about, 10, 300);
    if (typeof r.pack?.name !== 'string' || !SLUG.test(r.pack.name) || r.pack.name.length > 30) throw wrong('The pack needs a short name of lowercase letters, digits and dashes.');
    if (!title || !about) throw wrong('The pack needs a title, and a description of 10 to 300 characters.');
    /* its parts, from the folders its items are in: a tab each, in the order they come */
    /** @type {Map<string, string[]>} */
    const parts = new Map();
    for (const it of items) if (it.part) parts.set(it.part, [...(parts.get(it.part) ?? []), it.name]);
    const ids = new Set();
    const sections = [...parts].map(([title, names]) => {
      let id = slugOf(title) || 'part', n = 2;
      while (ids.has(id)) id = `${slugOf(title) || 'part'}-${n++}`;
      ids.add(id);
      return { id: id.slice(0, 30), title, items: names };
    });
    pack = { name: r.pack.name, title, about, ...(sections.length ? { sections } : {}) };
  }
  /* what changed, when it is shared again */
  const notes = text(r.notes, 1, 500);
  return { language: /** @type {string} */ (r.language), items, pack, ...(notes ? { notes } : {}) };
}

/* how long a file waits before its next try: a connection dropping for half a minute (a network changing, a laptop
   waking) costs a pause, not the share */
const PUT_WAITS = [1000, 2000, 4000, 8000, 16000];

/** One file to the address the service gave for it: streamed, cut when it stops moving, tried again after each of PUT_WAITS. */
async function put(/** @type {{ url: string, headers: Record<string, string> }} */ to, /** @type {{ abs?: string, bytes?: Uint8Array }} */ file, /** @type {typeof fetch} */ get, /** @type {(n: number) => void} */ sent) {
  for (let attempt = 0; ; attempt += 1) {
    const idle = idleSignal(new AbortController().signal);
    let moved = 0;
    try {
      const source = file.abs ? /** @type {ReadableStream<Uint8Array>} */ (Readable.toWeb(createReadStream(file.abs))) : new Blob([new Uint8Array(/** @type {Uint8Array} */ (file.bytes))]).stream();
      const body = source.pipeThrough(new TransformStream({ transform(chunk, controller) { idle.touch(); moved += chunk.byteLength; sent(chunk.byteLength); controller.enqueue(chunk); } }));
      const res = await get(to.url, /** @type {RequestInit} */ ({ method: 'PUT', headers: to.headers, body, signal: idle.signal, duplex: 'half' }));
      await res.body?.cancel();
      if (!res.ok) throw new Error(`The upload answered ${res.status}.`);
      return;
    } catch (e) {
      /* what this try counted as sent was not: the next try counts it again */
      sent(-moved);
      if (attempt >= PUT_WAITS.length) throw new HttpError(502, 'A file could not be uploaded. Check your connection and share it again.', { code: 'network' });
      await new Promise((r) => setTimeout(r, PUT_WAITS[attempt]));
    } finally { idle.clear(); }
  }
}

/**
 * Shares files of the library, in the background: answers at once with a job's id, and `shareJob(id)` says how far it
 * is. Refused before anything is read when no one is signed in or the request is not well formed.
 * @param {string} library the library's folder @param {unknown} raw what the editor asked (readRequest)
 * @param {Options} [o] @returns {Promise<{ job: string }>}
 */
export async function startShare(library, raw, { fetch: get = fetch } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  const asked = readRequest(raw);
  const now = Date.now();
  for (const [id, job] of jobs) if (now - job.at > JOB_KEPT_MS) jobs.delete(id);
  const id = randomUUID();
  /** @type {ShareJob & { at: number }} */
  const job = { state: 'preparing', sent: 0, total: 0, at: now };
  jobs.set(id, job);
  void (async () => {
    /* each file as it is on disk now: what it is, its SHA-256, a video's poster */
    const local = new Map();
    const items = [];
    for (const it of asked.items) {
      const facts = await shareable(library, it.path);
      if (facts.problem || !facts.media) throw new HttpError(422, `${it.title} cannot be shared as it is.`, { code: facts.problem ?? 'not-media', item: it.path });
      const abs = readable(library, libraryRel(it.path));
      const sha256 = await sha256OfFile(abs);
      local.set(sha256, { abs, bytes: facts.bytes });
      let poster;
      if (facts.media === 'video') {
        const jpeg = await pictureOf(abs, 'video', facts.durationMs);
        poster = { bytes: jpeg.length, sha256: sha256Of(jpeg) };
        local.set(poster.sha256, { bytes: jpeg.length, data: jpeg });
      }
      const { path: _path, keywords, part: _part, ...words } = it;
      items.push({ ...words, ...(keywords.length ? { keywords } : {}), media: facts.media, ext: facts.ext, durationMs: facts.durationMs, file: { bytes: facts.bytes, sha256 }, ...(poster ? { poster } : {}), abs });
    }
    /* a pack's cover: its first video's poster, else its first picture, small; none for sound alone */
    let cover;
    if (asked.pack) {
      const first = items.find((it) => it.poster) ?? items.find((it) => it.media === 'image');
      if (first?.poster) cover = first.poster;
      else if (first) {
        const jpeg = await pictureOf(first.abs, 'image', 0);
        cover = { bytes: jpeg.length, sha256: sha256Of(jpeg) };
        local.set(cover.sha256, { bytes: jpeg.length, data: jpeg });
      }
    }
    const body = {
      language: asked.language, agreed: true,
      items: items.map(({ abs: _abs, ...it }) => it),
      ...(asked.pack ? { pack: { ...asked.pack, ...(cover ? { cover } : {}) } } : {}),
      ...(asked.notes ? { notes: asked.notes } : {}),
    };
    const made = await ask('POST', '/v1/community/submissions', { key, body, fetch: get, timeoutMs: 60_000 });
    job.submission = made.submission;
    /** @type {{ sha256: string, url: string, headers: Record<string, string> }[]} */
    const uploads = Array.isArray(made.uploads) ? made.uploads : [];
    job.state = 'uploading';
    job.total = uploads.reduce((n, u) => n + (local.get(u.sha256)?.bytes ?? 0), 0);
    const pending = [...uploads];
    await Promise.all(Array.from({ length: Math.min(2, pending.length) }, async () => {
      for (let to = pending.shift(); to; to = pending.shift()) {
        const file = local.get(to.sha256);
        if (!file) throw new HttpError(502, 'OpenFilm\'s service asked for a file that is not part of this share.', { code: 'failed' });
        await put(to, file.data ? { bytes: file.data } : { abs: file.abs }, get, (n) => { job.sent += n; });
      }
    }));
    job.state = 'handing';
    job.submission = (await ask('POST', `/v1/community/submissions/${made.submission.id}/commit`, { key, fetch: get, timeoutMs: 120_000 })).submission;
    /* what it went out as, kept beside its files: each file's name in its folder, the pack's in the folder they share */
    /** @type {Map<string, Record<string, string>>} */
    const byDir = new Map();
    for (const it of asked.items) {
      const rel = libraryRel(it.path);
      const dir = join(library, rel, '..');
      byDir.set(dir, { ...(byDir.get(dir) ?? {}), [basename(rel)]: it.name });
    }
    for (const [dir, names] of byDir) await keepSharedAs(dir, { items: names });
    if (asked.pack) {
      const dirs = asked.items.map((it) => libraryRel(it.path).split('/').slice(0, -1));
      const common = dirs.reduce((a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n += 1; return a.slice(0, n); });
      await keepSharedAs(common.length ? join(library, ...common) : library, { pack: asked.pack.name });
    }
    job.state = 'done';
  })().catch((e) => {
    job.state = 'failed';
    job.error = e instanceof Error ? e.message : String(e);
    const extra = e instanceof HttpError ? /** @type {Record<string, unknown> | undefined} */ (e.extra) : undefined;
    if (typeof extra?.code === 'string') job.code = extra.code;
    if (typeof extra?.item === 'string') job.item = extra.item;
    if (extra?.submission && typeof extra.submission === 'object') job.submission = /** @type {Submission} */ (extra.submission);
  });
  return { job: id };
}

/** What the person shared, newest first, each with how its review went; none when no one is signed in. @param {Options} [o] */
export async function mySubmissions({ fetch: get } = {}) {
  const key = await accountKey();
  if (!key) return { signedIn: false, submissions: /** @type {Submission[]} */ ([]) };
  const { submissions } = await ask('GET', '/v1/community/submissions', { key, fetch: get });
  return { signedIn: true, submissions: /** @type {Submission[]} */ (Array.isArray(submissions) ? submissions : []) };
}

/* ── a film ──────────────────────────────────────────────────────────────── */

/** Where a project keeps the name it was shared under (in Studio's own folder of it, never shared itself). */
const FILM_SHARED_AS = '.film/community.json';

/** What of a project a shared film can hold. */
export const FILM_PARTS = /** @type {const} */ (['edit', 'canvas', 'media']);
/** What the Community takes as a film (its scripts/check.mjs): how many files, how much in all and each. */
export const FILM_LIMITS = { files: 1500, bytes: 500 * MIB, fileBytes: 200 * MIB };
/* Studio's own files that go with a film's edit; its boards go with its canvas */
const EDIT_STATE = new Set(['.film/subtitles.json', '.film/settings.json']);
const BOARD = /^\.film\/(?:canvas\.json|canvases\/[\w-]{1,64}\.json)$/;
/* text a person may have left a key in: read before it is sent anywhere */
const TEXT = /\.(?:html?|m?js|cjs|css|json|svg|md|txt|vtt|srt|csv)$/i;
const SECRETS = [/\bofk_[A-Za-z0-9_-]{16,}/, /\bsk-[A-Za-z0-9_-]{20,}/, /\bAKIA[0-9A-Z]{16}\b/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bgh[pousr]_[A-Za-z0-9]{36,}/, /\bxox[baprs]-[A-Za-z0-9-]{10,}/, /\bAIza[0-9A-Za-z_-]{35}\b/];

/** Whether a path is one a shared film may hold: a name any system keeps (the Community's check has the same rule). */
function filmPath(/** @type {string} */ path) {
  if (!path || path.length > 400) return false;
  const parts = path.split('/');
  if (parts.some((part) => !part || part === '.' || part === '..' || /[\\:*?"<>|\u0000-\u001f]/.test(part) || /[. ]$/.test(part))) return false;
  if (parts[0] === '.git' || parts.includes('node_modules')) return false;
  return parts[0] === '.film' ? EDIT_STATE.has(path) || BOARD.test(path) : true;
}

/** @typedef {{ name: string, file: string, size: number }} FilmFile a file by its path in the film, where it is on disk, and its size */

/** A film's description (说明): the README.md at the top of its project, in any case, as GitHub shows a repository's. */
export const README = /^readme\.md$/i;

/**
 * The pictures a description shows that are files of its project, by their paths there: `![…](pictures/a.jpg)`, its
 * path as written (`./`, `<…>` and %-escapes undone); one from elsewhere (a link, data, a path out of the project) is
 * not among them. @param {string} text @returns {string[]}
 */
export function readmePictures(text) {
  const out = new Set();
  for (const m of String(text).matchAll(/!\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:\s+"[^"]*")?\s*\)/g)) {
    let path = (m[1] ?? '').replace(/^<|>$/g, '').replace(/^\.\//, '');
    try { path = decodeURI(path); } catch { /* written plain */ }
    if (!path || /^[a-z][\w+.-]*:/i.test(path) || path.startsWith('/') || path.split('/').includes('..')) continue;
    out.add(path);
  }
  return [...out];
}

/**
 * A project's files by the part of a shared film each belongs to. A file the film plays is its edit's, even when a
 * board shows it too, and so are its description (README.md) and the pictures that shows, and the film's own render (`<folder>.mp4` beside film.html, as `openfilm render` writes
 * it), which its page in the Community plays; a file only a board shows is the canvas's; the rest is other media. `left`: what cannot go and
 * why (`empty`: nothing in it; `name`: a name the Community does not take; `too-big`: larger than one file may be),
 * with the part it would have gone in (one the film plays stops it being shared: filmShareable).
 * @param {string} root
 * @returns {Promise<{ edit: FilmFile[], canvas: FilmFile[], media: FilmFile[], left: { path: string, why: 'empty' | 'name' | 'too-big', part: 'edit' | 'canvas' | 'media' }[] }>}
 */
export async function filmParts(root) {
  /* everything an exported project takes (links followed to the media itself), without its history or conversations */
  const all = new Map((await projectFiles(root, [])).map((file) => [file.name, file]));
  for (const name of await readdir(join(root, '.film', 'canvases')).catch(() => [])) {
    const path = `.film/canvases/${name}`;
    const info = BOARD.test(path) ? await stat(join(root, '.film', 'canvases', name)).catch(() => null) : null;
    if (info?.isFile()) all.set(path, { name: path, file: join(root, '.film', 'canvases', name), size: info.size });
  }
  const played = await filmClosure(folderView(root));
  /* its description and the pictures it shows go with its edit, always: its page in the Community reads them there */
  const readme = [...all.keys()].find((name) => README.test(name));
  const described = new Set(readme ? [readme] : []);
  if (readme) for (const path of readmePictures(await readFile(/** @type {FilmFile} */ (all.get(readme)).file, 'utf8').catch(() => ''))) if (all.has(path)) described.add(path);
  /* what the boards show: a node's file, and the files a node made */
  const shown = new Set();
  for (const [name, board] of all) {
    if (!BOARD.test(name)) continue;
    let nodes = [];
    try { nodes = JSON.parse(await readFile(board.file, 'utf8'))?.nodes ?? []; } catch { /* a board that cannot be read shows nothing */ }
    for (const node of Array.isArray(nodes) ? nodes : []) {
      for (const path of [node?.path, ...(Array.isArray(node?.versions) ? node.versions : [])]) if (typeof path === 'string' && all.has(path)) shown.add(path);
    }
  }
  /** @type {Awaited<ReturnType<typeof filmParts>>} */
  const out = { edit: [], canvas: [], media: [], left: [] };
  const own = basename(root);
  const isRender = (/** @type {string} */ name) => !name.includes('/') && /\.(mp4|webm|mov|m4v)$/i.test(name) && name.replace(/\.[^.]+$/, '') === own;
  for (const file of [...all.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    const part = file.name === 'film.html' || played.has(file.name) || described.has(file.name) || EDIT_STATE.has(file.name) || isRender(file.name) ? 'edit'
      : BOARD.test(file.name) || shown.has(file.name) ? 'canvas'
        : file.name.startsWith('.film/') ? null : 'media';
    if (!part) continue;
    if (!filmPath(file.name)) out.left.push({ path: file.name, why: 'name', part });
    else if (!file.size) out.left.push({ path: file.name, why: 'empty', part });
    else if (file.size > FILM_LIMITS.fileBytes) out.left.push({ path: file.name, why: 'too-big', part });
    else out[part].push(file);
  }
  return out;
}

/** The first file among these that holds what looks like a key, or null: text files only, each read once. */
async function secretIn(/** @type {FilmFile[]} */ files) {
  for (const file of files) {
    if (!TEXT.test(file.name) || file.size > 4 * MIB) continue;
    const text = await readFile(file.file, 'utf8').catch(() => '');
    if (SECRETS.some((re) => re.test(text))) return file.name;
  }
  return null;
}

const sum = (/** @type {FilmFile[]} */ files) => ({ files: files.length, bytes: files.reduce((n, file) => n + file.size, 0) });

/**
 * A project as a film to share: what each part holds, and what stands in the way of sharing its edit (`problem`:
 * `no-film`, there is no film.html or it plays nothing; `too-big` or `too-many`, the edit alone is more than a shared
 * film may be; `secret`, a file of the edit holds what looks like a key, named in `file`). A part with nothing in it
 * is null. `left`: files that cannot go.
 * @param {string} root
 */
export async function filmShareable(root) {
  const parts = await filmParts(root);
  const edit = sum(parts.edit), canvas = sum(parts.canvas), media = sum(parts.media);
  /* its render (`<folder>.mp4` beside film.html, as `openfilm render` and Publish write it), the film its page plays:
     when it was made, and whether the film changed since (what it plays, made after it) */
  const own = basename(root);
  const made = parts.edit.find((f) => !f.name.includes('/') && /\.(mp4|webm|mov|m4v)$/i.test(f.name) && f.name.replace(/\.[^.]+$/, '') === own);
  const at = made ? (await stat(made.file).catch(() => null))?.mtimeMs ?? 0 : 0;
  const newest = Math.max(0, ...(await Promise.all(parts.edit.filter((f) => f !== made && !f.name.startsWith('.film/') && !README.test(f.name)).map((f) => stat(f.file).then((s) => s.mtimeMs, () => 0)))));
  const render = made ? { name: made.name, bytes: made.size, at: new Date(at).toISOString(), stale: newest > at + 1000 } : null;
  /* the name it was shared under before, kept in the project (FILM_SHARED_AS): shared again, its next version */
  const before = await readFile(join(root, FILM_SHARED_AS), 'utf8').then((text) => JSON.parse(text)?.name, () => null);
  const shared = typeof before === 'string' && SLUG.test(before) && before.length <= 40 ? { name: before } : null;
  /** @type {{ parts: { edit: { files: number, bytes: number }, canvas: { files: number, bytes: number } | null, media: { files: number, bytes: number } | null }, limits: typeof FILM_LIMITS, left: { path: string, why: string, part: string }[], render: { name: string, bytes: number, at: string, stale: boolean } | null, shared: { name: string } | null, problem?: string, file?: string }} */
  const out = { parts: { edit, canvas: canvas.files ? canvas : null, media: media.files ? media : null }, limits: FILM_LIMITS, left: parts.left, render, shared };
  /* a film.html alone plays nothing: what it plays is what is shared */
  if (!parts.edit.some((file) => file.name === 'film.html') || parts.edit.filter((file) => !file.name.startsWith('.film/')).length < 2) return { ...out, problem: 'no-film' };
  /* a file the film plays that cannot go (empty, a name the Community does not take, too large): shared without it,
     the film would not play, so it is said before anything is sent, with the file */
  const played = parts.left.find((file) => file.part === 'edit');
  if (played) return { ...out, problem: `left-${played.why}`, file: played.path };
  if (edit.bytes > FILM_LIMITS.bytes) return { ...out, problem: 'too-big' };
  if (edit.files > FILM_LIMITS.files) return { ...out, problem: 'too-many' };
  const secret = await secretIn(parts.edit);
  return secret ? { ...out, problem: 'secret', file: secret } : out;
}

/** What the editor asked to share of a film, read strictly. */
function readFilmRequest(/** @type {unknown} */ raw) {
  const r = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' ? raw : {});
  if (r.agreed !== true) throw wrong('Say first that this film is yours to share.');
  if (!LANGUAGES.includes(r.language)) throw wrong('language: the language the words are written in');
  if (typeof r.name !== 'string' || !SLUG.test(r.name) || r.name.length > 40) throw wrong('The film needs a short name of lowercase letters, digits and dashes.');
  const title = text(r.title, 1, 80), about = text(r.about, 10, 300);
  if (!title) throw wrong('The film needs a title of at most 80 characters.');
  if (!about) throw wrong('The film needs a description of 10 to 300 characters.');
  if (r.category !== undefined && r.category !== null && (typeof r.category !== 'string' || !/^[\w-]{1,30}$/.test(r.category))) throw wrong('category: a short word, as music-video or launch');
  const parts = Array.isArray(r.parts) ? [...new Set(r.parts)] : [];
  if (!parts.includes('edit') || parts.some((part) => !(/** @type {readonly unknown[]} */ (FILM_PARTS)).includes(part))) throw wrong('parts: edit, and canvas or media when chosen');
  const notes = text(r.notes, 1, 500);
  return { language: /** @type {string} */ (r.language), name: /** @type {string} */ (r.name), title, about, ...(r.category ? { category: /** @type {string} */ (r.category) } : {}), parts: FILM_PARTS.filter((part) => parts.includes(part)), ...(notes ? { notes } : {}) };
}

/**
 * Shares a project as a film, in the background, as startShare does: `shareJob(id)` says how far it is. `how.poster`
 * gives the film's poster (a picture's file, or its bytes); `how.duration` its length in milliseconds, asked once the
 * poster is had (drawing the film is how Studio learns how long it is).
 * @param {string} root the project's folder @param {unknown} raw what the editor asked (readFilmRequest)
 * @param {Options & { poster: () => Promise<{ file: string } | { bytes: Uint8Array } | null>, duration: () => Promise<number | null> | number | null }} how
 * @returns {Promise<{ job: string }>}
 */
export async function startFilmShare(root, raw, { fetch: get = fetch, poster, duration }) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  const asked = readFilmRequest(raw);
  const now = Date.now();
  for (const [id, job] of jobs) if (now - job.at > JOB_KEPT_MS) jobs.delete(id);
  const id = randomUUID();
  /** @type {ShareJob & { at: number }} */
  const job = { state: 'preparing', sent: 0, total: 0, at: now };
  jobs.set(id, job);
  void (async () => {
    const parts = await filmParts(root);
    const chosen = asked.parts.flatMap((part) => parts[part]);
    if (!chosen.some((file) => file.name === 'film.html')) throw new HttpError(422, 'There is no film here to share.', { code: 'no-film' });
    const bytes = chosen.reduce((n, file) => n + file.size, 0);
    if (bytes > FILM_LIMITS.bytes) throw new HttpError(422, 'It is more than a shared film may be. Share less of it.', { code: 'too-big' });
    if (chosen.length > FILM_LIMITS.files) throw new HttpError(422, 'It has more files than a shared film may have. Share less of it.', { code: 'too-many' });
    const secret = await secretIn(chosen);
    if (secret) throw new HttpError(422, `${secret} holds what looks like a key. Take it out, then share the film.`, { code: 'secret', item: secret });
    /* each file as it is on disk now, by its SHA-256; two files of one content are sent once */
    const local = new Map();
    const files = [];
    for (const file of chosen) {
      const sha256 = await sha256OfFile(file.file);
      local.set(sha256, { abs: file.file, bytes: file.size });
      files.push({ path: file.name, bytes: file.size, sha256 });
    }
    const picture = await poster();
    if (!picture) throw new HttpError(422, 'The film\'s poster could not be drawn. Open the film, then share it again.', { code: 'poster' });
    /* a cover the person chose may be any picture: sent as a JPEG small enough to be a poster */
    const jpeg = 'file' in picture ? await pictureOf(picture.file, 'image', 0) : Buffer.from(picture.bytes);
    if (jpeg.length > PICTURE_MAX_BYTES) throw new HttpError(422, 'The film\'s poster is too large.', { code: 'poster' });
    const posterFile = { bytes: jpeg.length, sha256: sha256Of(jpeg) };
    local.set(posterFile.sha256, { bytes: jpeg.length, data: jpeg });
    const durationMs = Math.round((await duration()) ?? 0);
    if (!(durationMs >= 1)) throw new HttpError(422, 'The film has no length yet: play it once, then share it.', { code: 'no-film' });
    /* a part with nothing chosen from it is not said: a film that holds no board says no canvas */
    const held = asked.parts.filter((part) => part === 'edit' || parts[part].length);
    const body = { ...asked, parts: held, agreed: true, durationMs, poster: posterFile, files };
    const made = await ask('POST', '/v1/community/films', { key, body, fetch: get, timeoutMs: 120_000 });
    job.submission = made.submission;
    /** @type {{ sha256: string, url: string, headers: Record<string, string> }[]} */
    const uploads = Array.isArray(made.uploads) ? made.uploads : [];
    job.state = 'uploading';
    job.total = uploads.reduce((n, u) => n + (local.get(u.sha256)?.bytes ?? 0), 0);
    const pending = [...uploads];
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
      for (let to = pending.shift(); to; to = pending.shift()) {
        const file = local.get(to.sha256);
        if (!file) throw new HttpError(502, 'OpenFilm\'s service asked for a file that is not part of this film.', { code: 'failed' });
        await put(to, file.data ? { bytes: file.data } : { abs: file.abs }, get, (n) => { job.sent += n; });
      }
    }));
    job.state = 'handing';
    job.submission = (await ask('POST', `/v1/community/submissions/${made.submission.id}/commit`, { key, fetch: get, timeoutMs: 180_000 })).submission;
    /* the name it went out under, kept in the project (its next share, from any computer, is its next version) */
    await mkdir(join(root, '.film'), { recursive: true }).then(() => writeFile(join(root, FILM_SHARED_AS), `${JSON.stringify({ name: asked.name }, null, 2)}\n`)).catch(() => {});
    job.state = 'done';
  })().catch((e) => {
    job.state = 'failed';
    job.error = e instanceof Error ? e.message : String(e);
    const extra = e instanceof HttpError ? /** @type {Record<string, unknown> | undefined} */ (e.extra) : undefined;
    if (typeof extra?.code === 'string') job.code = extra.code;
    if (typeof extra?.item === 'string') job.item = extra.item;
    if (extra?.submission && typeof extra.submission === 'object') job.submission = /** @type {Submission} */ (extra.submission);
  });
  return { job: id };
}

/** Takes back what the person shared: one in review is no longer reviewed, one listed is no longer listed. @param {string} id @param {Options} [o] */
export async function withdrawSubmission(id, { fetch: get } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  if (!/^[\w-]{1,64}$/.test(id)) throw new HttpError(400, 'which submission?');
  const { submission } = await ask('POST', `/v1/community/submissions/${id}/withdraw`, { key, fetch: get, timeoutMs: 60_000 });
  return { submission: /** @type {Submission} */ (submission) };
}

/* ── a skill, workbench or connector ──────────────────────────────────────── */

/** What the Community takes as a skill, workbench or connector (its service's own limits). */
export const CODE_LIMITS = { files: 300, bytes: 30 * MIB, fileBytes: 10 * MIB };
const CODE_KINDS = /** @type {const} */ (['skill', 'workbench', 'connector']);
const GITHUB_REPO = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+?(?:\.git)?\/?$/;
/* a folder of a repository, or its top */
const REPO_PATH = /^(?:[\w.-]+(?:\/[\w.-]+)*)?$/;

/**
 * Every file of a folder that goes with a shared skill, by its path inside it, with its size and SHA-256: dotfiles,
 * `.git` and `node_modules` left out, an empty file left out (nothing to share); a link to somewhere else refused.
 * @param {string} folder @returns {Promise<Array<{ path: string, bytes: number, sha256: string, abs: string }>>}
 */
export async function codeFiles(folder) {
  /** @type {Array<{ path: string, bytes: number, sha256: string, abs: string }>} */
  const out = [];
  let total = 0;
  /** @param {string} dir @param {string} rel */
  const walk = async (dir, rel) => {
    for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
      const abs = join(dir, entry.name), path = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isSymbolicLink()) throw wrong(`${path} is a link to somewhere else: a shared skill holds its own files.`);
      if (entry.isDirectory()) { await walk(abs, path); continue; }
      if (!entry.isFile()) continue;
      const { size } = await stat(abs);
      if (!size) continue;
      if (size > CODE_LIMITS.fileBytes) throw wrong(`${path} is over ${CODE_LIMITS.fileBytes / MIB} MiB.`);
      total += size;
      if (out.length >= CODE_LIMITS.files) throw wrong(`It holds more than ${CODE_LIMITS.files} files.`);
      if (total > CODE_LIMITS.bytes) throw wrong(`It is over ${CODE_LIMITS.bytes / MIB} MiB.`);
      out.push({ path, bytes: size, sha256: await sha256OfFile(abs), abs });
    }
  };
  await walk(folder, '');
  return out;
}

/** What the editor asked to share, read strictly. @param {unknown} raw */
function readCodeRequest(raw) {
  const r = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' ? raw : {});
  if (r.agreed !== true) throw wrong('Say first that this work is yours to share.');
  if (!LANGUAGES.includes(r.language)) throw wrong('language: the language the words are written in');
  if (!CODE_KINDS.includes(r.kind)) throw wrong('kind: a skill, a workbench or a connector');
  if (typeof r.name !== 'string' || !SLUG.test(r.name) || r.name.length > 40) throw wrong('It needs a short name of lowercase letters, digits and dashes.');
  const title = text(r.title, 1, 80), about = text(r.about, 10, 300);
  if (!title) throw wrong('It needs a title of at most 80 characters.');
  if (!about) throw wrong('It needs a description of 10 to 300 characters.');
  let from;
  if (r.from?.kind === 'github') {
    const repo = typeof r.from.repo === 'string' ? r.from.repo.trim() : '';
    const path = typeof r.from.path === 'string' ? /** @type {string} */ (r.from.path).trim().replace(/^\/+|\/+$/g, '') : '';
    const ref = typeof r.from.ref === 'string' && r.from.ref.trim() ? r.from.ref.trim() : undefined;
    if (!GITHUB_REPO.test(repo)) throw wrong('repo: the address of a public repository on GitHub');
    if (!REPO_PATH.test(path) || path.split('/').some((p) => p === '.' || p === '..')) throw wrong('path: a folder in the repository');
    if (ref !== undefined && !/^[\w./-]{1,100}$/.test(ref)) throw wrong('ref: a branch, a tag or a commit');
    from = { kind: /** @type {const} */ ('github'), repo, path, ...(ref ? { ref } : {}) };
  } else if (r.from?.kind === 'folder' && typeof r.from.folder === 'string') from = { kind: /** @type {const} */ ('folder'), folder: r.from.folder };
  else throw wrong('from: a folder of yours, or a repository on GitHub');
  /* what changed (the Community asks for it from the second version on), and the oldest OpenFilm it works in */
  const notes = text(r.notes, 1, 500);
  if (r.minOpenFilm !== undefined && r.minOpenFilm !== null && r.minOpenFilm !== '' && (typeof r.minOpenFilm !== 'string' || !/^\d+\.\d+\.\d+$/.test(r.minOpenFilm))) throw wrong('minOpenFilm: a version of OpenFilm, as 0.5.0');
  const minOpenFilm = typeof r.minOpenFilm === 'string' && r.minOpenFilm ? r.minOpenFilm : null;
  /* `notes` always said, empty when nothing was written: the Community tells this OpenFilm from one before it was asked */
  return { language: /** @type {string} */ (r.language), kind: /** @type {typeof CODE_KINDS[number]} */ (r.kind), name: r.name, title, about, from, notes: notes ?? '', ...(minOpenFilm ? { minOpenFilm } : {}) };
}

/**
 * Shares a skill, workbench or connector, in the background, as startShare does: its folder's files uploaded (those
 * OpenFilm's service lacks), or read by the service from a public GitHub repository at a commit. `from.folder` is a
 * folder on this computer (the server resolves one of the person's own skills to it).
 * @param {unknown} raw @param {Options} [o] @returns {Promise<{ job: string }>}
 */
export async function startCodeShare(raw, { fetch: get = fetch } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  const asked = readCodeRequest(raw);
  const now = Date.now();
  for (const [id, job] of jobs) if (now - job.at > JOB_KEPT_MS) jobs.delete(id);
  const id = randomUUID();
  /** @type {ShareJob & { at: number }} */
  const job = { state: 'preparing', sent: 0, total: 0, at: now };
  jobs.set(id, job);
  void runCodeShare(asked, key, get, job).catch((e) => failed(job, e));
  return { job: id };
}

/**
 * Shares a skill, workbench or connector and waits for it (`openfilm publish --share`): the submission as the service
 * answered it once it is in review (or refused). Throws as startCodeShare's job would fail.
 * @param {unknown} raw @param {Options & { onProgress?: (job: ShareJob) => void }} [o] @returns {Promise<Submission | undefined>}
 */
export async function shareCodeNow(raw, { fetch: get = fetch, onProgress } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  /** @type {ShareJob & { at: number }} */
  const job = { state: 'preparing', sent: 0, total: 0, at: Date.now() };
  await runCodeShare(readCodeRequest(raw), key, get, job, onProgress);
  return job.submission;
}

/** A job that failed, saying why. @param {ShareJob} job @param {unknown} e */
function failed(job, e) {
  job.state = 'failed';
  job.error = e instanceof Error ? e.message : String(e);
  const extra = e instanceof HttpError ? /** @type {Record<string, unknown> | undefined} */ (e.extra) : undefined;
  if (typeof extra?.code === 'string') job.code = extra.code;
  if (extra?.submission && typeof extra.submission === 'object') job.submission = /** @type {Submission} */ (extra.submission);
}

/**
 * A skill's share, start to end. @param {ReturnType<typeof readCodeRequest>} asked @param {string} key
 * @param {typeof fetch} get @param {ShareJob} job @param {(job: ShareJob) => void} [onProgress]
 */
async function runCodeShare(asked, key, get, job, onProgress = () => {}) {
  {
    const words = { language: asked.language, agreed: true, kind: asked.kind, name: asked.name, title: asked.title, about: asked.about,
      notes: asked.notes, ...(asked.minOpenFilm ? { minOpenFilm: asked.minOpenFilm } : {}) };
    if (asked.from.kind === 'github') {
      job.state = 'handing';
      onProgress(job);
      const made = await ask('POST', '/v1/community/code', { key, body: { ...words, from: asked.from }, fetch: get, timeoutMs: 120_000 });
      job.submission = made.submission;
      job.state = 'done';
      onProgress(job);
      return;
    }
    const files = await codeFiles(asked.from.folder);
    const local = new Map(files.map((f) => [f.sha256, f]));
    const made = await ask('POST', '/v1/community/code', { key, body: { ...words, from: { kind: 'upload', files: files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })) } }, fetch: get, timeoutMs: 60_000 });
    job.submission = made.submission;
    /** @type {{ sha256: string, url: string, headers: Record<string, string> }[]} */
    const uploads = Array.isArray(made.uploads) ? made.uploads : [];
    job.state = 'uploading';
    job.total = uploads.reduce((n, u) => n + (local.get(u.sha256)?.bytes ?? 0), 0);
    const pending = [...uploads];
    await Promise.all(Array.from({ length: Math.min(3, pending.length) }, async () => {
      for (let to = pending.shift(); to; to = pending.shift()) {
        const file = local.get(to.sha256);
        if (!file) throw new HttpError(502, 'OpenFilm\'s service asked for a file that is not part of this share.', { code: 'failed' });
        await put(to, { abs: file.abs }, get, (n) => { job.sent += n; onProgress(job); });
      }
    }));
    job.state = 'handing';
    onProgress(job);
    job.submission = (await ask('POST', `/v1/community/submissions/${made.submission.id}/commit`, { key, fetch: get, timeoutMs: 120_000 })).submission;
    job.state = 'done';
    onProgress(job);
  }
}

// ──────────────────────────────────────────────────────────────
//  Tutorials: Markdown, its cover and pictures (kept here as drafts until shared), maybe a film of the Community's
// ──────────────────────────────────────────────────────────────

/** Where the pictures of tutorials being written are kept, each a JPEG by its SHA-256, until they are shared. */
const tutorialDrafts = () => join(sharedHome(), 'drafts', 'tutorial-pictures');
const DRAFT_ID = /^[a-f0-9]{64}$/;

/**
 * A picture for a tutorial being written: any picture, kept here as a JPEG small enough for the Community (as a
 * poster is). → its id (its SHA-256) and size. @param {Uint8Array} bytes
 */
export async function keepTutorialPicture(bytes) {
  if (!bytes.length || bytes.length > 40 * MIB) throw new HttpError(400, 'A picture of at most 40 MB.', { code: 'invalid' });
  const dir = tutorialDrafts();
  await mkdir(dir, { recursive: true });
  const raw = join(dir, `.incoming-${randomUUID()}`);
  await writeFile(raw, bytes);
  try {
    const jpeg = await pictureOf(raw, 'image', 0);
    const id = sha256Of(jpeg);
    await writeFile(join(dir, `${id}.jpg`), jpeg);
    return { id, bytes: jpeg.length };
  } finally { await rm(raw, { force: true }); }
}

/** A kept picture's file, or null. @param {string} id */
export function tutorialPictureFile(id) {
  return DRAFT_ID.test(id) ? join(tutorialDrafts(), `${id}.jpg`) : null;
}

/** What the editor asked to share as a tutorial, read strictly. @param {unknown} raw */
function readTutorialRequest(raw) {
  const r = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' ? raw : {});
  if (r.agreed !== true) throw wrong('Say first that this tutorial is yours to share.');
  if (!LANGUAGES.includes(r.language)) throw wrong('language: the language it is written in');
  if (typeof r.name !== 'string' || !SLUG.test(r.name) || r.name.length > 40) throw wrong('It needs a short name of lowercase letters, digits and dashes.');
  const title = text(r.title, 1, 80), about = text(r.about, 10, 300), body = text(r.body, 50, 50_000);
  if (!title) throw wrong('It needs a title of at most 80 characters.');
  if (!about) throw wrong('It needs a description of 10 to 300 characters.');
  if (!body) throw wrong('Write the tutorial: 50 to 50,000 characters of Markdown.');
  if (typeof r.cover !== 'string' || !DRAFT_ID.test(r.cover)) throw wrong('cover: a picture for it');
  const pictures = Array.isArray(r.pictures) ? r.pictures.map((/** @type {any} */ p) => {
    if (!p || typeof p.id !== 'string' || !DRAFT_ID.test(p.id) || typeof p.as !== 'string' || !/^pictures\/[\w.-]{1,80}\.jpg$/.test(p.as)) throw wrong('pictures: each kept, and named pictures/<name>.jpg');
    return { id: /** @type {string} */ (p.id), as: /** @type {string} */ (p.as) };
  }) : [];
  const tags = Array.isArray(r.tags) ? r.tags.filter((/** @type {unknown} */ t) => typeof t === 'string' && t.trim()).map((/** @type {string} */ t) => t.trim().slice(0, 24)).slice(0, 8) : [];
  const license = r.license === 'CC-BY-4.0' ? 'CC-BY-4.0' : 'CC0-1.0';
  const film = typeof r.film === 'string' && /^example:[a-z0-9][\w.-]{0,99}\/[a-z0-9][\w.-]{0,99}$/.test(r.film) ? r.film : null;
  const notes = text(r.notes, 1, 500);
  return { language: /** @type {string} */ (r.language), name: /** @type {string} */ (r.name), title, about, body, tags, license, cover: /** @type {string} */ (r.cover), pictures, ...(film ? { film } : {}), ...(notes ? { notes } : {}) };
}

/**
 * Shares a tutorial, in the background, as startShare does (`shareJob(id)` says how far it is): its pictures kept here,
 * those the service lacks uploaded, then handed over. @param {unknown} raw @param {Options} [o] @returns {Promise<{ job: string }>}
 */
export async function startTutorialShare(raw, { fetch: get = fetch } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  const asked = readTutorialRequest(raw);
  const now = Date.now();
  for (const [id, job] of jobs) if (now - job.at > JOB_KEPT_MS) jobs.delete(id);
  const id = randomUUID();
  /** @type {ShareJob & { at: number }} */
  const job = { state: 'preparing', sent: 0, total: 0, at: now };
  jobs.set(id, job);
  void (async () => {
    /** @type {Map<string, { abs: string, bytes: number }>} */
    const local = new Map();
    const fileOf = async (/** @type {string} */ draft) => {
      const abs = /** @type {string} */ (tutorialPictureFile(draft));
      const info = await stat(abs).catch(() => null);
      if (!info?.isFile()) throw new HttpError(422, 'A picture of the tutorial is no longer here: put it in again.', { code: 'picture' });
      local.set(draft, { abs, bytes: info.size });
      return { bytes: info.size, sha256: draft };
    };
    const cover = await fileOf(asked.cover);
    const pictures = [];
    for (const p of asked.pictures) pictures.push({ path: p.as, ...(await fileOf(p.id)) });
    const { cover: _cover, pictures: _pictures, ...words } = asked;
    const made = await ask('POST', '/v1/community/tutorials', { key, body: { ...words, agreed: true, cover, pictures }, fetch: get, timeoutMs: 60_000 });
    job.submission = made.submission;
    /** @type {{ sha256: string, url: string, headers: Record<string, string> }[]} */
    const uploads = Array.isArray(made.uploads) ? made.uploads : [];
    job.state = 'uploading';
    job.total = uploads.reduce((n, u) => n + (local.get(u.sha256)?.bytes ?? 0), 0);
    for (const to of uploads) {
      const file = local.get(to.sha256);
      if (!file) throw new HttpError(502, 'OpenFilm\'s service asked for a file that is not part of this tutorial.', { code: 'failed' });
      await put(to, { abs: file.abs }, get, (n) => { job.sent += n; });
    }
    job.state = 'handing';
    job.submission = (await ask('POST', `/v1/community/submissions/${made.submission.id}/commit`, { key, fetch: get, timeoutMs: 120_000 })).submission;
    job.state = 'done';
  })().catch((e) => failed(job, e));
  return { job: id };
}

/** A tutorial the Community lists, its Markdown and where to fetch its pictures for a while; null when it lists none such. */
export async function communityTutorial(/** @type {string} */ owner, /** @type {string} */ name, { fetch: get } = /** @type {Options} */ ({})) {
  if (!MAKER.test(makerName(owner)) || !SLUG.test(name) || name.length > 40) return null;
  try { return (await ask('GET', `/v1/community/tutorials/${makerName(owner)}/${name}`, { fetch: get, timeoutMs: 15_000 })).tutorial ?? null; }
  catch (e) { if (e instanceof HttpError && e.status === 404) return null; throw e; }
}

/**
 * A listed tutorial of the person's, made a draft again to share its next version: its words and Markdown as listed,
 * its cover and pictures fetched (from the addresses OpenFilm's service answered with) and kept here as a new
 * tutorial's are. Null when it is not listed. @param {string} owner @param {string} name @param {Options} [o]
 */
export async function tutorialAgain(owner, name, { fetch: get = fetch } = {}) {
  const t = await communityTutorial(owner, name, { fetch: get });
  if (!t) return null;
  const keepFrom = async (/** @type {string} */ url) => {
    const res = await get(url, { signal: AbortSignal.timeout(60_000) });
    if (!res.ok) throw new HttpError(502, 'A picture of the tutorial could not be fetched. Try again.', { code: 'network' });
    return (await keepTutorialPicture(new Uint8Array(await res.arrayBuffer()))).id;
  };
  const cover = await keepFrom(t.cover);
  const pictures = [];
  for (const p of t.pictures) pictures.push({ id: await keepFrom(p.url), as: String(p.path).replace(/\.(png|webp|jpe?g)$/i, '.jpg') });
  /* a picture kept as a JPEG under another name than it had: the Markdown names it so too */
  let body = String(t.body);
  for (const p of t.pictures) body = body.split(`(${p.path})`).join(`(${String(p.path).replace(/\.(png|webp|jpe?g)$/i, '.jpg')})`);
  return { name: t.name, title: t.title, about: t.about, body, tags: (t.tags ?? []).join(', '), license: t.license === 'CC-BY-4.0' ? 'CC-BY-4.0' : 'CC0-1.0', cover, pictures,
    film: t.film ? `@${String(t.film).replace(/^example:/, '')}` : '', notes: '' };
}

// ──────────────────────────────────────────────────────────────
//  My works: what the person shared, by work (not by submission): its state, its versions, its counts
// ──────────────────────────────────────────────────────────────

/**
 * @typedef {{ id: string, version: number, state: Submission['state'], note?: string, at: string }} WorkVersion
 * @typedef {{
 *   key: string, entry: string | null, kind: 'pack' | 'media' | 'film' | 'tutorial' | 'skill' | 'workbench' | 'connector',
 *   title: string, state: 'listed' | 'reviewing' | 'changes' | 'rejected' | 'withdrawn' | 'uploading', pending: 'reviewing' | 'changes' | 'rejected' | 'uploading' | null,
 *   note: string | null, version: number, at: string, likes: number, comments: number, items: number, versions: WorkVersion[], latest: string
 * }} Work
 * `key`: the thing it is (`packs/…`, `films/…`, `skill:…`, `tutorials/…`, `media/…`); `entry`: its id in the Community
 * (likes, comments, versions, its page), null while it was never listed; `state`: how it stands (`changes`: declined or
 * failed, to change and share again); `pending`: a newer version's, while one is listed; `note`: why it needs changes.
 */

/* a work's id in the Community, from what was shared: the same ids the Community lists it under (cloud community-review.ts) */
function workEntry(/** @type {Submission} */ s) {
  if (s.film) return `example:${s.film.id.replace(/^films\//, '')}`;
  if (s.tutorial) return `tutorial:${s.tutorial.id.replace(/^tutorials\//, '')}`;
  if (s.code) return s.code.id;
  if (s.pack) { const slug = s.pack.id.replace(/^packs\//, ''); return `pack:${slug.split('-')[0]}/${slug}`; }
  return s.items[0] ? `asset:${s.items[0].id}` : null;
}

/**
 * The person's works, newest change first: each submission grouped with the others of the same thing, how it stands,
 * its versions with how each review went, its likes and comments. Not signed in: `{ signedIn: false, works: [] }`.
 * @param {Options} [o] @returns {Promise<{ signedIn: boolean, works: Work[] }>}
 */
/**
 * A work of the person's own, its words in every language and whose each is (theirs, OpenFilm's translation): what
 * 作品管理 edits (`GET /v1/community/works/words`). @param {string} entry @param {Options} [o]
 */
export async function workWords(entry, { fetch: get } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  return (await ask('GET', `/v1/community/works/words?entry=${encodeURIComponent(entry)}`, { key, fetch: get })).words;
}

/**
 * One language of a work's words, written by the person: in their own language its words (no new version), in
 * another theirs in place of OpenFilm's translation ('' gives it back). @param {unknown} body @param {Options} [o]
 */
export async function setWorkWords(body, { fetch: get } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  return (await ask('PUT', '/v1/community/works/words', { key, body, fetch: get })).words;
}

export async function myWorks(o = {}) {
  const { signedIn, submissions } = await mySubmissions(o);
  if (!signedIn) return { signedIn, works: [] };
  const counts = await socialCounts(o).catch(() => ({}));
  /** @type {Map<string, Submission[]>} */
  const by = new Map();
  for (const s of submissions) {
    const key = s.film?.id ?? s.tutorial?.id ?? s.code?.id ?? s.pack?.id ?? s.items[0]?.id;
    if (!key) continue;
    by.set(key, [...(by.get(key) ?? []), s]);
  }
  /** @type {Work[]} */
  const works = [];
  for (const [key, all] of by) {
    const list = [...all].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const latest = /** @type {Submission} */ (list[0]);
    const listed = list.find((s) => s.state === 'approved');
    const gone = !listed && list.some((s) => s.state === 'withdrawn' || s.state === 'withdrawing');
    /* sent back to be changed (or its files did not check out), or not accepted at all: two different things to say */
    const standing = (/** @type {Submission} */ s) => (s.state === 'reviewing' ? 'reviewing' : s.state === 'uploading' ? 'uploading' : s.state === 'declined' || s.state === 'failed' ? 'changes' : s.state === 'rejected' ? 'rejected' : null);
    const latestStanding = standing(latest);
    /* withdrawn submissions of a version never listed are taken back, not a state of the work */
    const live = list.filter((s) => s.state !== 'withdrawn' && s.state !== 'withdrawing');
    if (!live.length && !gone) continue;
    const state = listed ? 'listed' : latestStanding ?? (gone ? 'withdrawn' : 'reviewing');
    const entry = workEntry(latest);
    const kind = latest.film ? 'film' : latest.tutorial ? 'tutorial' : latest.code ? latest.code.kind : latest.pack ? 'pack' : 'media';
    const versionOf = (/** @type {Submission} */ s) => s.film?.version ?? s.tutorial?.version ?? s.code?.version ?? s.items[0]?.version ?? 1;
    const said = entry ? /** @type {Record<string, { likes?: number, comments?: number }>} */ (counts)[entry] : undefined;
    works.push({
      key, entry: listed || gone ? entry : null, kind, title: (listed ?? latest).title, state,
      pending: listed && latest !== listed ? latestStanding : null,
      note: latestStanding === 'changes' || latestStanding === 'rejected' ? latest.note ?? null : null,
      version: versionOf(listed ?? latest), at: latest.updatedAt, likes: said?.likes ?? 0, comments: said?.comments ?? 0,
      items: latest.items.length, latest: latest.id,
      versions: list.map((s) => ({ id: s.id, version: versionOf(s), state: s.state, ...(s.note ? { note: s.note } : {}), at: s.createdAt })),
    });
  }
  return { signedIn, works: works.sort((a, b) => (a.at < b.at ? 1 : -1)) };
}

/** A picture made the account's: cut square from its middle, 512 pixels, a JPEG of at most 2 MB. @param {string} abs */
async function squarePicture(abs) {
  for (const quality of ['3', '6', '10']) {
    const args = ['-v', 'error', '-i', abs, '-frames:v', '1', '-vf', "crop='min(iw,ih)':'min(iw,ih)',scale=512:512", '-f', 'image2pipe', '-vcodec', 'mjpeg', '-pix_fmt', 'yuvj420p', '-q:v', quality, '-'];
    const jpeg = await new Promise((resolve) => { execFile('ffmpeg', args, { encoding: 'buffer', maxBuffer: 16 * MIB, windowsHide: true }, (error, stdout) => resolve(error ? null : stdout)); });
    if (jpeg instanceof Buffer && jpeg.length > 0 && jpeg.length <= 2 * MIB) return jpeg;
  }
  throw new HttpError(422, 'That is not a picture OpenFilm can read.', { code: 'picture' });
}

/**
 * The account's picture in the Community, from any picture: made square, uploaded when the Community lacks it, then
 * the profile's. → the profile as it is now. @param {Uint8Array} bytes @param {Options} [o]
 */
export async function setAvatar(bytes, { fetch: get = fetch } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  if (!bytes.length || bytes.length > 40 * MIB) throw new HttpError(400, 'A picture of at most 40 MB.', { code: 'invalid' });
  const dir = join(sharedHome(), 'drafts');
  await mkdir(dir, { recursive: true });
  const raw = join(dir, `.avatar-${randomUUID()}`);
  await writeFile(raw, bytes);
  let jpeg;
  try { jpeg = await squarePicture(raw); } finally { await rm(raw, { force: true }); }
  const sha256 = sha256Of(jpeg);
  const { upload } = await ask('POST', '/v1/community/profile/avatar', { key, body: { sha256, bytes: jpeg.length }, fetch: get });
  if (upload) await put(upload, { bytes: jpeg }, get, () => {});
  return (await ask('POST', '/v1/community/profile/avatar/commit', { key, body: { sha256 }, fetch: get })).profile;
}

/** The account's picture taken away (its page shows the first letter of its name). → the profile. @param {Options} [o] */
export async function removeAvatar({ fetch: get } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  return (await ask('DELETE', '/v1/community/profile/avatar', { key, fetch: get })).profile;
}
