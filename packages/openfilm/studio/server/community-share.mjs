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
 *   deleteWork(id)                            deletes for good the work one of them is of
 *
 * And a film, a whole project others open as their own: the person picks what of it goes. Its edit always (film.html
 * and every file it plays, with how its subtitles look and the timeline's settings); its canvas when they say so (the
 * boards, with the notes and prompts on them, and the files they show); the rest of its media when they say so. Never
 * its history, its conversations, its logs or its cache.
 *
 *   filmShareable(project)                    what each part holds, and what stands in the way
 *   startFilmShare(project, request, how)     shares it in the background, as startShare does
 *
 * Only the files named are sent, and only once the person said they are theirs to share, each without where it was
 * taken (media-places.mjs). The account's key goes to OpenFilm's service alone; the upload addresses it answers with
 * take one file each and are not kept.
 */
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { clipKind } from '../../src/media-kind.mjs';
import { probe } from './derived.mjs';
import { readable } from './files.mjs';
import { HttpError, asking } from './http.mjs';
import { addPostHere, forgetIndex, POST_BOARDS } from './examples.mjs';
import { forgetEntries } from './community-index.mjs';
import { keptJson } from './community-kept.mjs';
import { isMaterial, materialShareable, prepared, TAKEN_BEFORE } from './community-materials.mjs';
import { providerKey, readSettings } from './keys.mjs';
import { placesIn, withoutPlaces, writtenOver } from './media-places.mjs';
import { idleSignal } from './media-transfer.mjs';
import { serviceUrl } from './providers/common.mjs';
import { listProviders } from './providers/index.mjs';
import { serviceFetch } from './service-fetch.mjs';
import { LIBRARY, libraryRel } from './saved.mjs';
import { SHARED_AS } from './own-packs.mjs';
import { sharedHome, studioHomeDir } from '../../src/locations.mjs';

export { placesIn, takePlacesOut, withoutPlaces } from './media-places.mjs';

/** `text` without the runs at its ends of the characters `edge` takes, one pass each way (an end-anchored regex such as `-+$` scans every run again: quadratic on a long one) */
const trimEnds = (/** @type {string} */ text, /** @type {(c: string) => boolean} */ edge) => {
  let a = 0, b = text.length;
  while (a < b && edge(text[a])) a += 1;
  while (b > a && edge(text[b - 1])) b -= 1;
  return text.slice(a, b);
};

export const MIB = 1024 * 1024;
/** One inclusive video limit for Community films, private screenings and contest entries. */
export const FILM_RENDER_MAX_BYTES = 4096 * MIB;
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
/** @type {Record<string, string>} */
const IMAGE_CODECS = { jpg: 'mjpeg', jpeg: 'mjpeg', png: 'png', webp: 'webp' };
/** A poster or a cover: a JPEG of at most this, and no larger than this picture. */
export const PICTURE_MAX_BYTES = MIB;
const PICTURE_WIDTHS = [1280, 960, 640];
/** The items one share may hold (the service's own limit). */
export const SHARE_MAX_ITEMS = 200;
/** What the Community lists a person's things as: pictures and videos, stickers, music, sounds, and the materials that are more than a media file (community-materials.mjs). */
export const SHARE_KINDS = ['media', 'sticker', 'music', 'sound', 'filter', 'text', 'template', 'effect', 'transition'];
/**
 * Beyond what its media takes, each kind's own (the service's rules): a sticker is a PNG or WebP picture of at most
 * THING_MAX_BYTES and STICKER_MAX_SIDE pixels a side, sent with its size; a sound or a piece of music an M4A or MP3 of
 * at most THING_MAX_BYTES (one of a WAV, or larger, is made into an M4A here), sent with its waveform.
 */
export const THING_MAX_BYTES = 8 * MIB;
const STICKER_EXTS = ['png', 'webp'];
const STICKER_MAX_SIDE = 4096;
const SOUND_EXTS = ['m4a', 'mp3'];
/** The licences a person shares media under: CC0, or CC BY 4.0 (a film using it credits them). */
export const SHARE_LICENSES = ['CC0-1.0', 'CC-BY-4.0'];
export const LANGUAGES = ['en', 'zh-CN', 'ja', 'ko', 'es'];
export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const api = () => serviceUrl('API', 'https://openfilm.dev');

/** @typedef {{ fetch?: typeof fetch }} Options */
/**
 * @typedef {{ name: string, displayName: string, bio: string, avatar: string | null, since: string, pronouns?: string,
 *   headline?: string, location?: string, links?: string[], followers?: number, following?: number }} Profile
 * Who they are in the Community is `@name`; `id`, the account's number inside OpenFilm, is never shown.
 */
/** @typedef {import('../../src/role-parts.mjs').Subject | 'brand'} SubjectKind */
/** @typedef {{ id: string, by?: string, category?: string, subjectKind?: SubjectKind, mediaKinds?: ('image' | 'video' | 'audio')[], state: 'uploading' | 'reviewing' | 'approved' | 'declined' | 'rejected' | 'failed' | 'withdrawing' | 'withdrawn', title: string, items: { id: string, title: string, version: number }[], itemCount?: number, pack?: { id: string, title: string }, film?: { id: string, title: string, version: number }, code?: { id: string, kind: 'skill' | 'workbench' | 'connector', title: string, version: number }, tutorial?: { id: string, title: string, version: number }, review?: string, note?: string, createdAt: string, updatedAt: string }} Submission */
/**
 * @typedef {{ path: string, media: 'video' | 'image' | 'audio' | 'page' | 'style' | null, ext: string, bytes: number, mtimeMs?: number, durationMs: number, name: string, title: string,
 *   problem?: 'no-film' | 'outside' | 'no-look' | 'not-media' | 'nested' | 'format' | 'too-big' | 'too-long' | 'codec' | 'too-large', part?: string, shared?: string }} Shareable
 *   `part`: the folder it is in, inside a pack of one's own shared whole: a part of the pack (a tab over what it holds)
 */

/** The account's key, or null when no one is signed in. */
export async function accountKey() {
  const provider = listProviders().find((p) => p.id === 'openfilm');
  return provider ? providerKey(provider, await readSettings())?.key ?? null : null;
}

export const signInFirst = () => new HttpError(409, 'Sign in to your OpenFilm account first: what you share is published under your name.', { code: 'sign-in' });

/**
 * One call to OpenFilm's service. Its refusals come back as they were said, with their code (`name_taken`,
 * `profile_required`, `not_yours`, `in_progress`, `rate_limited`, `not_configured` …) for the editor's own words.
 * @param {string} method @param {string} path @param {{ key?: string | null, body?: unknown, fetch?: typeof fetch, timeoutMs?: number }} [o]
 */
export async function ask(method, path, { key, body, fetch: get = serviceFetch, timeoutMs = 30_000 } = {}) {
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
  if (res.ok) {
    if (answer === null && res.status !== 204 && (path === '/v1/community/films' || /\/(?:resume|commit|complete)$/.test(path))) throw new HttpError(502, 'Incomplete response from the Community.', { code: 'network' });
    return answer;
  }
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
/** @type {Map<string, Promise<{ profile: Profile | null, reached: boolean }>>} each page being read now, by name */
const profileReads = new Map();
/** Makers' pages kept on this computer between runs: those read last, at most this many. */
const MAKERS_KEPT = 300;

/** @type {{ counts: ReturnType<typeof keptJson>, makers: ReturnType<typeof keptJson> } | null} */
let keeping = null;
/**
 * The counts and makers' pages read before kept in `folder` (community-kept.mjs), from now on and from the last run:
 * those kept then are what is answered at once until they are read again (as if read long ago). The writes still
 * waiting written, as Studio closes: the function it answers.
 * @param {string} folder @returns {() => Promise<unknown>}
 */
export function keepSocialIn(folder) {
  keeping = { counts: keptJson(join(folder, 'community-counts.json')), makers: keptJson(join(folder, 'community-makers.json')) };
  const counts = /** @type {{ items?: unknown } | null} */ (keeping.counts.read());
  if (!counted && counts?.items && typeof counts.items === 'object' && !Array.isArray(counts.items)) {
    counted = { at: 0, items: /** @type {NonNullable<typeof counted>['items']} */ (counts.items) };
  }
  const makers = /** @type {{ profiles?: unknown } | null} */ (keeping.makers.read());
  if (makers?.profiles && typeof makers.profiles === 'object') {
    for (const [name, profile] of Object.entries(makers.profiles)) {
      if (MAKER.test(name) && profile && typeof profile === 'object' && !publicProfiles.has(name)) publicProfiles.set(name, { at: 0, profile: /** @type {Profile} */ (profile) });
    }
  }
  const { counts: c, makers: m } = keeping;
  return () => Promise.all([c.flush(), m.flush()]);
}

/* the makers' pages read, the newest last, as they are kept */
const keepMakers = () => {
  const found = [...publicProfiles].filter(([, v]) => v.profile && v.at > 0).sort(([, a], [, b]) => a.at - b.at).slice(-MAKERS_KEPT);
  keeping?.makers.write({ profiles: Object.fromEntries(found.map(([name, v]) => [name, v.profile])) });
};

/**
 * Anyone's page in the Community, or null when no account has that name (a GitHub author's name has none). Kept a
 * minute; a service that cannot be reached answers what was read before (null: nothing) and is asked again. One read in
 * Studio's last run (keepSocialIn) is answered at once the first time and read again behind.
 * @param {string} asked its name, in any case @param {Options & { now?: number, timeoutMs?: number }} [o] @returns {Promise<Profile | null>}
 */
export async function publicProfile(asked, o = {}) {
  return (await readPublicProfile(asked, o)).profile;
}

/**
 * Anyone's page as publicProfile reads it, and whether the service answered (`reached`): a page tells a name with no
 * account (reached, none) from one not read now (a slow or broken connection), whose page still has Follow.
 * @param {string} asked its name, in any case @param {Options & { now?: number, timeoutMs?: number }} [o]
 * @returns {Promise<{ profile: Profile | null, reached: boolean }>}
 */
export async function readPublicProfile(asked, { fetch: get, now = Date.now(), timeoutMs = 5000 } = {}) {
  const name = makerName(asked);
  if (!MAKER.test(name)) return { profile: null, reached: true };
  const kept = publicProfiles.get(name);
  if (kept && now - kept.at < PROFILE_MAX_AGE_MS) return { profile: kept.profile, reached: true };
  /* asked for again while it is read (a list's card and its page): one read */
  /* kept from the last run (never read in this one): answered at once, read behind */
  const before = kept?.at === 0 && kept.profile ? { profile: kept.profile, reached: true } : null;
  const going = profileReads.get(name);
  if (going) return before ?? going;
  const read = (async () => {
    try {
      const { profile } = await ask('GET', `/v1/community/profiles/${name}`, { fetch: get, timeoutMs });
      publicProfiles.set(name, { at: now, profile: profile ?? null });
      if (profile) keepMakers();
      return { profile: profile ?? null, reached: true };
    } catch (e) {
      if (e instanceof HttpError && e.status === 404) { publicProfiles.set(name, { at: now, profile: null }); return { profile: null, reached: true }; }
      /* not reached: what was read before, however old */
      return { profile: kept?.profile ?? null, reached: false };
    }
  })().finally(() => profileReads.delete(name));
  profileReads.set(name, read);
  return before ?? read;
}

/** How many people's pages one request may ask for (readPublicProfiles). */
export const PROFILES_AT_ONCE = 100;

/**
 * Several people's pages at once, each as readPublicProfile reads it (kept a minute, read together over Studio's one
 * connection to the service): a list's bylines and pictures in one request from the page, not one each, which held
 * every connection the browser opens to Studio while the service was reached (2026-12-11: sixteen makers' pages kept
 * the Community's other reads waiting 1.5 s). By name as asked (lowercased); `unreached`: those the service did not
 * answer now (each with what was read before, if anything).
 * @param {string[]} asked their names @param {Options & { now?: number, timeoutMs?: number }} [o]
 * @returns {Promise<{ profiles: Record<string, Profile | null>, unreached: string[] }>}
 */
export async function readPublicProfiles(asked, o = {}) {
  const names = [...new Set(asked.map(makerName))].filter((name) => MAKER.test(name)).slice(0, PROFILES_AT_ONCE);
  const read = await Promise.all(names.map((name) => readPublicProfile(name, o)));
  /** @type {Record<string, Profile | null>} */
  const profiles = {};
  const unreached = [];
  for (const [i, name] of names.entries()) {
    profiles[name] = read[i]?.profile ?? null;
    if (!read[i]?.reached) unreached.push(name);
  }
  return { profiles, unreached };
}

/**
 * Who follows someone in the Community (`followers`), or whom they follow (`following`): the latest first, 50 at a time,
 * read on from `before` (the last answer's `next`). Signed in, each says whether the person follows them, and which is
 * the person themselves. `unnamed`: how many more there are with no Community page of their own (no name to list them
 * by), as the service says it on the first page.
 * @param {string} asked their name, in any case @param {'followers' | 'following'} which @param {string | null} before @param {Options} [o]
 * @returns {Promise<{ people: Array<{ name: string, displayName: string, avatar: string | null, headline: string | null, following?: boolean, self?: boolean }>, next: string | null, signedIn: boolean, unnamed?: number }>}
 */
export async function people(asked, which, before = null, { fetch: get } = {}) {
  const name = makerName(asked);
  if (!MAKER.test(name)) throw new HttpError(404, 'No one has that name in the Community.');
  const at = typeof before === 'string' && Number.isFinite(Date.parse(before)) ? `?before=${encodeURIComponent(before)}` : '';
  const key = await accountKey();
  /* who the person is, asked beside the list rather than after it: one wait, not two, on a slow connection */
  const me = key ? ask('GET', '/v1/community/profile', { key, fetch: get, timeoutMs: 10_000 }).catch(() => ({ profile: null })) : null;
  const { people: list, next, unnamed: more } = await ask('GET', `/v1/community/profiles/${name}/${which}${at}`, { fetch: get, timeoutMs: 10_000 });
  const shown = Array.isArray(list) ? list : [];
  const unnamed = Number.isSafeInteger(more) && more > 0 ? { unnamed: more } : {};
  if (!key || !shown.length) return { people: shown, next: typeof next === 'string' ? next : null, signedIn: Boolean(key), ...unnamed };
  const [{ following }, mine] = await Promise.all([
    ask('GET', `/v1/community/follows?names=${shown.map((p) => p.name).join(',')}`, { key, fetch: get, timeoutMs: 10_000 }).catch(() => ({ following: [] })),
    me,
  ]);
  const followed = new Set(Array.isArray(following) ? following : []);
  const self = mine?.profile?.name ?? null;
  return {
    people: shown.map((p) => ({ ...p, following: followed.has(p.name), ...(p.name === self ? { self: true } : {}) })),
    next: typeof next === 'string' ? next : null, signedIn: true, ...unnamed,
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

/* an entry of the Community people like, save and comment on: `skill:…`, `example:…`, `pack:…`, `asset:…`, and a post
   (`tutorial:…`, as the service names them) */
const ENTRY = /^(?:skill|example|pack|asset|tutorial):[a-z0-9][\w.-]{0,99}\/[a-z0-9][\w.-]{0,99}$/i;
const entryOf = (/** @type {unknown} */ id) => {
  if (typeof id !== 'string' || !ENTRY.test(id)) throw new HttpError(400, 'Not an entry of the Community.');
  return id;
};
/** @type {{ at: number, items: Record<string, { likes: number, comments: number, remixes?: number, views?: number }> } | null} */
let counted = null;
const COUNTS_MAX_AGE_MS = 30_000;
/**
 * The Community said counts changed (community-live.mjs): these entries' counts now, put in what is kept; none given
 * (any entry's may have), read again when next asked for.
 * @param {Record<string, { likes?: unknown, comments?: unknown, remixes?: unknown, views?: unknown }> | null} items
 */
export function socialChanged(items) {
  if (!items || typeof items !== 'object' || !counted) { counted = null; return; }
  const next = { ...counted.items };
  for (const [entry, c] of Object.entries(items)) {
    if (!c || typeof c !== 'object') continue;
    const likes = Number(c.likes) || 0, comments = Number(c.comments) || 0, remixes = Number(c.remixes) || 0, views = Number(c.views) || 0;
    /* as the service lists them: only entries anyone liked, commented on, made their own, played or saw */
    if (!likes && !comments && !remixes && !views) delete next[entry];
    else next[entry] = { likes, comments, ...(remixes ? { remixes } : {}), ...(views ? { views } : {}) };
  }
  counted = { ...counted, items: next };
}

/**
 * Views of the Community's films and posts (Studio's lib/community-views.ts: a film each time it starts to play;
 * a post each time it is on the screen) sent on to the service, which counts them
 * anonymously: the entries alone, no key, nothing of the person. OPENFILM_NO_STATS sends none; one not sent is let go.
 * @param {unknown} body `{ ids }` @param {Options} [o]
 */
export async function sendViews(body, { fetch: get } = {}) {
  if (process.env.OPENFILM_NO_STATS) return;
  const asked = body && typeof body === 'object' ? /** @type {{ ids?: unknown }} */ (body).ids : null;
  const ids = Array.isArray(asked) ? asked.filter((id) => typeof id === 'string' && ENTRY.test(id) && /^(?:example|tutorial):/i.test(id)).slice(0, 50) : [];
  if (!ids.length) return;
  await ask('POST', '/v1/community/views', { body: { ids }, fetch: get, timeoutMs: 8000 }).catch(() => {});
}

/** @type {Promise<Record<string, { likes: number, comments: number }>> | null} the counts being read now */
let countsReading = null;
/**
 * For each entry of the Community people liked or commented on, how many did; kept half a minute (until the Community
 * says they changed). Past that, what was read is answered at once and read again behind (a page waited on the service
 * for counts it had just shown), what was read in Studio's last run too (keepSocialIn); with nothing read, or the
 * counts let go (a like), the read is waited for. Unreachable: what was read before, else none.
 * @param {Options & { now?: number }} [o] @returns {Promise<Record<string, { likes: number, comments: number }>>}
 */
export async function socialCounts({ fetch: get, now = Date.now() } = {}) {
  if (counted && now - counted.at < COUNTS_MAX_AGE_MS) return counted.items;
  const read = countsReading ??= (async () => {
    try {
      const { items } = await ask('GET', '/v1/community/social', { fetch: get, timeoutMs: 8000 });
      counted = { at: now, items: items && typeof items === 'object' ? items : {} };
      keeping?.counts.write({ items: counted.items });
    } catch { /* not reached: what was read before */ }
    return counted?.items ?? {};
  })().finally(() => { countsReading = null; });
  return counted ? counted.items : read;
}

/**
 * What the person liked in the Community. Not signed in: `{ signedIn: false, liked: [] }`.
 * @param {Options} [o] @returns {Promise<{ signedIn: boolean, liked: string[] }>}
 */
export async function socialMine({ fetch: get } = {}) {
  const key = await accountKey();
  if (!key) return { signedIn: false, liked: [] };
  const { liked } = await ask('GET', '/v1/community/social/mine', { key, fetch: get, timeoutMs: 10_000 });
  return { signedIn: true, liked: Array.isArray(liked) ? liked : [] };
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

/**
 * Whether the person takes part in one of the Community's activities, and how many do; POST takes part, DELETE takes it
 * back. Where one hands in a film of theirs and its post elsewhere, `body` has both, and the answer says which they are.
 * @param {unknown} id @param {'GET' | 'POST' | 'DELETE'} method @param {unknown} [body] `{ film, link }` @param {Options} [o]
 */
export async function activityJoin(id, method, body, { fetch: get } = {}) {
  if (typeof id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(id)) throw new HttpError(404, 'No such activity.');
  const key = await accountKey();
  if (!key) { if (method === 'GET') return { joined: false, count: null, film: null, link: null }; throw signInFirst(); }
  const handed = /** @type {any} */ (body) ?? {};
  const { joined, count, film, link } = await ask(method, `/v1/community/activities/${id}/join`, { key, fetch: get, timeoutMs: 10_000, ...(method === 'POST' && typeof handed.link === 'string' ? { body: { film: String(handed.film ?? '').slice(0, 300), link: handed.link.slice(0, 600) } } : {}) });
  return { joined: Boolean(joined), count: Number.isInteger(count) ? count : null, film: typeof film === 'string' ? film : null, link: typeof link === 'string' ? link : null };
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
  const { id, body: words, parent, pictures } = /** @type {Record<string, unknown>} */ (body && typeof body === 'object' ? body : {});
  /* the pictures it shows, each given first (keepCommentPicture), by SHA-256 */
  const shown = Array.isArray(pictures) ? pictures.filter((p) => typeof p === 'string' && /^[a-f0-9]{64}$/.test(p)).slice(0, 4) : [];
  const entry = entryOf(id);
  const key = await accountKey();
  if (!key) throw signInFirst();
  const { comment } = await ask('POST', '/v1/community/comments', { key, fetch: get, body: { id: entry, body: typeof words === 'string' ? words : '', ...(typeof parent === 'string' ? { parent } : {}), ...(shown.length ? { pictures: shown } : {}) }, timeoutMs: 10_000 });
  counted = null;
  return { comment };
}

/**
 * Likes a comment, or not (a post's comments are put in order by their likes).
 * @param {unknown} comment @param {boolean} on @param {Options} [o] @returns {Promise<{ liked: boolean, likes: number }>}
 */
export async function setCommentLike(comment, on, { fetch: get } = {}) {
  if (typeof comment !== 'string' || !/^[0-9a-f-]{36}$/i.test(comment)) throw new HttpError(404, 'No such comment.');
  const key = await accountKey();
  if (!key) throw signInFirst();
  const { liked, likes } = await ask(on ? 'PUT' : 'DELETE', `/v1/community/comment-likes?comment=${comment}`, { key, fetch: get, timeoutMs: 10_000 });
  return { liked: Boolean(liked), likes: Number(likes) || 0 };
}

/**
 * Which of an entry's comments the person liked; none when they are not signed in (or the service is one of before).
 * @param {unknown} id @param {Options} [o] @returns {Promise<{ liked: string[] }>}
 */
export async function likedComments(id, { fetch: get } = {}) {
  const entry = entryOf(id);
  const key = await accountKey();
  if (!key) return { liked: [] };
  try {
    const { liked } = await ask('GET', `/v1/community/comments/liked?id=${encodeURIComponent(entry)}`, { key, fetch: get, timeoutMs: 10_000 });
    return { liked: Array.isArray(liked) ? liked.filter((x) => typeof x === 'string') : [] };
  } catch (e) { if (e instanceof HttpError && (e.status === 404 || e.status === 401)) return { liked: [] }; throw e; }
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
  const { notifications: list, unread } = await ask('GET', '/v1/community/notifications?with=award,contest', { key, fetch: get, timeoutMs: 10_000 });
  return { signedIn: true, notifications: Array.isArray(list) ? list : [], unread: Number(unread) || 0 };
}

/** How many of the person's notifications are unread (none: not signed in, or the service not reached). @param {Options} [o] */
export async function unreadNotifications({ fetch: get } = {}) {
  const key = await accountKey();
  if (!key) return { signedIn: false, unread: 0 };
  try {
    const { unread } = await ask('GET', '/v1/community/notifications/unread?with=award,contest', { key, fetch: get, timeoutMs: 8000 });
    return { signedIn: true, unread: Number(unread) || 0 };
  } catch { return { signedIn: true, unread: 0 }; }
}

/** Marks the person's notifications read: these (`ids`), or all. @param {unknown} body @param {Options} [o] */
export async function readNotifications(body, { fetch: get } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  const ids = Array.isArray(/** @type {any} */ (body)?.ids) ? /** @type {any} */ (body).ids.filter((/** @type {unknown} */ x) => typeof x === 'string').slice(0, 200) : undefined;
  const { unread } = await ask('POST', '/v1/community/notifications/read?with=award,contest', { key, fetch: get, body: ids ? { ids } : {}, timeoutMs: 8000 });
  return { unread: Number(unread) || 0 };
}

/** A name for an item from its file's: what of it is Latin letters and digits, as a slug; '' when none of it is. */
export function slugOf(/** @type {string} */ words) {
  return trimEnds(trimEnds(words.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-'), (c) => c === '-').slice(0, 40), (c) => c === '-');
}

/*
 * What a folder of the library was shared under, kept in it (SHARED_AS; hidden: never shared itself): its pack's name and its
 * files' names, so that sharing it again, from any computer it is on, is its next version, whatever its titles say now
 * (a name made from a title in no Latin letters, or from a title changed since, would be another work).
 */
/** @typedef {{ pack?: string, items: Record<string, string>, singles?: Record<string, { pack: string, name: string }> }} SharedNames */
/** @returns {Promise<SharedNames>} */
async function sharedAs(/** @type {string} */ dir) {
  try {
    const kept = JSON.parse(await readFile(join(dir, SHARED_AS), 'utf8'));
    const items = kept?.items && typeof kept.items === 'object' ? Object.fromEntries(Object.entries(kept.items).filter(([, v]) => typeof v === 'string' && SLUG.test(v))) : {};
    const singles = kept?.singles && typeof kept.singles === 'object' ? Object.fromEntries(Object.entries(kept.singles).filter(([, v]) =>
      typeof v?.name === 'string' && SLUG.test(v.name) && typeof v.pack === 'string' && SLUG.test(v.pack))) : undefined;
    return { ...(typeof kept?.pack === 'string' && SLUG.test(kept.pack) ? { pack: kept.pack } : {}), items, ...(singles ? { singles } : {}) };
  } catch { return { items: {} }; }
}
/* what a share went out as, kept beside its files (a folder that cannot be written keeps nothing: it is only shared
   again as a new work) */
async function keepSharedAs(/** @type {string} */ dir, /** @type {Partial<SharedNames>} */ patch) {
  const was = await sharedAs(dir);
  const next = { ...was, ...(patch.pack ? { pack: patch.pack } : {}), items: { ...was.items, ...patch.items },
    ...(patch.singles ? { singles: { ...was.singles, ...patch.singles } } : {}) };
  await writeFile(join(dir, SHARED_AS), `${JSON.stringify(next, null, 2)}\n`).catch(() => {});
}

/**
 * A file of the library as it would be shared: what kind of media it is, its size and length, and a name and a title
 * from its file's. `problem` says why the Community would not take it as it is.
 * @param {string} library the library's folder @param {string} path its `saved/…` path
 * @param {string} [category] what it is shared as, for a material that is more than a media file @returns {Promise<Shareable>}
 */
export async function shareable(library, path, category) {
  const rel = libraryRel(path);
  const ext = extname(rel).slice(1).toLowerCase();
  const title = basename(rel, extname(rel)).replace(/[_-]+/g, ' ').trim().slice(0, 60) || 'Untitled';
  /** @type {Shareable} */
  const out = { path, media: null, ext, bytes: 0, durationMs: 0, name: slugOf(basename(rel, extname(rel))), title };
  if (rel && isMaterial(category)) return { ...out, ...await materialShareable(readable(library, rel), category) };
  const info = rel ? await stat(readable(library, rel)).catch(() => null) : null;
  const kind = clipKind(rel);
  const media = kind === 'video' ? 'video' : kind === 'still' ? 'image' : kind === 'sound' ? 'audio' : null;
  /* a folder is a bundle (a clip with what it loads) or a place: neither is a plain media file */
  if (!info?.isFile() || !media) return { ...out, problem: 'not-media' };
  const rule = SHARE_MEDIA[media];
  out.media = media;
  out.bytes = info.size;
  out.mtimeMs = info.mtimeMs;
  if (!(/** @type {readonly string[]} */ (rule.exts)).includes(ext)) return { ...out, problem: 'format' };
  if (info.size > rule.maxBytes) return { ...out, problem: 'too-big' };
  const facts = await probe(library, rel).catch(() => null);
  if (!facts || (media === 'audio' ? !facts.audio || facts.width : !facts.width || !facts.height)) return { ...out, problem: 'format' };
  if (media === 'image' && facts.codec !== IMAGE_CODECS[ext]) return { ...out, problem: 'format' };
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
 * @param {string} library @param {string[]} paths @param {string} [category] @returns {Promise<{ items: Shareable[], folder?: string, pack?: string, overflow?: true }>}
 */
export async function shareables(library, paths, category) {
  /** @type {Shareable[]} */
  const items = [];
  // A folder and a file inside it can both be selected. Probe each file once and stop after the first excess item.
  paths = [...new Set(paths)];
  const seen = new Set();
  const add = (/** @type {Shareable} */ item) => { seen.add(item.path); items.push(item); };
  let folder;
  for (const path of paths) {
    if (items.length > SHARE_MAX_ITEMS) break;
    if (seen.has(path)) continue;
    const rel = libraryRel(path);
    const abs = rel ? readable(library, rel) : library;
    const isFolder = (await stat(abs).catch(() => null))?.isDirectory() && !(await stat(join(abs, 'saved.json')).catch(() => null));
    if (!isFolder) { add(await shareable(library, path, category)); continue; }
    if (paths.length === 1 && rel) folder = basename(rel);
    for (const name of (await readdir(abs)).sort()) {
      if (items.length > SHARE_MAX_ITEMS) break;
      if (name.startsWith('.') || seen.has(`${path}/${name}`)) continue;
      const one = await shareable(library, `${path}/${name}`);
      if (one.problem !== 'not-media') { add(one); continue; }
      const inner = join(abs, name);
      const innerIs = await stat(inner).catch(() => null);
      /* a file that is no picture, video or sound: said, so nothing is left out unseen */
      if (!innerIs?.isDirectory()) { add(one); continue; }
      /* a clip saved here (its bundle) is not the pack's */
      if (await stat(join(inner, 'saved.json')).catch(() => null)) continue;
      /* Files can combine one imported pack (first path) with individual library
         files. Keep its sections, without recursing into other selected folders. */
      if (paths.length !== 1 && !(category === 'media' && path === paths[0])) { add({ ...one, problem: 'nested' }); continue; }
      /* the folder asked for alone (a pack of one's own): each folder in it is a part of the pack, its media in it */
      for (const each of (await readdir(inner)).sort()) {
        if (items.length > SHARE_MAX_ITEMS) break;
        if (each.startsWith('.') || seen.has(`${path}/${name}/${each}`)) continue;
        const part = await shareable(library, `${path}/${name}/${each}`);
        if (part.problem !== 'not-media') { add({ ...part, part: name }); continue; }
        const deeper = await stat(join(inner, each)).catch(() => null);
        if (deeper?.isDirectory() && await stat(join(inner, each, 'saved.json')).catch(() => null)) continue;
        add({ ...part, part: name, ...(deeper?.isDirectory() ? { problem: 'nested' } : {}) });
      }
    }
  }
  /* what each was shared as before (kept beside it), and the pack's, so that this share is their next version */
  const overflow = items.length > SHARE_MAX_ITEMS;
  if (overflow) items.length = SHARE_MAX_ITEMS;
  const asked = paths.length === 1 && folder ? await sharedAs(readable(library, libraryRel(paths[0] ?? ''))) : null;
  const media = !category || category === 'media';
  let pack = asked?.pack;
  const kept = new Map();
  for (const it of items) {
    // New packs keep section files relative to the pack. A section can be shared separately under a different name.
    const member = asked?.items[it.path.slice(paths[0].length + 1)];
    if (asked?.pack && member) { it.shared = member; continue; }
    if (media && !asked?.pack && (folder || paths.length !== 1)) continue;
    const rel = libraryRel(it.path);
    const dir = rel ? join(library, rel, '..') : library;
    if (!kept.has(dir)) kept.set(dir, await sharedAs(dir));
    const names = kept.get(dir);
    const single = media && !folder ? names.singles?.[basename(rel)] : undefined;
    if (single?.pack) { pack = single.pack; it.shared = single.name; }
    // Older packs kept their section files' names in each section folder.
    else if ((!media || (asked?.pack && !names.pack)) && names.items[basename(rel)]) it.shared = names.items[basename(rel)];
  }
  return { items, ...(overflow ? { overflow: true } : {}), ...(folder ? { folder } : {}), ...(pack ? { pack } : {}) };
}

/** A JPEG of a video's frame a second in (or its first), or of a picture, small enough to be a poster or a cover. */
export async function pictureOf(/** @type {string} */ abs, /** @type {'video' | 'image'} */ media, /** @type {number} */ durationMs) {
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

/** A folder for what one share makes to send, not made yet. */
const sharingFolder = () => join(tmpdir(), `openfilm-share-${randomUUID()}`);

/**
 * A sound as the Community lists one: an M4A (AAC) small enough to be one of its files (THING_MAX_BYTES), as good as
 * that leaves room for (192 kb/s at most, 64 at least), made in a folder of its own that the caller removes.
 * @param {string} abs @param {number} durationMs @returns {Promise<{ dir: string, abs: string, bytes: number }>}
 */
export async function soundAsM4a(abs, durationMs) {
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-share-'));
  const out = join(dir, 'sound.m4a');
  const kbps = Math.max(64, Math.min(192, Math.floor((THING_MAX_BYTES * 8 * 0.94) / Math.max(1, durationMs / 1000) / 1000)));
  const made = await new Promise((resolve) => {
    execFile('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', abs, '-vn', '-map_metadata', '-1', '-c:a', 'aac', '-b:a', `${kbps}k`, '-movflags', '+faststart', out],
      { windowsHide: true, timeout: 300_000 }, (error) => resolve(!error));
  });
  const bytes = made ? (await stat(out).catch(() => null))?.size ?? 0 : 0;
  if (!bytes || bytes > THING_MAX_BYTES) {
    await rm(dir, { recursive: true, force: true });
    throw new HttpError(422, 'This sound could not be made small enough to share (8 MB).', { code: 'too-big' });
  }
  return { dir, abs: out, bytes };
}

/** A sound's waveform as the Community's are drawn (its assets/scripts/build.mjs): white on clear, 960 × 80, a PNG. */
export async function waveOf(/** @type {string} */ abs) {
  const png = await new Promise((resolve) => {
    execFile('ffmpeg', ['-v', 'error', '-nostdin', '-i', abs, '-filter_complex', 'showwavespic=s=960x80:colors=white', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'],
      { encoding: 'buffer', maxBuffer: 4 * MIB, windowsHide: true, timeout: 120_000 }, (error, stdout) => resolve(error ? null : stdout));
  });
  if (!(png instanceof Buffer) || !png.length || png.length > PICTURE_MAX_BYTES) throw new HttpError(422, 'No waveform could be drawn from this sound.', { code: 'format' });
  return png;
}

export const sha256Of = (/** @type {Uint8Array} */ bytes) => createHash('sha256').update(bytes).digest('hex');
/** each file's SHA-256 as it was read, by its path, size and time written: a share again (one that broke off, a next
    version) does not read a gigabyte through anew */
const hashed = new Map();
/**
 * A file's SHA-256, read through once, never held whole; known again while the file is as it was. `sent`: as it goes to
 * the Community, without where it was taken (media-places.mjs), the file itself left as it is.
 * @param {string} abs @param {{ sent?: boolean }} [o] @returns {Promise<string>}
 */
export async function sha256OfFile(abs, { sent = false } = {}) {
  const info = await stat(abs).catch(() => null);
  const key = info ? `${sent ? 'sent' : ''}\0${abs}\0${info.size}\0${info.mtimeMs}\0${info.ctimeMs}\0${info.ino}` : null;
  const kept = key ? hashed.get(key) : undefined;
  if (kept) return kept;
  const places = sent ? await placesIn(abs) : [];
  const hash = createHash('sha256');
  if (!sent || places.length) for await (const chunk of writtenOver(createReadStream(abs), places)) hash.update(chunk);
  const sha256 = sent && !places.length ? await sha256OfFile(abs) : hash.digest('hex');
  if (key) { if (hashed.size >= 20_000) hashed.clear(); hashed.set(key, sha256); }
  return sha256;
}

/**
 * How far a share is, as its editor and the sidebar show it. `state`: preparing, uploading (`sent` of `total` bytes),
 * handing over, done, failed, or cancelled by the person (cancelShare). While preparing, `doing` says what: making a
 * film's render (`rendering`, 0 to 1), looking whether a film opens for one who makes it their own (`checking`), reading
 * its files (`read` of `files`), cutting a film's render for streaming (`encoding`, 0 to 1), asking the service which
 * files it lacks. Failed: why (`error`), its code, the file it names (`item`) and more of why (`detail`). `kind` and
 * `title`: what is shared; `began`, `ended`: when (ms).
 * @typedef {{ state: 'preparing' | 'uploading' | 'handing' | 'done' | 'failed' | 'cancelled', sent: number, total: number, submission?: Submission, error?: string, code?: string, item?: string, detail?: string,
 *   kind?: ShareKind, title?: string, reconnecting?: boolean, doing?: 'rendering' | 'checking' | 'shrinking' | 'reading' | 'encoding' | 'asking', rendering?: number, shrinking?: number, read?: number, files?: number, encoding?: number, began?: number, ended?: number }} ShareJob
 * @typedef {'pack' | 'code' | 'tutorial' | 'film'} ShareKind
 */
/** @type {Map<string, ShareJob & { at: number, away?: boolean }>} */
export const jobs = new Map();
export const JOB_KEPT_MS = 60 * 60_000;
/** how long a share done is still listed (shareJobs): the sidebar of every window hears it ended */
export const DONE_LISTED_MS = 2 * 60_000;
/** @type {Map<string, () => Promise<{ job: string }>>} each share begun again as it was asked (shareAgain) */
const agains = new Map();
/** @type {Map<string, AbortController>} each share's stop, pulled when the person cancels it (cancelShare) */
const stops = new Map();

/**
 * `get` as one share sends with it: each of its requests stops once the share is cancelled, whatever stop of its own
 * it has besides (a timeout). @param {typeof fetch} get @param {AbortSignal} signal @returns {typeof fetch}
 */
function stoppable(get, signal) {
  return /** @type {typeof fetch} */ ((url, init = {}) => {
    if (signal.aborted) return Promise.reject(cancelled());
    const own = init.signal;
    if (!own) return get(url, { ...init, signal });
    const both = new AbortController();
    const stop = () => both.abort();
    if (own.aborted || signal.aborted) both.abort();
    else { own.addEventListener('abort', stop, { once: true }); signal.addEventListener('abort', stop, { once: true }); }
    return get(url, { ...init, signal: both.signal });
  });
}

/**
 * A share's job, begun: listed at once as preparing. `again`: the same share begun anew, for one that fails. `get`:
 * what it sends with, given back as `get` made to stop when the share is cancelled, with the share's own `signal`.
 * @param {ShareKind} kind @param {string | undefined} title @param {() => Promise<{ job: string }>} again @param {typeof fetch} [get]
 */
export function newJob(kind, title, again, get = fetch) {
  const now = Date.now();
  for (const [id, job] of jobs) if (job.ended && now - job.ended > JOB_KEPT_MS) { jobs.delete(id); agains.delete(id); stops.delete(id); }
  const id = randomUUID();
  /** @type {ShareJob & { at: number }} */
  const job = { state: 'preparing', sent: 0, total: 0, at: now, kind, ...(title ? { title } : {}), began: now };
  const stop = new AbortController();
  jobs.set(id, job);
  agains.set(id, again);
  stops.set(id, stop);
  /* the request that began it, kept until it ends (http.mjs asking) */
  const request = asking.getStore();
  // A replay gets a new UI job id but keeps its private publication directory across restarts.
  const previous = /** @type {{ filmSession?: unknown }} */ (request?.body)?.filmSession;
  const session = typeof previous === 'string' && /^[a-f0-9-]{36}$/.test(previous) ? previous : id;
  if (request?.method === 'POST' && request.body !== undefined) {
    const body = kind === 'film' ? { .../** @type {object} */ (request.body), filmSession: session } : request.body;
    keepShare(id, { path: request.path, body });
  }
  return { id, session, saved: kept.get(id)?.written, job, signal: stop.signal, get: stoppable(get, stop.signal) };
}

/*
 * Each share on its way kept in Studio's home as the request that began it (its path and body) and whose account sent
 * it, until it ends: a Studio stopped before then (the app quit, restarted for an update, or gone) begins it again as it
 * was asked once it has started again (resumeShares), the files the Community has already not sent again. River,
 * 2026-12-11: a film published again was left uploading in the creator studio for good once the app had quit.
 */
export const publicationHome = (/** @type {string} */ session, /** @type {string} */ key, /** @type {string} */ identity) =>
  join(studioHomeDir(), 'film-publications', createHash('sha256').update(JSON.stringify([api(), session, accountOf(key), identity])).digest('hex'));

const keptShares = () => join(studioHomeDir(), 'shares');
/** how long a share kept is begun again after: one older is let go */
export const RESUME_WITHIN_MS = 7 * 24 * 3_600_000;
/** @type {Map<string, { request: { path: string, body: unknown }, written: Promise<void> }>} each share's request, as it is kept */
const kept = new Map();
/* Studio stopping: a share it cuts off is kept as it was, not let go as one that failed (one done is let go still) */
let holding = false;
/** whose account a key is, as a share keeps it: not the key */
const accountOf = (/** @type {string} */ key) => createHash('sha256').update(key).digest('hex').slice(0, 16);

/** A share's request kept (its file written once the account is known). @param {string} id @param {{ path: string, body: unknown }} request */
function keepShare(id, request) {
  const written = (async () => {
    const key = await accountKey();
    if (!key) return;
    await mkdir(keptShares(), { recursive: true });
    const record = { path: request.path, body: request.body, account: accountOf(key), at: new Date().toISOString() };
    /* whole or not at all: written aside, then put in its place */
    const file = join(keptShares(), `${id}.json`);
    await writeFile(`${file}.part`, JSON.stringify(record), { mode: 0o600 });
    await rename(`${file}.part`, file);
  })().catch(() => {});
  kept.set(id, { request, written });
}

/**
 * A share ended: its request let go, not to be begun again when Studio starts. `asked`: kept in memory still, for the
 * person to begin it again as it was asked (shareAgain: one that failed). @param {string} id @param {{ asked?: boolean }} [o]
 */
function forgetShare(id, { asked = false } = {}) {
  const was = kept.get(id);
  if (!was) return;
  if (!asked) kept.delete(id);
  void was.written.then(() => rm(join(keptShares(), `${id}.json`), { force: true })).catch(() => {});
}

/** The id a job is listed under. @param {ShareJob} job */
const idOf = (job) => { for (const [id, j] of jobs) if (j === job) return id; return null; };

/** Studio is stopping: the shares it cuts off stay kept, to be begun again when it starts (server.mjs shutDown). */
export function holdShares(on = true) { holding = on; }

/**
 * The shares a Studio had on their way when it stopped, begun again as they were asked: `post(path, body)` sends the
 * request that began each to this Studio again, and the share it begins keeps itself. Each is let go once sent, or
 * refused (an HttpError: its project gone, say); one Studio did not answer stays for its next start. Only the account
 * signed in now's: another's waits for it, and one kept longer than RESUME_WITHIN_MS (or not readable) is let go.
 * Answers how many were begun again.
 * @param {(path: string, body: unknown) => Promise<void>} post @param {number} [now]
 */
export async function resumeShares(post, now = Date.now()) {
  const drafts = join(studioHomeDir(), 'film-publications');
  for (const name of await readdir(drafts).catch(() => [])) {
    if (!/^[a-f0-9]{64}$/.test(name)) continue;
    const folder = join(drafts, name);
    const info = await stat(folder).catch(() => null);
    if (info && now - info.mtimeMs > RESUME_WITHIN_MS) await rm(folder, { recursive: true, force: true }).catch(() => {});
  }
  const dir = keptShares();
  const names = (await readdir(dir).catch(() => [])).filter((name) => name.endsWith('.json'));
  if (!names.length) return 0;
  const key = await accountKey();
  const account = key ? accountOf(key) : null;
  let begun = 0;
  const resumed = new Set();
  for (const name of names) {
    // Startup recovery runs after the UI is usable. Never replay a share begun in this process.
    const live = jobs.get(name.slice(0, -5));
    if (live && !live.ended) continue;
    const file = join(dir, name);
    const record = await readFile(file, 'utf8').then((text) => JSON.parse(text)).catch(() => null);
    const fit = record && typeof record.path === 'string' && record.path.startsWith('/api/') && typeof record.account === 'string'
      && now - Date.parse(record.at) < RESUME_WITHIN_MS;
    if (!fit) { await rm(file, { force: true }); continue; }
    if (record.account !== account) continue;
    const session = record.body?.filmSession;
    if (session && resumed.has(session)) { await rm(file, { force: true }); continue; }
    try {
      await post(record.path, record.body);
      if (session) resumed.add(session);
      begun += 1;
    } catch (e) {
      console.warn(`a share on its way when Studio stopped was not begun again: ${e instanceof Error ? e.message : String(e)}`);
      if (!(e instanceof HttpError)) continue;
    }
    await rm(file, { force: true });
  }
  return begun;
}

const cancelled = () => new HttpError(409, 'The share was cancelled.', { code: 'cancelled' });
/** Whether `e` is a share's work stopping as it was cancelled: not tried again, not a failure. @param {unknown} e */
export const isCancelled = (e) => e instanceof HttpError && /** @type {{ code?: unknown } | undefined} */ (e.extra)?.code === 'cancelled';

/** Throws once a share is cancelled: its work stops at the next step instead of going on unseen. @param {AbortSignal} signal */
export function goOn(signal) {
  if (signal.aborted) throw cancelled();
}

/** `made`, or the share's cancelling, whichever is first (work it waits on that goes on for another, as a film's cut). @template T @param {Promise<T>} made @param {AbortSignal} signal @returns {Promise<T>} */
export function unlessCancelled(made, signal) {
  if (signal.aborted) return Promise.reject(cancelled());
  return new Promise((resolve, reject) => {
    const stop = () => reject(cancelled());
    signal.addEventListener('abort', stop, { once: true });
    made.then((v) => { signal.removeEventListener('abort', stop); resolve(v); }, (e) => { signal.removeEventListener('abort', stop); reject(e); });
  });
}

/** A share ended, done. @param {ShareJob} job */
export function jobDone(job) {
  job.state = 'done';
  delete job.doing;
  job.ended = Date.now();
  const id = idOf(job);
  if (id) forgetShare(id);
}

/** How many shares are on their way now (preparing, sending, handing over): quitting or restarting Studio would stop them. */
export const sharesRunning = () => [...jobs.values()].filter((job) => job.state !== 'done' && job.state !== 'failed' && job.state !== 'cancelled').length;

/** A job as it is told. @param {ShareJob & { at: number, away?: boolean }} job */
const shownJob = ({ at: _at, away: _away, ...shown }) => shown;

/** How far a share is; null for one this Studio does not know (it was restarted since: the submissions say the rest). */
export function shareJob(/** @type {string} */ id) {
  const job = jobs.get(id);
  return job ? shownJob(job) : null;
}

/**
 * The shares this Studio knows, newest first, as the sidebar shows them: those on their way, those that failed until
 * put away, and those done in the last DONE_LISTED_MS.
 */
export function shareJobs(now = Date.now()) {
  return [...jobs].filter(([, job]) => !job.away && (job.state !== 'done' || now - (job.ended ?? now) < DONE_LISTED_MS))
    .sort(([, a], [, b]) => b.at - a.at).map(([id, job]) => ({ id, ...shownJob(job) }));
}

/** A share that ended put out of the list (its card closed); one on its way stays. @param {string} id */
export function putShareAway(id) {
  const job = jobs.get(id);
  if (!job) throw new HttpError(404, 'no such share');
  if (job.state === 'done' || job.state === 'failed' || job.state === 'cancelled') job.away = true;
  return { id, ...shownJob(job) };
}

/**
 * A share on its way stopped by the person (River, 2026-12-06: every kind of share runs in the background and can be cancelled on its way):
 * whatever it was doing stops (a render made for it, its cut, its uploads), it leaves the list, and what the service
 * was told of it (a submission waiting for its files) is taken back, so nothing of it is left half there. Once it is
 * being handed over it can no longer be stopped: the Community may have it already. One that failed is put away.
 * @param {string} id @param {Options} [o]
 */
export function cancelShare(id, { fetch: get = fetch } = {}) {
  const job = jobs.get(id);
  if (!job) throw new HttpError(404, 'no such share');
  if (job.state === 'done') throw new HttpError(409, 'It is published already.', { code: 'done' });
  if (job.state === 'handing') throw new HttpError(409, 'It is being handed to the Community and can no longer be stopped.', { code: 'handing' });
  if (job.state === 'failed' || job.state === 'cancelled') { job.away = true; return { id, ...shownJob(job) }; }
  job.state = 'cancelled';
  job.ended = Date.now();
  job.away = true;
  delete job.doing;
  stops.get(id)?.abort();
  agains.delete(id);
  forgetShare(id);
  const waiting = job.submission?.state === 'uploading' ? job.submission.id : null;
  if (waiting) {
    void (async () => {
      const key = await accountKey();
      if (key) await ask('POST', `/v1/community/submissions/${waiting}/withdraw`, { key, fetch: get, timeoutMs: 30_000 });
    })().catch(() => {});
  }
  return { id, ...shownJob(job) };
}

/**
 * A share that failed begun again as it was asked: the service keeps what was uploaded by its SHA-256, so only what it
 * still lacks is sent (and this Studio knows each file's again without reading it). Answers with the new job.
 * @param {string} id
 */
export async function shareAgain(id) {
  const job = jobs.get(id);
  const again = agains.get(id);
  if (!job || !again) throw new HttpError(404, 'no such share');
  if (job.state !== 'failed') throw new HttpError(409, 'Only a share that failed is begun again.', { code: 'running' });
  /* as the request that began it: the share begun again keeps that, not this one */
  const request = kept.get(id)?.request;
  const made = await (request ? asking.run({ method: 'POST', ...request }, again) : again());
  job.away = true;
  return made;
}

export const text = (/** @type {unknown} */ v, /** @type {number} */ min, /** @type {number} */ max) => (typeof v === 'string' && v.trim().length >= min && v.trim().length <= max ? v.trim() : null);
export const wrong = (/** @type {string} */ message) => new HttpError(400, message, { code: 'invalid' });

/** What the editor asked to share, read strictly: anything not as it should be is said, nothing is guessed. */
function readRequest(/** @type {unknown} */ raw) {
  const r = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' ? raw : {});
  if (r.agreed !== true) throw wrong('Say first that this work is yours to share.');
  if (!LANGUAGES.includes(r.language)) throw wrong('language: the language the words are written in');
  if (!Array.isArray(r.items) || !r.items.length || r.items.length > SHARE_MAX_ITEMS) throw wrong(`Share 1 to ${SHARE_MAX_ITEMS} files at a time.`);
  const names = new Set();
  // These describe the original files shown in Studio, not the copies prepared for the Community.
  /** @type {Map<string, { title: string, mtimeMs?: number, bytes?: number }>} */
  const checked = new Map();
  const items = r.items.map((/** @type {Record<string, any>} */ it) => {
    const title = text(it?.title, 1, 60), about = text(it?.about, 10, 300);
    /* a look for words kept on this computer has no file: its variables are it (community-materials.mjs) */
    const vars = r.category === 'text' && it?.path === '' && it.vars && typeof it.vars === 'object' ? it.vars : null;
    if (!vars && (typeof it?.path !== 'string' || !it.path.startsWith(`${LIBRARY}/`))) throw wrong('path: a file of your library');
    if (typeof it.name !== 'string' || !SLUG.test(it.name) || it.name.length > 40) throw wrong('Each item needs a short name of lowercase letters, digits and dashes.');
    if (names.has(it.name)) throw wrong(`Two items are named ${it.name}. Give each its own name.`);
    names.add(it.name);
    if (!title) throw wrong('Each item needs a title of at most 60 characters.');
    if (!about) throw wrong('Each item needs a description of 10 to 300 characters.');
    if (!vars && (it.mtimeMs !== undefined || it.bytes !== undefined)) {
      if ((it.mtimeMs !== undefined && !Number.isFinite(it.mtimeMs)) ||
          (it.bytes !== undefined && (!Number.isSafeInteger(it.bytes) || it.bytes < 0))) throw wrong('Check the file size and modification time.');
      checked.set(it.path, { title, mtimeMs: it.mtimeMs, bytes: it.bytes });
    }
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
    const part = typeof it.part === 'string' && it.part.trim() ? it.part.trim() : null;
    if (part && part.length > 40) throw wrong('Section names must be at most 40 characters.');
    return { path: /** @type {string} */ (it.path), name: it.name, title, about, tags, keywords, source, ...(part ? { part } : {}), ...(vars ? { vars } : {}) };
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
    if (parts.size > 40) throw wrong('A pack can have up to 40 sections.');
    const ids = new Set();
    const sections = [...parts].map(([title, names]) => {
      // Keep the numeric suffix inside the service's length limit, even for names with the same first 30 letters.
      const base = slugOf(title).slice(0, 30).replace(/-$/, '') || 'part';
      let id = base;
      for (let n = 2; ids.has(id); n++) {
        const suffix = `-${n}`;
        id = base.slice(0, 30 - suffix.length).replace(/-$/, '') + suffix;
      }
      ids.add(id);
      return { id, title, items: names };
    });
    pack = { name: r.pack.name, title, about, ...(sections.length ? { sections } : {}) };
  }
  /* what changed, when it is shared again */
  const notes = text(r.notes, 1, 500);
  /* the picture its maker chose for its cover: one of its own pictures or videos (none: its first, as before) */
  const coverPath = pack && typeof r.pack?.cover === 'string' && items.some((it) => it.path === r.pack.cover) ? r.pack.cover : null;
  /* what it is in the Community: pictures and videos, stickers, music or sounds (the service lists it so) */
  const category = typeof r.category === 'string' && SHARE_KINDS.includes(r.category) ? r.category : null;
  // Local only. A selection of individual files must not be remembered as a new version of their parent folder.
  const folder = r.folder;
  if (folder != null && (typeof folder !== 'string' || !folder.startsWith(`${LIBRARY}/`) ||
      folder.split('/').some(part => !part || part === '.' || part === '..' || part.includes('\\')) ||
      !items.every(it => it.path.startsWith(`${folder}/`)))) throw wrong('Choose a folder containing the files of this pack.');
  /* its licence: CC0, or CC BY 4.0 for the person's own (a CC0 work from elsewhere stays CC0) */
  const license = r.license === 'CC-BY-4.0' ? 'CC-BY-4.0' : 'CC0-1.0';
  if (license === 'CC-BY-4.0' && items.some((it) => it.source.kind === 'cc0')) throw wrong('A CC0 work from elsewhere is shared under CC0, not CC BY.');
  return { language: /** @type {string} */ (r.language), items, pack, folder, checked, ...(notes ? { notes } : {}), ...(coverPath ? { coverPath } : {}), ...(category ? { category } : {}), license };
}

/** Keep the identifiers in the scope the person selected, without changing other packs that include the same files.
 * @param {string} library @param {ReturnType<typeof readRequest>} asked */
async function rememberShare(library, asked) {
  const { pack, items, folder } = asked;
  if (pack && folder) {
    const members = Object.fromEntries(items.map(it => [it.path.slice(folder.length + 1), it.name]));
    await keepSharedAs(join(library, libraryRel(folder)), { pack: pack.name, items: members });
    return;
  }
  if (pack && folder === null) {
    // A selection spanning several files does not own their common parent.
    if (items.length === 1 && !items[0].vars) {
      const rel = libraryRel(items[0].path);
      await keepSharedAs(dirname(join(library, rel)), { singles: { [basename(rel)]: { pack: pack.name, name: items[0].name } } });
    }
    return;
  }
  // Individual materials and older clients that sent no folder retain their existing layout.
  /** @type {Map<string, Record<string, string>>} */
  const byDir = new Map();
  for (const it of items) {
    if (it.vars) continue;
    const rel = libraryRel(it.path);
    const dir = dirname(join(library, rel));
    byDir.set(dir, { ...(byDir.get(dir) ?? {}), [basename(rel)]: it.name });
  }
  for (const [dir, names] of byDir) await keepSharedAs(dir, { items: names });
  if (pack) {
    const dirs = items.map(it => libraryRel(it.path).split('/').slice(0, -1));
    const common = dirs.reduce((a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n += 1; return a.slice(0, n); });
    await keepSharedAs(join(library, ...common), { pack: pack.name });
  }
}

/* how long a file waits before its next try: a connection dropping for half a minute (a network changing, a laptop
   waking) costs a pause, not the share */
const PUT_WAITS = [1000, 2000, 4000, 8000, 16000];

/**
 * What one try of an upload sends, each piece told to `sent` as it goes (and to `touch`: still moving). `drop()`, the try
 * having failed: what it told is taken back, and nothing more of it is read or told. Node's fetch goes on reading a body
 * it gave up on (its connection cut, or answered before it was sent) to its end: told, a file cut off half way counted
 * as sent whole, and again as its next try sent it (River, 2026-12-18: "335 MB / 190 MB" at 100% publishing a film).
 * @param {ReadableStream<Uint8Array>} source @param {(n: number) => void} sent @param {() => void} [touch]
 */
export function countedBody(source, sent, touch = () => {}) {
  let told = 0;
  let live = true;
  const body = source.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      /* a try given up: its file is read no further, so nothing more of it goes out either */
      if (!live) { controller.error(new Error('This try of the upload was given up.')); return; }
      touch();
      told += chunk.byteLength;
      sent(chunk.byteLength);
      controller.enqueue(chunk);
    },
  }));
  return { body, drop() { if (!live) return; live = false; sent(-told); told = 0; } };
}

/** Stream a whole file or one byte range. A resumable transfer reconciles at the submission
 * boundary after a broken PUT. Other transfers retry the same address here.
 * @param {{url:string, headers:Record<string,string>}} to
 * @param {{abs?:string, bytes?:Uint8Array, range?:{start:number,end:number}, beforeRead?:()=>Promise<void>}} file
 * @param {typeof fetch} get @param {(n:number)=>void} sent */
export async function put(to, file, get, sent, resume = false) {
  for (let attempt = 0; ; attempt += 1) {
    if (file.beforeRead) await file.beforeRead();
    const idle = idleSignal(new AbortController().signal);
    const source = file.abs ? /** @type {ReadableStream<Uint8Array>} */ (Readable.toWeb(createReadStream(file.abs, file.range))) : new Blob([new Uint8Array(/** @type {Uint8Array} */ (file.bytes))]).stream();
    const counted = countedBody(source, sent, idle.touch);
    try {
      const res = await get(to.url, /** @type {RequestInit} */ ({ method: 'PUT', headers: to.headers, body: counted.body, signal: idle.signal, duplex: 'half' }));
      await res.body?.cancel();
      if (!res.ok) {
        if (resume && res.status >= 400 && res.status < 500 && ![401, 403, 404, 408, 429].includes(res.status))
          throw new HttpError(422, `Storage refused the upload (${res.status}).`, { code: 'failed' });
        throw new Error(`The upload answered ${res.status}.`);
      }
      const etag = res.headers.get('etag')?.replace(/"/g, '') ?? '';
      if (file.range && !etag) throw new Error('Storage did not acknowledge this part.');
      return etag;
    } catch (e) {
      /* what this try counted as sent was not: the next try counts it again */
      counted.drop();
      if (e instanceof HttpError) throw e;
      if (resume || attempt >= PUT_WAITS.length) throw new HttpError(502, 'A file could not be uploaded. Check your connection and share it again.', { code: 'network' });
      await new Promise((r) => setTimeout(r, PUT_WAITS[attempt]));
    } finally { idle.clear(); }
  }
}

/**
 * The kinds the Community takes now, as its service says; one from before it said takes media, stickers, music and
 * sounds. Of those, the ones this OpenFilm knows how to make ready.
 * @param {Options} [o] @returns {Promise<{ takes: string[] }>}
 */
export async function shareKinds({ fetch: get } = {}) {
  const said = await ask('GET', '/v1/community/share-kinds', { ...(get ? { fetch: get } : {}), timeoutMs: 8000 }).catch((e) => {
    if (e instanceof HttpError && (e.status === 404 || e.status === 503)) return null;
    throw e;
  });
  const kinds = Array.isArray(said?.categories) ? said.categories : TAKEN_BEFORE;
  return { takes: SHARE_KINDS.filter((kind) => kinds.includes(kind)) };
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
  const { id, job, get: send } = newJob('pack', asked.pack?.title ?? asked.items[0]?.title, () => startShare(library, raw, { fetch: get }), get);
  /** @type {string[]} the folders of what is made here for this share (a sound made an M4A, a file without where it was taken), gone with it */
  const temp = [];
  void (async () => {
    // Use the original check even on retries and after a restart. A later attempt must never accept a replacement.
    const verify = async (/** @type {string} */ path) => {
      const expected = asked.checked.get(path);
      if (!expected) return;
      let info;
      try { info = await stat(readable(library, libraryRel(path))); }
      catch { /* A linked source that disappeared must be checked again too. */ }
      if (!info?.isFile() || (expected.mtimeMs !== undefined && expected.mtimeMs !== info.mtimeMs) ||
          (expected.bytes !== undefined && expected.bytes !== info.size)) {
        throw new HttpError(409, `${expected.title} changed or is missing. Review the files again before sharing.`, { code: 'file-changed', item: path });
      }
    };
    const verifyAll = async () => { for (const path of asked.checked.keys()) await verify(path); };
    await verifyAll();
    /* each file as it is on disk now: what it is, its SHA-256, a video's poster; a sticker's size; a sound's waveform,
       the sound made an M4A first when it is a WAV or too large */
    const local = new Map();
    /** @type {(Record<string, unknown> & { media?: unknown, abs?: string, poster?: { bytes: number, sha256: string } })[]} */
    const items = [];
    const kind = asked.category ?? 'media';
    Object.assign(job, { doing: 'reading', read: 0, files: asked.items.length });
    for (const it of asked.items) {
      if (isMaterial(kind)) {
        const facts = it.vars ? null : await shareable(library, it.path, kind);
        if (facts?.problem) throw new HttpError(422, `${it.title} cannot be shared as it is.`, { code: facts.problem === 'too-big' ? 'too-big' : 'format', item: it.path });
        const { fields, files } = await prepared(kind, it.vars ? { vars: it.vars } : { abs: readable(library, libraryRel(it.path)) });
        for (const { sha256, bytes, data } of files) local.set(sha256, { bytes, data });
        const { path: _path, keywords, part: _part, vars: _vars, ...words } = it;
        items.push({ ...words, ...(keywords.length ? { keywords } : {}), ...fields });
        job.read = items.length;
        continue;
      }
      const facts = await shareable(library, it.path);
      if (facts.problem || !facts.media) throw new HttpError(422, `${it.title} cannot be shared as it is.`, { code: facts.problem ?? 'not-media', item: it.path });
      let abs = readable(library, libraryRel(it.path));
      let { ext, bytes } = facts;
      /** @type {Record<string, unknown>} */
      let own = {};
      if (kind === 'sticker') {
        if (facts.media !== 'image' || !STICKER_EXTS.includes(ext)) throw new HttpError(422, `${it.title}: a sticker is a PNG or WebP picture, its background see-through.`, { code: 'format', item: it.path });
        if (bytes > THING_MAX_BYTES) throw new HttpError(422, `${it.title} is larger than a sticker may be.`, { code: 'too-big', item: it.path });
        const size = await probe(library, libraryRel(it.path)).catch(() => null);
        if (!size?.width || !size?.height) throw new HttpError(422, `${it.title} cannot be shared as it is.`, { code: 'format', item: it.path });
        if (size.width > STICKER_MAX_SIDE || size.height > STICKER_MAX_SIDE) throw new HttpError(422, `${it.title} is larger than a sticker may be.`, { code: 'too-large', item: it.path });
        own = { w: size.width, h: size.height };
      } else if (kind === 'music' || kind === 'sound') {
        if (facts.media !== 'audio') throw new HttpError(422, `${it.title} is not a sound.`, { code: 'format', item: it.path });
        if (!SOUND_EXTS.includes(ext) || bytes > THING_MAX_BYTES) {
          const made = await soundAsM4a(abs, facts.durationMs).catch((e) => { throw new HttpError(422, `${it.title}: ${e instanceof Error ? e.message : String(e)}`, { code: 'too-big', item: it.path }); });
          temp.push(made.dir);
          ({ abs, bytes } = made);
          ext = 'm4a';
        }
        const png = await waveOf(abs);
        const wave = { bytes: png.length, sha256: sha256Of(png) };
        local.set(wave.sha256, { bytes: png.length, data: png });
        own = { wave };
      }
      const sent = await withoutPlaces(abs, sharingFolder());
      if (sent !== abs) { temp.push(dirname(sent)); abs = sent; }
      const sha256 = await sha256OfFile(abs);
      local.set(sha256, { abs, bytes, beforeRead: () => verify(it.path) });
      let poster;
      if (facts.media === 'video') {
        const jpeg = await pictureOf(abs, 'video', facts.durationMs);
        poster = { bytes: jpeg.length, sha256: sha256Of(jpeg) };
        local.set(poster.sha256, { bytes: jpeg.length, data: jpeg });
      }
      const { path: _path, keywords, part: _part, vars: _none, ...words } = it;
      items.push({ ...words, ...(keywords.length ? { keywords } : {}), media: facts.media, ext, durationMs: facts.durationMs, file: { bytes, sha256 }, ...(poster ? { poster } : {}), ...own, abs });
      job.read = items.length;
    }
    /* a pack's cover: the picture or video its maker chose, else its first video's poster, else its first picture, small;
       none for stickers (its card shows four of them whole), music or sounds */
    let cover;
    if (asked.pack && kind === 'media') {
      const chosen = asked.coverPath ? items[asked.items.findIndex((it) => it.path === asked.coverPath)] : undefined;
      const first = (chosen && (chosen.poster || chosen.media === 'image') ? chosen : undefined) ?? items.find((it) => it.poster) ?? items.find((it) => it.media === 'image');
      if (first?.poster) cover = first.poster;
      else if (first?.abs) {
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
      ...(asked.category ? { category: asked.category } : {}),
      ...(asked.license === 'CC-BY-4.0' ? { license: asked.license } : {}),
    };
    // Preparing a large pack can take a while. Check again before reserving names and before sending it to review.
    await verifyAll();
    job.doing = 'asking';
    const made = await ask('POST', '/v1/community/submissions', { key, body, fetch: send, timeoutMs: 60_000 });
    job.submission = made.submission;
    /** @type {{ sha256: string, url: string, headers: Record<string, string> }[]} */
    const uploads = Array.isArray(made.uploads) ? made.uploads : [];
    job.state = 'uploading';
    delete job.doing;
    job.total = uploads.reduce((n, u) => n + (local.get(u.sha256)?.bytes ?? 0), 0);
    const pending = [...uploads];
    await Promise.all(Array.from({ length: Math.min(2, pending.length) }, async () => {
      for (let to = pending.shift(); to; to = pending.shift()) {
        const file = local.get(to.sha256);
        if (!file) throw new HttpError(502, 'OpenFilm\'s service asked for a file that is not part of this share.', { code: 'failed' });
        await put(to, file.data ? { bytes: file.data } : { abs: file.abs, beforeRead: file.beforeRead }, send, (n) => { job.sent += n; });
      }
    }));
    await verifyAll();
    job.state = 'handing';
    job.submission = (await ask('POST', `/v1/community/submissions/${made.submission.id}/commit`, { key, fetch: send, timeoutMs: 120_000 })).submission;
    await rememberShare(library, asked);
    /* gone live (or in review): the index read here is forgotten, so the lists show it at once */
    forgetIndex();
    jobDone(job);
  })().catch((e) => failed(job, e)).finally(() => Promise.all(temp.map((dir) => rm(dir, { recursive: true, force: true }).catch(() => {}))));
  return { job: id };
}

/**
 * What the person shared, newest first, each with how its review went; none when no one is signed in. Each with its
 * first item and how many it holds (`itemCount`), not every item of a pack: it is asked for every two minutes.
 * @param {Options} [o]
 */
export async function mySubmissions({ fetch: get } = {}) {
  const key = await accountKey();
  if (!key) return { signedIn: false, submissions: /** @type {Submission[]} */ ([]) };
  const { submissions } = await ask('GET', '/v1/community/submissions?items=first', { key, fetch: get });
  return { signedIn: true, submissions: /** @type {Submission[]} */ (Array.isArray(submissions) ? submissions : []) };
}

/* ── a film ──────────────────────────────────────────────────────────────── */

/** A film's description (说明): the README.md at the top of its project, in any case. */
export const README = /^readme\.md$/i;

/** Takes back what the person shared: one in review is no longer reviewed, one listed is no longer listed. @param {string} id @param {Options} [o] */
export async function withdrawSubmission(id, { fetch: get } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  if (!/^[\w-]{1,64}$/.test(id)) throw new HttpError(400, 'which submission?');
  const { submission } = await ask('POST', `/v1/community/submissions/${id}/withdraw`, { key, fetch: get, timeoutMs: 60_000 });
  return { submission: /** @type {Submission} */ (submission) };
}

/**
 * Deletes for good the work a submission of the person's is of: every version of it,
 * in whatever state, with its likes, saves, comments and notifications; what others already got of it stays theirs.
 * The Community's lists are read again at once, without it. @param {string} id @param {Options} [o]
 * @returns {Promise<{ deleted: { submissions: number, entries: string[] } }>}
 */
export async function deleteWork(id, { fetch: get } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  if (!/^[\w-]{1,64}$/.test(id)) throw new HttpError(400, 'which submission?');
  const { deleted } = await ask('DELETE', `/v1/community/submissions/${id}`, { key, fetch: get, timeoutMs: 60_000 });
  /* gone from every list here at once: the service's index may name it for a minute more */
  forgetEntries(Array.isArray(deleted?.entries) ? deleted.entries : []);
  forgetIndex();
  return { deleted };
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
    const path = typeof r.from.path === 'string' ? trimEnds(/** @type {string} */ (r.from.path).trim(), (c) => c === '/') : '';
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
  const { id, job, get: send } = newJob('code', asked.title, () => startCodeShare(raw, { fetch: get }), get);
  const copies = sharingFolder();
  void runCodeShare(asked, key, send, job, copies).catch((e) => failed(job, e)).finally(() => rm(copies, { recursive: true, force: true }).catch(() => {}));
  return { job: id };
}

/** Whether an error is the disk being full, in the system's words or a program's (ffmpeg's), on a Mac, Linux or Windows,
 *  as the film library's render-retry.mjs reads it. @param {unknown} e */
const diskFull = (e) => /** @type {{ code?: unknown }} */ (e)?.code === 'ENOSPC'
  || /no space left on device|not enough space on the disk|\bENOSPC\b/i.test(e instanceof Error ? e.message : String(e));

/** A job that failed, saying why. @param {ShareJob} job @param {unknown} e */
export function failed(job, e) {
  /* cancelled by the person: its work stopping is not a failure */
  if (job.state === 'cancelled') return;
  job.state = 'failed';
  job.ended = Date.now();
  /* begun again by the person (shareAgain), not by itself when Studio starts; one Studio cut off as it stopped is */
  const id = idOf(job);
  if (id && !holding) forgetShare(id, { asked: true });
  /* what else of it was on its way stops (the files sent beside the one that failed): left going, it would share the
     connection with the same share begun again (继续发布) */
  if (id) stops.get(id)?.abort();
  job.error = e instanceof Error ? e.message : String(e);
  const extra = e instanceof HttpError ? /** @type {Record<string, unknown> | undefined} */ (e.extra) : undefined;
  if (typeof extra?.code === 'string') job.code = extra.code;
  /* a full disk as anything on its way said it (ffmpeg cutting a film for streaming, a file written to be sent): the
     person's to mend, said in their language by its code */
  else if (diskFull(e)) job.code = 'disk-full';
  if (typeof extra?.item === 'string') job.item = extra.item;
  if (typeof extra?.detail === 'string') job.detail = extra.detail;
  if (extra?.submission && typeof extra.submission === 'object') job.submission = /** @type {Submission} */ (extra.submission);
}

/**
 * A skill's share, start to end. @param {ReturnType<typeof readCodeRequest>} asked @param {string} key
 * @param {typeof fetch} get @param {ShareJob} job @param {string} copies the folder for the files made to be sent in
 * place of its own, the caller's to remove @param {(job: ShareJob) => void} [onProgress]
 */
async function runCodeShare(asked, key, get, job, copies, onProgress = () => {}) {
  {
    const words = { language: asked.language, agreed: true, kind: asked.kind, name: asked.name, title: asked.title, about: asked.about,
      notes: asked.notes, ...(asked.minOpenFilm ? { minOpenFilm: asked.minOpenFilm } : {}) };
    if (asked.from.kind === 'github') {
      job.state = 'handing';
      onProgress(job);
      const made = await ask('POST', '/v1/community/code', { key, body: { ...words, from: asked.from }, fetch: get, timeoutMs: 120_000 });
      job.submission = made.submission;
      forgetIndex();
      jobDone(job);
      onProgress(job);
      return;
    }
    job.doing = 'reading';
    const files = [];
    for (const file of await codeFiles(asked.from.folder)) {
      const abs = await withoutPlaces(file.abs, copies);
      files.push(abs === file.abs ? file : { ...file, abs, sha256: await sha256OfFile(abs) });
    }
    const local = new Map(files.map((f) => [f.sha256, f]));
    Object.assign(job, { doing: 'asking', read: files.length, files: files.length });
    const made = await ask('POST', '/v1/community/code', { key, body: { ...words, from: { kind: 'upload', files: files.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })) } }, fetch: get, timeoutMs: 60_000 });
    job.submission = made.submission;
    /** @type {{ sha256: string, url: string, headers: Record<string, string> }[]} */
    const uploads = Array.isArray(made.uploads) ? made.uploads : [];
    job.state = 'uploading';
    delete job.doing;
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
    forgetIndex();
    jobDone(job);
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

/** The clips and sounds an article may hold, by their kind's extension, and the largest of each. */
const MEDIA_KIND = /** @type {Record<string, 'video' | 'audio'>} */ ({ mp4: 'video', webm: 'video', mov: 'video', mp3: 'audio', m4a: 'audio', wav: 'audio', ogg: 'audio' });
/* as the Community takes them (a clip as large as a film's file) */
const MEDIA_MAX = { video: 200 * MIB, audio: 50 * MIB };
const MEDIA_ID = /^([a-f0-9]{64})\.(mp4|webm|mov|mp3|m4a|wav|ogg)$/;
/** A clip's or sound's extension from its name, else its type. @param {string} name @param {string} type */
function mediaExt(name, type) {
  const ext = extname(name).slice(1).toLowerCase().replace(/^m4v$/, 'mp4').replace(/^oga$/, 'ogg').replace(/^mpeg$/, 'mp3');
  if (ext in MEDIA_KIND) return ext;
  return { 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/ogg': 'ogg' }[type.split(';')[0]?.trim().toLowerCase() ?? ''] ?? null;
}

/**
 * A clip or a sound for an article being written, kept here as it is (by its SHA-256 and its kind) until it is
 * shared, read from `body` as it comes (it may be large). → its id, extension and size.
 * @param {AsyncIterable<Uint8Array>} body @param {{ name: string, type: string }} what
 */
export async function keepTutorialMedia(body, { name, type }) {
  const ext = mediaExt(name, type);
  if (!ext) throw new HttpError(400, 'A clip (MP4, WebM, MOV) or a sound (MP3, M4A, WAV, OGG).', { code: 'format' });
  const max = MEDIA_MAX[/** @type {'video' | 'audio'} */ (MEDIA_KIND[ext])];
  const dir = tutorialDrafts();
  await mkdir(dir, { recursive: true });
  const raw = join(dir, `.incoming-${randomUUID()}`);
  const hash = createHash('sha256');
  let size = 0;
  try {
    const out = createWriteStream(raw);
    for await (const chunk of body) {
      size += chunk.length;
      if (size > max) throw new HttpError(413, `At most ${Math.round(max / MIB)} MB.`, { code: 'too-big' });
      hash.update(chunk);
      if (!out.write(chunk)) await new Promise((resolve) => out.once('drain', () => resolve(undefined)));
    }
    await new Promise((resolve, reject) => out.end((/** @type {Error | undefined} */ e) => (e ? reject(e) : resolve(undefined))));
    if (!size) throw new HttpError(400, 'The file is empty.', { code: 'invalid' });
    const id = hash.digest('hex');
    await rename(raw, join(dir, `${id}.${ext}`));
    return { id, ext, bytes: size };
  } finally { await rm(raw, { force: true }); }
}

/** A kept clip's or sound's file (`<sha256>.<ext>`), or null. @param {string} idExt */
export function tutorialMediaFile(idExt) {
  return MEDIA_ID.test(idExt) ? join(tutorialDrafts(), idExt) : null;
}

/**
 * A picture on the web, for an article brought in from elsewhere: fetched (http or https, no address of this
 * computer or its network, at most 40 MB) and kept as any picture is. @param {unknown} raw @param {{ fetch?: typeof fetch }} [o]
 */
export async function keepTutorialPictureFrom(raw, { fetch: get = fetch } = {}) {
  let url;
  try { url = new URL(String(raw)); } catch { throw new HttpError(400, 'url: a picture on the web', { code: 'invalid' }); }
  if (!/^https?:$/.test(url.protocol) || /^(localhost|127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|\[?::1\]?$|0\.)/i.test(url.hostname)) throw new HttpError(400, 'url: a picture on the web', { code: 'invalid' });
  const res = await get(url.href, { signal: AbortSignal.timeout(20_000), redirect: 'follow' }).catch(() => null);
  if (!res?.ok) throw new HttpError(502, 'That picture could not be fetched.', { code: 'network' });
  const bytes = new Uint8Array(await res.arrayBuffer());
  return keepTutorialPicture(bytes);
}

/** What the editor asked to share as a post (a tutorial, as the Community keeps it), read strictly. @param {unknown} raw */
function readTutorialRequest(raw) {
  const r = /** @type {Record<string, any>} */ (raw && typeof raw === 'object' ? raw : {});
  if (r.agreed !== true) throw wrong('Say first that this tutorial is yours to share.');
  if (!LANGUAGES.includes(r.language)) throw wrong('language: the language it is written in');
  if (typeof r.name !== 'string' || !SLUG.test(r.name) || r.name.length > 40) throw wrong('It needs a short name of lowercase letters, digits and dashes.');
  /* a post: its title; a line about it, its words and its cover when it has them (a title alone is a post too) */
  const title = text(r.title, 1, 80), about = r.about == null || r.about === '' ? '' : text(r.about, 1, 300), body = r.body == null || r.body === '' ? '' : text(r.body, 1, 50_000);
  if (!title) throw wrong('It needs a title of at most 80 characters.');
  if (about === null) throw wrong('Its description: at most 300 characters.');
  if (body === null) throw wrong('Its words: at most 50,000 characters of Markdown.');
  if (r.cover != null && (typeof r.cover !== 'string' || !DRAFT_ID.test(r.cover))) throw wrong('cover: a picture for it');
  const pictures = Array.isArray(r.pictures) ? r.pictures.map((/** @type {any} */ p) => {
    if (!p || typeof p.id !== 'string' || !DRAFT_ID.test(p.id) || typeof p.as !== 'string' || !/^pictures\/[\w.-]{1,80}\.(jpg|mp4|webm|mov|mp3|m4a|wav|ogg)$/.test(p.as)) throw wrong('pictures: each kept, and named pictures/<name>.<jpg, mp4, webm, mov, mp3, m4a, wav or ogg>');
    return { id: /** @type {string} */ (p.id), as: /** @type {string} */ (p.as) };
  }) : [];
  /* an article written in the article editor: its sort, and its blocks (lib/article-doc in the app) */
  const type = POST_BOARDS.includes(r.type) ? /** @type {string} */ (r.type) : null;
  const doc = r.doc && typeof r.doc === 'object' && r.doc.v === 1 && Array.isArray(r.doc.blocks) ? r.doc : null;
  if (doc && JSON.stringify(doc).length > 2_000_000) throw wrong('The article is too long to share.');
  const tags = Array.isArray(r.tags) ? r.tags.filter((/** @type {unknown} */ t) => typeof t === 'string' && t.trim()).map((/** @type {string} */ t) => t.trim().slice(0, 24)).slice(0, 8) : [];
  const license = r.license === 'CC-BY-4.0' ? 'CC-BY-4.0' : 'CC0-1.0';
  const film = typeof r.film === 'string' && /^example:[a-z0-9][\w.-]{0,99}\/[a-z0-9][\w.-]{0,99}$/.test(r.film) ? r.film : null;
  const notes = text(r.notes, 1, 500);
  /* the same article in other languages its author wrote (never its own): each its title and line, and its words and
     blocks when those were written too (else its readers in that language read them in its own) */
  /** @type {Record<string, { title: string, about: string, body?: string, doc?: unknown }>} */
  const translations = {};
  if (r.translations && typeof r.translations === 'object') {
    for (const [lang, v] of Object.entries(/** @type {Record<string, any>} */ (r.translations))) {
      if (!LANGUAGES.includes(lang) || lang === r.language || !v || typeof v !== 'object') continue;
      const vTitle = text(v.title, 1, 80), vAbout = v.about == null || v.about === '' ? '' : text(v.about, 1, 300);
      if (!vTitle || vAbout === null) throw wrong(`${lang}: a title of at most 80 characters and a description of at most 300.`);
      const vBody = typeof v.body === 'string' && v.body.trim() ? text(v.body, 1, 50_000) : null;
      if (typeof v.body === 'string' && v.body.trim() && !vBody) throw wrong(`${lang}: at most 50,000 characters of Markdown.`);
      const vDoc = v.doc && typeof v.doc === 'object' && v.doc.v === 1 && Array.isArray(v.doc.blocks) ? v.doc : null;
      if (vDoc && JSON.stringify(vDoc).length > 2_000_000) throw wrong('The article is too long to share.');
      translations[lang] = { title: vTitle, about: vAbout, ...(vBody ? { body: vBody, ...(vDoc ? { doc: vDoc } : {}) } : {}) };
    }
  }
  return { language: /** @type {string} */ (r.language), name: /** @type {string} */ (r.name), title, about, body, tags, license, cover: typeof r.cover === 'string' ? r.cover : null, ...(typeof r.cover === 'string' && r.coverDrawn === true ? { coverDrawn: true } : {}), pictures, ...(film ? { film } : {}), ...(notes ? { notes } : {}), ...(type ? { type } : {}), ...(doc ? { doc } : {}), ...(Object.keys(translations).length ? { translations } : {}) };
}

/**
 * Shares a tutorial, in the background, as startShare does (`shareJob(id)` says how far it is): its pictures kept here,
 * those the service lacks uploaded, then handed over. @param {unknown} raw @param {Options} [o] @returns {Promise<{ job: string }>}
 */
export async function startTutorialShare(raw, { fetch: get = fetch } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  const asked = readTutorialRequest(raw);
  const { id, job, get: send } = newJob('tutorial', asked.title, () => startTutorialShare(raw, { fetch: get }), get);
  const copies = sharingFolder();
  void (async () => {
    /** @type {Map<string, { abs: string, bytes: number }>} */
    const local = new Map();
    const fileOf = async (/** @type {string} */ draft, /** @type {string} */ as = 'x.jpg') => {
      /* a picture is kept as a JPEG; a clip or a sound as it came, by its kind */
      const ext = extname(as).slice(1);
      const abs = /** @type {string} */ (ext === 'jpg' ? tutorialPictureFile(draft) : tutorialMediaFile(`${draft}.${ext}`));
      const info = await stat(abs).catch(() => null);
      if (!info?.isFile()) throw new HttpError(422, 'A picture of the tutorial is no longer here: put it in again.', { code: 'picture' });
      const sent = await withoutPlaces(abs, copies);
      const sha256 = sent === abs ? draft : await sha256OfFile(sent);
      local.set(sha256, { abs: sent, bytes: info.size });
      return { bytes: info.size, sha256 };
    };
    /* a post of words only has no cover */
    const cover = asked.cover ? await fileOf(asked.cover) : null;
    const pictures = [];
    for (const p of asked.pictures) pictures.push({ path: p.as, ...(await fileOf(p.id, p.as)) });
    const { cover: _cover, pictures: _pictures, ...words } = asked;
    job.doing = 'asking';
    const made = await ask('POST', '/v1/community/tutorials', { key, body: { ...words, agreed: true, ...(cover ? { cover } : {}), pictures }, fetch: send, timeoutMs: 60_000 });
    job.submission = made.submission;
    /** @type {{ sha256: string, url: string, headers: Record<string, string> }[]} */
    const uploads = Array.isArray(made.uploads) ? made.uploads : [];
    job.state = 'uploading';
    delete job.doing;
    job.total = uploads.reduce((n, u) => n + (local.get(u.sha256)?.bytes ?? 0), 0);
    for (const to of uploads) {
      const file = local.get(to.sha256);
      if (!file) throw new HttpError(502, 'OpenFilm\'s service asked for a file that is not part of this tutorial.', { code: 'failed' });
      await put(to, { abs: file.abs }, send, (n) => { job.sent += n; });
    }
    job.state = 'handing';
    job.submission = (await ask('POST', `/v1/community/submissions/${made.submission.id}/commit`, { key, fetch: send, timeoutMs: 120_000 })).submission;
    /* listed now: in every list here at once, before the Community's index (rendered at most once a minute) has it */
    const listed = job.submission?.state === 'approved' ? job.submission.tutorial : null;
    const at = listed ? /^tutorials\/([a-z0-9][a-z0-9_-]{0,38})\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(String(listed.id ?? '')) : null;
    if (listed && at) addPostHere(postAsListed(asked, at[1], at[2], Number(listed.version) || 1));
    forgetIndex();
    jobDone(job);
  })().catch((e) => failed(job, e)).finally(() => rm(copies, { recursive: true, force: true }).catch(() => {}));
  return { job: id };
}

/**
 * A post as the Community's index will list it (examples.mjs Tutorial), from what was shared: its line its own, else its
 * first words; how long it is, by its words. @param {ReturnType<typeof readTutorialRequest>} asked @param {string} owner
 * @param {string} name @param {number} version
 */
function postAsListed(asked, owner, name, version) {
  const words = asked.body.replace(/!?\[([^[\]]*)\]\([^)[]*\)/g, '$1').replace(/[#>*_`~|-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return {
    owner, name, title: asked.title, description: asked.about || (words.length > 200 ? `${words.slice(0, 199)}…` : words),
    language: asked.language, languages: [asked.language, ...Object.keys(asked.translations ?? {})], type: asked.type ?? 'tutorial',
    at: new Date().toISOString(), tags: asked.tags, license: asked.license, version, length: asked.body.length, pictures: asked.pictures.length,
    ...(asked.film ? { film: asked.film } : {}), cover: Boolean(asked.cover), ...(asked.coverDrawn ? { coverDrawn: true } : {}),
  };
}

/**
 * A tutorial the Community lists, its Markdown and where to fetch its pictures for a while; null when it lists none
 * such. `lang`: in that language when its author wrote it in that one too.
 * @param {string} owner @param {string} name @param {Options & { lang?: string }} [o]
 */
export async function communityTutorial(owner, name, { fetch: get, lang } = /** @type {Options & { lang?: string }} */ ({})) {
  if (!MAKER.test(makerName(owner)) || !SLUG.test(name) || name.length > 40) return null;
  const asked = lang && /^[a-z]{2}(?:-[A-Z]{2})?$/.test(lang) ? `?lang=${lang}` : '';
  try { return (await ask('GET', `/v1/community/tutorials/${makerName(owner)}/${name}${asked}`, { fetch: get, timeoutMs: 15_000 })).tutorial ?? null; }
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
  const cover = t.cover ? await keepFrom(t.cover) : null;
  const pictures = [];
  for (const p of t.pictures) pictures.push({ id: await keepFrom(p.url), as: String(p.path).replace(/\.(png|webp|jpe?g)$/i, '.jpg') });
  /* a picture kept as a JPEG under another name than it had: the Markdown names it so too */
  let body = String(t.body);
  for (const p of t.pictures) body = body.split(`(${p.path})`).join(`(${String(p.path).replace(/\.(png|webp|jpe?g)$/i, '.jpg')})`);
  return { name: t.name, title: t.title, about: t.about, body, tags: (t.tags ?? []).join(', '), license: t.license === 'CC-BY-4.0' ? 'CC-BY-4.0' : 'CC0-1.0', cover, pictures,
    film: t.film ? `@${String(t.film).replace(/^example:/, '')}` : '', notes: '' };
}

/** The languages an article may be written in besides its own (the Community's five). */
const ARTICLE_LANGUAGES = ['en', 'zh-CN', 'ja', 'ko', 'es'];

/**
 * A listed article of the person's, written in the article editor (it has blocks), made the article editor's draft
 * again to write and publish its next version: its words, sort, tags and licence as listed, its blocks, its cover and
 * every picture, clip and sound fetched and kept here as a new article's are (each named in the blocks by where it is
 * kept now), and each other language its author wrote (its title and line; its blocks when it has its own words).
 * Null when it is not listed or has no blocks (a film's notes, or one written before the editor: their own form).
 * @param {string} owner @param {string} name @param {Options} [o]
 */
export async function articleAgain(owner, name, { fetch: get = fetch } = {}) {
  /* read in each of the Community's languages at once, its own among them (that one answers as it was written, each
     other one with its own title and line, its blocks too when its author wrote its words): one after another, five
     reads took 4–5 s from China */
  const read = await Promise.all(ARTICLE_LANGUAGES.map((lang) => communityTutorial(owner, name, { fetch: get, lang })));
  const any = read.find(Boolean);
  if (!any) return null;
  const ownLanguage = Array.isArray(any.languages) ? any.languages[0] : null;
  const t = (ownLanguage && read[ARTICLE_LANGUAGES.indexOf(ownLanguage)]) || await communityTutorial(owner, name, { fetch: get });
  if (!t || !t.doc || !Array.isArray(t.doc.blocks)) return null;
  const dir = tutorialDrafts();
  await mkdir(dir, { recursive: true });
  /* a few fetched at once: one by one, an article of 18 pictures and clips took 21 s from China, at once 4 s */
  const slot = atMost(6);
  /** @type {Map<string, Promise<string>>} what each was named by, where it is kept now (`pictures/<id>.<ext>`) */
  const kept = new Map();
  const keep = (/** @type {string} */ path, /** @type {string} */ url) => {
    let got = kept.get(path);
    if (!got) {
      got = slot(async () => {
        /* named by its SHA-256, as this computer named it when it was written (a picture or clip by its path, the
           cover by its address): kept here still, it is not fetched */
        const [, sha = '', as = ''] = KEPT_AS.exec(path) ?? COVER_AT.exec(url) ?? [];
        if (sha && (as === 'jpg' || as in MEDIA_KIND) && await sha256OfFile(join(dir, `${sha}.${as}`)).catch(() => null) === sha) return `pictures/${sha}.${as}`;
        const res = await get(url, { signal: AbortSignal.timeout(120_000) });
        if (!res.ok || !res.body) throw new HttpError(502, 'A picture, clip or sound of the article could not be fetched. Try again.', { code: 'network' });
        const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase() ?? '';
        if (ext in MEDIA_KIND) {
          const media = await keepTutorialMedia(/** @type {AsyncIterable<Uint8Array>} */ (/** @type {unknown} */ (res.body)), { name: path, type: res.headers.get('content-type') ?? '' });
          return `pictures/${media.id}.${media.ext}`;
        }
        const bytes = new Uint8Array(await res.arrayBuffer());
        /* a JPEG this computer made, as it was: kept as it is, not made again (which took a moment each, and named it
           anew) */
        if (sha && as === 'jpg' && sha256Of(bytes) === sha) {
          const raw = join(dir, `.incoming-${randomUUID()}`);
          await writeFile(raw, bytes);
          await rename(raw, join(dir, `${sha}.jpg`));
          return `pictures/${sha}.jpg`;
        }
        return `pictures/${(await keepTutorialPicture(bytes)).id}.jpg`;
      });
      kept.set(path, got);
    }
    return got;
  };
  /* blocks naming what is kept here now: each path named in them, the one it is kept as (all asked for at once) */
  const blocksOf = async (/** @type {unknown[]} */ blocks) => {
    let text = JSON.stringify(blocks);
    const named = t.pictures.filter((/** @type {{ path: string }} */ p) => text.includes(`"${p.path}"`));
    const now = await Promise.all(named.map((/** @type {{ path: string, url: string }} */ p) => keep(p.path, p.url)));
    named.forEach((/** @type {{ path: string }} */ p, /** @type {number} */ i) => { text = text.split(`"${p.path}"`).join(`"${now[i]}"`); });
    return JSON.parse(text);
  };
  const own = JSON.stringify(t.doc.blocks);
  const others = ARTICLE_LANGUAGES.filter((l) => l !== t.language);
  /* each other language its author wrote: its title and line, its blocks when it has its own words */
  const versionOf = async (/** @type {string} */ lang) => {
    const v = read[ARTICLE_LANGUAGES.indexOf(lang)];
    if (!v) return null;
    const words = v.language === lang && v.doc && Array.isArray(v.doc.blocks) && JSON.stringify(v.doc.blocks) !== own;
    if (!words && v.title === t.title && v.about === t.about) return null;
    return { title: v.title, about: v.about, blocks: words ? await blocksOf(v.doc.blocks) : [] };
  };
  const [cover, blocks, written] = await Promise.all([
    t.cover ? keep('cover.jpg', t.cover) : null,
    blocksOf(t.doc.blocks),
    Promise.all(others.map(versionOf)),
  ]);
  /** @type {Record<string, { title: string, about: string, blocks: unknown[] }>} */
  const versions = {};
  others.forEach((lang, i) => { const v = written[i]; if (v) versions[lang] = v; });
  return {
    name: t.name, title: t.title, about: t.about, type: t.type ?? 'tutorial', ...(t.film ? { film: t.film } : {}), tags: (t.tags ?? []).join(', '),
    license: t.license === 'CC-BY-4.0' ? 'CC-BY-4.0' : 'CC0-1.0', cover, coverStyle: null, blocks, language: t.language, versions,
  };
}

/** How a published article names a picture, clip or sound that was kept here: `pictures/<its SHA-256>.<ext>`. */
const KEPT_AS = /^pictures\/([a-f0-9]{64})\.([a-z0-9]+)$/;
/** Where the Community serves an article's cover: `…/picture-<its SHA-256>.jpg`. */
const COVER_AT = /\/picture-([a-f0-9]{64})\.(jpg)(?:[?#]|$)/;

/** Work run at most `n` at a time, the rest waiting their turn. @param {number} n */
function atMost(n) {
  let on = 0;
  /** @type {Array<() => void>} */
  const waiting = [];
  return async (/** @type {() => Promise<string>} */ work) => {
    /* a turn is handed from the one ending to the one waiting longest */
    if (on >= n) await new Promise((go) => waiting.push(() => go(undefined)));
    else on += 1;
    try { return await work(); } finally { const next = waiting.shift(); if (next) next(); else on -= 1; }
  };
}

// ──────────────────────────────────────────────────────────────
//  My works: what the person shared, by work (not by submission): its state, its versions, its counts
// ──────────────────────────────────────────────────────────────

/**
 * @typedef {{ id: string, version: number, state: Submission['state'], note?: string, at: string }} WorkVersion
 * @typedef {{
 *   key: string, entry: string | null, kind: 'pack' | 'media' | 'film' | 'tutorial' | 'skill' | 'workbench' | 'connector', category?: string, by?: string, subjectKind?: SubjectKind,
 *   mediaKinds?: ('image' | 'video' | 'audio')[],
 *   title: string, state: 'listed' | 'reviewing' | 'changes' | 'rejected' | 'withdrawn' | 'uploading' | 'interrupted', pending: 'reviewing' | 'changes' | 'rejected' | 'uploading' | 'interrupted' | null,
 *   note: string | null, version: number, at: string, likes: number, comments: number, items: number, versions: WorkVersion[], latest: string
 * }} Work
 * `key`: the thing it is (`packs/…`, `films/…`, `skill:…`, `tutorials/…`, `media/…`); `entry`: its id in the Community
 * (likes, comments, versions, its page), null while it was never listed; `state`: how it stands (`changes`: declined or
 * failed, to change and share again; `interrupted`: its files were being uploaded and no share here sends them any
 * more); `pending`: a newer version's, while one is listed; `note`: why it needs changes.
 */

/* a work's id in the Community, from what was shared: the same ids the Community lists it under (cloud community-review.ts) */
function workEntry(/** @type {Submission} */ s) {
  if (s.film) return `example:${s.film.id.replace(/^films\//, '')}`;
  if (s.tutorial) return `tutorial:${s.tutorial.id.replace(/^tutorials\//, '')}`;
  if (s.code) return s.code.id;
  if (s.pack) {
    const slug = s.pack.id.replace(/^packs\//, '');
    // Names with underscores are hyphenated in slugs, but not in the Community entry.
    return `pack:${s.by || slug.split('-')[0]}/${slug}`;
  }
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

/** A pack's key does not say what is inside. The first item is present even before review.
 * Subjects use media too, with matching pack and numbered view names (lib/subject-share).
 * @param {Submission} submission */
function workCategory({ pack, items, category: provided, by }) {
  if (provided) return provided;
  const first = items[0]?.id;
  const category = first?.split('/')[0];
  const slug = pack?.id.replace(/^packs\//, '');
  const subject = by ? slug?.startsWith(by.replace(/_/g, '-') + '-subject-') : slug?.includes('-subject-');
  if (category === 'media' && subject && first === 'media/' + slug + '-01') return 'subject';
  return category;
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
  /* a version whose files the Community still waits for, and no share of this Studio sending them (it was cut off as
     Studio stopped, or failed): interrupted, not uploading for good (River, 2026-12-11). A share getting ready has no
     version yet and may be any one's: while one is, none is said interrupted */
  const onTheirWay = [...jobs.values()].filter((job) => job.state === 'preparing' || job.state === 'uploading' || job.state === 'handing');
  const sending = new Set(onTheirWay.map((job) => job.submission?.id));
  const readying = onTheirWay.some((job) => !job.submission);
  const uploading = (/** @type {Submission} */ s) => (sending.has(s.id) || readying ? 'uploading' : 'interrupted');
  /** @type {Work[]} */
  const works = [];
  for (const [key, all] of by) {
    const list = [...all].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    const latest = /** @type {Submission} */ (list[0]);
    const listed = list.find((s) => s.state === 'approved');
    const gone = !listed && list.some((s) => s.state === 'withdrawn' || s.state === 'withdrawing');
    /* sent back to be changed (or its files did not check out), or not accepted at all: two different things to say */
    const standing = (/** @type {Submission} */ s) => (s.state === 'reviewing' ? 'reviewing' : s.state === 'uploading' ? uploading(s) : s.state === 'declined' || s.state === 'failed' ? 'changes' : s.state === 'rejected' ? 'rejected' : null);
    const latestStanding = standing(latest);
    /* withdrawn submissions of a version never listed are taken back, not a state of the work */
    const live = list.filter((s) => s.state !== 'withdrawn' && s.state !== 'withdrawing');
    if (!live.length && !gone) continue;
    const state = listed ? 'listed' : latestStanding ?? (gone ? 'withdrawn' : 'reviewing');
    const entry = workEntry(latest);
    const kind = latest.film ? 'film' : latest.tutorial ? 'tutorial' : latest.code ? latest.code.kind : latest.pack ? 'pack' : 'media';
    const category = kind === 'pack' || kind === 'media' ? workCategory(latest) : undefined;
    const subjectKind = category === 'subject' ? latest.subjectKind ?? listed?.subjectKind : undefined;
    const mediaKinds = kind === 'pack' && category === 'media' ? latest.mediaKinds ?? listed?.mediaKinds : undefined;
    const versionOf = (/** @type {Submission} */ s) => s.film?.version ?? s.tutorial?.version ?? s.code?.version ?? s.items[0]?.version ?? 1;
    const said = entry ? /** @type {Record<string, { likes?: number, comments?: number }>} */ (counts)[entry] : undefined;
    works.push({
      key, entry: listed || gone ? entry : null, kind, ...(category ? { category } : {}), ...(latest.by ? { by: latest.by } : {}), title: (listed ?? latest).title, state,
      ...(subjectKind ? { subjectKind } : {}),
      ...(mediaKinds?.length ? { mediaKinds } : {}),
      pending: listed && latest !== listed ? latestStanding : null,
      note: latestStanding === 'changes' || latestStanding === 'rejected' ? latest.note ?? null : null,
      version: versionOf(listed ?? latest), at: latest.updatedAt, likes: said?.likes ?? 0, comments: said?.comments ?? 0,
      items: latest.itemCount ?? latest.items.length, latest: latest.id,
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

/**
 * A picture for a comment, from any picture: made a JPEG again (nothing of where or with what it was taken kept, as
 * every picture given to the Community), uploaded when the Community lacks it, checked and published there. → its
 * SHA-256 (what the comment names) and where anyone fetches it. @param {Uint8Array} bytes @param {Options} [o]
 */
export async function keepCommentPicture(bytes, { fetch: get = fetch } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  if (!bytes.length || bytes.length > 40 * MIB) throw new HttpError(400, 'A picture of at most 40 MB.', { code: 'invalid' });
  const dir = join(sharedHome(), 'drafts');
  await mkdir(dir, { recursive: true });
  const raw = join(dir, `.comment-${randomUUID()}`);
  await writeFile(raw, bytes);
  let jpeg;
  try { jpeg = await pictureOf(raw, 'image', 0); } finally { await rm(raw, { force: true }); }
  if (jpeg.length > 5 * MIB) throw new HttpError(400, 'That picture is too large for a comment, even as a JPEG.', { code: 'invalid' });
  const sha256 = sha256Of(jpeg);
  const { upload } = await ask('POST', '/v1/community/comment-pictures', { key, body: { sha256, bytes: jpeg.length }, fetch: get });
  if (upload) await put(upload, { bytes: jpeg }, get, () => {});
  return (await ask('POST', '/v1/community/comment-pictures/commit', { key, body: { sha256 }, fetch: get })).picture;
}

/** The account's picture taken away (its page shows the first letter of its name). → the profile. @param {Options} [o] */
export async function removeAvatar({ fetch: get } = {}) {
  const key = await accountKey();
  if (!key) throw signInFirst();
  return (await ask('DELETE', '/v1/community/profile/avatar', { key, fetch: get })).profile;
}

/** Remember just the original public entry for a full project import. This is a hint only.
 * The service checks both submissions, attribution, authorship and the original import.
 * @param {string} key @param {string} folder @param {string} [entry] */
export async function remixOrigin(key, folder, entry) {
  const location = join(studioHomeDir(), 'film-origins');
  const file = join(location, createHash('sha256').update(JSON.stringify([api(), accountOf(key), folder])).digest('hex'));
  const valid = /^example:[a-z0-9][\w.-]{0,38}\/[a-z0-9][\w.-]{0,99}$/i;
  if (entry) {
    if (!valid.test(entry)) return null;
    await mkdir(location, { recursive: true });
    await writeFile(file, entry, { mode: 0o600 });
  }
  const source = await readFile(file, 'utf8').catch(() => '');
  return valid.test(source) ? source : null;
}
