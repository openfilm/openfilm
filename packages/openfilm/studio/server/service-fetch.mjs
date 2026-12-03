// @ts-check
/**
 * Requests to OpenFilm's service over one HTTP/2 connection, kept while Studio uses it: `fetch` as it is called, with
 * the same answer (a Response), only sooner.
 *
 * Measured 2026-11-30 from a Mac in China (Node 24 in OpenFilm Dev, a TUN proxy): a new TLS connection to openfilm.dev
 * took 0.8–2.9 s; Node's fetch keeps one about 4 s once idle and opens one for each request asked at the same time, so
 * a post's page (its words, comments, likes, author) paid it several times over. On one HTTP/2 connection six requests
 * side by side took 0.5 s each, and one after 30 s of quiet 0.53 s.
 *
 * The connection is pinged every PING_MS while kept, so one a network dropped is known before a request waits on it;
 * one not heard from for longer (the computer slept) is not used again. It closes after IDLE_MS with no request, and
 * never keeps the process alive by itself.
 *
 * `fetch` itself, as before, when: the address is not https; a proxy is set (HTTPS_PROXY…, which Node's fetch takes and
 * HTTP/2 here cannot); the body is a stream or a form; the service could not be reached over HTTP/2 lately (it does not
 * speak it, or connecting failed); or the connection failed before an answer, the request then sent again by fetch
 * unless the service may have taken it already (a POST once sent, unless refused).
 */
import http2 from 'node:http2';
import { pipeline, Readable } from 'node:stream';
import zlib from 'node:zlib';
import { serviceUrl } from './providers/common.mjs';

const { NGHTTP2_CANCEL, NGHTTP2_REFUSED_STREAM } = http2.constants;

/** Closed after this long with no request. */
const IDLE_MS = 5 * 60_000;
/** Pinged this often while kept. */
const PING_MS = 20_000;
/** A ping unanswered this long: the connection is gone. */
const PING_WAIT_MS = 5_000;
/** Connecting longer than this: fetch instead. */
const CONNECT_MS = 10_000;
/** After HTTP/2 failed to connect to a service: fetch for it this long. */
const SHUN_MS = 10 * 60_000;

/** A proxy Node's fetch would take (environment.mjs sets them from the system's proxy). */
const PROXY_VARS = ['https_proxy', 'HTTPS_PROXY', 'http_proxy', 'HTTP_PROXY', 'all_proxy', 'ALL_PROXY'];
const proxied = () => PROXY_VARS.some((name) => process.env[name]?.trim());
/** Headers HTTP/2 does not carry. */
const CONNECTION_HEADERS = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'host', 'te']);
/** Methods the service may be asked twice. */
const IDEMPOTENT = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']);
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** Statuses a Response has no body for. */
const NO_BODY = new Set([101, 103, 204, 205, 304]);

/** The connection failed before the service could have taken the request: fetch may send it. */
class Unsent extends Error {
  /** @param {unknown} [cause] */
  constructor(cause) { super('The connection to OpenFilm\'s service failed before the request was taken.', { cause }); }
}

/**
 * A request's body as bytes; `undefined` for one HTTP/2 here does not send (a stream, a form), which fetch sends instead.
 * @param {unknown} body @param {Headers} headers its headers, given the type fetch would give it
 * @returns {Promise<Buffer | null | undefined>}
 */
async function bytesOf(body, headers) {
  if (body === undefined || body === null) return null;
  if (typeof body === 'string') {
    if (!headers.has('content-type')) headers.set('content-type', 'text/plain;charset=UTF-8');
    return Buffer.from(body);
  }
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof Blob) {
    if (body.type && !headers.has('content-type')) headers.set('content-type', body.type);
    return Buffer.from(await body.arrayBuffer());
  }
  return undefined;
}

/**
 * @typedef {{ origin: string, session: http2.ClientHttp2Session, ready: Promise<void>, heard: number, open: number,
 *   idle: NodeJS.Timeout | null, ping: NodeJS.Timeout }} Held
 * One connection: when it was last heard from (connected, a ping answered, an answer), how many requests are on it.
 */

/**
 * A fetch for OpenFilm's service. `fallback`: what sends a request HTTP/2 here does not (fetch). `only`: the origins
 * reached over HTTP/2 (any, unless said); the rest go by `fallback`. `cleartext`: http addresses over HTTP/2 too,
 * unencrypted (tests). The rest: the times above, shorter in tests.
 * @param {{ fallback?: typeof fetch, only?: () => string[], cleartext?: boolean, idleMs?: number, pingMs?: number, pingWaitMs?: number, connectMs?: number }} [o]
 */
export function createServiceFetch({ fallback = (input, init) => fetch(input, init), only, cleartext = false, idleMs = IDLE_MS, pingMs = PING_MS, pingWaitMs = PING_WAIT_MS, connectMs = CONNECT_MS } = {}) {
  /** @type {Map<string, Held>} */
  const held = new Map();
  /** services to reach by fetch until then */
  /** @type {Map<string, number>} */
  const shunned = new Map();
  /* not heard from in this long: it missed pings (the computer slept, the network changed), not trusted */
  const staleMs = pingMs * 2 + pingWaitMs;

  /** @param {Held} h @param {boolean} [graceful] let the requests on it finish */
  const drop = (h, graceful = false) => {
    if (held.get(h.origin) === h) held.delete(h.origin);
    clearInterval(h.ping);
    if (h.idle) clearTimeout(h.idle);
    if (graceful) h.session.close(); else h.session.destroy();
  };

  /** @param {string} origin @returns {Held} */
  const connect = (origin) => {
    const session = http2.connect(origin);
    /** @type {Held} */
    const h = { origin, session, ready: Promise.resolve(), heard: Date.now(), open: 0, idle: null, ping: setInterval(() => {
      if (session.closed || session.destroyed || session.connecting) return;
      const late = setTimeout(() => drop(h), pingWaitMs);
      late.unref();
      try {
        session.ping((err) => { clearTimeout(late); if (err) drop(h); else h.heard = Date.now(); });
      } catch { clearTimeout(late); drop(h); }
    }, pingMs) };
    h.ping.unref();
    h.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Connecting took too long.')), connectMs);
      session.once('connect', () => { clearTimeout(timer); h.heard = Date.now(); resolve(); });
      session.once('error', (e) => { clearTimeout(timer); reject(e); });
      session.once('close', () => { clearTimeout(timer); reject(new Error('Closed before it connected.')); });
    });
    h.ready.catch(() => { shunned.set(origin, Date.now() + SHUN_MS); drop(h); });
    session.on('error', () => drop(h));
    /* the service going away (a restart): the requests on it finish, the next ones go on a new connection */
    session.on('goaway', () => drop(h, true));
    session.on('close', () => { if (held.get(origin) === h) held.delete(origin); clearInterval(h.ping); if (h.idle) clearTimeout(h.idle); });
    session.unref();
    held.set(origin, h);
    return h;
  };

  /** @param {string} origin @returns {Held} */
  const connectionTo = (origin) => {
    const had = held.get(origin);
    if (had && !had.session.closed && !had.session.destroyed && Date.now() - had.heard < staleMs) return had;
    if (had) drop(had);
    return connect(origin);
  };

  /* a request on it: it keeps the process alive meanwhile; the last one done, it closes after idleMs */
  const begin = (/** @type {Held} */ h) => {
    h.open += 1;
    if (h.idle) { clearTimeout(h.idle); h.idle = null; }
    h.session.ref();
  };
  const end = (/** @type {Held} */ h) => {
    h.open -= 1;
    if (h.open > 0 || h.session.closed || h.session.destroyed) return;
    h.session.unref();
    h.idle = setTimeout(() => drop(h, true), idleMs);
    h.idle.unref();
  };

  /**
   * @param {URL} url @param {RequestInit} init @param {string} method @param {Headers} given @param {Buffer | null} bytes
   * @returns {Promise<Response>}
   */
  const send = (url, init, method, given, bytes) => new Promise((resolve, reject) => {
    const h = connectionTo(url.origin);
    begin(h);
    let done = false;
    const finish = () => { if (!done) { done = true; end(h); } };
    /* given up on while it connects: at once, nothing sent */
    const early = () => { finish(); reject(init.signal?.reason); };
    if (init.signal?.aborted) { early(); return; }
    init.signal?.addEventListener('abort', early, { once: true });
    h.ready.then(() => {
      init.signal?.removeEventListener('abort', early);
      if (done) return;
      /** @type {http2.OutgoingHttpHeaders} */
      const headers = { ':method': method, ':path': `${url.pathname}${url.search}`, accept: '*/*', 'accept-language': '*', 'user-agent': 'node', 'accept-encoding': 'br, gzip, deflate' };
      for (const [name, value] of given) if (!CONNECTION_HEADERS.has(name)) headers[name] = value;
      if (bytes) headers['content-length'] = bytes.length;
      /** @type {http2.ClientHttp2Stream} */
      let stream;
      try { stream = h.session.request(headers, { endStream: !bytes }); } catch (e) { finish(); drop(h); reject(new Unsent(e)); return; }
      let answered = false;
      /** why it failed before an answer: sent again by fetch when the service cannot have taken it */
      const failed = (/** @type {unknown} */ cause) => (IDEMPOTENT.has(method) || stream.rstCode === NGHTTP2_REFUSED_STREAM || stream.pending
        ? new Unsent(cause) : new TypeError('fetch failed', { cause }));
      const abort = () => { if (!stream.closed) stream.close(NGHTTP2_CANCEL); if (!answered) reject(init.signal?.reason); };
      init.signal?.addEventListener('abort', abort, { once: true });
      stream.on('response', (head) => {
        answered = true;
        h.heard = Date.now();
        const status = Number(head[':status']);
        if (REDIRECTS.has(status) && init.redirect !== 'manual') {
          stream.close(NGHTTP2_CANCEL);
          /* followed by fetch, as it follows them (redirect: 'error' refuses one, as fetch does) */
          reject(init.redirect === 'error' ? new TypeError('fetch failed', { cause: new Error(`Redirected (${status}).`) }) : IDEMPOTENT.has(method) ? new Unsent() : new TypeError('fetch failed'));
          return;
        }
        const out = new Headers();
        for (const [name, value] of Object.entries(head)) {
          if (name.startsWith(':') || value === undefined) continue;
          for (const one of Array.isArray(value) ? value : [value]) out.append(name, String(one));
        }
        if (method === 'HEAD' || NO_BODY.has(status)) {
          stream.resume();
          resolve(new Response(null, { status, headers: out }));
          return;
        }
        const coding = (out.get('content-encoding') ?? '').trim().toLowerCase();
        const unzip = coding === 'br' ? zlib.createBrotliDecompress() : coding === 'gzip' || coding === 'x-gzip' ? zlib.createGunzip() : coding === 'deflate' ? zlib.createInflate() : null;
        /** @type {Readable} */
        let body = stream;
        if (unzip) {
          body = pipeline(stream, unzip, () => {});
          out.delete('content-encoding');
          out.delete('content-length');
        }
        resolve(new Response(/** @type {any} */ (Readable.toWeb(body)), { status, headers: out }));
      });
      stream.on('error', (e) => { if (!answered) reject(failed(e)); });
      stream.on('close', () => {
        init.signal?.removeEventListener('abort', abort);
        finish();
        if (!answered) reject(failed(new Error(`The stream closed (${stream.rstCode}).`)));
      });
      if (bytes) stream.end(bytes);
    }, (e) => {
      init.signal?.removeEventListener('abort', early);
      if (done) return;
      finish();
      reject(new Unsent(e));
    });
  });

  /**
   * @param {string | URL | Request} input @param {RequestInit} [init]
   * @returns {Promise<Response>}
   */
  async function serviceFetch(input, init = {}) {
    if (input instanceof Request) return fallback(input, init);
    const url = new URL(String(input));
    const over = (url.protocol === 'https:' || (cleartext && url.protocol === 'http:')) && (!only || only().includes(url.origin));
    if (!over || proxied() || (shunned.get(url.origin) ?? 0) > Date.now()) return fallback(input, init);
    const given = new Headers(init.headers ?? {});
    const bytes = await bytesOf(init.body, given);
    if (bytes === undefined) return fallback(input, init);
    try {
      return await send(url, init, String(init.method ?? 'GET').toUpperCase(), given, bytes);
    } catch (e) {
      if (e instanceof Unsent && !init.signal?.aborted) return fallback(input, init);
      throw e;
    }
  }
  /** Closes its connections at once (tests). */
  const closeAll = () => { for (const h of [...held.values()]) drop(h); };
  return Object.assign(serviceFetch, { closeAll });
}

/** Studio's, for OpenFilm's service alone (community-share.mjs ask): any other address goes by fetch. */
export const serviceFetch = createServiceFetch({ only: () => {
  try { return [new URL(serviceUrl('API', 'https://openfilm.dev')).origin]; } catch { return []; }
} });
