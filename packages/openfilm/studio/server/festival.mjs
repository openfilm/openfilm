// @ts-check
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { accountId } from './accounts.mjs';
import { FILM_RENDER_MAX_BYTES, ask, signInFirst } from './community-share.mjs';
import { festivalKey } from './festival-account.mjs';
import { HttpError } from './http.mjs';
import { serviceUrl } from './providers/common.mjs';
import { serviceFetch } from './service-fetch.mjs';
import { FINISH_VIDEO_MS, forgetScreeningPreview, localScreeningPreview } from './screening-upload.mjs';

// Never forward arbitrary URL fragments, management routes, queries, account keys or deadlines.
export const festivalBodyLimit = (/** @type {string[]} */ parts) =>
  (parts.length === 3 && parts[0] === 'contests' && ['film','whale','joint'].includes(parts[1] ?? '') && parts[2] === 'media')
    ? (4 << 20) + 1024 : 24 << 10;
const contest = /^(film|whale|invite|share|promo|joint|contribute)$/;
/** @param {string[]} parts @param {string} method */
export function festivalRoute(parts, method) {
  const [area, event, entry, operation] = parts;
  if (parts.length === 1 && area && (
    (method === 'GET' && ['status', 'perks', 'screenings', 'wishes', 'results'].includes(area)) ||
    (method === 'POST' && ['gift', 'screenings', 'wishes'].includes(area))
  )) return area;
  if (parts.length === 2 && area === 'screenings' && method === 'POST' &&
    (event === 'contest' || event === 'preview')) return area + '/' + event;
  if (area === 'contests' && event && contest.test(event)) {
    if (parts.length === 2 && (method === 'GET' || method === 'POST')) return area + '/' + event;
    if (parts.length === 3 && method === 'POST' && entry === 'media' && ['film','whale','joint'].includes(event)) return parts.join('/');
    if (entry && /^[a-zA-Z0-9_-]{1,100}$/.test(entry)) {
      if ((method === 'DELETE' && parts.length === 3) ||
          (method === 'POST' && parts.length === 4 && operation === 'claim')) return parts.join('/');
    }
  }
  throw new HttpError(404, 'Unknown festival request.');
}

/** A private media reference is opaque to the client. Never forward a path or external URL. @param {unknown} data */
function movie(data) {
  const video = /** @type {{video?: unknown} | null} */ (data)?.video;
  const match = typeof video === 'string' && /^private:(mp4|webm):([1-9]\d{0,9}):[a-f0-9]{64}$/.exec(video);
  if (!match || Number(match[2]) > FILM_RENDER_MAX_BYTES) throw new HttpError(400, 'Invalid screening video.', {code:'invalid_video'});
  return {video, type:'video/' + match[1], size:Number(match[2])};
}

const PREVIEW_PART = 8 << 20;
/** Check a bounded part and its owner before handing any bytes to the player.
 * @param {unknown} data @param {() => Promise<string | null>} identify @param {AbortSignal} signal
 * @param {typeof fetch} [get] @param {number} [from] @param {number} [through] */
export async function screeningPreview(data, identify, signal, get = serviceFetch, from = 0, through = Infinity) {
  const {video, type, size} = movie(data);
  const to = Math.min(through, from + PREVIEW_PART - 1, size - 1), length = to - from + 1;
  if (!Number.isSafeInteger(from) || from < 0 || !Number.isSafeInteger(to) || length < 1) throw new HttpError(416, 'Invalid range.');
  signal.throwIfAborted();
  const key = await identify();
  if (!key) throw signInFirst();
  const local = localScreeningPreview(key, video, size);
  if (local) {
    if (await identify() !== key) throw signInFirst();
    signal.throwIfAborted();
    return {type, bytes:local.subarray(from, to + 1)};
  }
  const partial = length !== size;
  const response = await get(serviceUrl('API', 'https://openfilm.dev') + '/v1/community/festival/screenings/preview', {
    method:'POST', headers:{authorization:'Bearer ' + key, 'content-type':'application/json', 'accept-encoding':'identity',
      ...(partial ? {range:`bytes=${from}-${to}`} : {})},
    body:JSON.stringify({video}), redirect:'error', signal:AbortSignal.any([signal, AbortSignal.timeout(180_000)]),
  });
  const unavailable = () => new HttpError(502, 'The screening preview is unavailable.', {code:'media_unavailable'});
  if (response.status !== (partial ? 206 : 200) || response.headers.get('content-type')?.split(';')[0] !== type ||
      response.headers.get('content-range') !== (partial ? `bytes ${from}-${to}/${size}` : null) ||
      Number(response.headers.get('content-length')) !== length || !response.body) {
    await response.body?.cancel();
    if (response.status === 401) throw signInFirst();
    throw unavailable();
  }
  const bytes = Buffer.allocUnsafe(length);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      if (value.byteLength > length - offset) throw unavailable();
      bytes.set(value, offset);
      offset += value.byteLength;
    }
    if (offset !== length) throw unavailable();
  } finally { await reader.cancel().catch(() => {}); }
  if (await identify() !== key) throw signInFirst();
  signal.throwIfAborted();
  return {type, bytes};
}

/** The player can seek from either end. Only a single byte range is served.
 * @param {string | undefined} header @param {number} size */
export function previewRange(header, size) {
  if (header === undefined) return { from:0, to:size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const from = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const to = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  return from <= to ? { from, to } : null;
}

/** One Studio's private previews. A video element cannot attach the account header. Give it a short-lived
 * opaque URL, still behind Studio's person-only session. Keep no device key and check the account on every part. */
export function screeningPreviews() {
  const lifetime = 20 * 60_000;
  let playing = 0;
  /** @type {Map<string, ReturnType<typeof movie> & {owner:string, expires:number}>} */
  const tickets = new Map();
  /** @param {unknown} data @param {() => Promise<string | null>} identify */
  async function issue(data, identify) {
    const clip = movie(data);
    const key = await identify();
    if (!key) throw signInFirst();
    const token = randomBytes(32).toString('base64url');
    for (const [id, ticket] of tickets) if (ticket.expires <= Date.now() || tickets.size >= 8) tickets.delete(id);
    tickets.set(token, { ...clip, owner:accountId(key), expires:Date.now() + lifetime });
    return { url:'/api/festival/screenings/preview/' + token, size:clip.size, type:clip.type };
  }
  /** @param {string} token @param {import('./http.mjs').Req} req @param {import('./http.mjs').Res} res */
  async function play(token, req, res) {
    const clip = tickets.get(token);
    if (!clip || clip.expires <= Date.now()) {
      tickets.delete(token);
      throw new HttpError(404, 'The preview has expired.');
    }
    const identify = () => festivalKey(clip.owner);
    await identify();
    const {size, type} = clip;
    const range = previewRange(req.headers.range, size);
    res.setHeader('accept-ranges', 'bytes');
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('cross-origin-resource-policy', 'same-origin');
    if (!range) return res.writeHead(416, {'content-range':`bytes */${size}`}).end();
    const {from, to} = range;
    const head = () => res.writeHead(req.headers.range ? 206 : 200, {
      'content-type':type, 'content-length':to - from + 1,
      ...(req.headers.range ? {'content-range':`bytes ${from}-${to}/${size}`} : {}),
    });
    if (req.method === 'HEAD') return head().end();
    if (playing >= 8) throw new HttpError(429, 'Too many previews.');
    playing++;
    const control = new AbortController(), stop = () => control.abort();
    res.once('close', stop);
    try {
      for (let at = from; at <= to && !res.destroyed;) {
        // Give the player the file header quickly so it can ask for an index at the end without waiting for 8 MiB.
        const through = at === 0 && size > PREVIEW_PART ? Math.min(to, (256 << 10) - 1) : to;
        const {bytes} = await screeningPreview(clip, identify, control.signal, serviceFetch, at, through);
        clip.expires = Date.now() + lifetime;
        if (at === from) head();
        if (!res.write(bytes)) await once(res, 'drain', { signal:control.signal });
        at += bytes.length;
      }
      res.end();
    } catch (error) {
      if (control.signal.aborted) return;
      if (res.headersSent) res.destroy();
      else throw error;
    } finally { playing--; res.off('close', stop); }
  }
  return {issue, play};
}

/** @param {string[]} parts @param {string} method @param {unknown} data
 * @param {() => Promise<string | null>} identify @param {typeof fetch} [get] */
export async function festivalRequest(parts, method, data, identify, get) {
  const route = festivalRoute(parts, method);
  if (route === 'screenings/preview') throw new HttpError(404, 'Use the video preview.');
  if (route === 'screenings/contest') data = {video:movie(data).video};
  if (route === 'screenings' && method === 'POST' && /** @type {{action?: unknown} | null} */ (data)?.action === 'create') movie(data);
  const publicRead = route === 'status' || route === 'results' || (route === 'wishes' && method === 'GET');
  const account = async () => {
    try { return await identify(); }
    catch (error) {
      if (error instanceof HttpError && error.status === 403) throw signInFirst();
      throw error;
    }
  };
  const key = route === 'results' || route === 'status' ? undefined : await account();
  if (!publicRead && !key) throw signInFirst();
  const result = await ask(method, '/v1/community/festival/' + route, {
    /* A screening copy reads and then writes the entire video. Other video submissions need one transfer. */
    ...(route === 'screenings/contest' ? {timeoutMs:2 * FINISH_VIDEO_MS} : {}),
    ...(method === 'POST' && (route.endsWith('/media') ||
      /^contests\/(film|whale|joint)$/.test(route)) ? {timeoutMs:FINISH_VIDEO_MS} : {}),
    ...(route === 'status' ? { timeoutMs: 5000 } : {}),
    ...(key ? { key } : {}), ...(method === 'POST' ? { body: data } : {}), ...(get ? { fetch: get } : {}),
  });
  if (key && await account() !== key) throw signInFirst();
  if (!result || typeof result !== 'object') throw new HttpError(502, 'Missing festival response.');
  if (route === 'screenings' && method === 'POST') forgetScreeningPreview();
  return result;
}
