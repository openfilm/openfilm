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
 * Through the person's proxy when one is set (HTTPS_PROXY for an https address, HTTP_PROXY for an http one, as Node's
 * fetch takes them; NO_PROXY's exceptions go direct): the connection is a tunnel the proxy opens (CONNECT), kept as a
 * direct one is. Measured 2026-12-04 in OpenFilm Dev's Node (24.22, its fetch): a request after 5 s of quiet opened a
 * new connection every time, 3.6–5.5 s more than one kept, so through a proxy every click after a pause paid it.
 *
 * Its windows are wide (WINDOW, CONNECTION_WINDOW): HTTP/2 starts each at 64 KB, which across an ocean (0.2–0.4 s a
 * round trip) holds an answer to 64 KB each round trip, a few hundred KB a second.
 *
 * A redirect of a GET or a HEAD is followed by asking for where it sends alone (over the connection when that is the
 * service, else by fetch), not by asking fetch for the whole of it again.
 *
 * `fetch` itself, as before, when: the address is not https; the proxy set is not an http one (SOCKS…, ALL_PROXY
 * alone), or connecting through it failed lately; the body is a stream or a form; the service could not be reached
 * over HTTP/2 lately (it does not speak it, or connecting failed); or the connection failed before an answer, the
 * request then sent again by fetch unless the service may have taken it already (a POST once sent, unless refused).
 */
import http from 'node:http';
import http2 from 'node:http2';
import tls from 'node:tls';
import { pipeline, Readable } from 'node:stream';
import zlib from 'node:zlib';
import { serviceUrl } from './providers/common.mjs';

const { NGHTTP2_CANCEL, NGHTTP2_REFUSED_STREAM } = http2.constants;

/** Closed after this long with no request. */
const IDLE_MS = 15 * 60_000;
/** How much of an answer the service may send ahead, each, and all at once on the connection. */
const WINDOW = 8 * 1024 * 1024;
const CONNECTION_WINDOW = 32 * 1024 * 1024;
/** Redirects followed at most, as fetch follows them. */
const MAX_REDIRECTS = 20;
/** Pinged this often while kept. */
const PING_MS = 20_000;
/** A ping unanswered this long: the connection is gone. */
const PING_WAIT_MS = 5_000;
/** Connecting longer than this: fetch instead. */
const CONNECT_MS = 10_000;
/** After HTTP/2 failed to connect to a service: fetch for it this long. */
const SHUN_MS = 10 * 60_000;

/** A variable of the environment in either case, the lower first (as Node's fetch reads them). @param {string} name */
const envOf = (name) => process.env[name.toLowerCase()]?.trim() || process.env[name.toUpperCase()]?.trim() || '';

/** Whether NO_PROXY says `url` goes direct: `*`, its host, a domain it is under (`example.com`, `.example.com`, `*.example.com`), with its port when one is said. @param {URL} url */
function noProxy(url) {
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');
  for (const raw of envOf('no_proxy').split(/[\s,]+/)) {
    const entry = raw.trim().toLowerCase();
    if (!entry) continue;
    if (entry === '*') return true;
    const m = /^(?:\*?\.)?(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(entry);
    if (!m) continue;
    const name = m[1].replace(/^\[|\]$/g, '');
    if (m[2] && m[2] !== port) continue;
    if (host === name || host.endsWith(`.${name}`)) return true;
  }
  return false;
}

/**
 * How `url` is reached, as Node's fetch would reach it with the proxy set (environment.mjs sets them from the system's
 * proxy): direct (null), through an http proxy (its address), or not here at all (false: a SOCKS proxy, ALL_PROXY
 * alone, one not readable), which fetch takes as it takes it. @param {URL} url @returns {URL | null | false}
 */
export function proxyFor(url) {
  const named = envOf(url.protocol === 'https:' ? 'https_proxy' : 'http_proxy');
  if (!named) return envOf('all_proxy') ? false : null;
  if (noProxy(url)) return null;
  try {
    const proxy = new URL(named.includes('://') ? named : `http://${named}`);
    return proxy.protocol === 'http:' ? proxy : false;
  } catch { return false; }
}

/**
 * A tunnel through `proxy` to `origin` (CONNECT), its socket once the proxy says it is open: TLS over it for an https
 * origin (HTTP/2 asked for), else the socket itself.
 * @param {URL} proxy @param {URL} origin @param {number} waitMs @returns {Promise<import('node:net').Socket>}
 */
function tunnel(proxy, origin, waitMs) {
  return new Promise((resolve, reject) => {
    const port = origin.port || (origin.protocol === 'https:' ? '443' : '80');
    const to = `${origin.hostname}:${port}`;
    const user = proxy.username ? `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}` : '';
    const req = http.request({
      host: proxy.hostname.replace(/^\[|\]$/g, ''), port: Number(proxy.port || 80), method: 'CONNECT', path: to, agent: false,
      headers: { host: to, ...(user ? { 'proxy-authorization': `Basic ${Buffer.from(user).toString('base64')}` } : {}) },
    });
    const timer = setTimeout(() => req.destroy(new Error('The proxy took too long to open a tunnel.')), waitMs);
    req.once('connect', (res, socket, head) => {
      clearTimeout(timer);
      if (res.statusCode !== 200) { socket.destroy(); reject(new Error(`The proxy refused the tunnel (${res.statusCode}).`)); return; }
      /* what came in the same read after the proxy's answer is the service's own first bytes (over cleartext its
         SETTINGS, sent before it is asked anything): back in front of the socket, or HTTP/2 never hears them */
      if (head.length) socket.unshift(head);
      resolve(origin.protocol === 'https:' ? tls.connect({ socket, servername: origin.hostname, ALPNProtocols: ['h2'] }) : socket);
    });
    req.once('error', (e) => { clearTimeout(timer); reject(e); });
    req.end();
  });
}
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
 * @typedef {{ origin: string, key: string, session: http2.ClientHttp2Session | null, socket: import('node:net').Socket | null,
 *   ready: Promise<void>, heard: number, open: number, idle: NodeJS.Timeout | null, ping: NodeJS.Timeout, gone: boolean }} Held
 * One connection (`key`: its origin and the proxy it goes through): its session once open (through a proxy, once the
 * tunnel is), when it was last heard from (connected, a ping answered, an answer), how many requests are on it.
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
    if (held.get(h.key) === h) held.delete(h.key);
    h.gone = true;
    clearInterval(h.ping);
    if (h.idle) clearTimeout(h.idle);
    if (!h.session) { h.socket?.destroy(); return; }
    if (graceful) h.session.close(); else h.session.destroy();
  };

  /* what keeps the process alive: a connection with requests on it, never an idle one */
  const holds = (/** @type {Held} */ h) => {
    const s = h.session;
    if (!s || s.closed || s.destroyed) return;
    if (h.open > 0) s.ref(); else s.unref();
  };

  /** @param {string} origin @param {URL | null} proxy @param {string} key @returns {Held} */
  const connect = (origin, proxy, key) => {
    /** @type {Held} */
    const h = { origin, key, session: null, socket: null, ready: Promise.resolve(), heard: Date.now(), open: 0, idle: null, gone: false, ping: setInterval(() => {
      const session = h.session;
      if (!session || session.closed || session.destroyed || session.connecting) return;
      const late = setTimeout(() => drop(h), pingWaitMs);
      late.unref();
      try {
        session.ping((err) => { clearTimeout(late); if (err) drop(h); else h.heard = Date.now(); });
      } catch { clearTimeout(late); drop(h); }
    }, pingMs) };
    h.ping.unref();
    /** @param {import('node:net').Socket | null} socket the tunnel through the proxy (none: direct) */
    const open = (socket) => {
      const session = http2.connect(origin, { settings: { initialWindowSize: WINDOW }, ...(socket ? { createConnection: () => socket } : {}) });
      h.session = session;
      session.on('error', () => drop(h));
      /* the service going away (a restart): the requests on it finish, the next ones go on a new connection */
      session.on('goaway', () => drop(h, true));
      session.on('close', () => { if (held.get(key) === h) held.delete(key); clearInterval(h.ping); if (h.idle) clearTimeout(h.idle); });
      holds(h);
      return new Promise((resolve, reject) => {
        session.once('connect', () => {
          h.heard = Date.now();
          try { session.setLocalWindowSize(CONNECTION_WINDOW); } catch { /* the window it has */ }
          resolve(undefined);
        });
        session.once('error', reject);
        session.once('close', () => reject(new Error('Closed before it connected.')));
      });
    };
    h.ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Connecting took too long.')), connectMs);
      const opened = proxy
        ? tunnel(proxy, new URL(origin), connectMs).then((socket) => {
          h.socket = socket;
          if (h.gone) { socket.destroy(); throw new Error('Let go before it connected.'); }
          return open(socket);
        })
        : open(null);
      opened.then(() => { clearTimeout(timer); resolve(); }, (e) => { clearTimeout(timer); reject(e); });
    });
    h.ready.catch(() => { shunned.set(key, Date.now() + SHUN_MS); drop(h); });
    held.set(key, h);
    return h;
  };

  /** @param {string} origin @param {URL | null} proxy @returns {Held} */
  const connectionTo = (origin, proxy) => {
    const key = proxy ? `${origin} via ${proxy.origin}` : origin;
    const had = held.get(key);
    if (had && !had.gone && !had.session?.closed && !had.session?.destroyed && Date.now() - had.heard < staleMs) return had;
    if (had) drop(had);
    return connect(origin, proxy, key);
  };

  /* a request on it: it keeps the process alive meanwhile; the last one done, it closes after idleMs */
  const begin = (/** @type {Held} */ h) => {
    h.open += 1;
    if (h.idle) { clearTimeout(h.idle); h.idle = null; }
    holds(h);
  };
  const end = (/** @type {Held} */ h) => {
    h.open -= 1;
    if (h.open > 0 || h.gone || h.session?.closed || h.session?.destroyed) return;
    holds(h);
    h.idle = setTimeout(() => drop(h, true), idleMs);
    h.idle.unref();
  };

  /**
   * @param {URL} url @param {RequestInit} init @param {string} method @param {Headers} given @param {Buffer | null} bytes
   * @param {URL | null} proxy what it goes through (none: direct) @param {number} hops redirects followed before it
   * @returns {Promise<Response>}
   */
  const send = (url, init, method, given, bytes, proxy, hops) => new Promise((resolve, reject) => {
    const h = connectionTo(url.origin, proxy);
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
      const session = /** @type {http2.ClientHttp2Session} */ (h.session);
      try { stream = session.request(headers, { endStream: !bytes }); } catch (e) { finish(); drop(h); reject(new Unsent(e)); return; }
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
          const location = head.location;
          /* a GET's or a HEAD's: where it sends asked for alone (redirect: 'error' refuses one, as fetch does); another's,
             followed by fetch, as it follows them */
          if (init.redirect === 'error') reject(new TypeError('fetch failed', { cause: new Error(`Redirected (${status}).`) }));
          else if ((method === 'GET' || method === 'HEAD') && typeof location === 'string' && location) {
            if (hops >= MAX_REDIRECTS) { reject(new TypeError('fetch failed', { cause: new Error('Redirected too many times.') })); return; }
            let next;
            try { next = new URL(location, url); } catch (e) { reject(new TypeError('fetch failed', { cause: e })); return; }
            /* elsewhere: without the person's key, as fetch drops it on a redirect to another origin */
            const headers = new Headers(init.headers ?? {});
            if (next.origin !== url.origin) for (const name of ['authorization', 'cookie', 'proxy-authorization']) headers.delete(name);
            go(next, { ...init, headers }, hops + 1).then(resolve, reject);
          } else reject(IDEMPOTENT.has(method) ? new Unsent() : new TypeError('fetch failed'));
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
    return go(new URL(String(input)), init, 0);
  }
  /** @param {URL} url @param {RequestInit} init @param {number} hops redirects followed before it @returns {Promise<Response>} */
  async function go(url, init, hops) {
    const over = (url.protocol === 'https:' || (cleartext && url.protocol === 'http:')) && (!only || only().includes(url.origin));
    const proxy = over ? proxyFor(url) : false;
    if (!over || proxy === false || (shunned.get(proxy ? `${url.origin} via ${proxy.origin}` : url.origin) ?? 0) > Date.now()) return fallback(url.href, init);
    const given = new Headers(init.headers ?? {});
    const bytes = await bytesOf(init.body, given);
    if (bytes === undefined) return fallback(url.href, init);
    try {
      return await send(url, init, String(init.method ?? 'GET').toUpperCase(), given, bytes, proxy, hops);
    } catch (e) {
      if (e instanceof Unsent && !init.signal?.aborted) return fallback(url.href, init);
      throw e;
    }
  }
  /** Closes its connections at once (tests). */
  const closeAll = () => { for (const h of [...held.values()]) drop(h); };
  return Object.assign(serviceFetch, { closeAll });
}

/**
 * Studio's, for OpenFilm's service (community-share.mjs ask) and, with the service at openfilm.dev, the Community's
 * media beside it (assets.openfilm.dev: the posters Studio keeps, community-pictures.mjs), so twenty posters come over
 * one connection rather than twenty: any other address goes by fetch.
 */
export const serviceFetch = createServiceFetch({ only: () => {
  try {
    const api = new URL(serviceUrl('API', 'https://openfilm.dev'));
    return [api.origin, ...(api.origin === 'https://openfilm.dev' ? ['https://assets.openfilm.dev'] : [])];
  } catch { return []; }
} });
