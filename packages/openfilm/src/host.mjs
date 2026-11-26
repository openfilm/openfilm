// The reference host (SPEC §4): serves a film folder over HTTP, opens its page in Chromium and asks it for frames.
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { pipeline } from 'node:stream';
import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { chromium } from 'playwright-core';
import { DEFAULT_STAGE, FILM_FILE, readFilmFile } from './film-doc.mjs';
import { readableLink, referenceSource } from './media-links.mjs';
import { guard } from './browser-memory.mjs';
import { engineArgs } from './engine.mjs';
import { serveVision } from './vision-assets.mjs';

// Media seeks that land inside the frame they name. A plain `video.currentTime = t` at a frame boundary otherwise
// shows the previous frame about a third of the time. Every page that draws a film by seeking video runs it first,
// so the same t shows the same source frame in `look`, `render` and Studio's export.
export const SEEK_INSIDE_FRAME = `(()=>{const d=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'currentTime');if(d.set.__film)return;const set=function(v){d.set.call(this,Number(v)+0.001)};set.__film=true;Object.defineProperty(HTMLMediaElement.prototype,'currentTime',{configurable:true,enumerable:true,get(){return d.get.call(this)},set})})();`;
// The film's clock, for a page hosted to be drawn. Until the host draws the first frame the page runs on real time
// (loading may wait on timers and clocks); from then on, everything a page can read time from says the frame's t:
// `performance.now()` and requestAnimationFrame's timestamp are t in ms, `Date` is t after a fixed epoch, CSS and
// Web Animations the page left running stand at t (a CSS transition, whose progress is history, is finished), and
// `Math.random` restarts from a seed of t and the sample (SPEC §2: the picture of a frame may be the average of
// several; sample 0 is seeded by t alone), and runs from a fixed seed while loading. So a page drawn with CSS
// keyframes, a requestAnimationFrame loop or random particles still draws the same picture for the same t, whatever
// was drawn before. The host calls `filmHost.time(t, sample)` before `film.frame(t, { sample, samples, preview })`
// and `filmHost.settle(t)` after it; `filmHost.now()` is the real clock, for the host's own waiting.
// `filmHost.progress()` is a page saying it got further in a long `ready` or frame: the host waits for it as long as
// it keeps saying so (whileMoving). The count starts again at each `filmHost.time`, and is said to the page this one
// is in as well (a page clip's, for the film that holds it; a parent of another origin is not reached).
export const FILM_CLOCK = `(()=>{const H=window.filmHost;if(!H||H.time)return;const P=performance,now=P.now.bind(P),D=Date,raf=window.requestAnimationFrame.bind(window),EPOCH=D.UTC(2026,0,1);let v=null,seed=0x2545f491,said=0;H.now=now;P.now=()=>v==null?now():v;function FilmDate(...a){const d=a.length||v==null?new D(...a):new D(EPOCH+v);return new.target?d:d.toString()}FilmDate.prototype=D.prototype;FilmDate.now=()=>v==null?D.now():EPOCH+v;FilmDate.parse=D.parse;FilmDate.UTC=D.UTC;window.Date=FilmDate;window.requestAnimationFrame=(cb)=>raf((ts)=>cb(v==null?ts:v));Math.random=()=>{seed=seed+0x6d2b79f5|0;let x=Math.imul(seed^seed>>>15,1|seed);x=x+Math.imul(x^x>>>7,61|x)^x;return((x^x>>>14)>>>0)/4294967296};const mine=new WeakSet();H.time=(t,sample=0)=>{v=t*1000;seed=(Math.round(t*1e6)^0x2545f491^Math.imul(sample|0,0x9e3779b9))|0;said=0};H.progress=()=>{said++;try{if(parent!==window)parent.filmHost?.progress?.()}catch{}};H.progressed=()=>said;H.settle=(t)=>{for(const a of document.getAnimations?.()??[]){if(typeof CSSTransition!=='undefined'&&a instanceof CSSTransition){a.finish();continue}if(!mine.has(a)){if(a.playState==='paused'||a.playState==='idle')continue;mine.add(a)}a.pause();a.currentTime=t*1000}}})();`;
// Canvas text at sizes that never share a font. Chromium sets text at the font size floored to 0.01 px and finds the
// font for it by `unsigned(size * 100)`, which is the same for some neighbouring steps (9.72 and 9.73 px: 9.73f * 100
// is 972.99994). The size used first then decides how both are laid out and measured, until the cached font is let
// go: a line of small text whose size follows a camera came out wider or narrower depending on the frames drawn
// before it (thousands of pixels of the picture, by tens of levels). A px size given to a 2D context's `font` is
// rounded to 1/32 px, a grid on which no two sizes share a key (its steps floor to 0.03 or 0.04 px apart; swept
// from 1 to 600 px, growing and shrinking); `ctx.font` reads back the size the text is set in. A size in another
// unit passes as it is, and so does anything that is not a font, and a size under 1 px: a context scaled up to draw
// in a world's own units sets its text in hundredths of a pixel (`0.02px` under `ctx.scale(1000, 1000)`), which the
// grid would round to half as much again, or to nothing.
// Not reached from here: a 2D context in a worker, and DOM text, whose `font-size` takes the same road.
export const FONT_GRID = `(()=>{const SIZE=/^((?:[^"'(),\\/]*?\\s)?)\\+?((?:\\d+\\.?\\d*|\\.\\d+)(?:e[+-]?\\d+)?)px(?=[\\s\\/"'])/i;for(const C of[self.CanvasRenderingContext2D,self.OffscreenCanvasRenderingContext2D]){const d=C&&Object.getOwnPropertyDescriptor(C.prototype,'font');if(!d||!d.set||d.set.__film)continue;const set=function(v){const s=String(v),m=SIZE.exec(s);d.set.call(this,m&&m[2]>=1?m[1]+Math.round(m[2]*32)/32+'px'+s.slice(m[0].length):s)};set.__film=true;Object.defineProperty(C.prototype,'font',{configurable:true,enumerable:true,get:d.get,set})}})();`;
// Before any page script: the host flag, the seek fix, the clock and the font sizes above.
export const HOST_FLAG = `window.filmHost={version:'0.1',name:'film'};${SEEK_INSIDE_FRAME}${FILM_CLOCK}${FONT_GRID}`;
// For a host that keeps a film's pages open while a person watches (Studio's preview), after HOST_FLAG: how many WebGL
// contexts the page has made, as `filmHost.gl`. A browser gives one process only so many (16), and takes the oldest
// away past that, so the timeline keeps few of the pages that draw in 3D open at once, and many more of those that made
// none (timeline.mjs pageWeight); not told, it takes every page with a canvas for one in 3D.
export const GL_COUNT = `(()=>{const H=window.filmHost;if(!H||H.gl!=null)return;H.gl=0;const seen=new WeakSet();for(const C of[window.HTMLCanvasElement,window.OffscreenCanvas]){const P=C&&C.prototype;if(!P||!P.getContext)continue;const get=P.getContext;P.getContext=function getContext(type,...rest){const made=get.call(this,type,...rest);if(made&&/webgl/i.test(String(type))&&!seen.has(this)){seen.add(this);H.gl+=1}return made}}})();`;

const TIMELINE = readFileSync(fileURLToPath(new URL('./timeline.mjs', import.meta.url)), 'utf8');
/* what film.html says, as Studio reads it too: the timeline imports it from here */
const FILM_DOC = readFileSync(fileURLToPath(new URL('./film-doc.mjs', import.meta.url)), 'utf8');
/* a page clip's overrides, applied: the timeline imports it from here, and so do Studio's thumbnails of a page clip */
const OVERRIDES = readFileSync(fileURLToPath(new URL('./overrides.mjs', import.meta.url)), 'utf8');
/* the timeline's reading of caption tracks' WebVTT (SPEC §1 Captions) */
const CAPTIONS = readFileSync(fileURLToPath(new URL('./captions.mjs', import.meta.url)), 'utf8');
/* the library's text component (library/text/text): its fonts and motions are a caption's too (src/captions.mjs) */
const TEXT_DIR = new URL('../library/text/text/files/', import.meta.url);
let captionText = null;
/** The text component's @font-face and @keyframes rules; its fonts are served beside them (`__film/fonts/…`, as the rules say). */
function captionTextCss() {
  if (captionText != null) return captionText;
  let page = '';
  try { page = readFileSync(fileURLToPath(new URL('text.html', TEXT_DIR)), 'utf8'); } catch { /* a package without the library: none */ }
  const css = /<style>([\s\S]*?)<\/style>/.exec(page)?.[1] ?? '';
  captionText = (css.match(/@(?:font-face|keyframes)[^{]*\{(?:[^{}]|\{[^{}]*\})*\}/g) ?? []).join('\n');
  return captionText;
}

/**
 * The start of a film, before the timeline takes its clips over: nothing shows, a page clip has the stage's size to
 * lay itself out for while it loads (the timeline then places every clip on the element itself), and a video or sound
 * clip loads nothing as it is read (the timeline gives a video its file when the playhead comes near it): a film of a
 * hundred clips would otherwise open a hundred files at once, and its first frame wait behind them.
 */
const filmStart = (stage) => `<style>html,body{margin:0;overflow:hidden}:where(body){background:#000}`
  + `body>section{display:contents}body>section>:is(iframe,video,img,audio){position:absolute;left:0;top:0;margin:0;visibility:hidden}`
  /* a clip not on draws no filter: Chromium paints a hidden element's filter (an feImage, a mask's stroke) all the same */
  + `body>section>:not([style*="visibility: visible"]){filter:none!important}`
  + `body>section>iframe{border:0;width:${stage.w}px;height:${stage.h}px}:where(body>section>:is(video,img)){object-fit:contain}</style>`
  + `<script>${HOLD_MEDIA}</script>`
  + `<script type="module" src="__film/timeline.mjs"></script>`;
/* a clip's <video> or <audio> as the parser makes it: no loading (a media element starts loading in a task after its
   src is set; this runs before, at the end of the parser's task) */
const HOLD_MEDIA = `(()=>{const o=new MutationObserver((list)=>{for(const m of list)for(const n of m.addedNodes)if((n.localName==='video'||n.localName==='audio')&&n.parentNode?.localName==='section')n.preload='none'});o.observe(document,{childList:true,subtree:true});document.addEventListener('DOMContentLoaded',()=>o.disconnect(),{once:true})})();`;

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.ogv': 'video/ogg', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json', '.wasm': 'application/wasm',
  '.glsl': 'text/plain', '.txt': 'text/plain',
};

/** @typedef {(file: string, luts: string[], time: [number, number] | null) => { key: string, from?: number } | { making: true } | null | Promise<{ key: string, from?: number } | { making: true } | null>} Grade */

/** The revision of a film.html not there: an empty text's (studio/server/film.mjs revOf). */
const NO_FILM_REV = createHash('sha256').update('').digest('hex').slice(0, 16);

/**
 * A handler that serves the files of `root` for one request, at `path` (the part of the URL inside the folder): HTML
 * with `inject` put before any page script (unless `?film-host=0`, the page as a visitor sees it), media with ranges.
 * `headers` go on every response (a host adds its own policy); the film (film.html) is played by the built-in
 * timeline, and gets `timelineInject` instead of `inject` (a host that drives it, like Studio, adds its bridge there). Returns false when the path is not inside
 * `root`, or leads out of it through a link.
 * `swap(file, query)` may name another file to serve in a file's place (a render's fast-seeking copy of a video,
 * seekable.mjs; the preview's proxy of heavy footage, studio/server/proxies.mjs; a video's graded copy, asked as
 * `?of-grade=` its key); not for `?film-facts`, which asks what the file is.
 * `missed(file)` is told of a file in the folder asked for and not there, or refused (a link out of the folder): a
 * render keys its chunks on those too, as the page would draw otherwise once the file is there.
 * `grade(file, luts, time)` says a video graded by LUT files (SPEC.md `--of-lut`), of which a clip plays `time` ([in,
 * out] source seconds, or null): the key of its graded copy (seekable.mjs gradeKey) and the source second it starts at
 * (`from`) once it is made, `making` while it is, null when it is played as it is. Without it, every video is.
 * `noFilm`: what the folder's film.html is served as while it is not there (a project with no film yet: an empty film,
 * which a host that edits it fills); the revision asked for (`?film-rev=`) is then the missing file's, an empty text's.
 * Without it, a film.html not there is not found.
 * @param {string} root @param {{ inject?: string, timelineInject?: string, staleRevisionPage?: string, headers?: Record<string, string>, swap?: (file: string, query?: URLSearchParams, source?: string) => string | null, missed?: (file: string) => void, grade?: Grade, timeline?: string, renderRanges?: [number, number][], noFilm?: string }} [options]
 */
export function folderFiles(root, { inject = `<script>${HOST_FLAG}</script>`, timelineInject = inject, staleRevisionPage, headers: extraHeaders = {}, swap, missed, grade, timeline, renderRanges, noFilm } = {}) {
  root = resolve(root);
  const rootFilm = join(root, FILM_FILE);
  const scope = renderRanges ? `<script>window.filmHost.renderRanges=${JSON.stringify(renderRanges)}</script>` : '';
  const timelinePage = (/** @type {string} */ html, /** @type {boolean} */ main) =>
    injectFirst(holdPages(html), timelineInject + (main ? scope : '') + filmStart(readFilmFile(html).doc?.stage ?? DEFAULT_STAGE));
  const frozen = timeline === undefined ? null : timelinePage(timeline, true);
  return (req, res, path, query) => {
    if (serveVision(req, res, path, extraHeaders)) return true;
    /* beside any film, wherever in the folder it is (its page asks for them relative to itself) */
    if (path.endsWith('/__film/timeline.mjs')) {
      // the built-in timeline: plays a film.html (see timeline.mjs)
      res.writeHead(200, { ...extraHeaders, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(TIMELINE);
      return true;
    }
    if (path.endsWith('/__film/film-doc.mjs')) {
      res.writeHead(200, { ...extraHeaders, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(FILM_DOC);
      return true;
    }
    if (path.endsWith('/__film/captions.mjs')) {
      res.writeHead(200, { ...extraHeaders, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(CAPTIONS);
      return true;
    }
    if (path.endsWith('/__film/caption-text.css')) {
      res.writeHead(200, { ...extraHeaders, 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-store' }).end(captionTextCss());
      return true;
    }
    const font = /\/__film\/fonts\/([\w.-]+\.(?:woff2|ttf))$/.exec(path)?.[1];
    if (font) {
      let body = null;
      try { body = readFileSync(fileURLToPath(new URL(`fonts/${font}`, TEXT_DIR))); } catch { /* not one of its fonts */ }
      if (!body) { res.writeHead(404, extraHeaders).end(); return true; }
      res.writeHead(200, { ...extraHeaders, 'content-type': font.endsWith('.woff2') ? 'font/woff2' : 'font/ttf', 'cache-control': 'max-age=86400' }).end(body);
      return true;
    }
    if (path.endsWith('/__film/overrides.mjs')) {
      res.writeHead(200, { ...extraHeaders, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(OVERRIDES);
      return true;
    }
    if (path.endsWith('/__film/frame-duration')) {
      /* how long a video's frames last, for the timeline's exact frames: `?of=` the video, from the film's folder
         (as media-facts takes a file); an address from the folder's root, as it was asked before, is still one */
      const of = query?.get('of') ?? '';
      const file = fileInRoot(root, of.startsWith('/') ? of : `${path.slice(0, -'/__film/frame-duration'.length)}/${of}`);
      const answer = (seconds) => res.writeHead(200, { ...extraHeaders, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify({ seconds }));
      if (!file) answer(null);
      else void frameDuration(file).then(answer);
      return true;
    }
    if (path.endsWith('/__film/media-facts')) {
      /* what a video or sound is when the browser cannot read it (ProRes, a codec it has no decoder for): its length
         and picture size as ffprobe reads them (`?of=` the file, from the film's folder) */
      const file = fileInRoot(root, `${path.slice(0, -'/__film/media-facts'.length)}/${query?.get('of') ?? ''}`);
      const answer = (facts) => res.writeHead(200, { ...extraHeaders, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(facts));
      if (!file) answer(null);
      else void mediaFacts(file).then(answer);
      return true;
    }
    if (path.endsWith('/__film/graded')) {
      /* a video clip graded by LUTs (SPEC.md --of-lut): where to play it from, its graded copy (`src`, from the film's
         folder, as `of` is, and `from`, the source second its picture starts at), or null (as it is), `making` while
         its copy is made; `?of=` the video, `&lut=` each LUT, in order, all from the film's folder, `&t=in,out` the
         part of it the clip plays */
      const base = path.slice(0, -'/__film/graded'.length);
      const of = query?.get('of') ?? '';
      const file = fileInRoot(root, `${base}/${of}`);
      const luts = (query?.getAll('lut') ?? []).map((lut) => fileInRoot(root, `${base}/${lut}`));
      const time = (query?.get('t') ?? '').split(',').map(Number);
      const answer = (/** @type {{ key: string, from?: number } | { making: true } | null} */ said) => res.writeHead(200, { ...extraHeaders, 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify(said && 'key' in said ? { src: `${of}?of-grade=${said.key}`, from: said.from ?? 0 } : { src: null, making: Boolean(said?.making) }));
      if (!grade || !file || !luts.length || luts.some((lut) => !lut)) answer(null);
      else void Promise.resolve(grade(file, /** @type {string[]} */ (luts), time.length === 2 && time.every(Number.isFinite) ? time : null)).then(answer, () => answer(null));
      return true;
    }
    let rel;
    try { rel = decodeURIComponent(path); } catch { res.writeHead(400, extraHeaders).end('bad address'); return true; }
    /* an address speaks in `/`: a `\` in it (escaped as %5C) would be a separator on Windows, past every check */
    if (rel.includes('\\') || rel.includes('\0')) { res.writeHead(400, extraHeaders).end('bad address'); return true; }
    if (rel.endsWith('/')) rel += 'index.html';
    const asked = normalize(join(root, rel));
    if (asked !== root && !asked.startsWith(root + sep)) return false;
    /* A queued export serves its timeline at the original URL so all relative sources still resolve in the project. */
    if (frozen != null && asked === rootFilm) {
      const headers = { ...extraHeaders, 'content-type': TYPES['.html'], 'cache-control': 'no-store' };
      const body = query?.get('film-host') === '0' ? timeline : frozen;
      res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : body);
      return true;
    }
    const linked = referenceSource(root, asked);
    /* the folder's film while there is none: the empty film the host gave (`noFilm`), played as the film is */
    if (noFilm != null && asked === rootFilm && !linked && !existsSync(asked)) {
      const headers = { ...extraHeaders, 'content-type': TYPES['.html'], 'cache-control': 'no-store' };
      const revision = query?.get('film-rev');
      if (revision && revision !== NO_FILM_REV) { res.writeHead(409, headers).end(staleRevisionPage ?? 'The film has changed.'); return true; }
      /* as a visitor sees it (`film-host=0`), or played by the timeline */
      res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : query?.get('film-host') === '0' ? noFilm : timelinePage(noFilm, true));
      return true;
    }
    try { statSync(linked ?? asked); } catch { missed?.(asked); res.writeHead(404, extraHeaders).end('not found'); return true; }
    // a link out of the folder is not followed: a film from elsewhere can bring one to any of the person's files. Only
    // media the person linked is (src/media-links.mjs)
    let inRoot = Boolean(linked);
    if (!inRoot) try { inRoot = within(realpathSync(root), realpathSync(asked)) || readableLink(root, asked); } catch { /* gone meanwhile */ }
    if (!inRoot) { missed?.(asked); return false; }
    /* Reads for source bytes or metadata bypass the picture used by the timeline. */
    const original = query?.has('film-facts') || query?.has('of-original');
    const file = (original ? null : swap?.(asked, query, linked ?? asked)) ?? linked ?? asked;
    /* given up while its file was being made (a media element that seeked on, a page closed): nothing to send, and a
       pipe to the closed response would throw */
    if (res.destroyed) return true;
    let stat;
    try { stat = statSync(file); } catch { res.writeHead(404, extraHeaders).end('not found'); return true; }
    if (stat.isDirectory()) { res.writeHead(302, { ...extraHeaders, location: `${path}/` }).end(); return true; }
    const type = TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
    const headers = { ...extraHeaders, 'content-type': type, 'cache-control': 'no-store', 'accept-ranges': 'bytes',
      ...(type.startsWith('video/') ? { 'x-openfilm-media-id': createHash('sha256').update(`${file}\0${stat.size}\0${stat.mtimeMs}\0${stat.ctimeMs}\0${stat.ino}`).digest('hex') } : {}),
    };
    /* a HEAD has no body (the browser cancels one that brings it) */
    if (req.method === 'HEAD') { res.writeHead(200, headers).end(); return true; }
    const film = rel === `/${FILM_FILE}` || rel.endsWith(`/${FILM_FILE}`);
    const revision = film ? query?.get('film-rev') : null;
    if (type.startsWith('text/html') && (revision || query?.get('film-host') !== '0')) {
      const html = readFileSync(file, 'utf8');
      if (revision && createHash('sha256').update(html).digest('hex').slice(0, 16) !== revision) {
        res.writeHead(409, headers).end(staleRevisionPage ?? 'The film has changed.');
        return true;
      }
      if (query?.get('film-host') === '0') { res.writeHead(200, headers).end(html); return true; }
      /* the film itself: played by the timeline, and the host's driving of it (`timelineInject`) put in */
      res.writeHead(200, headers).end(film ? timelinePage(html, asked === rootFilm) : injectFirst(html, inject));
      return true;
    }
    /* A cancelled preview is normal: pipeline closes its file; its callback deliberately ignores the error. */
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (range && (range[1] || range[2])) {
      /* `bytes=-500` is the last 500 bytes. An open end (`bytes=X-`) is at most the next 2 MiB: one response must
         not hold a connection for the rest of a long file. A browser keeps six HTTP/1.1 connections to a host, and
         a frame's duration lookup waits behind them until one is free. A paused video stops reading once it has
         buffered enough and leaves the rest of its piece unread: pieces of 8 MiB still held all six with more than
         six videos awake; pieces of 2 MiB are read to their end. */
      const start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]));
      const end = range[1] && !range[2] ? Math.min(start + 2 * 1024 * 1024 - 1, stat.size - 1)
        : range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
      if (start > end || start >= stat.size) { res.writeHead(416, { ...headers, 'content-range': `bytes */${stat.size}` }).end(); return true; }
      res.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${stat.size}`, 'content-length': end - start + 1 });
      pipeline(createReadStream(file, { start, end }), res, () => {});
      return true;
    }
    res.writeHead(200, { ...headers, 'content-length': stat.size });
    pipeline(createReadStream(file), res, () => {});
    return true;
  };
}

const within = (folder, path) => path === folder || path.startsWith(folder.endsWith(sep) ? folder : folder + sep);

/** The file an address names inside `root` (not through a link out of it, but for media the person linked), or null. */
function fileInRoot(root, address) {
  let rel;
  try { rel = decodeURIComponent(address); } catch { return null; }
  if (!rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) return null;
  const file = normalize(join(root, rel));
  if (!file.startsWith(root + sep)) return null;
  try {
    const linked = referenceSource(root, file);
    if (linked) return statSync(linked).isFile() ? linked : null;
    return (within(realpathSync(root), realpathSync(file)) || readableLink(root, file)) && statSync(file).isFile() ? file : null;
  } catch { return null; }
}

/** @type {Map<string, Promise<number | null>>} */
const frameDurations = new Map();
/**
 * How long a video's frames last on average (ffprobe's frame rate), once per version of the file; null when ffprobe
 * cannot tell (no ffprobe, no video stream).
 * @param {string} file
 */
export function frameDuration(file) {
  let key;
  try { const stat = statSync(file); key = `${file}\0${stat.size}\0${stat.mtimeMs}`; } catch { return Promise.resolve(null); }
  if (!frameDurations.has(key)) {
    frameDurations.set(key, new Promise((done) => {
      execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=avg_frame_rate,r_frame_rate', '-of', 'json', file],
        { timeout: 20_000, windowsHide: true }, (error, stdout) => {
          if (error) { frameDurations.delete(key); done(null); return; }
          let stream;
          try { stream = JSON.parse(String(stdout)).streams?.[0]; } catch { /* nothing to read */ }
          const rate = [stream?.avg_frame_rate, stream?.r_frame_rate].map((r) => String(r ?? '').split('/').map(Number))
            .map(([n, d]) => (n > 0 && d > 0 ? n / d : 0)).find((r) => r > 0 && r <= 1000);
          done(rate ? 1 / rate : null);
        });
    }));
  }
  return /** @type {Promise<number | null>} */ (frameDurations.get(key));
}

/** @typedef {{ duration: number, w: number, h: number, audio?: boolean }} MediaFacts */
/** @type {Map<string, Promise<MediaFacts | null>>} */
const mediaFactsOf = new Map();
/**
 * A video's or sound's length (s), picture size (0 for a sound) and whether it has a sound (`audio`), as ffprobe reads
 * them, once per version of the file; null when it cannot tell. A cover picture kept in a song is no picture: the
 * browser shows none (a song kept as an .mp4 with its cover is a sound, film-doc soundOnly).
 * @param {string} file
 */
export function mediaFacts(file) {
  let key;
  try { const stat = statSync(file); key = `${file}\0${stat.size}\0${stat.mtimeMs}`; } catch { return Promise.resolve(null); }
  if (!mediaFactsOf.has(key)) {
    mediaFactsOf.set(key, new Promise((done) => {
      execFile('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,width,height:stream_disposition=attached_pic', '-of', 'json', file],
        { timeout: 20_000, windowsHide: true }, (error, stdout) => {
          if (error) { mediaFactsOf.delete(key); done(null); return; }
          let said;
          try { said = JSON.parse(String(stdout)); } catch { /* nothing to read */ }
          const duration = Number(said?.format?.duration);
          const video = said?.streams?.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
          const audio = Boolean(said?.streams?.some((s) => s.codec_type === 'audio'));
          /* a file ffprobe reads the picture's size of but no length of (some containers): its size is still its size,
             and it is the size a clip placed with a width but no height takes its height from (#501) */
          const size = video?.width > 0 && video?.height > 0 ? { w: video.width, h: video.height } : null;
          done(duration > 0 ? { duration, ...(size ?? { w: 0, h: 0 }), audio } : size);
        });
    }));
  }
  return /** @type {Promise<MediaFacts | null>} */ (mediaFactsOf.get(key));
}

/* the ports browsers refuse to open (the Fetch standard's bad ports, ERR_UNSAFE_PORT) that an OS may hand out */
const BAD_PORTS = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

/**
 * Listen on 127.0.0.1 at `port`; for port 0, at one a browser opens: a port browsers refuse is let go and the OS asked
 * again. The port it listens on.
 * @param {import('node:net').Server} server
 * @param {number} [port]
 * @returns {Promise<number>}
 */
export async function listenLocal(server, port = 0) {
  for (;;) {
    await new Promise((done, fail) => {
      server.once('error', fail);
      server.listen(port, '127.0.0.1', () => { server.off('error', fail); done(undefined); });
    });
    const got = /** @type {import('node:net').AddressInfo} */ (server.address()).port;
    if (port || !BAD_PORTS.has(got)) return got;
    await new Promise((done) => server.close(() => done(undefined)));
  }
}

/**
 * Serve `root`. HTML gets the host flag injected before any page script;
 * ?film-host=0 serves the page untouched, as a visitor would see it.
 */
export async function serve(root, { port = 0, swap, missed, grade, timeline, renderRanges } = {}) {
  const files = folderFiles(root, { swap, missed, grade, timeline, renderRanges });
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (!files(req, res, url.pathname, url.searchParams)) res.writeHead(403).end();
  });
  return {
    server, url: `http://127.0.0.1:${await listenLocal(server, port)}`,
    close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(() => done()); }),
  };
}

/** Put `tag` before any script of the page: after <head> if there is one before the first script, else after the doctype. */
/**
 * The film's page clips served without loading: each <iframe>'s `src` is `data-film-src`. The timeline opens pages
 * itself, a few at a time and only those near the playhead in a film of many (it reads the clips from the file as
 * written); a page the parser had started loading would be cut short, a failed request to every host.
 * @param {string} html
 */
export function holdPages(html) {
  return html.replace(/<iframe\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => tag.replace(
    /(\s)([^\s=>"'/]+)(\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?/g,
    (attr, space, name, value = '') => (name.toLowerCase() === 'src' ? `${space}data-film-src${value}` : attr),
  ));
}

export function injectFirst(html, tag) {
  const firstScript = html.search(/<script\b/i);
  const prefix = firstScript < 0 ? html : html.slice(0, firstScript);
  const head = /<head\b[^>]*>/i.exec(prefix);
  if (head) return html.slice(0, head.index + head[0].length) + tag + html.slice(head.index + head[0].length);
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html);
  return doctype ? doctype[0] + tag + html.slice(doctype[0].length) : tag + html;
}

/**
 * A browser for pages: Playwright's headless shell by default. It draws the same pixels as the full Chromium (WebGL
 * included), is the smaller download, starts inside agents'
 * OS sandboxes where the full Chromium cannot, and is the build Studio's engine uses — one browser on the machine.
 * A visible window needs the full Chromium (`headed`). A host may pick another build, add arguments and its own
 * environment. Each browser is held to a share of the machine's memory (browser-memory.mjs): a page whose drawing
 * takes more ends it.
 */
export async function launch({ headed = false, channel = headed ? 'chromium' : null, args: extra = [], env } = {}) {
  /* The engine's switches, the desktop preview's too (engine.mjs): HTML-in-Canvas, pages rastered on the GPU, and on a
     Mac Skia Graphite with a 2D canvas flushed in small batches. Playwright starts the browser with
     `--enable-features=CDPScreenshotNewSurface` (screenshots from a new surface) ahead of these, and Chromium keeps
     only the last `--enable-features`: that one is said again with the engine's, and with any the caller passes.
     2D canvases stay on the GPU. Drawn there, the same draw calls can give edges a few levels apart from one run to
     the next (Skia's caches in the GPU process are shared by every canvas and emptied by the clock), and
     `--disable-accelerated-2d-canvas` ends that for every film. It was measured and left out (Chromium 149, Apple M5,
     1080p): of the library's 46 effects drawn on a 2D canvas, 14 are drawn 17 to 57% slower with it and the two that
     blur through `ctx.filter` every frame about 90% slower (a page of 300 blurred strokes: 2.4 s a frame instead of
     0.2), the one-prompt example takes 1.4 times as long to export, with one browser or five, and every frame of
     every such page changes once. A canvas that must repeat exactly asks for the CPU itself:
     `getContext('2d', { willReadFrequently: true })`, the same pixels as the switch gives */
  const featuresOf = (/** @type {string} */ a) => (a.startsWith('--enable-features=') ? a.slice('--enable-features='.length).split(',').filter(Boolean) : []);
  const features = [...(process.env.PLAYWRIGHT_LEGACY_SCREENSHOT ? [] : ['CDPScreenshotNewSurface']), ...extra.flatMap(featuresOf)];
  const args = ['--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--hide-scrollbars',
    ...engineArgs(process.platform, { features }), ...extra.filter((a) => !featuresOf(a).length)];
  const open = async (/** @type {string[]} */ angle) => {
    /* a switch of no meaning to Chromium, so its process (and every one it starts) is found to be watched */
    const marker = `--openfilm-browser=${randomUUID()}`;
    const browser = await chromium.launch({ ...(channel ? { channel } : {}), headless: !headed, args: [...args, ...angle, marker], ...(env ? { env } : {}) });
    guard(browser, marker);
    return browser;
  };
  /* a Mac's GPU through Metal (without it, SwiftShader on the CPU), the stronger one on a Mac with two, as the preview asks */
  const browser = extra.some((a) => a.startsWith('--use-angle')) ? await open([])
    : process.platform === 'darwin' ? await open(['--use-angle=metal', '--force_high_performance_gpu'])
    : process.platform === 'win32' ? await onWindows(open)
    : process.platform === 'linux' ? await onLinux(open)
    : await open([]);
  LIVE.add(browser);
  browser.on('disconnected', () => LIVE.delete(browser));
  return browser;
}

/** A renderer string that is not a GPU: WebGL drawn on the CPU. Windows' WARP is one: "Microsoft Basic Render Driver". */
export const SOFTWARE_GL = /swiftshader|llvmpipe|software|basic render/i;

/** The page's WebGL renderer as the driver names it; 'none' without WebGL. */
const readRenderer = () => {
  const gl = document.createElement('canvas').getContext('webgl2') || document.createElement('canvas').getContext('webgl');
  if (!gl) return 'none';
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
};

/** @param {import('playwright-core').Browser} browser */
async function rendererOf(browser) {
  const page = await browser.newPage();
  try { return await page.evaluate(readRenderer); } finally { await page.close(); }
}

/* two seconds of video, red then blue, 640 × 360 at 4 fps, large enough to be decoded on the chip: H.264, and HEVC
   Main 10 (what phones and cameras such as DJI's record) */
const PRESENT_CHECKS = [
  { type: 'video/mp4; codecs="avc1.4D401E"', src: 'data:video/mp4;base64,AAAAIGZ0eXBpc29tAAACAGlzb21pc28yYXZjMW1wNDEAAANkbW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAB9AAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAArN0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAB9AAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAoAAAAFoAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAfQAAAgAAABAAAAAAIrbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAkABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAAB1m1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAZZzdGJsAAAAunN0c2QAAAAAAAAAAQAAAKphdmMxAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAoABaABIAAAASAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAGP//AAAAMGF2Y0MBTUAW/+EAGGdNQBbsoFAX/LgIgAAAAwCAAAAEB4sWywEABWjr48sgAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAD8QAAAUMAAAAGHN0dHMAAAAAAAAAAQAAAAgAABAAAAAAGHN0c3MAAAAAAAAAAgAAAAEAAAAFAAAAQGN0dHMAAAAAAAAABgAAAAEAACAAAAAAAQAAQAAAAAACAAAQAAAAAAEAACAAAAAAAQAAQAAAAAACAAAQAAAAABxzdHNjAAAAAAAAAAEAAAABAAAACAAAAAEAAAA0c3RzegAAAAAAAAAAAAAACAAAAGYAAAAWAAAAEwAAABMAAABlAAAAFgAAABMAAAATAAAAFHN0Y28AAAAAAAAAAQAAA5QAAAA9dWR0YQAAADVtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAAhpbHN0AAAACGZyZWUAAAFLbWRhdAAAAGJliIQAEv/+6Mn8yysv49Q3s0Yps0mnHMI9HTDq9Ryj5DaMReURDAAAAwAAAwAAAwDAA6AsaXWRAN14AAAGSADXhLQmodQXAagd4oI6hTCAEAAAAwAAAwAAAwAAAwAAAwAW8QAAABJBmiNsQQ/+qlUAAAMAAAMAOqAAAAAPQZ5BeIIfAAADAAADACThAAAADwGeYmpBDwAAAwAAAwAk4AAAAGFliIIABX/+7M9+BTcgPIv1lAh0tW5145jTpoZ4rq/03qFxGMOPJbgAAAMAAAMAAAXj8myN92IA8GNgAAAakALcEDCABQhFRBxGhnCVELHSMkAAAAMAAAMAAAMAAAMAAEBBAAAAEkGaI2xBD/6qVQAAAwAAAwA6oQAAAA9BnkF4gj8AAAMAAAMAE3EAAAAPAZ5iakEPAAADAAADACTh' },
  { type: 'video/mp4; codecs="hvc1.2.4.L90.90"', src: 'data:video/mp4;base64,AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAA9ptb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAH0AABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAADKXRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAH0AAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAACgAAAAWgAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAB9AAACAAAAEAAAAAAqFtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAEAAAACAAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAJMbWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAACDHN0YmwAAAEMc3RzZAAAAAAAAAABAAAA/Gh2YzEAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAACgAFoAEgAAABIAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY//8AAAB4aHZjQwECIAAAAJAAAAAAAD/wAPz9+voAAA8DoAABABhAAQwB//8CIAAAAwCQAAADAAADAD+VmAmhAAEAK0IBAQIgAAADAJAAAAMAAAMAP6AFAgFpNllZpJMrwFoCAAADAAIAAAMACBCiAAEAB0QBwXK0YkAAAAAKZmllbAEAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAB6wAAAesAAAAGHN0dHMAAAAAAAAAAQAAAAgAABAAAAAAGHN0c3MAAAAAAAAAAgAAAAEAAAAFAAAAFHNkdHAAAAAAIBAQGCAQEBgAAABQY3R0cwAAAAAAAAAIAAAAAQAAIAAAAAABAABAAAAAAAEAACAAAAAAAQAAAAAAAAABAAAgAAAAAAEAAEAAAAAAAQAAIAAAAAABAAAAAAAAABxzdHNjAAAAAAAAAAEAAAABAAAACAAAAAEAAAA0c3RzegAAAAAAAAAAAAAACAAAAIAAAAAqAAAAJgAAACYAAAB/AAAAKgAAACYAAAAmAAAAFHN0Y28AAAAAAAAAAQAABAYAAAA9dWR0YQAAADVtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAAhpbHN0AAAACGZyZWUAAAHzbWRhdAAAAHwoAa9TGgPNMLj5ZpY//2P/v+ktUPOsHZWT3Zj9dvGaMANAGeMIAAADAh6lxUSQF4CqFkAAAAMAAFtAkwRAlwAAAwAAAwAAMWCHAAADAAADAAADAAWsAAADAAADAAADAAOSAAADAAADAAADAAADAAADAAADAAADAAADAAgoAAAAJgIB0BlfhDGhnLG491jjOcDvabTKBRyXNQB/gIcAD4gAAKOAAAOqAAAAIgIB4ESX4ZBm62qSgPSAim8AADjgAAAEtAAAfUAAA5YAENAAAAAiAAHgJP/6LNM1W1CSAZOL/0AAPCBcgAXsAAB9QAADbgAUUAAAAHsqAawQTSfMXzmsXPkYpn//uOf3fn2+/v/wtzfaQosb38AHUFsIYAAABpymb38AKEFmMIAAAAMAAROTBRi9AAADAAADAAAt4IcAAAMAAAMAAAMABRQAAAMAAAMAAAMAA5oAAAMAAAMAAAMAAAMAAAMAAAMAAAMAAAMABawAAAAmAgHQOV+EMaGcsbj3WOM5wO9ptMoFHJc1AH+AhwAPiAAAo4AAA6oAAAAiAgHgxJfhkmbrapKA9ICKbwAAOOAAAAS0AAB9QAADlgAQ0AAAACIAAeCk//oswzVbUJIBk4v/QAA8IFyABewAAH1AAANuABRQ' },
];

/**
 * Whether this browser shows a paused video's frame once sought, for each kind of video it plays. On some Windows
 * computers with Vulkan the frame sought is never the one shown (every seek waits out its tries in showVideoAt,
 * timeline.mjs: five seconds a frame), or nothing is shown at all (a black video), for some only with HEVC. A video
 * this browser does not play or load says nothing either way: such footage gets a copy it plays (seekable.mjs).
 * @param {import('playwright-core').Browser} browser
 */
export async function presentsVideo(browser) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async (checks) => {
      for (const { type, src } of checks) {
        const v = document.createElement('video');
        if (!v.canPlayType(type) || typeof v.requestVideoFrameCallback !== 'function') continue;
        v.muted = true;
        v.style.cssText = 'width:320px;height:180px';
        document.body.append(v);
        const loaded = await new Promise((done) => {
          v.addEventListener('loadeddata', () => done(true), { once: true });
          v.addEventListener('error', () => done(false), { once: true });
          setTimeout(() => done(false), 5000);
          v.src = src;
        });
        /* the frame shown must be the one sought (each is a quarter second); a seek just after the file loaded may
           never present it (see showVideoAt), so it is tried again, elsewhere */
        let shown = !loaded;
        for (const t of loaded ? [1.5, 0.5, 1.25] : []) {
          shown = await new Promise((done) => {
            const next = () => v.requestVideoFrameCallback((now, meta) => (Math.abs(meta.mediaTime - t) < 0.125 ? done(true) : next()));
            next();
            setTimeout(() => done(false), 1500);
            v.currentTime = t;
          });
          if (shown) break;
        }
        v.remove();
        if (!shown) return false;
      }
      return true;
    }, PRESENT_CHECKS);
  } finally {
    await page.close();
  }
}

/** The device id in an ANGLE renderer string (`(0x00002489)`), the same GPU's through Vulkan and D3D11. */
const deviceOf = (/** @type {string} */ renderer) => {
  const id = /\(0x([0-9a-f]+)\)/i.exec(renderer);
  return id ? parseInt(id[1], 16) : null;
};

/**
 * Windows: headless Chromium picks no ANGLE backend by itself and draws WebGL with SwiftShader, on the CPU. Vulkan
 * reaches the GPU (on a laptop with two, the discrete one: d3d11 and gl take the integrated one). A virtual machine, a
 * CI runner or a computer without a Vulkan driver has none, so the first browser reads its renderer once: when Vulkan
 * did not start, or is software too, it and every later browser take Direct3D when that reaches a GPU (a computer
 * whose driver has no Vulkan), else Chromium's default.
 *
 * Vulkan on a GPU may still never show a video's frames (presentsVideo). Then Direct3D is taken when it reaches the
 * same GPU (a computer with one), else Vulkan with videos decoded on the CPU, else Direct3D on the other GPU; each only
 * when it shows them. When none does, the default.
 *
 * Linux takes the same way without Direct3D (`direct: false`). There Chromium's own GPU setup can fail as a headless
 * browser starts (an NVIDIA GPU with a Vulkan driver: the GPU process logs "Creation of StagingBuffer's SharedImage
 * failed"), and every WebGL context made in its first second is lost, back a second later on SwiftShader or never when
 * the page does not handle the event: `look` showed white canvases and a render white frames (#458). With no GPU the
 * default stays: it draws 2D canvases on the CPU, where SwiftShader asked for by name draws them far slower.
 * @param {(browser: import('playwright-core').Browser) => Promise<string>} [renderer]
 * @param {(browser: import('playwright-core').Browser) => Promise<boolean>} [presents]
 * @param {{ direct?: boolean }} [options] `direct`: whether Direct3D is tried (Windows only)
 */
export function vulkanFirst(renderer = rendererOf, presents = presentsVideo, { direct: hasDirect = true } = {}) {
  /** @type {Promise<string[]> | null} what every browser after the first is opened with */
  let chosen = null;
  /* false once a film's videos were never seen in Vulkan's browsers (videoNotShown): its check is not trusted again */
  let vulkanVideo = true;
  /** @param {(angle: string[]) => Promise<import('playwright-core').Browser>} open */
  const pick = async (open) => {
    if (chosen) return open(await chosen);
    /** @type {(angle: string[]) => void} */
    let choose = () => {};
    chosen = new Promise((r) => { choose = r; });
    const read = (/** @type {import('playwright-core').Browser} */ b) => inTime(renderer(b), 30_000, 'no renderer').catch(() => 'none');
    const shows = (/** @type {import('playwright-core').Browser} */ b) => inTime(presents(b), 30_000, '').catch(() => true);
    const vulkan = ['--use-angle=vulkan'];
    const d3d11 = ['--use-angle=d3d11'];
    const openDirect = async () => (hasDirect ? open(d3d11).catch(() => null) : null);
    const browser = await open(vulkan).catch(() => null);
    const gpu = browser ? await read(browser) : 'none';
    if (!browser || gpu === 'none' || SOFTWARE_GL.test(gpu)) {
      await browser?.close().catch(() => {});
      /* no Vulkan on a GPU (an older driver, or none for it): Direct3D reaches the GPU of most such computers, and is
         taken when it does and shows a video's frames; else the default, on the CPU */
      const direct = await openDirect();
      const directGpu = direct ? await read(direct) : 'none';
      if (direct && directGpu !== 'none' && !SOFTWARE_GL.test(directGpu) && await shows(direct)) {
        choose(d3d11);
        return direct;
      }
      await direct?.close().catch(() => {});
      choose([]);
      return open([]);
    }
    if (vulkanVideo && await shows(browser)) {
      choose(vulkan);
      return browser;
    }
    await browser.close().catch(() => {});
    /* Direct3D, asked for by name (the default is SwiftShader, on the CPU): first on the same GPU, a computer with one */
    const direct = await openDirect();
    const directGpu = direct ? await read(direct) : 'none';
    /** @type {boolean | null} */
    let directShows = null;
    const directShown = async () => (directShows ??= Boolean(direct) && await shows(/** @type {import('playwright-core').Browser} */ (direct)));
    if (deviceOf(gpu) != null && deviceOf(directGpu) === deviceOf(gpu) && await directShown()) {
      choose(d3d11);
      return /** @type {import('playwright-core').Browser} */ (direct);
    }
    /* then Vulkan with videos decoded on the CPU: pages stay on its GPU, the discrete one on a laptop with two (#64) */
    const decoded = [...vulkan, '--disable-accelerated-video-decode'];
    const cpu = await open(decoded).catch(() => null);
    if (cpu && await shows(cpu)) {
      await direct?.close().catch(() => {});
      choose(decoded);
      return cpu;
    }
    await cpu?.close().catch(() => {});
    /* then Direct3D on the other GPU, still not the CPU */
    if (direct && directGpu !== 'none' && !SOFTWARE_GL.test(directGpu) && await directShown()) {
      choose(d3d11);
      return direct;
    }
    await direct?.close().catch(() => {});
    choose([]);
    return open([]);
  };
  /**
   * A film's video frames were never seen in browsers opened with Vulkan, though its check passed (footage it does
   * not tell, as the check's clips do): the browsers opened from now on take the next way. Whether there was one.
   */
  pick.videoNotShown = async () => {
    const was = chosen && await chosen;
    if (!was || was.join() !== '--use-angle=vulkan') return false;
    vulkanVideo = false;
    chosen = null;
    return true;
  };
  return pick;
}
const onWindows = vulkanFirst();
const onLinux = vulkanFirst(rendererOf, presentsVideo, { direct: false });

/** A film's video frames were never seen (FilmPage.seek): on Windows and Linux, browsers opened from now on show video another way. */
export const videoNotShown = () => (process.platform === 'win32' ? onWindows.videoNotShown()
  : process.platform === 'linux' ? onLinux.videoNotShown() : Promise.resolve(false));

/** Every browser launch() opened and that is still open. */
const LIVE = new Set();
/** Close them all: what waits on one (a render, a poster) fails at once instead of never answering. */
export async function closeBrowsers() {
  await Promise.allSettled([...LIVE].map((b) => b.close()));
}

/**
 * How long a film may take to be ready (its pages and media loaded) before that counts as failing. A film that says
 * how far it is (the built-in timeline counts its clips loaded, `__filmProgress`) may take as long as it needs, as
 * long as it gets further within this time.
 */
const READY_MS = 60_000;

/** How many times a page is loaded when the system has no network buffer for it (FilmPage.open). */
const OPEN_TRIES = 3;

/** How long a frame's picture may take once it is drawn. */
const CAPTURE_MS = 30_000;

/** How many times a frame's picture is asked for when Chromium has none to give (FilmPage.capture). */
const CAPTURE_TRIES = 4;

/** A frame that threw inside the page: the film's fault, reported as such rather than as a crash of the tool. */
export class FrameError extends Error {}
/** A film whose video frames this browser never showed, drawn again in browsers that show video another way. */
export class VideoNotShown extends FrameError {}
/** How many exact frames of video may go unseen, none seen yet, before the browser counts as showing no video. */
const UNSEEN_VIDEO = 3;
/** And with no other way to show video: how many before the film fails, rather than be drawn black. */
const NEVER_SHOWN = 12;

/**
 * `work`, or a FrameError saying `why` once `ms` pass. The limit is kept here, not in the page: a page whose code
 * never yields (a loop that never ends) never runs its own timers either.
 * @template T @param {Promise<T>} work @param {number} ms @param {string} why @returns {Promise<T>}
 */
function inTime(work, ms, why) {
  let timer;
  const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new FrameError(why)), ms); });
  /* given up on, it may still fail later: heard, so it cannot end the process */
  work.catch(() => {});
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/**
 * How far a page is in loading, as it says (null: it says nothing): the clips the built-in timeline has loaded
 * (`__filmProgress`) and the times the page said `filmHost.progress()`.
 */
const loadingProgress = () => {
  const loaded = /** @type {any} */ (window).__filmProgress?.();
  const said = /** @type {any} */ (window).filmHost?.progressed?.() ?? 0;
  return loaded == null && !said ? null : (loaded ?? 0) + said;
};
/** How far a page is in the frame it draws: the times it said `filmHost.progress()` since the frame began (null: none). */
const drawingProgress = () => /** @type {any} */ (window).filmHost?.progressed?.() || null;

/**
 * `work` in `page`, or a FrameError once `ms` pass without it getting further: a page that says how far it is
 * (`progress`, run in the page: a number that grows, null while it says nothing) has `ms` again each time it grows;
 * one that does not has `ms`. It fails saying `why`, or `stopped` once it had got further.
 * @template T @param {import('playwright-core').Page} page @param {Promise<T>} work @param {number} ms @param {string} why
 * @param {{ progress?: () => number | null, stopped?: string }} [said]
 * @returns {Promise<T>}
 */
async function whileMoving(page, work, ms, why, { progress = loadingProgress, stopped = `film.ready stopped: nothing more loaded in ${ms / 1000} s` } = {}) {
  work.catch(() => {});
  let since = Date.now();
  let last = null;
  for (;;) {
    let timer;
    const tick = new Promise((done) => { timer = setTimeout(done, Math.min(1000, ms)); });
    const finished = await Promise.race([work.then(() => true, () => true), tick.then(() => false)]);
    clearTimeout(timer);
    if (finished) return work;
    /* a page whose code never yields does not answer either: that is no progress */
    const now = await inTime(page.evaluate(progress), 1000, '').catch(() => null);
    if (now != null && now !== last) { last = now; since = Date.now(); }
    if (Date.now() - since >= ms) throw new FrameError(last == null ? why : stopped);
  }
}

/** Why a page that ran out of time did: said when it no longer answers at all (its code still running). */
const stuck = async (/** @type {import('playwright-core').Page} */ page) =>
  (await inTime(page.evaluate(() => 0), 1000, '').then(() => false, () => true)) ? ' (the page is still running code: a loop that never ends?)' : '';

/** One web page in one browser tab. */
export class FilmPage {
  static async open(browser, origin, entry, { scale = 1, size = null, transparent = false, black = false, offline = false, network = {}, waitMs = 10_000, readyMs = READY_MS, onVideoNotShown = videoNotShown } = {}) {
    const film = new FilmPage();
    film.problems = [];
    film.onVideoNotShown = onVideoNotShown;
    film.browser = browser;
    film.origin = origin;
    film.entry = entry;
    film.scale = scale;
    /* `size`: a page clip's (SPEC §1), what a page without a size of its own is laid out at, from its first layout */
    const laid = size?.w > 0 && size?.h > 0 ? { width: Math.round(size.w), height: Math.round(size.h) } : { width: 1920, height: 1080 };
    film.context = await browser.newContext({ viewport: laid, deviceScaleFactor: scale });
    // Persistent media caching can hash local requests; changing external resources have no such identity.
    film.externalRequests = new Set();
    film.context.on('request', (r) => {
      const url = r.url();
      if (!url.startsWith(origin + '/') && !/^(data|blob):/.test(url)) film.externalRequests.add(url);
    });
    /* a host that draws exact frames, at its own size (timeline.mjs EXACT_HOST): the film keeps open as few pages as
       that size allows, where an editor's preview keeps them as it always did */
    await film.context.addInitScript(() => { Object.defineProperty(window, '__filmExact', { value: true }); });
    film.page = await film.context.newPage();
    const problems = film.problems;
    film.page.on('pageerror', (e) => problems.push({ kind: 'error', message: e.message }));
    film.page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) problems.push({ kind: 'console', message: m.text() }); }); // 404s are reported by URL below
    film.page.on('requestfailed', (r) => {
      const why = r.failure()?.errorText ?? 'failed';
      if (why === 'net::ERR_ABORTED' && r.resourceType() === 'media') return; // media elements cancel range requests routinely
      if (why === 'net::ERR_ABORTED' && r.method() === 'HEAD') return; // a file's presence asked (timeline.mjs): its status is the answer
      if (why === 'net::ERR_ABORTED' && new URL(r.url()).pathname.endsWith('/__film/frame-duration')) return; // given up on after 10 s (timeline.mjs frameOf): the frame is drawn from the guess
      if (why === 'net::ERR_BLOCKED_BY_CLIENT') return; // reported by the offline route with its reason
      problems.push({ kind: 'request', message: `${why} ${r.url()}` });
    });
    film.page.on('response', (r) => { if (r.status() >= 400 && !r.url().endsWith('/favicon.ico')) problems.push({ kind: 'request', message: `${r.status()} ${r.url()}` }); });
    if (offline) {
      // A host that plays pages in an isolated surface with only some origins open (`network.allow`): probe them the
      // same way, so a page that reaches elsewhere fails here, with a reason, instead of later as a blank clip.
      // `network.fetch` may answer the open origins itself (a cache), so checking a page twice does not fetch twice.
      const allow = new Set(network.allow ?? []);
      await film.context.route((url) => !url.href.startsWith(origin + '/') && !/^(data|blob):/.test(url.protocol), async (route) => {
        const url = route.request().url();
        let at = '';
        try { at = new URL(url).origin; } catch { /* not a URL */ }
        if (!allow.has(at)) {
          problems.push({ kind: 'request', message: `web pages load only from their own folder${allow.size ? ` and ${[...allow].map((o) => o.replace('https://', '')).join(', ')}` : ''}: ${url}` });
          return route.abort('blockedbyclient');
        }
        if (!network.fetch) return route.continue();
        try {
          const answer = await network.fetch(url, route.request().headers());
          return route.fulfill({ status: answer.status, headers: answer.headers, body: answer.body });
        } catch (e) {
          problems.push({ kind: 'request', message: `could not load ${url}: ${e?.message ?? e}` });
          return route.abort('blockedbyclient');
        }
      });
    }
    /* what else the page said, once (not what `said` already says), and failed files by their path in the folder */
    const failed = (said = '') => {
      const req = [...new Set(problems.filter((p) => p.kind === 'request').map((p) => p.message.replace(`${origin}/`, '')))]
        .filter((m) => !said.includes(m.slice(m.indexOf(' ') + 1)));
      /* by its first line: what is said is cut there */
      const err = problems.filter((p) => p.kind === 'error').map((p) => p.message.replace(/^Error: /, '')).filter((m) => !said.includes(m.split('\n')[0]));
      return `${err.length ? `; the page threw: ${err.join(' | ')}` : ''}${req.length ? `; failed to load: ${req.join(', ')}` : ''}`;
    };
    /* Windows can briefly run out of network buffers while loading either the page or a module it needs to
       initialize window.film. goto() still succeeds when only the module failed, so both steps belong to the retry.
       Keep only the last attempt's problems; permanent errors are never retried. */
    for (let tries = 1; ; tries++) {
      problems.length = 0;
      try {
        await film.page.goto(new URL(entry, origin + '/').href, { waitUntil: 'load', timeout: 60_000 });
        try {
          await film.page.waitForFunction(() => window.film && typeof window.film.frame === 'function', null, { timeout: waitMs, polling: 50 });
        } catch {
          throw new FrameError(`window.film with a frame() function did not appear within ${waitMs / 1000} s${failed()}`);
        }
        break;
      } catch (e) {
        if (tries === OPEN_TRIES || !/net::ERR_NO_BUFFER_SPACE/.test(String(e?.message))) {
          await film.context.close();
          throw e;
        }
        await new Promise((r) => setTimeout(r, 500 * tries));
      }
    }
    /* a ready that never comes (a file that never loads, a loop that never ends) is said, rather than waited on for ever */
    film.meta = await whileMoving(film.page, film.page.evaluate(async (laid) => {
      const a = window.film;
      await (typeof a.ready === 'function' ? a.ready() : a.ready);
      await document.fonts?.ready;
      /* a page without a size of its own, opened on its own, is 1920 × 1080, or its clip's `size` (inside a film it
         is the stage's); one without a duration has no end (null) */
      const sized = a.width != null || a.height != null;
      return { duration: a.duration ?? null, width: sized ? a.width : laid.width, height: sized ? a.height : laid.height, sized,
        /* an edit's sound, from the built-in timeline (a single page has none) */
        sounds: window.__filmSounds?.() ?? [] };
    }, laid), readyMs, `film.ready did not finish within ${readyMs / 1000} s`).catch(async (e) => {
      const late = e instanceof FrameError ? await stuck(film.page) : '';
      await film.context.close();
      if (e instanceof FrameError) throw new FrameError(`${entry.startsWith('__film/') ? '' : `${entry}: `}${e.message}${late}${failed(e.message)}`);
      const why = String(e.message).replace(/^page\.evaluate: /, '').split('\n')[0].replace(/^Error: /, '');
      /* the built-in timeline says what failed in its own words; a page's own ready is named as such */
      throw new FrameError(`${entry.startsWith('__film/') ? why : `film.ready failed: ${why}`}${failed(why)}`);
    });
    if (film.meta.width > 0 && film.meta.height > 0) await film.page.setViewportSize({ width: film.meta.width, height: film.meta.height });
    film.cdp = await film.context.newCDPSession(film.page);
    /* the page's size and pixel ratio held by this session too: a capture with a clip (see capture) sets its own for
       the moment and then puts back this session's, which were none. The page was 1× from its first picture on, its
       screen 800 × 600: a 4K export drew every page opened after that at 1080p, scaled up */
    {
      const width = film.meta.width > 0 ? film.meta.width : laid.width, height = film.meta.height > 0 ? film.meta.height : laid.height;
      await film.cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false, screenWidth: width, screenHeight: height });
    }
    // What a page does not paint is white by the browser's default: transparent for alpha exports, black where the
    // picture stands for the film (a moment with nothing below is black).
    if (transparent || black) await film.cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: transparent ? 0 : 1 } });
    return film;
  }

  /**
   * Draw t and wait until the picture is complete; a frame that stops getting further fails after `timeoutMs` (one
   * that says nothing of how far it is, `timeoutMs` after it began; see whileMoving). The page is told which picture
   * of the frame this is (SPEC §2): `sample` of `samples` the host averages (motion blur), and whether it is a
   * `preview` (a quick look: Studio's, `look`'s) rather than the film's own picture.
   */
  async seek(t, { timeoutMs = 60_000, sample = 0, samples = 1, preview = false } = {}) {
    /* the sample is said with the frame: a page's noise is seeded by it, so it may be why */
    const frame = `frame(${Number(t.toFixed(3))}${samples > 1 ? `, sample ${sample} of ${samples}` : ''})`;
    const drawn = this.page.evaluate(async ([t, sampling]) => {
      if (!window.film || typeof window.film.frame !== 'function') throw new Error('window.film.frame is gone (the page reloaded or replaced it)');
      window.filmHost?.time?.(t, sampling.sample);
      await window.film.frame(t, sampling);
      window.filmHost?.settle?.(t);
      // media the page moved but did not wait for: until the new frame is decoded, then until it is on screen
      // (`seeked` comes before the compositor shows the frame; captured then, it is still the previous one). One not
      // in the picture (hidden, or holding no file: a film's video away from t) is not waited for.
      // The frame callback comes only for a frame presented after it was asked for, and the sought frame is often
      // presented a moment before `seeked` (and none at all by a seek to where the video already is): asked for once
      // the seek was done, it never came, and the wait ran its whole second, every frame. So a video in the picture
      // is followed from one frame to the next, and its seek done, the frame it holds is the one to see, told by its
      // time: seen last already, or presented from then on. One that was not in the picture as the last frame was
      // drawn is waited for as before. The same as videoShown in timeline.mjs (a page inside a film), which says why.
      const sameFrame = (a, b) => Math.abs(a - b) < 1.5; // µs
      const frameHeld = (v) => {
        try { const frame = new VideoFrame(v); const at = frame.timestamp; frame.close(); return at; } catch { return null; }
      };
      const inPicture = (v) => {
        if (typeof v.checkVisibility !== 'function' || !v.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true })) return false;
        const box = v.getBoundingClientRect();
        return box.width > 0 && box.height > 0 && box.right > 0 && box.bottom > 0 && box.left < innerWidth && box.top < innerHeight;
      };
      const follow = (v, seen) => {
        if (seen.on) return;
        seen.on = true;
        const mine = ++seen.chain;
        const note = (_now, meta) => {
          if (!seen.on || seen.chain !== mine) return;
          if (!v.paused) { seen.on = false; seen.at = null; return; }
          seen.at = meta.mediaTime * 1e6;
          seen.handle = v.requestVideoFrameCallback(note);
        };
        seen.handle = v.requestVideoFrameCallback(note);
      };
      const unfollow = (v, seen) => {
        if (seen.on) { seen.on = false; v.cancelVideoFrameCallback?.(seen.handle); }
        seen.at = null;
      };
      const waited = new Set();
      // the real clock (the page's own is the film's, see FILM_CLOCK)
      const realNow = () => (window.filmHost?.now ?? performance.now.bind(performance))();
      const began = realNow();
      const videoShown = (v, limit) => new Promise((resolve) => {
        const callback = typeof v.requestVideoFrameCallback === 'function';
        let seen = v.__filmShown;
        if (callback && !seen) {
          seen = v.__filmShown = { at: null, steady: false, on: false, chain: 0, handle: 0, since: null };
          v.addEventListener('emptied', () => { seen.at = null; });
        }
        if (callback) waited.add(v);
        const steady = callback && seen.steady;
        const timers = [];
        let over = false;
        const done = () => {
          if (over) return;
          over = true;
          for (const timer of timers) clearTimeout(timer);
          v.removeEventListener('seeked', sought); v.removeEventListener('loadeddata', sought);
          resolve();
        };
        function sought() {
          // a file with no picture (sound alone, its size known from its metadata and none) presents no frame
          if (!callback || (v.readyState >= 1 && v.videoWidth === 0)) { done(); return; }
          // still seeking, or playing by itself: there is no one frame it ends on, and the first presented counts
          const want = v.paused && !v.seeking && v.readyState >= 2 ? frameHeld(v) : null;
          // seen last already, by a video in the picture for a second or more: one that has just come on can keep the
          // frame it had for about that long though its new one is said presented, and is waited for as before
          if (steady && seen.since != null && realNow() - seen.since >= 1000 && want != null && seen.at != null && sameFrame(seen.at, want)) { done(); return; }
          const next = () => v.requestVideoFrameCallback((_now, meta) => {
            if (over) return;
            if (want == null || sameFrame(meta.mediaTime * 1e6, want)) done(); else next();
          });
          next();
          timers.push(setTimeout(done, 1000));
        }
        v.addEventListener('seeked', sought, { once: true }); v.addEventListener('loadeddata', sought, { once: true });
        timers.push(setTimeout(done, limit));
      });
      await Promise.all([...document.querySelectorAll('video')].map((v) => (v.seeking || v.readyState < 2)
        && v.networkState !== v.NETWORK_EMPTY && v.checkVisibility?.({ visibilityProperty: true }) !== false
        ? videoShown(v, 3000)
        : null));
      // two frames: the first commits style and layout, the second lets layers (filters, 3D) finish rasterizing
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      // the frame is drawn: a video in the picture now is followed until the next frame, and shows the frame it was
      // waited for; one out of the picture is not followed (its frames are said presented, yet none is drawn)
      for (const v of document.querySelectorAll('video')) {
        const seen = v.__filmShown;
        if (!seen) continue;
        seen.steady = v.paused && inPicture(v);
        if (!seen.steady) { seen.since = null; unfollow(v, seen); continue; }
        // when it came into the picture, by the real clock: no later than this frame's wait began
        seen.since ??= began;
        if (waited.has(v) && !v.seeking && v.readyState >= 2) seen.at = frameHeld(v);
        follow(v, seen);
      }
      return window.__filmVideos?.() ?? null;
    }, [t, { sample, samples, preview }]).catch((e) => {
      const why = String(e.message).replace(/^page\.evaluate: /, '').split('\n')[0].replace(/^Error: /, '');
      /* files that failed, by their path in the folder, once, and not the ones the reason names already */
      const origin = new URL(this.page.url()).origin;
      const failed = [...new Set(this.problems.filter((p) => p.kind === 'request').map((p) => p.message.replace(`${origin}/`, '')))]
        .filter((m) => !/^net::ERR_ABORTED /.test(m) && !why.includes(m.slice(m.indexOf(' ') + 1)));
      /* the built-in timeline names the clip and its time itself */
      const said = /^clip "/.test(why) ? why : `${frame} threw: ${why}`;
      throw new FrameError(`${said}${failed.length ? ` (failed to load: ${failed.join(', ')})` : ''}`);
    });
    const why = `${frame} did not finish within ${timeoutMs / 1000} s`;
    /* still a browser that failed (browser-pool.mjs): the render is drawn again in new ones, unless the page itself
       does not answer (stuck) */
    const stopped = `${why} of its last filmHost.progress()`;
    const videos = await whileMoving(this.page, drawn, timeoutMs, why, { progress: drawingProgress, stopped })
      .catch(async (e) => { throw e.message === why || e.message === stopped ? new FrameError(`${e.message}${await stuck(this.page)}`) : e; });
    /* every seek waited out (five seconds a frame) and the picture black: when browsers can show video another way,
       the film is drawn again in those; with none, it fails before it is all drawn black */
    if (videos && videos.shown === 0 && videos.unshown >= UNSEEN_VIDEO) {
      if (await this.onVideoNotShown()) {
        throw new VideoNotShown(`this browser never showed the film's video frames (${videos.unshown} sought): video is shown another way from now on`);
      }
      if (videos.unshown >= NEVER_SHOWN) {
        throw new FrameError(`this browser never showed the film's video frames (${videos.unshown} sought), so its picture would be black. On Windows, updating the graphics driver can help.`);
      }
    }
  }

  /**
   * PNG (or JPEG, or WebP) of the viewport as composited. `width`: that many pixels wide instead of the page's own
   * (a smaller picture of a page kept open at a larger scale, without opening it again at that one).
   */
  async capture({ format = 'png', quality, width } = {}) {
    // Without a clip, headless Chromium returns CSS pixels; a clip returns the page's real pixels (its pixel ratio is
    // `scale`, held by this session: see open), times the clip's scale.
    const clip = { x: 0, y: 0, width: this.meta.width, height: this.meta.height, scale: width > 0 ? width / (this.meta.width * this.scale) : 1 };
    // Fast compression, for a PNG too: the same pixels in a larger file, two to four times sooner (a 4K frame of
    // footage: 240 ms instead of a second).
    for (let tries = 1; ; tries++) {
      try {
        const { data } = await inTime(this.cdp.send('Page.captureScreenshot', { format, quality, clip, fromSurface: true, optimizeForSpeed: true }),
          CAPTURE_MS, `the picture did not come within ${CAPTURE_MS / 1000} s`);
        return Buffer.from(data, 'base64');
      } catch (e) {
        /* Chromium had no picture to give (its compositor had none ready, or the GPU's readback failed: a busy machine
           drawing heavy footage): asked again after two more frames. Still none, the render is drawn again in new
           browsers (browserFailed) */
        if (tries >= CAPTURE_TRIES || !/Unable to capture screenshot/i.test(e instanceof Error ? e.message : '')) throw e;
        await inTime(this.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))))),
          CAPTURE_MS, `the picture did not come within ${CAPTURE_MS / 1000} s`);
      }
    }
  }

  /** What the page leaves unpainted from now on: clear (a capture keeps it transparent), else black. */
  async ground(/** @type {boolean} */ clear) {
    await this.cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: clear ? 0 : 1 } });
  }

  async gpu() {
    return this.page.evaluate(readRenderer);
  }

  async close() { await this.context.close(); }
}
