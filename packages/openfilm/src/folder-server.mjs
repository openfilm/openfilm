// @ts-check
/**
 * A folder's files served over HTTP, as a page reads them. An address is a path in the folder: one with `..` (escaped or
 * not), a `\` or a NUL, or an escape that is none, never leaves it, and a folder's address is its index.html. A link in
 * it is followed while it stays inside, or to media the person linked (media-links.mjs); one out of it is refused. Media
 * is read in ranges, a request given up closes its file, and a video's answer says which file it is.
 *
 * The kernel's: the plugins' origin serves a plugin's own folder and a project's files with it as they are; the film's
 * host (host.mjs folderFiles) serves a film's folder through it, with what a film's page needs beside, by its hooks,
 * each optional:
 *   own({ asked, linked, req, res, query })   answers an address of the folder before its file, true when it did (the
 *                                             film's film.html while there is none, or as a queued export froze it)
 *   prepare(asked, query, source)              optionally finishes a media copy before resolving its file and byte range
 *   swap(asked, query, source, referer)       another file to send in the asked one's place (a proxy, a copy made to
 *                                             play it; `referer`: the page that asked, as its request says)
 *   page({ file, asked, rel, query, req, res, headers })  answers an HTML page, true when it did (the film's played by
 *                                             its timeline, a page with the host's script put in); else it is sent as it is
 *   missed(asked)                             is told of a file asked for and not there, or refused (a link out of it)
 * `headers` go on every answer. The handler returns false for an address that is not the folder's: its caller answers
 * that (403). With `parallelMedia`, Windows path checks in flight answer their own 403. With `everyPicture` (true, or
 * what says so of a video and its address), a page's <video> is sent what its player needs to show every picture of its
 * file (open-gop.mjs), which takes it longer around a key frame. A page a person drags through asks where that is: the
 * video's own address, with the header `x-openfilm-ask: seeks`, answers `{ each, slow }` (open-gop.mjs Played), or null
 * where a player is quick everywhere. A script that reads the file always has it as it is.
 */
import { createHash } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { basename, extname, join, normalize, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream';
import { readableFile, readableMedia, referenceSource } from './media-links.mjs';
import { macHeic } from './media-kind.mjs';
import { asPlayed, readPlayed } from './open-gop.mjs';

/** What a folder's files are sent as, by their extension (anything else is bytes). @type {Record<string, string>} */
export const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.avif': 'image/avif', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.qta': 'audio/mp4', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.ogv': 'video/ogg', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm',
  '.glsl': 'text/plain', '.txt': 'text/plain',
};

/** Whether `path` is `folder` or in it. @param {string} folder @param {string} path */
export const within = (folder, path) => path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

/**
 * @typedef {import('node:http').IncomingMessage} Req
 * @typedef {import('node:http').ServerResponse} Res
 * @typedef {boolean | ((video: import('./open-gop.mjs').Played, query: URLSearchParams | undefined) => boolean)} EveryPicture
 * @typedef {{ asked: string, linked: string | null, req: Req, res: Res, query: URLSearchParams | undefined }} OwnAsked
 * @typedef {{ file: string, asked: string, rel: string, query: URLSearchParams | undefined, req: Req, res: Res, headers: Record<string, string> }} PageAsked
 * @typedef {{
 *   headers?: Record<string, string>,
 *   parallelMedia?: boolean,
 *   pageIdentity?: boolean,
 *   everyPicture?: EveryPicture,
 *   own?: (asked: OwnAsked) => boolean,
 *   prepare?: (asked: string, query: URLSearchParams | undefined, source: string, response: Res) => Promise<void> | undefined,
 *   swap?: (asked: string, query: URLSearchParams | undefined, source: string, referer: string | undefined) => string | null | undefined,
 *   page?: (asked: PageAsked) => boolean,
 *   missed?: (asked: string) => void,
 * }} FolderServing
 */

/**
 * The handler serving `root`'s files: `(req, res, path, query)`, `path` the part of the URL in the folder.
 * @param {string} root @param {FolderServing} [options]
 * @returns {(req: Req, res: Res, path: string, query?: URLSearchParams) => boolean}
 */
export function folderServer(root, { headers: extraHeaders = {}, parallelMedia = false, pageIdentity = false, everyPicture = false, own, prepare, swap, page, missed } = {}) {
  root = resolve(root);
  const prefix = root.endsWith(sep) ? root : root + sep;
  /** @param {Req} req @param {Res} res @param {string} path @param {URLSearchParams} [query] @param {boolean} [prepared] */
  const serveFile = (req, res, path, query, prepared = false) => {
    let rel;
    try { rel = decodeURIComponent(path); } catch { res.writeHead(400, extraHeaders).end('bad address'); return true; }
    /* an address speaks in `/`: a `\` in it (escaped as %5C) would be a separator on Windows, past every check */
    if (rel.includes('\\') || rel.includes('\0')) { res.writeHead(400, extraHeaders).end('bad address'); return true; }
    if (!rel || rel.endsWith('/')) rel += 'index.html';
    const asked = normalize(join(root, rel));
    if (!asked.startsWith(prefix)) return false;
    const linked = referenceSource(root, asked);
    /* an address of the folder answered by its host before its file */
    if (own?.({ asked, linked, req, res, query })) return true;
    // The private film server can answer a refused request itself after an asynchronous
    // check. Keep the synchronous false return for hosts that route that answer elsewhere.
    if (parallelMedia && process.platform === 'win32' && !linked) {
      const denied = (/** @type {{ code?: string }} */ error = {}) => {
        if (res.destroyed) return;
        missed?.(asked);
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') res.writeHead(404, extraHeaders).end('not found');
        else res.writeHead(403, extraHeaders).end();
      };
      void readableMedia(root, asked).then(allowed => {
        if (res.destroyed) return;
        if (!allowed) return denied();
        send(req, res, path, query, prepared, rel, asked, linked);
      }, denied).catch(() => {
        if (!res.headersSent && !res.destroyed) res.writeHead(500, extraHeaders).end();
        else res.destroy();
      });
      return true;
    }
    let sourceStat;
    try { sourceStat = statSync(linked ?? asked); } catch { missed?.(asked); res.writeHead(404, extraHeaders).end('not found'); return true; }
    // a link out of the folder is not followed: a folder from elsewhere (a film cloned, a plugin) can bring one to any
    // of the person's files. Only media the person linked is (src/media-links.mjs)
    let inRoot = Boolean(linked);
    if (!inRoot) try { inRoot = readableFile(root, asked); } catch { /* gone meanwhile */ }
    if (!inRoot) { missed?.(asked); return false; }
    return send(req, res, path, query, prepared, rel, asked, linked, sourceStat);
  };
  /**
   * @param {Req} req @param {Res} res @param {string} path @param {URLSearchParams | undefined} query
   * @param {boolean} prepared @param {string} rel @param {string} asked @param {string | null} linked
   * @param {import('node:fs').Stats} [sourceStat]
   */
  function send(req, res, path, query, prepared, rel, asked, linked, sourceStat) {
    const pending = !prepared && prepare?.(asked, query, linked ?? asked, res);
    if (pending) {
      // Check the file again after the remux. The request or its media reference may have changed.
      pending.then(() => {
        if (!res.destroyed && !serveFile(req, res, path, query, true)) res.writeHead(403, extraHeaders).end();
      }).catch((error) => {
        // A failed HEIC cache write must not be reported as an unreadable original.
        const full = macHeic(asked) && error?.code === 'ENOSPC';
        if (!res.destroyed) res.writeHead(full ? 507 : 500, extraHeaders).end('media preparation failed');
      });
      return true;
    }
    /* another file in its place, as the host says (a proxy, a copy made to play it) */
    const file = swap?.(asked, query, linked ?? asked, req.headers.referer) ?? linked ?? asked;
    /* given up while its file was being made (a media element that seeked on, a page closed): nothing to send, and a
       pipe to the closed response would throw */
    if (res.destroyed) return true;
    let stat;
    try { stat = sourceStat && file === (linked ?? asked) ? sourceStat : statSync(file); } catch { res.writeHead(404, extraHeaders).end('not found'); return true; }
    if (stat.isDirectory()) {
      // Stay relative to the host's mount, even when the request has several leading slashes.
      res.writeHead(302, { ...extraHeaders, location: './' + encodeURIComponent(basename(asked)) + '/' }).end();
      return true;
    }
    const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
    // A frozen timeline checks a page on HEAD before opening it. Both answers already have the file's stat.
    const identify = type.startsWith('video/') || (pageIdentity && type.startsWith('text/html'));
    const headers = { ...extraHeaders, 'content-type': type, 'cache-control': 'no-store', 'accept-ranges': 'bytes',
      ...(identify ? { 'x-openfilm-media-id': createHash('sha256').update(`${file}\0${stat.size}\0${stat.mtimeMs}\0${stat.ctimeMs}\0${stat.ino}`).digest('hex') } : {}),
    };
    /* a HEAD has no body (the browser cancels one that brings it) */
    if (req.method === 'HEAD') { res.writeHead(200, headers).end(); return true; }
    /* a page as its host serves it (with what it puts in), else as it is */
    if (type.startsWith('text/html') && page?.({ file, asked, rel, query, req, res, headers })) return true;
    /* the browser says who asks: a page's player, not a script that reads bytes where the file has them */
    const seeks = req.headers['x-openfilm-ask'] === 'seeks', movie = type === TYPES['.mp4'] || type === TYPES['.mov'];
    if (seeks || (everyPicture && movie && req.headers['sec-fetch-dest'] === 'video')) {
      Promise.resolve(everyPicture && movie ? asPlayed(file, stat) : null).then((video) => {
        const played = video && (everyPicture === true || (typeof everyPicture === 'function' && everyPicture(video, query))) ? video : null;
        if (res.destroyed) return;
        if (seeks) res.writeHead(200, { ...headers, 'content-type': TYPES['.json'] }).end(JSON.stringify(played && { each: played.each, slow: played.slow }));
        else sendBytes(req, res, headers, file, stat.size, played);
      }).catch(() => res.destroy());
    } else sendBytes(req, res, headers, file, stat.size);
    return true;
  }
  return serveFile;
}

/**
 * A file's bytes, those the request asks for.
 * @param {Req} req @param {Res} res @param {Record<string, string>} headers @param {string} file @param {number} length
 * @param {import('./open-gop.mjs').Sent | null} [played] what is sent in the file's place
 */
function sendBytes(req, res, headers, file, length, played = null) {
  const size = played?.size ?? length;
  /* A cancelled preview is normal: pipeline closes its file; its callback deliberately ignores the error. */
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range && (range[1] || range[2])) {
    /* `bytes=-500` is the last 500 bytes. An open end (`bytes=X-`) is at most the next 2 MiB: one response must
       not hold a connection for the rest of a long file. A browser keeps six HTTP/1.1 connections to a host, and
       a frame's duration lookup waits behind them until one is free. A paused video stops reading once it has
       buffered enough and leaves the rest of its piece unread: pieces of 8 MiB still held all six with more than
       six videos awake; pieces of 2 MiB are read to their end. */
    const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
    const end = range[1] && !range[2] ? Math.min(start + 2 * 1024 * 1024 - 1, size - 1)
      : range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end || start >= size) { res.writeHead(416, { ...headers, 'content-range': `bytes */${size}` }).end(); return; }
    res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
    pipeline(played ? readPlayed(file, played, start, end) : createReadStream(file, { start, end }), res, () => {});
    return;
  }
  res.writeHead(200, { ...headers, 'content-length': size });
  pipeline(played ? readPlayed(file, played, 0, size - 1) : createReadStream(file), res, () => {});
}
