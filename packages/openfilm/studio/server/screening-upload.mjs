// @ts-check
/** The film plugin can send its temporary render, but it never gets a device key. */
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { accountId } from './accounts.mjs';
import { FILM_RENDER_MAX_BYTES } from './community-share.mjs';
import { communityMember } from './festival-account.mjs';
import { HttpError } from './http.mjs';
import { serviceUrl } from './providers/common.mjs';
import { serviceFetch } from './service-fetch.mjs';

const PART = 3 << 20, SMALLEST = PART / 16;
export const FINISH_VIDEO_MS = 15 * 60_000;
/* A break in the connection (a lift, a changed network, a busy service) is waited out as the contest's upload does:
   giving up throws the whole render away. One part's limit, and the last one's: the service checks and stores the whole
   film before it answers that. */
const WAITS = [0.5, 1, 2, 4, 8, 15, 30, 30, 30].map((seconds) => seconds * 1000);
const PART_LIMIT = 120_000;
const digest = (/** @type {string} */ text) => createHash('sha256').update(text).digest('hex');
const unavailable = () => new HttpError(503, 'The screening upload is unavailable.', { code:'media_unavailable' });
const signIn = () => new HttpError(401, 'Sign in to OpenFilm to send a screening.', { code:'sign_in_required' });
const invalid = () => new HttpError(422, 'The film could not be exported.', { code:'export_failed' });
const tooLarge = () => new HttpError(413, 'The film exceeds 4 GB.', { code:'too_large' });

// The export queue removes its temporary movie as soon as the upload finishes. Keep one verified
// render in Studio for a short preview, never a path, password, or device credential.
const PREVIEW_AGE = 20 * 60_000, PREVIEW_MAX = 32 << 20;
let capturing = false;
/** @type {{ owner: string, video: string, bytes: Buffer, expires: number, timer: NodeJS.Timeout } | undefined} */
let preview;

export function forgetScreeningPreview() {
  if (preview) clearTimeout(preview.timer);
  preview = undefined;
}

/** @param {string} key @param {unknown} video @param {number} size */
export function localScreeningPreview(key, video, size) {
  if (preview && (preview.owner !== accountId(key) || Date.now() >= preview.expires)) forgetScreeningPreview();
  return preview && preview.video === video && preview.bytes.length === size ? preview.bytes : undefined;
}

/**
 * Check before starting the render, each request and delivery of its result. Only the hashes
 * of the project id and frozen edit leave this computer along with the movie.
 * @param {string | string[] | undefined} owner
 * @param {typeof communityMember} [identify] @param {typeof fetch} [get] @param {number[]} [waits]
 */
export async function beginScreening(owner, identify = communityMember, get = serviceFetch, waits = WAITS) {
  async function current() {
    const key = await identify();
    if (!key || !owner) throw signIn();
    if (accountId(key) !== owner) throw new HttpError(409, 'The active account changed.', { code:'account_changed' });
    return key;
  }
  const device = accountId(await current());
  const url = serviceUrl('API', 'https://openfilm.dev') + '/v1/community/festival/screenings/desktop';

  /** One part. A passing trouble (the line, a busy service) answers as such, to be sent again. A repeated part has the
   * same session and offset, and the same bytes or fewer. Never follow a redirect with credentials.
   * @param {string} body @param {AbortSignal} signal @param {number} limit
   * @returns {Promise<{ answer: any } | { failed: 'line' | 'busy' | 'lost' | 'locked', wait?: number }>} */
  async function send(body, signal, limit) {
    const key = await current();
    signal.throwIfAborted();
    try {
      const response = await get(url, {
        method:'POST', body, redirect:'error', signal:AbortSignal.any([signal, AbortSignal.timeout(limit)]),
        headers:{ authorization:'Bearer ' + key, 'content-type':'application/json' },
      });
      const answer = await response.json().catch(() => null);
      if (response.ok) return { answer };
      if (response.status === 401 || response.status === 403) throw signIn();
      if (response.status === 413) throw tooLarge();
      if (response.status === 429) {
        const seconds = Number(answer?.retryAfter ?? response.headers.get('retry-after'));
        if (seconds > 0 && seconds <= 60) return { failed:'busy', wait:seconds * 1000 };
        throw new HttpError(429, 'Please try again later.', {code:'rate_limited'});
      }
      if (response.status === 409 && ['not_open','upload_storage_limit'].includes(answer?.error))
        throw new HttpError(409, 'The screening is unavailable.', {code:answer.error});
      /* the service no longer has the beginning: a new version of it went out meanwhile */
      if (answer?.error === 'upload_retry') return { failed: 'lost' };
      if (answer?.error === 'upload_busy') return { failed: 'locked' };
      if (response.status === 400) throw new HttpError(400, 'The movie was not accepted.', {code:'invalid_media'});
      if (response.status < 500) throw unavailable();
      return { failed: 'busy' };
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof HttpError) throw error;
      return { failed: 'line' };
    }
  }

  /** @param {string} id @param {string} timeline @param {string} file
   * @param {AbortSignal} signal @param {(fraction:number) => void} progress */
  return async (id, timeline, file, signal, progress) => {
    signal.throwIfAborted();
    if (!id || !timeline) throw invalid();
    const handle = await open(file, 'r');
    let capture = false;
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || !stat.size) throw invalid();
      const total = stat.size;
      if (total > FILM_RENDER_MAX_BYTES) throw tooLarge();
      // Only a small movie can be kept locally. Larger ones are previewed in ranges from the service.
      if (!capturing) {
        forgetScreeningPreview();
        if (total <= PREVIEW_MAX && process.availableMemory() >= 3 * total) capture = capturing = true;
      }
      const buffer = Buffer.allocUnsafe(capture ? total : Math.min(total, PART));
      /** @param {number} offset @param {number} [size] */
      async function read(offset, size = PART) {
        const length = Math.min(total - offset, size);
        const start = capture ? offset : 0;
        let n = 0;
        while (n < length) {
          signal.throwIfAborted();
          const { bytesRead } = await handle.read(buffer, start + n, length - n, offset + n);
          if (!bytesRead) throw invalid();
          n += bytesRead;
        }
        return buffer.subarray(start, start + length);
      }
      const hash = createHash('sha256');
      for (let at = 0; at < total; at += PART) hash.update(await read(at));
      const project = digest(id), edit = digest(timeline), sha256 = hash.digest('hex');
      const expected = 'private:mp4:' + total + ':' + digest(JSON.stringify(['desktop:' + project + ':' + edit + ':' + sha256, sha256]));
      /** @type {string | undefined} */
      let upload;
      let offset = 0, size = PART, failed = 0, restarts = 0, finalWait = 0;
      while (offset < total) {
        const part = capture ? buffer.subarray(offset, offset + size) : await read(offset, size);
        const began = Date.now();
        const sent = await send(JSON.stringify({ project, edit, sha256, total, offset, upload, data:part.toString('base64') }), signal,
          offset + part.length === total ? FINISH_VIDEO_MS : PART_LIMIT);
        signal.throwIfAborted();
        if ('failed' in sent) {
          if (sent.failed === 'lost') {
            if (restarts++ >= 2) throw unavailable();
            upload = undefined; offset = failed = finalWait = 0; continue;
          }
          // A lost final response may leave the service checking and storing the whole film under a lock.
          const finishing = sent.failed === 'locked' && total - offset <= PART;
          if (finishing ? finalWait >= FINISH_VIDEO_MS : failed >= waits.length) throw unavailable();
          /* a slow line gets through with less at a time */
          if (sent.failed === 'line') size = Math.max(SMALLEST, size / 2);
          const wait = Math.max(sent.wait ?? 0, waits[failed++] ?? waits.at(-1) ?? 30_000);
          if (finishing) finalWait += wait;
          await delay(wait, undefined, { signal });
          continue;
        }
        const reply = sent.answer, end = reply?.offset;
        /* more than was sent this time: an earlier, larger part had arrived though its answer did not */
        if (!reply || typeof reply.upload !== 'string' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(reply.upload)
          || (upload && reply.upload !== upload) || !Number.isSafeInteger(end) || end < offset + part.length || end > total
          || reply.ref !== (end === total ? expected : undefined)) throw unavailable();
        upload = reply.upload;
        offset = end;
        failed = finalWait = 0;
        if (Date.now() - began < 5_000) size = Math.min(PART, size * 2);
        progress(end / total);
      }
      await current();
      signal.throwIfAborted();
      if (capture) {
        preview = { owner: device, video: expected, bytes: buffer, expires: Date.now() + PREVIEW_AGE,
          timer: setTimeout(forgetScreeningPreview, PREVIEW_AGE).unref() };
      }
      return expected;
    } finally {
      if (capture) capturing = false;
      await handle.close();
    }
  };
}
