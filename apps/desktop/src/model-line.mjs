/**
 * The connection the app's own agent asks its models over (pi-agent.mjs), made for a far, lossy or proxied route.
 *
 *  · A connection can go dead without a word: a VPN changes its node, a router forgets it, the computer changes network.
 *    Nothing then closes it, and HTTP/2 puts every next request on that same connection, the retries included, so all of
 *    them wait for nothing while a new connection would work at once. Its pings are answered on any line that lives, so
 *    one on which nothing has come and no upload has moved for SILENT_MS is closed: its request fails at once and is
 *    tried again on a new one. A service thinking quietly for minutes still answers pings and is left alone. HTTP/1.1 has
 *    no pings, so nothing is said of such a connection.
 *  · After a request that failed the next one starts on a new connection (`renew`), whatever the old one looks like.
 *  · Every step sends the whole conversation, so OpenFilm's own service (`own`) gets its pictures once
 *    (sent-pictures.mjs) and the rest compressed: words to about a fifth. A person's own service is sent what it always
 *    was: not every one takes a compressed request, and none knows the pictures' names.
 */
import { channel } from 'node:diagnostics_channel';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import { EnvHttpProxyAgent, install, setGlobalDispatcher } from 'undici';
import { sentPictures } from './sent-pictures.mjs';

export const PING_MS = 10_000;
export const SILENT_MS = 40_000;
/* what a dead line still takes in: a ping every PING_MS is not an upload that moves */
const MOVES = 4096;
/* a small request is not worth the work */
const COMPRESS_FROM = 16 * 1024;
const squeeze = promisify(gzip);

/** Close `socket` once nothing came from it, and no upload moved on it, for `silentMs`. */
function watch(socket, silentMs) {
  let { bytesRead: read, bytesWritten: written } = socket;
  let since = Date.now();
  const timer = setInterval(() => {
    if (socket.destroyed) { clearInterval(timer); return; }
    if (socket.bytesRead !== read || socket.bytesWritten - written > MOVES) since = Date.now();
    ({ bytesRead: read, bytesWritten: written } = socket);
    if (Date.now() - since < silentMs) return;
    clearInterval(timer);
    socket.destroy(Object.assign(new Error('The connection stopped answering.'), { code: 'ETIMEDOUT' }));
  }, Math.max(50, Math.min(5000, silentMs / 4)));
  timer.unref();
  socket.once('close', () => clearInterval(timer));
}

/**
 * Put this process's fetch on such a connection.
 * @param {{ waitMs: number, own?: string[], pingMs?: number, silentMs?: number }} options
 *   `waitMs`: how long a service may take to send anything; `own`: where OpenFilm's own service is (its models' base URLs)
 * @returns {{ renew: () => void }}
 */
export function modelLine({ waitMs, own = [], pingMs = PING_MS, silentMs = SILENT_MS }) {
  /* environment.mjs passes on the person's proxy; a plain Agent would silently bypass it. The connection to the model
     stays open a minute between requests, pinged so a proxy or a router keeps it (undici closes one idle for 4 s): a
     request after a tool that ran longer (a look, a search, a render) needs no new connection first, which took about
     2 s on a far or proxied route. */
  const connection = () => new EnvHttpProxyAgent({
    headersTimeout: waitMs, bodyTimeout: waitMs, proxyTunnel: true,
    keepAliveTimeout: 60_000, h2Options: { pingInterval: pingMs },
    connect: { autoSelectFamilyAttemptTimeout: 2000 },
  });
  let current = connection();
  setGlobalDispatcher(current);
  install();
  channel('undici:client:connected').subscribe(({ socket }) => {
    if (socket?.alpnProtocol === 'h2') watch(socket, silentMs);
  });

  const plain = globalThis.fetch;
  const services = [...new Set(own)].map((base) => ({ base, withPictures: sentPictures(base, plain) }));
  globalThis.fetch = async (input, init) => {
    const body = init?.body;
    const url = String(input?.url ?? input);
    const service = typeof body === 'string' ? services.find(({ base }) => url.startsWith(base)) : undefined;
    const headers = new Headers(init?.headers);
    if (!service || headers.has('content-encoding')) return plain(input, init);
    headers.delete('content-length');
    return service.withPictures(body, { authorization: headers.get('authorization'), signal: init.signal }, async (text) => {
      if (text.length < COMPRESS_FROM) return plain(input, { ...init, headers, body: text });
      const packed = new Headers(headers);
      packed.set('content-encoding', 'gzip');
      return plain(input, { ...init, headers: packed, body: await squeeze(text) });
    });
  };

  return {
    /** The next request goes on a new connection; one still under way on the old (another tool's) ends there. */
    renew() {
      const old = current;
      current = connection();
      setGlobalDispatcher(current);
      void old.close().catch(() => {});
    },
  };
}
