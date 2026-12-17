// @ts-check
/** Small HTTP helpers for Studio's server: JSON in and out, errors as JSON. */
import { AsyncLocalStorage } from 'node:async_hooks';

/** @typedef {import('node:http').IncomingMessage} Req */
/** @typedef {import('node:http').ServerResponse} Res */

export class HttpError extends Error {
  /** @param {number} status @param {string} message @param {Record<string, unknown>} [extra] */
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/**
 * What went wrong, as an answer says it to whoever asked: an Error's message, never its stack (CodeQL
 * js/stack-trace-exposure). Nothing of Studio's throws anything else; such a value is the server's log's, not an answer's.
 * @param {unknown} e @returns {string}
 */
export const errorText = (e) => e instanceof Error ? e.message : 'something went wrong';

/** @param {Res} res @param {number} status @param {unknown} body */
export function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

/**
 * The API request being answered (server.mjs answers each in it): its method, its path (with its query) and, once
 * readJson has read it, its body. What a share it begins keeps, to begin it again as it was asked when Studio starts
 * again before it ended (community-share.mjs keepShare).
 * @type {AsyncLocalStorage<{ req?: Req, method: string, path: string, body?: unknown }>}
 */
export const asking = new AsyncLocalStorage();

/** The request's JSON body (at most 4 MB: an edit or a project path, never media). */
export async function readJson(/** @type {Req} */ req, limit = 4 << 20) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new HttpError(413, 'request body too large');
    chunks.push(chunk);
  }
  /** @type {any} */
  let body = {};
  if (size) {
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw new HttpError(400, 'the body is not JSON'); }
  }
  const asked = asking.getStore();
  if (asked?.req === req) asked.body = body;
  return body;
}

/** The value of a cookie on the request; null when it is not there or its % escapes are broken. */
export function cookie(/** @type {Req} */ req, /** @type {string} */ name) {
  const match = new RegExp(`(?:^|;\\s*)${name}=([^;]+)`).exec(req.headers.cookie ?? '');
  if (!match) return null;
  /* a cookie is written by a browser we do not control: a stray % must not throw out of every request */
  try { return decodeURIComponent(match[1]); }
  catch { return null; }
}
