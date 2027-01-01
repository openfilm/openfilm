// The reference host (SPEC §4): serves a film folder over HTTP, opens its page in Chromium and asks it for frames.
// The browser it opens them in and its listening on this computer are the kernel's (browser.mjs, listen-local.mjs),
// given here too for what took them from the host.
import { execFile } from 'node:child_process';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { footageClock, pictureLead, SEEK_NUDGE_SECONDS } from './rate.mjs';
import { createHash } from 'node:crypto';
import { previewPackets } from './hevc-preview-packets.mjs';
import { avcPreviewIndexes } from './avc-preview-index.mjs';
import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, normalize, resolve, sep } from 'node:path';
import { observeDecoders } from './apple-decode.mjs';
import { DEFAULT_STAGE, FILM_FILE, readFilmFile, treatAsked } from './film-doc.mjs';
import { readableFile, readableMedia, referenceSource } from 'openfilm/kernel/media-links';
import { heicPicture } from 'openfilm/kernel/heic-picture';
import { macHeic } from 'openfilm/kernel/media-kind';
import { TYPES, folderServer } from 'openfilm/kernel/folder-server';
import { rendererOf, videoNotShown, webglContextsOf } from 'openfilm/browser';
import { listenLocal } from 'openfilm/kernel/listen-local';
import { shownLighter } from 'openfilm/kernel/seekable';
import { serveVision } from 'openfilm/kernel/vision-assets';
import { speechIn } from 'openfilm/kernel/speech';

export { closeBrowsers, drawingOf, drawsTiles, firstWay, graphicsStuck, launch, LINUX_WAYS, presentsVideo, SOFTWARE_GL, videoNotShown, webglContextsOf, WINDOWS_WAYS } from 'openfilm/browser';
export { listenLocal } from 'openfilm/kernel/listen-local';

// Media seeks that land inside the frame they name. A plain `video.currentTime = t` at a frame boundary otherwise
// shows the previous frame about a third of the time. Every page that draws a film by seeking video runs it first,
// so the same t shows the same source frame in `look`, `render` and Studio's export.
export const SEEK_INSIDE_FRAME = `(()=>{const d=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,'currentTime');if(d.set.__film)return;const set=function(v){d.set.call(this,Number(v)+${SEEK_NUDGE_SECONDS})};set.__film=true;Object.defineProperty(HTMLMediaElement.prototype,'currentTime',{configurable:true,enumerable:true,get(){return d.get.call(this)},set})})();`;
// The film's clock, for a page hosted to be drawn. While loading, timers and elapsed time advance normally.
// The first calendar read starts at the film epoch so a page can use it to seed its picture before frame 0.
// Once the host draws a frame, everything a page can read time from says the frame's t:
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
// It asks for the page around it once, here: whoever watches for a page that asks (metal-pages.mjs) sees the page's own asking.
export const FILM_CLOCK = `(()=>{const H=window.filmHost;if(!H||H.time)return;const around=window.parent,P=performance,now=P.now.bind(P),D=Date,raf=window.requestAnimationFrame.bind(window),EPOCH=D.UTC(2026,0,1);let v=null,seed=0x2545f491,said=0;H.now=now;P.now=()=>v==null?now():v;
let firstCalendarRead;
function calendarTime(){
  if(v!=null)return EPOCH+v;
  const elapsed=now();
  firstCalendarRead??=elapsed;
  return EPOCH+Math.floor(elapsed-firstCalendarRead);
}
function FilmDate(...a){const d=a.length?new D(...a):new D(calendarTime());return new.target?d:d.toString()}FilmDate.prototype=D.prototype;FilmDate.now=calendarTime;FilmDate.parse=D.parse;FilmDate.UTC=D.UTC;window.Date=FilmDate;window.requestAnimationFrame=(cb)=>{if(around!==window)H.frameRequested=true;return raf((ts)=>cb(v==null?ts:v))};Math.random=()=>{seed=seed+0x6d2b79f5|0;let x=Math.imul(seed^seed>>>15,1|seed);x=x+Math.imul(x^x>>>7,61|x)^x;return((x^x>>>14)>>>0)/4294967296};const mine=new WeakSet();H.time=(t,sample=0)=>{v=t*1000;seed=(Math.round(t*1e6)^0x2545f491^Math.imul(sample|0,0x9e3779b9))|0;said=0};H.progress=()=>{said++;try{if(around!==window)around.filmHost?.progress?.()}catch{}};H.progressed=()=>said;H.settle=(t)=>{for(const a of document.getAnimations?.()??[]){if(typeof CSSTransition!=='undefined'&&a instanceof CSSTransition){a.finish();continue}if(!mine.has(a)){if(a.playState==='paused'||a.playState==='idle')continue;mine.add(a)}a.pause();a.currentTime=t*1000}}})();`;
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
// A title can wait on fonts.load in film.ready. Chromium rejects it when none of a face's
// local() names are installed, even though CSS can still draw the title in its next font.
// Treat only that case as no matching face. A bad URL, missing file or other rejected promise
// must still stop the edit. The same script runs in Studio, exports and the Community inspector.
function localFontFallback() {
  const fonts = document.fonts;
  if (!fonts?.load || fonts.load.__film) return;
  const load = fonts.load;
  const family = name => name.replace(/^["']|["']$/g, '').toLowerCase();
  function localOnly(query) {
    const style = document.createElement('span').style;
    style.font = query;
    const name = family(style.fontFamily);
    if (!name || name.includes(',')) return false;
    const faces = [...fonts].filter(face => family(face.family) === name);
    if (!faces.some(face => face.status === 'error')) return false;
    // FontFace doesn't expose its source. Account for every face in the family, including
    // imported rules. If a script added a face or a sheet is unreadable, keep the error.
    const sources = [];
    const seen = new Set();
    function visit(sheet) {
      if (!sheet || seen.has(sheet)) return;
      seen.add(sheet);
      for (const rule of sheet.cssRules) {
        if (rule.type === CSSRule.FONT_FACE_RULE && family(rule.style.fontFamily) === name) {
          sources.push(rule.style.getPropertyValue('src'));
        } else if (rule.type === CSSRule.IMPORT_RULE) visit(rule.styleSheet);
        else if (rule.cssRules) visit(rule);
      }
    }
    for (const sheet of [...document.styleSheets, ...document.adoptedStyleSheets]) visit(sheet);
    return faces.length === sources.length && sources.every(src =>
      /^local\("[^"]*"\)(?:,\s*local\("[^"]*"\))*$/i.test(src));
  }
  fonts.load = function (query, ...rest) {
    return load.call(this, query, ...rest).catch(error => {
      if (this === fonts && error?.name === 'NetworkError' && typeof query === 'string') {
        try { if (localOnly(query)) return []; } catch { /* Keep the original exception. */ }
      }
      throw error;
    });
  };
  fonts.load.__film = true;
}
// Before any page script: the host flag, the seek fix, the clock and font handling above.
export const HOST_FLAG = `window.filmHost={version:'0.1',name:'film',seekNudge:${SEEK_NUDGE_SECONDS},pictureClock:${process.platform === 'darwin'},reuseWakeFrame:${process.platform === 'win32'},videoOnDemand:${process.platform === 'win32'}};${SEEK_INSIDE_FRAME}${FILM_CLOCK}${FONT_GRID}(${localFontFallback})();`;
// For a host that keeps a film's pages open while a person watches (Studio's preview), after HOST_FLAG: how many WebGL
// contexts the page has made, as `filmHost.gl`. A browser gives one process only so many (16), and takes the oldest
// away past that, so the timeline keeps few of the pages that draw in 3D open at once, and many more of those that made
// none (timeline.mjs pageWeight); not told, it takes every page with a canvas for one in 3D.
export const GL_COUNT = `(()=>{const H=window.filmHost;if(!H||H.gl!=null)return;H.gl=0;const seen=new WeakSet();for(const C of[window.HTMLCanvasElement,window.OffscreenCanvas]){const P=C&&C.prototype;if(!P||!P.getContext)continue;const get=P.getContext;P.getContext=function getContext(type,...rest){const made=get.call(this,type,...rest);if(made&&/webgl/i.test(String(type))&&!seen.has(this)){seen.add(this);H.gl+=1}return made}}})();`;

const TIMELINE = readFileSync(fileURLToPath(new URL('./timeline.mjs', import.meta.url)), 'utf8');
/* what film.html says, as Studio reads it too: the timeline imports it from here */
const FILM_DOC = readFileSync(fileURLToPath(new URL('./film-doc.mjs', import.meta.url)), 'utf8');
/* what kind of media a file is (the kernel's): film-doc imports it from beside it, so a page is served the kernel's own
   file there (Node reads it through ./media-kind.mjs, which re-exports it) */
const MEDIA_KIND = readFileSync(fileURLToPath(import.meta.resolve('openfilm/kernel/media-kind')), 'utf8');
/* the clock of a clip whose speed changes: the kernel's, served as media-kind is */
const SPEED_CURVE = readFileSync(fileURLToPath(import.meta.resolve('openfilm/kernel/speed-curve')), 'utf8');
/* a page clip's overrides, applied: the timeline imports it from here, and so do Studio's thumbnails of a page clip */
const OVERRIDES = readFileSync(fileURLToPath(new URL('./overrides.mjs', import.meta.url)), 'utf8');
/* the timeline's reading of caption tracks' WebVTT (SPEC §1 Captions): the kernel's, served as media-kind is */
const LEGACY_SUBTITLE = readFileSync(new URL('../server/film-subtitle.mjs', import.meta.url), 'utf8');
const CAPTIONS = readFileSync(new URL('./captions.mjs', import.meta.url), 'utf8');
const WEBVTT = readFileSync(fileURLToPath(import.meta.resolve('openfilm/kernel/webvtt')), 'utf8');
/* the library's text component (the openfilm package's library/text/text): its fonts and motions are a caption's too
   (the kernel's captions.mjs) */
const TEXT_DIR = new URL('library/text/text/files/', import.meta.resolve('openfilm/package.json'));
/* the film's own modules a page loads beside the timeline: how a clip's sound is changed (film-doc.mjs imports it), its
   video effects with their workers, and live grading
   (what they import of the kernel, a page is served by the kernel's vision-assets.mjs, beside them) */
const PAGE_MODULES = new Set(['scrub-window.mjs', 'mask-path.mjs', 'clip-audio.mjs', 'ducking.mjs', 'clip-motion.mjs', 'color-motion.mjs', 'text-scan.mjs', 'hevc-preview.mjs', 'hevc-preview-playback.mjs', 'hevc-preview-surfaces.mjs', 'hevc-preview-native.mjs', 'hevc-preview-scene.mjs', 'hevc-preview-stage.mjs', 'hevc-preview-motion.mjs', 'hevc-preview-near.mjs', 'video-effects.mjs', 'video-lut.mjs', 'video-fill.mjs', 'kept-picture.mjs', 'finish.mjs', 'clip-mask.mjs', 'mask-motion.mjs', 'layer-place.mjs', 'layer-mask.mjs', 'vision-preview.mjs', 'vision-cache.mjs', 'vision-input-cache.mjs', 'vision-worker.mjs',
  'vision-sam.mjs', 'vision-track.mjs', 'vision-analyzer.mjs', 'vision-matting.mjs', 'vision-face.mjs', 'vision-find.mjs', 'vision-refine.mjs', 'vision-parse.mjs', 'vision-composite.mjs', 'vision-outline.mjs', 'avc-preview.mjs']);
/* read as the host starts, as the timeline and film-doc.mjs above are: they are one set, each asking the others for what
   it needs by name, and one read later, after an update put new files in their place, asks the old ones for a name they
   do not have, and no film is drawn until the app starts again */
const PAGE_FILES = new Map([...PAGE_MODULES].map((module) => [module, readFileSync(new URL(module, import.meta.url))]));
/** A question about speech is held no longer than this before it is said that it is still being found (ms); a file is looked at up to this far (s). */
const SPEECH_ANSWER_MS = 1500;
const SPEECH_WITHIN_S = 48 * 3600;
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
// Reparenting the track sections into the drawable canvas must preserve
// the same initial layout, including contain on letterboxed stills/videos.
const trackRoot = ':is(body,:where(body>canvas>div[data-film-surface]))>section';
const filmStart = (stage) => `<style>html,body{margin:0;overflow:hidden}:where(body){background:#000}`
  + `${trackRoot}{display:contents}${trackRoot}>:is(iframe,of-page,video,img,audio){position:absolute;left:0;top:0;margin:0;visibility:hidden}`
  /* a clip not on draws no filter: Chromium paints a hidden element's filter (an feImage, a mask's stroke) all the same */
  + `${trackRoot}>:not([style*="visibility: visible"]){filter:none!important}`
  + `${trackRoot}>iframe{border:0;width:${stage.w}px;height:${stage.h}px}:where(${trackRoot}>:is(video,img)){object-fit:contain}</style>`
  + `<script>${HOLD_MEDIA}</script>`
  + `<script type="module" src="__film/timeline.mjs"></script>`;
/* a clip's <video> or <audio> as the parser makes it: no loading (a media element starts loading in a task after its
   src is set; this runs before, at the end of the parser's task) */
const HOLD_MEDIA = `(()=>{const o=new MutationObserver((list)=>{for(const m of list)for(const n of m.addedNodes)if((n.localName==='video'||n.localName==='audio')&&n.parentNode?.localName==='section')n.preload='none'});o.observe(document,{childList:true,subtree:true});document.addEventListener('DOMContentLoaded',()=>o.disconnect(),{once:true})})();`;


/** @typedef {(file: string, luts: string[], time: [number, number] | null, treat?: ReturnType<typeof treatAsked>) => { key: string, from?: number } | { making: true, progress?: number } | null | Promise<{ key: string, from?: number } | { making: true, progress?: number } | null>} Grade */

/** The revision of a film.html not there: an empty text's (plugins/film/server/film.mjs revOf). */
const NO_FILM_REV = createHash('sha256').update('').digest('hex').slice(0, 16);
const frozenHost = process.platform === 'darwin' || process.platform === 'win32';
const PAGE_INJECT = `<script>${HOST_FLAG}</script>`;

/**
 * A handler that serves the files of `root` for one request, at `path` (the part of the URL inside the folder): HTML
 * with `inject` put before any page script (unless `?film-host=0`, the page as a visitor sees it), media with ranges.
 * `headers` go on every response (a host adds its own policy); the film (film.html) is played by the built-in
 * timeline, and gets `timelineInject` instead of `inject` (a host that drives it, like Studio, adds its bridge there). Returns false when the path is not inside
 * `root`, or leads out of it through a link.
 * `swap(file, query, source, referer)` may name another file to serve in a file's place (a render's fast-seeking copy
 * of a video, seekable.mjs; the preview's proxy of heavy footage, studio/server/proxies.mjs; a video's graded copy,
 * asked as `?of-grade=` its key); not for `?film-facts`, which asks what the file is. `referer`: the page that asked,
 * as its request says (a render's copy of some parts of a video goes to the film that plays them alone).
 * `missed(file)` is told of a file in the folder asked for and not there, or refused (a link out of the folder): a
 * render keys its chunks on those too, as the page would draw otherwise once the file is there.
 * `grade(file, luts, time, treat)` says a video graded by LUT files (SPEC.md `--of-lut`) and treated as `treat` says
 * (film-doc.mjs treatOf: `--of-stabilize`, `--of-denoise`…; null: not), of which a clip plays `time` ([in, out] source seconds, or null): the key of its
 * graded copy (seekable.mjs gradeKey) and the source second it starts at (`from`) once it is made, `making` while it is
 * (and how far along, `progress`), null when it is played as it is. Without it, every video is.
 * `noFilm`: what the folder's film.html is served as while it is not there (a project with no film yet: an empty film,
 * which a host that edits it fills); the revision asked for (`?film-rev=`) is then the missing file's, an empty text's.
 * Without it, a film.html not there is not found. `film`: the film `timeline` and `renderRanges` are of, in the folder
 * (its own film.html; a timeline's of it, `timelines/<name>/film.html`, served with the project its files are named from).
 * `everyPicture`: a <video> can show every picture of its file (folder-server.mjs), as a page drawn exactly has to, and
 * Studio's preview at rest; or which videos, by what they are and how they are asked for.
 * @param {string} root @param {{ inject?: string, timelineInject?: string, staleRevisionPage?: string, headers?: Record<string, string>, prepare?: (file: string, query: URLSearchParams | undefined, source: string, referer?: string) => Promise<void> | undefined, swap?: (file: string, query?: URLSearchParams, source?: string, referer?: string) => string | null, missed?: (file: string) => void, grade?: Grade, timeline?: string, clipView?: { file: string, html: string }, renderRanges?: [number, number][], noFilm?: string, film?: string, parallelMedia?: boolean, everyPicture?: import('openfilm/kernel/folder-server').EveryPicture }} [options]
 */
export function folderFiles(root, { inject = PAGE_INJECT, timelineInject = inject, staleRevisionPage, headers: extraHeaders = {}, prepare, swap, onSource, missed, grade, timeline, clipView, renderRanges, noFilm, film: mainFilm = FILM_FILE, parallelMedia = false, everyPicture = false } = {}) {
  root = resolve(root);
  /* the film `timeline` and `renderRanges` are of: the folder's own, or one of a part of it (`timelines/<name>/film.html`) */
  const rootFilm = join(root, mainFilm);
  const scope = renderRanges ? `<script>window.filmHost.renderRanges=${JSON.stringify(renderRanges)}</script>` : '';
  const timelinePage = (/** @type {string} */ html, /** @type {boolean} */ main, snapshot = '', preview = false) =>
    injectFirst(holdPages(html, preview), timelineInject + (main ? scope : '') + snapshot + filmStart(readFilmFile(html).doc?.stage ?? DEFAULT_STAGE));
  // A frozen render uses the same text for the lifetime of this server.
  // Give it to the timeline on its first response, before local media can occupy the connection pool.
  const snapshot = frozenHost && timeline !== undefined
    ? `<script>if(window.filmHost)window.filmHost.frozenTimeline=${JSON.stringify(timeline).replace(/</g, '\\u003c')}</script>`
    : '';
  const frozen = timeline === undefined ? null : timelinePage(timeline, true, snapshot);
  /* the folder's own files, served as the kernel serves a folder (folder-server.mjs), and the film's among them */
  /** @type {Map<string, string>} */
  const photos = new Map();
  const packets = previewPackets();
  const avcIndex = avcPreviewIndexes();
  let avcRequests = 0;
  const files = folderServer(root, {
    headers: extraHeaders, missed, parallelMedia, everyPicture, pageIdentity: Boolean(snapshot) && !clipView && inject === PAGE_INJECT,
    prepare: (file, query, source, response) => {
      if (query?.has('film-facts') || query?.has('of-original')) return;
      if (macHeic(file)) {
        const controller = new AbortController();
        const closed = () => controller.abort();
        response.once('close', closed);
        return heicPicture(root, source, controller.signal).then((picture) => { photos.set(file, picture); })
          .finally(() => response.off('close', closed));
      }
      return prepare?.(file, query, source, response.req?.headers.referer);
    },
    /* the film itself, before its file: as a queued export froze it, or the empty film while there is none */
    own: ({ asked, linked, req, res, query }) => {
      if (asked !== rootFilm) return false;
      /* A queued export serves its timeline at the original URL so all relative sources still resolve in the project. */
      if (frozen != null) {
        const headers = { ...extraHeaders, 'content-type': TYPES['.html'], 'cache-control': 'no-store' };
        const body = query?.get('film-host') === '0' ? timeline : frozen;
        res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : body);
        return true;
      }
      /* the folder's film while there is none: the empty film the host gave (`noFilm`), played as the film is */
      if (noFilm != null && !linked && !existsSync(asked)) {
        const headers = { ...extraHeaders, 'content-type': TYPES['.html'], 'cache-control': 'no-store' };
        const revision = query?.get('film-rev');
        if (revision && revision !== NO_FILM_REV) { res.writeHead(409, headers).end(staleRevisionPage ?? 'The film has changed.'); return true; }
        /* as a visitor sees it (`film-host=0`), or played by the timeline */
        res.writeHead(200, headers).end(req.method === 'HEAD' ? undefined : query?.get('film-host') === '0' ? noFilm : timelinePage(noFilm, true));
        return true;
      }
      return false;
    },
    /* reads for source bytes or metadata bypass the picture the timeline plays */
    swap: (asked, query, source, referer) => {
      onSource?.(asked, source);
      return query?.has('film-facts') || query?.has('of-original') ? null : photos.get(asked) ?? swap?.(asked, query, source, referer);
    },
    page: ({ file, asked, rel, query, res, headers }) => {
      const film = rel === `/${FILM_FILE}` || rel.endsWith(`/${FILM_FILE}`);
      const revision = film ? query?.get('film-rev') : null;
      /* a page as a visitor sees it (`film-host=0`) is sent as it is */
      if (!revision && query?.get('film-host') === '0') return false;
      // A one-clip render may have a more precise clock on disk. The unhosted
      // request above reads that file. Its extra attributes must never reach CSS.
      const html = clipView && asked === clipView.file ? clipView.html : readFileSync(file, 'utf8');
      if (revision && createHash('sha256').update(html).digest('hex').slice(0, 16) !== revision) {
        res.writeHead(409, headers).end(staleRevisionPage ?? 'The film has changed.');
        return true;
      }
      if (query?.get('film-host') === '0') { res.writeHead(200, headers).end(html); return true; }
      /* the film itself: played by the timeline, and the host's driving of it (`timelineInject`) put in */
      // Match the page actually loaded against the timeline's HEAD, including a replacement between the two.
      const identity = headers['x-openfilm-media-id'];
      // The CSS and caption planners authenticate the exact host script text.
      // Store the server's file stamp on its element, never in that script.
      const start = snapshot && identity && inject === PAGE_INJECT
        ? `<script data-film-page="${identity}">${HOST_FLAG}</script>` : inject;
      res.writeHead(200, headers).end(film ? timelinePage(html, asked === rootFilm, '', query?.get('film-missing') === 'skip') : injectFirst(html, start));
      return true;
    },
  });
  return (req, res, path, query) => {
    const module = /\/__film\/([\w-]+\.mjs)$/.exec(path)?.[1];
    const file = module && PAGE_FILES.get(module);
    if (file) {
      res.writeHead(200, { ...extraHeaders, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' })
        .end(req.method === 'HEAD' ? undefined : file);
      return true;
    }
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
    if (path.endsWith('/__film/speed-curve.mjs')) {
      res.writeHead(200, { ...extraHeaders, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(SPEED_CURVE);
      return true;
    }
    if (path.endsWith('/__film/media-kind.mjs')) {
      res.writeHead(200, { ...extraHeaders, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(MEDIA_KIND);
      return true;
    }
    if (path.endsWith('/__film/legacy-subtitle.mjs')) {
      res.writeHead(200, { ...extraHeaders, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(LEGACY_SUBTITLE);
      return true;
    }
    if (path.endsWith('/__film/captions.mjs')) {
      res.writeHead(200, { ...extraHeaders, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(CAPTIONS);
      return true;
    }
    if (path.endsWith('/__film/webvtt.mjs')) {
      res.writeHead(200, { ...extraHeaders, 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' }).end(WEBVTT);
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
    if (path.endsWith('/__film/avc-index') || path.endsWith('/__film/hevc-index') || path.endsWith('/__film/hevc-packets')) {
      const address = query?.get('of') ?? '';
      const avc = path.endsWith('/__film/avc-index');
      if (avc && (avcRequests >= 12 || query?.getAll('of').length !== 1)) {
        res.writeHead(200, { ...extraHeaders, 'content-type': 'application/json', 'cache-control': 'no-store' }).end('null');
        return true;
      }
      if (avc) {
        avcRequests++;
        res.once('close', () => { avcRequests--; });
      }
      const samples = path.endsWith('/__film/hevc-packets');
      const stop = new AbortController();
      const cancel = () => stop.abort();
      res.once('close', cancel);
      void probeMedia(root, address, async file => {
        if (avc) return avcIndex(file, stop.signal);
        if (!/\.(mov|mp4|m4v)$/i.test(file)) return null;
        if (samples) {
          const frame = query?.get('frame');
          if (!frame || !/^\d{1,6}$/.test(frame)) return null;
          const skip = query?.get('skip') ?? '0';
          if (!/^\d{1,3}$/.test(skip)) return null;
          const through = query?.get('through');
          if (through != null && (!/^\d{1,6}$/.test(through) || query.getAll('through').length !== 1 ||
              query.getAll('frame').length !== 1 || query.getAll('skip').length > 1)) return null;
          return packets.read(file, query.get('identity'), Number(frame), stop.signal, Number(skip),
            through == null ? undefined : Number(through));
        }
        const frame = query?.get('frame');
        if (frame != null && (!/^\d{1,5}$/.test(frame) || query.getAll('frame').length !== 1)) return null;
        return packets.describe(file, stop.signal, frame == null ? undefined : Number(frame));
      }, data => {
        res.off('close',cancel);
        if (samples) {
          res.writeHead(data ? 200 : 204, {...extraHeaders,'content-type':'application/octet-stream',
            'content-length':data?.length ?? 0, 'cache-control':'no-store'}).end(data ?? undefined);
          return;
        }
        res.writeHead(200, {...extraHeaders,'content-type':'application/json','cache-control':'no-store'}).end(data ?? 'null');
      }, res);
      return true;
    }
    if (path.endsWith('/__film/frame-duration')) {
      /* how long a video's frames last, for the timeline's exact frames: `?of=` the video, from the film's folder
         (as media-facts takes a file); an address from the folder's root, as it was asked before, is still one */
      const of = query?.get('of') ?? '';
      const address = of.startsWith('/') ? of : `${path.slice(0, -'/__film/frame-duration'.length)}/${of}`;
      const answer = (clock) => res.writeHead(200, { ...extraHeaders, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(clock ?? { seconds: null }));
      if (parallelMedia && process.platform === 'win32') {
        void probeMedia(root, address, async (file) => {
          const clock = await frameClock(file);
          if (!clock?.windowsNtsc || !swap) return clock;
          // A proxy or remux may have its own, coarser packet clock.
          const copy = swap(file, new URLSearchParams(), file, req.headers.referer);
          if (!copy || copy === file) return clock;
          const played = await frameClock(copy);
          return played?.windowsNtsc && played.seconds === clock.seconds ? clock : { seconds: clock.seconds };
        }, answer, res);
        return true;
      }
      const file = fileInRoot(root, address);
      if (!file) answer(null);
      else {
        // The URL names the original even when Chromium is reading its transparent
        // WebM copy. Borrow only the packet grid of a matching full-length copy.
        const copy = process.platform === 'darwin' && swap && !query?.has('of-original') && !query?.has('of-grade')
          ? swap(file, new URLSearchParams(), file, req.headers.referer) : null;
        const cached = copy && (copy.startsWith(join(root, '.openfilm', 'cache', 'seek') + sep)
          || copy.startsWith(join(root, '.openfilm', 'cache', 'proxies') + sep));
        if (cached && /[\\/][0-9a-f]+\.webm$/.test(copy)) {
          void Promise.all([frameClock(file), frameClock(copy)]).then(([original, played]) => {
            const aligned = played?.packetTick && original?.seconds === played.seconds && !original?.firstPicture && !played.firstPicture;
            answer(aligned ? { ...original, packetTick: played.packetTick } : original);
          });
        } else void frameClock(file).then(answer);
      }
      return true;
    }
    if (path.endsWith('/__film/media-facts')) {
      /* what a video or sound is when the browser cannot read it (ProRes, a codec it has no decoder for): its length
         and picture size as ffprobe reads them (`?of=` the file, from the film's folder) */
      const address = `${path.slice(0, -'/__film/media-facts'.length)}/${query?.get('of') ?? ''}`;
      const answer = (facts) => res.writeHead(200, { ...extraHeaders, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(facts));
      if (parallelMedia && process.platform === 'win32') {
        void probeMedia(root, address, mediaFacts, answer, res);
        return true;
      }
      const file = fileInRoot(root, address);
      if (!file) answer(null);
      else void mediaFacts(file).then(answer);
      return true;
    }
    if (path.endsWith('/__film/speech')) {
      /* where someone speaks in a video or a sound (`?of=` the file, from the film's folder, `&stream=` which of its
         sounds, `&at=` the parts of it that are asked about, `from,to;from,to`): `{ speech }`, seconds of the file, or
         `{ making: true }` while it is being found, to be asked again */
      const file = fileInRoot(root, `${path.slice(0, -'/__film/speech'.length)}/${query?.get('of') ?? ''}`);
      const stream = Number(query?.get('stream') ?? 1);
      const ranges = (query?.get('at') ?? '').split(';').map((r) => r.split(',').map(Number)).filter((r) => r.length === 2 && r.every(Number.isFinite) && r[0] >= 0 && r[1] > r[0] && r[1] <= SPEECH_WITHIN_S);
      const answer = (/** @type {unknown} */ said) => { if (!res.writableEnded && !res.destroyed) res.writeHead(200, { ...extraHeaders, 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(said)); };
      if (!file || !ranges.length || !(Number.isInteger(stream) && stream >= 1)) { answer(null); return true; }
      let waited;
      void Promise.race([speechIn(root, file, { stream, ranges }).then((speech) => ({ speech }), () => null),
        new Promise((done) => { waited = setTimeout(() => done({ making: true }), SPEECH_ANSWER_MS); })]).then((said) => { clearTimeout(waited); answer(said); });
      return true;
    }
    if (path.endsWith('/__film/graded')) {
      /* a video clip graded by LUTs (SPEC.md --of-lut): where to play it from, its graded copy (`src`, from the film's
         folder, as `of` is, and `from`, the source second its picture starts at), or null (as it is), `making` while
         its copy is made (`progress`, how far along, once told); `?of=` the video, `&lut=` each LUT, in order, all from
         the film's folder, `&t=in,out` the part of it the clip plays, and what else is done to its picture (treatAsk) */
      const base = path.slice(0, -'/__film/graded'.length);
      const of = query?.get('of') ?? '';
      const file = fileInRoot(root, `${base}/${of}`);
      const luts = (query?.getAll('lut') ?? []).map((lut) => fileInRoot(root, `${base}/${lut}`));
      const time = (query?.get('t') ?? '').split(',').map(Number);
      const treat = treatAsked(query);
      const answer = (/** @type {{ key: string, from?: number } | { making: true, progress?: number } | null} */ said) => res.writeHead(200, { ...extraHeaders, 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify(said && 'key' in said ? { src: `${of}?of-grade=${said.key}`, from: said.from ?? 0 }
          : { src: null, making: Boolean(said?.making), ...(said && 'progress' in said && Number.isFinite(said.progress) ? { progress: said.progress } : {}) }));
      if (!grade || !file || (!luts.length && !treat) || luts.some((lut) => !lut)) answer(null);
      else void Promise.resolve(grade(file, /** @type {string[]} */ (luts), time.length === 2 && time.every(Number.isFinite) ? time : null, treat)).then(answer, () => answer(null));
      return true;
    }
    return files(req, res, path, query);
  };
}

// Metadata probes obey the same file boundary as byte-range requests. A cancelled
// request need not launch ffprobe once its network path has resolved.
async function probeMedia(root, address, probe, answer, res) {
  let value = null;
  try {
    const file = await fileInRoot(root, address, true);
    if (file && !res.destroyed) value = await probe(file);
  } catch { /* missing or no longer readable */ }
  if (!res.destroyed) answer(value);
}

/** The file an address names inside `root` (not through a link out of it, but for media the person linked), or null. */
function fileInRoot(root, address, parallel = false) {
  let rel;
  try { rel = decodeURIComponent(address); } catch { return null; }
  if (!rel.startsWith('/') || rel.includes('\\') || rel.includes('\0')) return null;
  const file = normalize(join(root, rel));
  if (!file.startsWith(root + sep)) return null;
  try {
    const linked = referenceSource(root, file);
    if (linked) return statSync(linked).isFile() ? linked : null;
    if (parallel && process.platform === 'win32') return readableMedia(root, file)
      .then(allowed => allowed && statSync(file).isFile() ? file : null, () => null);
    return readableFile(root, file) && statSync(file).isFile() ? file : null;
  } catch { return null; }
}

/** @typedef {{ seconds: number | null, firstPicture?: number, packetTick?: number, windowsNtsc?: boolean, lighter?: boolean }} FrameClock */
/** @type {Map<string, Promise<FrameClock | null>>} */
const frameClocks = new Map();

/** Average frame duration and the first available Mac picture, relative to container start; `lighter`: this browser
 * shows its middle tones lighter than its numbers say (seekable.mjs shownLighter).
 * @param {string} file @returns {Promise<FrameClock | null>} */
function frameClock(file) {
  let key;
  try {
    const s = statSync(file, { bigint: true });
    key = [file, s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join('\0');
  } catch { return Promise.resolve(null); }
  const cached = frameClocks.get(key);
  if (cached) return cached;
  /** @type {Promise<FrameClock | null>} */
  const clock = new Promise((done) => {
    // Camera transport and program streams can carry displayed B-frames earlier than their first key packet.
    const transport = process.platform === 'darwin' && /\.(?:mts|m2ts|m2t|mpg|mpeg|mod)$/i.test(file);
    const entries = 'stream=codec_name,avg_frame_rate,r_frame_rate,start_time,time_base,height,color_transfer,pix_fmt,view_ids_available:stream_tags=alpha_mode:format=start_time,format_name';
    execFile('ffprobe', ['-v', 'error', '-select_streams', 'v:0', ...(transport ? ['-read_intervals', '%+#64'] : []),
      '-show_entries', transport ? entries + ':frame=best_effort_timestamp_time' : entries, '-of', 'json', file],
      { timeout: 20_000, windowsHide: true }, (error, stdout) => {
        if (error) { frameClocks.delete(key); done(null); return; }
        try {
          const info = parseFfprobeJson(String(stdout)), stream = info.streams?.[0];
          const rate = [stream?.avg_frame_rate, stream?.r_frame_rate].map((r) => String(r ?? '').split('/').map(Number))
            .map(([n, d]) => (n > 0 && d > 0 ? n / d : 0)).find((r) => r > 0 && r <= 1000);
          const firstPicture = process.platform === 'darwin' ? pictureLead(info.frames?.[0]?.best_effort_timestamp_time ?? stream?.start_time, info.format?.start_time) : 0;
          // Matroska stores presentation times as integer ticks. At 24 fps, its second frame often starts at 42 ms.
          const [num, den] = String(stream?.time_base ?? '').split('/').map(Number);
          const packetTick = num / den;
          const grid = process.platform === 'darwin' && rate && stream?.avg_frame_rate === stream?.r_frame_rate
            && info.format?.format_name?.split(',').includes('matroska') && packetTick > 0 && packetTick < 1 / rate / 4;
          const windowsNtsc = process.platform === 'win32' && footageClock({ ...stream,
            container: info.format?.format_name, containerStart: info.format?.start_time });
          done({ seconds: rate ? 1 / rate : null, ...(firstPicture > 0 ? { firstPicture } : {}),
            ...(grid ? { packetTick } : {}), ...(windowsNtsc ? { windowsNtsc: true } : {}), ...(shownLighter(stream) ? { lighter: true } : {}) });
        } catch { done(null); }
      });
  });
  frameClocks.set(key, clock);
  return clock;
}

/** @param {string} file */
export async function frameDuration(file) {
  return (await frameClock(file))?.seconds ?? null;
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
          try { said = parseFfprobeJson(String(stdout)); } catch { /* nothing to read */ }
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

/**
 * Serve `root`. HTML gets the host flag injected before any page script;
 * ?film-host=0 serves the page untouched, as a visitor would see it.
 */
/** Network inputs cannot be identified by the local file signatures in a render checkpoint.
 * A render opens several pages at one private origin, including planning and nested pages. */
const externalUse = new Map();

// PNG's animation control chunk must precede the first IDAT. Inspect only the bytes the server is
// already sending. A header too long to fit the first buffer (a large colour profile) proves nothing.
const pngStart = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
function stillPng(bytes) {
  if (!Buffer.isBuffer(bytes) || !bytes.subarray(0, pngStart.length).equals(pngStart)) return false;
  for (let at = 33; at + 8 <= bytes.length; at += 12 + bytes.readUInt32BE(at)) {
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (type === 'IDAT') return true;
    if (type === 'acTL' || type === 'fcTL' || type === 'fdAT' || type === 'IEND') return false;
  }
  return false;
}

export async function serve(root, { port = 0, prepare, swap, onSource, missed, grade, timeline, clipView, renderRanges, skipMissingAudio, pictureOnly, film, everyPicture = true } = {}) {
  // The private render server also serves nested timelines and fresh composition / Metal workers.
  // Its pages are drawn a picture at a time. The benches of the live preview turn `everyPicture` off, as Studio does for
  // footage whose pictures the preview decodes itself (server/film-pages.mjs).
  const mode = pictureOnly ? 'pictureOnly' : skipMissingAudio ? 'skipMissingAudio' : null;
  const timelineInject = mode ? `<script>${HOST_FLAG}window.filmHost.${mode}=true;</script>` : undefined;
  const files = folderFiles(root, { prepare, swap, onSource, missed, grade, timeline, clipView, renderRanges, film, timelineInject, parallelMedia: process.platform === 'win32', everyPicture });
  const pngs = process.platform === 'win32' ? new Map() : null;
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (pngs && req.method === 'GET' && !req.headers.range && !url.search && /\.png$/i.test(url.pathname)) {
      // Keep an uncertain or animated reply conservative for this origin's lifetime, across all workers.
      res.once('pipe', (file) => file.once('data', (bytes) => {
        if (pngs.get(url.pathname) !== false) pngs.set(url.pathname, stillPng(bytes));
      }));
    }
    if (!files(req, res, url.pathname, url.searchParams)) res.writeHead(403).end();
  });
  const url = `http://127.0.0.1:${await listenLocal(server, port)}`;
  const network = { external: false, pngs, pages: frozenHost && timeline !== undefined && !clipView ? new WeakMap() : null };
  externalUse.set(url, network);
  server.once('close', () => externalUse.delete(url));
  return {
    server, url, usedExternal: () => network.external,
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
export function holdPages(html, preview = false) {
  const held = html.replace(/<iframe\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi, (tag) => tag.replace(
    /(\s)([^\s=>"'/]+)(\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?/g,
    (attr, space, name, value = '') => (name.toLowerCase() === 'src' ? `${space}data-film-src${value}` : attr),
  ));
  /* Even an empty iframe creates a window and a document. On a long preview keep only the ones in the
     playback window (timeline.mjs wakePage/restPage). Leave the original DOM when stylesheets could
     select a clip by its tag or its siblings, and always for an exact host. */
  if (!preview || /<(?:style|link|script)\b/i.test(html) || (html.match(/<iframe\b/gi)?.length ?? 0) < 64) return held;
  return held.replace(/<iframe\b((?:[^>"']|"[^"]*"|'[^']*')*)>\s*<\/iframe\s*>/gi, '<of-page$1></of-page>');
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
 * How long a film may take to be ready (its pages and media loaded) before that counts as failing. A film that says
 * how far it is (the built-in timeline counts its clips loaded, `__filmProgress`) may take as long as it needs, as
 * long as it gets further within this time.
 */
const READY_MS = 60_000;

/** How many times a page is loaded when the system has no network buffer for it (FilmPage.open). */
const OPEN_TRIES = 3;
/** What stops a page from loading for a moment, in Playwright's words: its address is on this computer, where nothing
 *  but the computer itself (short of buffers or sockets, asleep, its network changing) cuts it off (#899). */
const LOAD_CUT_OFF = /^page\.goto: net::ERR_(?:ABORTED|CONNECTION_(?:ABORTED|CLOSED|RESET|TIMED_OUT)|EMPTY_RESPONSE|INSUFFICIENT_RESOURCES|NETWORK_CHANGED|NETWORK_IO_SUSPENDED|TIMED_OUT)\b/;

/** Whether a page did not load in time, or was cut off as it did, in Playwright's words: the computer was too busy, for its
 *  files are on it (#899). One that waited for an address elsewhere says so in the host's own words (FilmPage.open), and another
 *  try would wait the same. @param {unknown} e */
export const loadFailed = (e) => e instanceof Error && ((e.name === 'TimeoutError' && /^page\.goto:/.test(e.message)) || LOAD_CUT_OFF.test(e.message));

/**
 * A drawing that asked for something it did not wait for is drawn again once, after it has loaded: how long the host
 * waits for what it asked for, and how often it looks (FilmPage.seek).
 */
const SETTLE_MS = 5_000;
const SETTLE_POLL_MS = 50;

/** How long a frame's picture may take once it is drawn. */
const CAPTURE_MS = 30_000;

/** How many times a frame's picture is asked for when Chromium has none to give (FilmPage.capture). */
const CAPTURE_TRIES = 4;

/** A frame that threw inside the page: the film's fault, reported as such rather than as a crash of the tool. */
// Runs in the authored frame's default JavaScript context. Chromium restricts
// its event-listener view to registrations made in the current execution world.
function inspectOwnPageReveals() {
  if (typeof getEventListeners !== 'function') return 0;
  let host;
  try { host = window.top.filmHost; } catch { return 0; }
  if (!host?.pendingPageReveals?.size) return 0;
  const kinds = ['seeking', 'seeked', 'timeupdate'];
  let count = 0;
  for (const video of host.pendingPageReveals) {
    if (video.ownerDocument !== document) continue;
    const observed = (target, ancestor) => {
      const all = getEventListeners(target);
      return kinds.some(k => all[k]?.some(x => !ancestor || x.useCapture));
    };
    if (observed(video, false) || observed(window, true)) continue;
    let parent = video.parentNode;
    while (parent && !observed(parent, true)) parent = parent.parentNode;
    if (parent) continue;
    host.unobservedPageReveals.add(video);
    count++;
  }
  return count;
}

const registrationReason = (reason) => ['script', 'missingScript', 'timeout'].includes(reason) ? reason : undefined;
function requestLabel(message, origin, registration) {
  const name = message.replace(`${origin}/`, '');
  return registration ? name.split(/[?#]/, 1)[0] : name;
}

export class FrameError extends Error {
  /** @type {string[]} Project-relative files the local server returned 404 for. */
  missingFiles = [];
  /** @type {string | undefined} The timeline clip that rejected film.ready while loading its own source. */
  pageReadyClip;
  /** @type {'missingScript' | 'script' | 'timeout' | undefined} */
  pageReadyReason;
  /** @type {string | undefined} The clip whose trim exceeds its measured source duration. */
  trimPastEndClip;
}
/** A frame's JavaScript rejected while the browser was still answering. */
export class PageFrameError extends FrameError {
  localVideoTimedOut = false;
  /** @type {{ clip: string, source: string, time: number } | undefined} */
  pageFrameFailure;
}
/** A film whose video frames this browser never showed, drawn again in browsers that show video another way. */
export class VideoNotShown extends FrameError {}
/**
 * A page that never said which chip draws it (FilmPage.gpu): its browser's graphics stopped answering, the GPU process
 * or its driver (#705: an export with face retouching sat at 20% of its preparation for ever). Its browser is no use:
 * the film is drawn again in new ones, another way where there is one (`another`: browser.mjs graphicsStuck).
 */
export class GraphicsStuck extends FrameError {
  code = 'EXPORT_GRAPHICS_STUCK';
  /** whether the browsers opened from now on draw another way */
  another = false;
}
/** How long a page has to say which chip draws it: as long as `firstWay` gives a new browser (browser.mjs). */
const GPU_ANSWER_MS = 30_000;
/** How many exact frames of video may go unseen, none seen yet, before the browser counts as showing no video. */
const UNSEEN_VIDEO = 3;
/** And with no other way to show video: how many before the film fails, rather than be drawn black. */
const NEVER_SHOWN = 12;

/**
 * `work`, or a FrameError (a `Kind` of one) saying `why` once `ms` pass. The limit is kept here, not in the page: a
 * page whose code never yields (a loop that never ends) never runs its own timers either.
 * @template T @param {Promise<T>} work @param {number} ms @param {string} why @param {typeof FrameError} [Kind]
 * @returns {Promise<T>}
 */
function inTime(work, ms, why, Kind = FrameError) {
  let timer;
  const late = new Promise((_, fail) => { timer = setTimeout(() => fail(new Kind(why)), ms); });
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
 * @param {{ progress?: () => number | string | null, stopped?: string }} [said]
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

/** The authored page stopped while the compositor was reading its timeline. */
export class PagePlanningTimeout extends FrameError {}

/** Read a batch of authored frames with the same inactivity limit as a single seek. A long, healthy batch
 * advances either to a new frame or through filmHost.progress() on its current frame.
 * @template T @param {import('playwright-core').Page} page @param {Promise<T>} work @param {number} [ms] */
export async function watchPagePlanning(page, work, ms = 60_000) {
  const why = 'page frame planning stopped';
  try {
    return await whileMoving(page, work, ms, why, {
      progress: () => {
        const w = /** @type {any} */ (window);
        return typeof w.__filmPlanningTime === 'number' ? w.__filmPlanningTime + '/' + (w.filmHost?.progressed?.() ?? 0) : null;
      },
      stopped: why,
    });
  } catch (error) {
    if (!(error instanceof FrameError) || error.message !== why) throw error;
    const t = await inTime(page.evaluate(() => /** @type {any} */ (window).__filmPlanningTime), 1000, '').catch(() => null);
    const at = typeof t === 'number' ? ' at ' + Number(t.toFixed(3)) + ' s' : '';
    throw new PagePlanningTimeout('The page stopped while preparing its frames' + at + ' (no progress for ' + ms / 1000 + ' s).');
  }
}

/** Why a page that ran out of time did: said when it no longer answers at all (its code still running). */
const stuck = async (/** @type {import('playwright-core').Page} */ page) =>
  (await inTime(page.evaluate(() => 0), 1000, '').then(() => false, () => true)) ? ' (the page is still running code: a loop that never ends?)' : '';

/** Keep only facts a first, exact load actually read. A worker still checks each file, and opens
 * the real page with its own clock and ready promise before it can draw. Never share across renders. */
export async function measuredPages(film) {
  const network = externalUse.get(film?.origin);
  if (!network?.pages || network.external || network.pages.get(film.page) !== film || film.problems.length || film.page.isClosed()) return null;
  const clips = await watchPagePlanning(film.page, film.page.evaluate(() => {
    const w = /** @type {any} */ (window);
    if (typeof w.filmHost?.frozenTimeline !== 'string' || !w.__filmEditor?.stage) return [];
    return w.__filmEditor.stage.clips().flatMap(c => c.pageMeasurement ? [c.pageMeasurement] : []);
  }));
  return clips.length && !network.external ? { network, entry: film.entry, scale: film.scale, clips } : null;
}

/**
 * Installed before any authored code in a Mac render tab. A synchronous 2D canvas can commit at the next
 * layout tick when the capture asks Chromium for a fresh surface. Observe the context the author actually
 * requested. Asking an uninitialized canvas for a 2D context would prevent it taking a WebGL one later.
 */
export function observeCanvas() {
  if (window !== window.top) {
    if (window.parent !== window.top || location.protocol === 'about:') return;
    const contexts = new WeakMap();
    const proto = HTMLCanvasElement.prototype;
    const get = proto.getContext;
    proto.getContext = function getContext(type) {
      const ctx = get.apply(this, arguments);
      if (ctx instanceof CanvasRenderingContext2D) contexts.set(this, ctx);
      return ctx;
    };
    let requested = false;
    const raf = window.requestAnimationFrame;
    window.requestAnimationFrame = function requestAnimationFrame(cb) {
      requested = true;
      return raf.call(this, cb);
    };
    window.__filmSynchronousCanvas = canvas => {
      const ctx = contexts.get(canvas);
      return !requested && ctx?.isContextLost?.() === false && ctx.getContextAttributes?.().desynchronized === false;
    };
    return;
  }
  let previous;
  window.__filmPresentedCanvas = () => {
    const before = previous;
    previous = undefined;
    const stage = window.__filmEditor?.stage;
    if (!stage || document.getAnimations().length || document.fonts.status !== 'loaded') return false;
    let page;
    for (const c of stage.clips()) {
      if (!c.seen) continue;
      if (page || c.kind !== 'page' || c.moves || c.fade || c.overrides?.length || !c.win?.filmHost) return false;
      page = c;
    }
    if (!page) return false;
    const win = page.win, doc = win.document;
    const canvas = doc.body?.firstElementChild;
    if (!win.__filmSynchronousCanvas?.(canvas) || doc.readyState !== 'complete' || doc.fonts.status !== 'loaded'
      || doc.getAnimations().length || canvas.childElementCount || canvas.width !== win.innerWidth || canvas.height !== win.innerHeight
      || doc.body.querySelector(':not(canvas, script), canvas ~ canvas')) return false;
    for (const el of [page.el, doc.documentElement, doc.body, canvas]) {
      const css = el.ownerDocument.defaultView.getComputedStyle(el);
      if (el.shadowRoot || css.filter !== 'none' || css.backdropFilter !== 'none' || css.perspective !== 'none'
        || css.transform.startsWith('matrix3d') || css.transformStyle !== 'flat') return false;
    }
    // Keep both waits when a page or caption has just appeared, or the canvas has been replaced.
    const cues = stage.captions().map(c => c.el);
    previous = { canvas, cues };
    return before?.canvas === canvas && before.cues.length === cues.length && cues.every((el, i) => el === before.cues[i]);
  };
}

/**
 * Installed before authored scripts in every frame of an exact host: marks `__filmExact` and `__filmMaxGL`, records
 * real WebGL contexts weakly in each same-origin realm (without altering served HTML script tags or live-preview
 * heuristics), and locates visible on-screen canvases whose WebGL context was lost. Dedicated Worker and cross-origin
 * contexts are outside main-thread DOM observation.
 * @param {{ pictureOnly: boolean, maxGL: number }} init
 */
function observeExactGL({ pictureOnly, maxGL }) {
  Object.defineProperty(window, '__filmExact', { value: true });
  Object.defineProperty(window, '__filmMaxGL', { value: maxGL });
  // A page's first script can throw before the timeline can observe its document.
  // Remember only that document's failure, never a stack or a signed request URL.
  if (window !== window.top) {
    const failed = () => { window.__filmInitScriptError = true; };
    window.addEventListener('error', failed, { once: true });
    window.addEventListener('unhandledrejection', failed, { once: true });
  }
  // Apply to nested timelines as well as the film being previewed.
  if (pictureOnly) Object.defineProperty(window, '__filmPictureOnly', { value: true });

  const sameTop = () => {
    try { void window.top.document; return window.top; } catch { return window; }
  };
  const topWin = sameTop();
  if (!topWin.__filmGLRealms) Object.defineProperty(topWin, '__filmGLRealms', { value: new Set() });
  if (!topWin.__filmGLSeq) Object.defineProperty(topWin, '__filmGLSeq', { value: { loss: 0, evicted: 0 } });
  const seq = topWin.__filmGLSeq;
  const realmRef = new WeakRef(window);
  topWin.__filmGLRealms.add(realmRef);
  window.addEventListener('pagehide', () => { topWin.__filmGLRealms?.delete(realmRef); }, { once: true });

  const entries = [];
  const seen = new WeakSet();
  const placeholders = new WeakMap();

  const noteEntryLoss = (e) => {
    e.unpaintedLoss = true;
    if (!e.countedLoss) {
      e.countedLoss = true;
      if (e.canvasRef?.deref()?.isConnected) e.lostSeq = ++seq.loss;
    }
  };

  const belongsTo = (win, root) => {
    for (let cur = win; cur; ) {
      if (cur === root) return true;
      let parent = null;
      try { parent = cur.frameElement?.ownerDocument?.defaultView ?? (cur.parent !== cur ? cur.parent : null); } catch { return false; }
      if (!parent || parent === cur) return false;
      cur = parent;
    }
    return false;
  };

  const forEachRealm = (root, fn) => {
    const realms = topWin.__filmGLRealms;
    if (!realms) return;
    for (const ref of [...realms]) {
      const win = ref.deref();
      if (!win || win.closed) { realms.delete(ref); continue; }
      if (root !== topWin && !belongsTo(win, root)) continue;
      fn(win);
    }
  };

  const resolveStageWindow = (top) => {
    if (top.__filmEditor) return top;
    try {
      const sub = top.document?.getElementById?.('film')?.contentWindow;
      if (sub?.__filmEditor) return sub;
    } catch { /* inaccessible frame */ }
    return top;
  };

  const clipAnchorOf = (win, stageWin) => {
    for (let cur = win, depth = 0; cur && depth < 64; depth++) {
      if (cur === stageWin) return stageWin;
      let frame;
      try { frame = cur.frameElement; } catch { return win; }
      if (!frame) return cur;
      const parent = frame.ownerDocument?.defaultView;
      if (parent === stageWin || parent?.__filmEditor) return frame;
      cur = parent;
    }
    return win;
  };

  const isWebGL = (ctx) => Boolean(ctx) && (
    (typeof WebGLRenderingContext !== 'undefined' && ctx instanceof WebGLRenderingContext)
    || (typeof WebGL2RenderingContext !== 'undefined' && ctx instanceof WebGL2RenderingContext)
  );

  if (typeof HTMLCanvasElement !== 'undefined' && typeof HTMLCanvasElement.prototype.transferControlToOffscreen === 'function') {
    const transfer = HTMLCanvasElement.prototype.transferControlToOffscreen;
    HTMLCanvasElement.prototype.transferControlToOffscreen = function transferControlToOffscreen() {
      const offscreen = transfer.apply(this, arguments);
      if (offscreen) placeholders.set(offscreen, new WeakRef(this));
      return offscreen;
    };
  }

  for (const Ctor of [window.HTMLCanvasElement, window.OffscreenCanvas]) {
    const proto = Ctor?.prototype;
    if (!proto || typeof proto.getContext !== 'function') continue;
    const get = proto.getContext;
    proto.getContext = function getContext(kind) {
      if (typeof kind === 'string' && kind !== 'webgl' && kind !== 'webgl2' && kind !== 'experimental-webgl') {
        return get.apply(this, arguments);
      }
      const stageWin = resolveStageWindow(topWin);
      const myAnchor = clipAnchorOf(window, stageWin);
      const livePeers = [];
      forEachRealm(topWin, (w) => {
        if (w === window || clipAnchorOf(w, stageWin) === myAnchor) return;
        for (const item of w.__filmGL?.entries ?? []) {
          const g = item.glRef.deref();
          if (g && !g.isContextLost?.()) livePeers.push(item);
        }
      });
      const ctx = get.apply(this, arguments);
      if (isWebGL(ctx)) {
        for (const peer of livePeers) {
          const g = peer.glRef.deref();
          if (g && g.isContextLost?.()) {
            peer.evictedSeq = ++seq.evicted;
            noteEntryLoss(peer);
          }
        }
        if (!seen.has(ctx)) {
          seen.add(ctx);
          const canvas = Ctor === window.HTMLCanvasElement ? this : (placeholders.get(this)?.deref() ?? null);
          const initialLost = Boolean(ctx.isContextLost?.());
          const entry = {
            canvasRef: canvas ? new WeakRef(canvas) : null,
            glRef: new WeakRef(ctx),
            unpaintedLoss: initialLost,
            countedLoss: initialLost,
            lostSeq: initialLost && canvas ? ++seq.loss : 0,
            evictedSeq: 0,
          };
          entries.push(entry);
          const onLost = () => { noteEntryLoss(entry); };
          const onRestored = () => {
            entry.countedLoss = false;
            entry.unpaintedLoss = true;
          };
          this.addEventListener?.('webglcontextlost', onLost, true);
          this.addEventListener?.('webglcontextrestored', onRestored, true);
          if (canvas && canvas !== this) {
            canvas.addEventListener?.('webglcontextlost', onLost, true);
            canvas.addEventListener?.('webglcontextrestored', onRestored, true);
          }
        }
      }
      return ctx;
    };
  }

  const elementShown = (el, win) => {
    if (!el?.isConnected || el.ownerDocument !== win.document) return false;
    if (typeof el.checkVisibility === 'function'
      && !el.checkVisibility({ visibilityProperty: true, opacityProperty: true, contentVisibilityAuto: true })) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };

  const chainToTop = (canvas, top, stageWin = top) => {
    let curWin = canvas.ownerDocument?.defaultView;
    if (!curWin || !elementShown(canvas, curWin)) return null;
    let topFrame = null;
    for (let depth = 0; curWin !== top && depth < 64; depth++) {
      let frame;
      try { frame = curWin.frameElement; } catch { return null; }
      if (!frame) return null;
      const parentWin = frame.ownerDocument?.defaultView;
      if (!parentWin || !elementShown(frame, parentWin)) return null;
      if (parentWin === stageWin) topFrame = frame;
      curWin = parentWin;
    }
    return curWin === top ? { topFrame } : null;
  };

  const pruneAndRead = () => {
    let live = 0, lostDisplay = 0, damagedDisplay = 0, maxLostSeq = 0, maxEvictedSeq = 0, total = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i];
      const gl = e.glRef.deref();
      if (!gl) { entries.splice(i, 1); continue; }
      total += 1;
      const lost = Boolean(gl.isContextLost?.());
      if (!lost) live += 1;
      else noteEntryLoss(e);
      if (e.evictedSeq > maxEvictedSeq) maxEvictedSeq = e.evictedSeq;
      const canvas = e.canvasRef?.deref() ?? null;
      const cWin = canvas?.ownerDocument?.defaultView;
      if (canvas && cWin && elementShown(canvas, cWin)) {
        if (e.lostSeq > maxLostSeq) maxLostSeq = e.lostSeq;
        if (lost || e.unpaintedLoss) {
          damagedDisplay += 1;
          if (lost) lostDisplay += 1;
        }
      }
    }
    return { live, lostDisplay, damagedDisplay, maxLostSeq, maxEvictedSeq, total };
  };

  const clearUnpainted = (root = window) => {
    forEachRealm(root, (win) => {
      const list = win.__filmGL?.entries ?? [];
      for (let i = list.length - 1; i >= 0; i--) {
        const gl = list[i].glRef.deref();
        if (!gl) { list.splice(i, 1); continue; }
        if (!gl.isContextLost?.()) list[i].unpaintedLoss = false;
      }
    });
  };

  const tree = (root = window) => {
    let live = 0, lostDisplay = 0, damagedDisplay = 0, maxLostSeq = 0, maxEvictedSeq = 0, total = 0;
    forEachRealm(root, (win) => {
      const info = win.__filmGL?.own?.();
      if (info) {
        live += info.live;
        lostDisplay += info.lostDisplay;
        damagedDisplay += info.damagedDisplay;
        if (info.maxLostSeq > maxLostSeq) maxLostSeq = info.maxLostSeq;
        if (info.maxEvictedSeq > maxEvictedSeq) maxEvictedSeq = info.maxEvictedSeq;
        total += info.total;
      }
    });
    return { live, lostDisplay, damagedDisplay, maxLostSeq, maxEvictedSeq, total };
  };

  const intersectsTopViewport = (canvas) => new Promise((resolve) => {
    const win = canvas.ownerDocument?.defaultView;
    if (!win?.IntersectionObserver) { resolve(true); return; }
    let settled = false;
    let obs;
    const finish = (visible) => {
      if (settled) return;
      settled = true;
      obs?.disconnect();
      resolve(visible);
    };
    // An inconclusive observer timeout is treated conservatively as visible rather than
    // silently letting a damaged frame pass into capture or hardware surface encoding.
    const timer = setTimeout(() => finish(true), 250);
    obs = new win.IntersectionObserver((records) => {
      clearTimeout(timer);
      const rec = records[records.length - 1];
      finish(Boolean(rec?.isIntersecting && rec.intersectionRect.width > 0 && rec.intersectionRect.height > 0));
    }, { threshold: 0 });
    obs.observe(canvas);
  });

  const collectCandidates = (top, includeUnpainted, root, stageWin) => {
    const candidates = [];
    const checked = new WeakSet();
    forEachRealm(root, (win) => {
      const list = win.__filmGL?.entries ?? [];
      for (let i = list.length - 1; i >= 0; i--) {
        const e = list[i];
        const gl = e.glRef.deref();
        if (!gl) { list.splice(i, 1); continue; }
        const isLost = Boolean(gl.isContextLost?.());
        if (isLost) noteEntryLoss(e);
        const bad = isLost || (includeUnpainted && e.unpaintedLoss);
        if (!bad) continue;
        const canvas = e.canvasRef?.deref() ?? null;
        if (!canvas || checked.has(canvas)) continue;
        checked.add(canvas);
        const chain = chainToTop(canvas, top, stageWin);
        if (chain) candidates.push({ entry: e, canvas, topFrame: chain.topFrame });
      }
    });
    return candidates;
  };

  const visibleLost = async (top = window, includeUnpainted = true, root = top) => {
    const stageWin = resolveStageWindow(top);
    let candidates = collectCandidates(top, includeUnpainted, root, stageWin);
    if (!candidates.length) return [];
    const observed = new WeakMap();
    for (let pass = 0; pass < 3; pass++) {
      const pending = candidates.filter((item) => !observed.has(item.canvas));
      if (!pending.length) break;
      await Promise.all(pending.map(async (item) => {
        observed.set(item.canvas, await intersectsTopViewport(item.canvas));
      }));
      // Re-scan all realms synchronously after awaiting IO so a context lost during
      // the observer callback window cannot slip past validation into encode/readback.
      candidates = collectCandidates(top, includeUnpainted, root, stageWin);
      if (candidates.every((item) => observed.has(item.canvas))) break;
    }
    const clipByFrame = new Map((stageWin.__filmEditor?.stage?.clips?.() ?? [])
      .filter((c) => c.kind === 'page' && c.el).map((c) => [c.el, c]));
    const byKey = new Map();
    for (const item of candidates) {
      const visible = observed.has(item.canvas) ? observed.get(item.canvas) : true;
      if (!visible) continue;
      const gl = item.entry.glRef.deref();
      if (!gl || !chainToTop(item.canvas, top, stageWin)) continue;
      const isLost = Boolean(gl.isContextLost?.());
      const stillBad = isLost || (includeUnpainted && item.entry.unpaintedLoss);
      if (!stillBad) continue;
      const clip = item.topFrame ? (clipByFrame.get(item.topFrame) ?? null) : null;
      const key = clip ? clip.id : '';
      const found = byKey.get(key) ?? {
        clip: clip ? clip.id : null,
        source: clip ? clip.src : null,
        local: clip && typeof clip.local === 'number' ? clip.local : null,
        count: 0,
        stillLost: 0,
      };
      found.count += 1;
      if (isLost) found.stillLost += 1;
      byKey.set(key, found);
    }
    return [...byKey.values()];
  };

  Object.defineProperty(window, '__filmGL', {
    value: { entries, seq, own: pruneAndRead, clearUnpainted, tree, visibleLost },
  });
}

/** What a page's `load` waits for: not the requests its scripts make. */
const HOLDS_LOAD = new Set(['document', 'stylesheet', 'script', 'image', 'font', 'media']);

/** One web page in one browser tab. */
export class FilmPage {
  // A metadata tab is eligible for calibration only until its first draw,
  // including an unsuccessful seek during an earlier picture check.
  drawnOnce = false;
  /** @type {{ t: number, options: any, retriedCapture: boolean } | null} */
  _lastSeek = null;

  static async open(browser, origin, entry, { scale = 1, size = null, transparent = false, black = false, pictureOnly = false, offline = false, network = {}, loadMs = 60_000, waitMs = 10_000, readyMs = READY_MS, onVideoNotShown = videoNotShown, overlayFrom = null, pageFacts = undefined, pageObserver = undefined } = {}) {
    const film = new FilmPage();
    film.problems = [];
    film.onVideoNotShown = onVideoNotShown;
    film.browser = browser;
    film.origin = origin;
    film.entry = entry;
    film.scale = scale;
    film.maxGL = webglContextsOf(browser);
    film.lostGL = [];
    /* `size`: a page clip's (SPEC §1), what a page without a size of its own is laid out at, from its first layout */
    const laid = size?.w > 0 && size?.h > 0 ? { width: Math.round(size.w), height: Math.round(size.h) } : { width: 1920, height: 1080 };
    const networkUse = externalUse.get(origin);
    if (pageFacts === undefined && transparent && overlayFrom && networkUse?.pages) {
      const source = networkUse.pages.get(overlayFrom);
      if (source?.scale === scale && source.entry === entry) pageFacts = await measuredPages(source);
    }
    // Only the transparent, page-only pass of the same frozen film can reuse these
    // dimensions. It never plays the underlying videos. Nested pages load normally.
    const facts = transparent && overlayFrom && process.platform === 'win32'
      ? await watchPagePlanning(overlayFrom, overlayFrom.evaluate(() => {
        const clips = /** @type {any[]} */ (/** @type {any} */ (window).__filmEditor.stage.clips());
        return [...new Map(clips.filter(c => c.kind === 'video' && !c.missing && c.row?.src)
          .map(c => [c.row.src, { src: c.row.src, w: c.nw, h: c.nh, duration: c.native }])).values()];
      })) : null;
    // The app's own browser hands its pictures over another way (openfilm/kernel/macos-pages), as each has been drawn.
    const { unseen } = browser;
    if (unseen && pageObserver === observeCanvas) pageObserver = undefined;
    film.context = await browser.newContext({ viewport: laid, deviceScaleFactor: scale, ...(unseen ? { transparent } : {}) });
    // Persistent media caching can hash local requests; changing external resources have no such identity.
    film.externalRequests = new Set();
    const networkActivity = () => { if (networkUse) networkUse.external = true; };
    film.context.on('serviceworker', networkActivity);
    film.context.on('page', (page) => { page.on('websocket', networkActivity); });
    film.context.on('request', (r) => {
      const url = r.url();
      if (!url.startsWith(origin + '/') && !/^(data|blob):/.test(url)) {
        film.externalRequests.add(url);
        networkActivity();
      }
    });
    /* a host that draws exact frames, at its own size (timeline.mjs EXACT_HOST): the film keeps open as few pages as
       that size allows, where an editor's preview keeps them as it always did */
    await film.context.addInitScript(observeExactGL, { pictureOnly, maxGL: film.maxGL });
    film.captureCanvas = pageObserver === observeCanvas;
    if (pageObserver) await film.context.addInitScript(pageObserver);
    film.page = await film.context.newPage();
    await observeDecoders(film.context, film.page);
    if (networkUse?.pages && !networkUse.external && pageFacts?.network === networkUse &&
        pageFacts.entry === entry && pageFacts.scale === scale && !size) {
      await film.page.addInitScript(({ href, clips }) => {
        if (window === window.top && location.href === href) /** @type {any} */ (window).__filmPageFacts = clips;
      }, { href: new URL(entry, origin + '/').href, clips: pageFacts.clips });
    }
    if (facts?.length) {
      await film.page.addInitScript(({ origin, facts }) => {
        if (window === window.top && location.origin === origin) /** @type {any} */ (window).__filmOverlayVideoFacts = facts;
      }, { origin: new URL(origin).origin, facts });
    }
    const problems = film.problems;
    const pngs = new Set();
    film.stillPictures = () => [...pngs].filter((src) => networkUse.pngs.get(src.slice(origin.length)));
    // Remote assets can carry signed query parameters. Keep the file name
    // in the export error without copying credentials into the job history.
    const resourceName = (/** @type {string} */ raw) => {
      try {
        const url = new URL(raw);
        if (url.origin === origin) return raw;
        if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin + url.pathname;
      } catch { /* a browser message can contain a truncated URL */ }
      return '';
    };
    film.page.on('pageerror', (e) => problems.push({ kind: 'error', message: e.message }));
    film.page.on('console', (m) => {
      const message = m.text();
      // A corrupt font can arrive with HTTP 200. FontFace.load() then rejects with only "A network error occurred".
      const font = /^Failed to decode downloaded font: (\S+)/.exec(message);
      if (font) {
        const name = resourceName(font[1]);
        const path = name.startsWith(origin + '/') ? new URL(name).pathname.slice(1) : name;
        if (path) problems.push({ kind: 'request', message: `font-decode ${path}` });
      } else if (m.type() === 'error' && !/status of 404/.test(message)) {
        problems.push({ kind: 'console', message });
      }
    });
    film.page.on('requestfailed', (r) => {
      const why = r.failure()?.errorText ?? 'failed';
      if (why === 'net::ERR_ABORTED' && r.resourceType() === 'media') return; // media elements cancel range requests routinely
      if (why === 'net::ERR_ABORTED' && r.method() === 'HEAD') return; // a file's presence asked (timeline.mjs): its status is the answer
      if (why === 'net::ERR_ABORTED' && new URL(r.url()).pathname.endsWith('/__film/frame-duration')) return; // given up on after 10 s (timeline.mjs frameOf): the frame is drawn from the guess
      if (why === 'net::ERR_BLOCKED_BY_CLIENT') return; // reported by the offline route with its reason
      problems.push({ kind: 'request', message: `${why} ${resourceName(r.url())}` });
    });
    film.page.on('response', (r) => {
      if (networkUse?.pngs && r.status() === 200 && r.request().resourceType() === 'image'
          && r.url().startsWith(origin + '/') && /\.png$/i.test(r.url()) && pngs.size < 128) pngs.add(r.url());
      if (r.status() < 400 || r.url().endsWith('/favicon.ico')) return;
      // Optional repairs have an original sound to fall back to. A missing original is still fatal.
      if (r.request().method() === 'HEAD' && r.request().headers()['x-openfilm-repair'] === 'optional') return;
      let missingPath;
      if (r.status() === 404 && r.url().startsWith(origin + '/')) {
        try { missingPath = decodeURIComponent(new URL(r.url()).pathname.slice(1)); } catch { /* malformed URL escape */ }
      }
      problems.push({ kind: 'request', message: `${r.status()} ${resourceName(r.url())}`, missingPath });
    });
    /* what the page asks for while it is being drawn: a canvas text asks for its font when it is drawn, an image or a
       request it makes may be on its way, and a frame drawn with what is not there yet is not the picture of that t.
       The host's own plumbing (`__film/…`, bar the fonts it serves for captions) and media elements are not the
       page's: they are asked for by the host, or waited for by `seek` itself. */
    film.loading = new Map();
    film.asked = 0;
    /* what a drawing asked for and did not wait for, each time t was drawn again for it (`look` says so) */
    film.redrawn = [];
    film.page.on('request', (r) => {
      const url = r.url();
      if (r.resourceType() === 'media' || /^(data|blob):/.test(url) || (url.includes('/__film/') && !url.includes('/__film/fonts/'))) return;
      film.loading.set(r, ++film.asked);
    });
    const loaded = (r) => { film.loading.delete(r); };
    film.page.on('requestfinished', loaded);
    film.page.on('requestfailed', loaded);
    /* sound and video asked for elsewhere, until they answer: a page loads no further without them either */
    const unanswered = new Set();
    film.page.on('request', (r) => { if (r.resourceType() === 'media' && /^https?:/.test(r.url()) && !r.url().startsWith(origin + '/')) unanswered.add(r); });
    for (const event of ['response', 'requestfailed']) film.page.on(event, (r) => { unanswered.delete(event === 'response' ? r.request() : r); });
    /* the addresses outside the project a page is still loading from, once nothing of its own is left to load */
    const waitsFor = () => {
      const left = [...film.loading.keys(), ...unanswered].filter((r) => HOLDS_LOAD.has(r.resourceType())).map((r) => r.url());
      return left.some((url) => url.startsWith(origin + '/')) ? [] : [...new Set(left.map(resourceName).filter(Boolean))];
    };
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
    const failed = (said = '', registration = false) => {
      const req = [...new Set(problems.filter((p) => p.kind === 'request').map((p) => requestLabel(p.message, origin, registration)))]
        .filter((m) => !said.includes(m.slice(m.indexOf(' ') + 1)));
      /* by its first line: what is said is cut there */
      const err = registration ? [] : problems.filter((p) => p.kind === 'error').map((p) => p.message.replace(/^Error: /, '')).filter((m) => !said.includes(m.split('\n')[0]));
      return `${err.length ? `; the page threw: ${err.join(' | ')}` : ''}${req.length ? `; failed to load: ${req.join(', ')}` : ''}`;
    };
    /* Windows can briefly run out of network buffers while loading either the page or a module it needs to
       initialize window.film. goto() still succeeds when only the module failed, so both steps belong to the retry.
       A load cut off (LOAD_CUT_OFF) is tried again the same way.
       Keep only the last attempt's problems; permanent errors are never retried. */
    for (let tries = 1; ; tries++) {
      problems.length = 0;
      try {
        await film.page.goto(new URL(entry, origin + '/').href, { waitUntil: 'load', timeout: loadMs }).catch((e) => {
          /* its own files are on this computer, and come when it is less busy (render-retry.mjs tries again); an address
             elsewhere that does not answer is named, and not waited for all over again */
          const elsewhere = e instanceof Error && e.name === 'TimeoutError' ? waitsFor() : [];
          if (!elsewhere.length) throw e;
          throw new FrameError(`${entry.startsWith('__film/') ? 'the film' : entry} did not load within ${loadMs / 1000} s: no answer from ${elsewhere.join(', ')}. Keep a copy of it in the project, or take it out of the page`);
        });
        try {
          await film.page.waitForFunction(() => window.film && typeof window.film.frame === 'function', null, { timeout: waitMs, polling: 50 });
        } catch (e) {
          /* only a wait that ran out is the page's: a browser that crashed or was ended meanwhile says so as it is, and
             is drawn again in new browsers (browser-pool.mjs browserFailed) */
          if (!(e instanceof Error && e.name === 'TimeoutError')) throw e;
          throw new FrameError(`window.film with a frame() function did not appear within ${waitMs / 1000} s${failed()}`);
        }
        break;
      } catch (e) {
        if (tries === OPEN_TRIES || !(/net::ERR_NO_BUFFER_SPACE/.test(String(e?.message)) || LOAD_CUT_OFF.test(String(e?.message)))) {
          /* a browser gone already has nothing to close */
          await film.context.close().catch(() => {});
          throw e;
        }
        await new Promise((r) => setTimeout(r, 500 * tries));
      }
    }
    /* a ready that never comes (a file that never loads, a loop that never ends) is said, rather than waited on for ever */
    film.meta = await whileMoving(film.page, film.page.evaluate(async (laid) => {
      const a = window.film;
      try {
        await (typeof a.ready === 'function' ? a.ready() : a.ready);
      } catch (error) {
        if (typeof error?.filmTrimPastEndClip === 'string') return { trimPastEndClip: error.filmTrimPastEndClip, reason: error.message };
        if (typeof error?.filmPageReadyClip !== 'string') throw error;
        return { pageReadyClip: error.filmPageReadyClip, pageReadyReason: error.filmPageReadyReason, reason: error.message };
      }
      await document.fonts?.ready;
      /* a page without a size of its own, opened on its own, is 1920 × 1080, or its clip's `size` (inside a film it
         is the stage's); one without a duration has no end (null) */
      const sized = a.width != null || a.height != null;
      return { duration: a.duration ?? null, width: sized ? a.width : laid.width, height: sized ? a.height : laid.height, sized,
        /* an edit's sound, from the built-in timeline (a single page has none) */
        sounds: window.__filmSounds?.() ?? [] };
    }, laid), readyMs, `film.ready did not finish within ${readyMs / 1000} s`).then((result) => {
      if (!('pageReadyClip' in result || 'trimPastEndClip' in result)) return result;
      const error = new Error(result.reason);
      if ('trimPastEndClip' in result) error.trimPastEndClip = result.trimPastEndClip;
      else {
        error.pageReadyClip = result.pageReadyClip;
        error.pageReadyReason = result.pageReadyReason;
      }
      throw error;
    }).catch(async (e) => {
      const late = e instanceof FrameError ? await stuck(film.page) : '';
      await film.context.close();
      let message;
      if (e instanceof FrameError) {
        message = `${entry.startsWith('__film/') ? '' : `${entry}: `}${e.message}${late}${failed(e.message)}`;
      } else {
        const why = String(e.message).replace(/^page\.evaluate: /, '').split('\n')[0].replace(/^Error: /, '');
        /* the built-in timeline says what failed in its own words; a page's own ready is named as such */
        message = `${entry.startsWith('__film/') ? why : `film.ready failed: ${why}`}${failed(why, e.pageReadyReason)}`;
      }
      const error = new FrameError(message);
      if (e.pageReadyClip !== undefined) error.pageReadyClip = e.pageReadyClip;
      error.pageReadyReason = registrationReason(e.pageReadyReason);
      if (e.trimPastEndClip !== undefined) error.trimPastEndClip = e.trimPastEndClip;
      error.missingFiles = problems.flatMap((p) => p.missingPath ? [p.missingPath] : []);
      throw error;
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
    if (!size) networkUse?.pages?.set(film.page, film);
    return film;
  }

  /**
   * One drawing of t, and the wait until its picture is complete (`seek` is what asks for a frame, and draws again
   * when this one asked for something it did not wait for); a frame that stops getting further fails after
   * `timeoutMs` (one that says nothing of how far it is, `timeoutMs` after it began; see whileMoving). The page is
   * told which picture of the frame this is (SPEC §2): `sample` of `samples` the host averages (motion blur), and
   * whether it is a `preview` (a quick look: Studio's, `look`'s) rather than the film's own picture.
   * @returns {Promise<{ asked: boolean, late: boolean, lateFile: boolean, svg: boolean }>} resource waits and eligibility to reuse SVG warm-ups
   */
  async drawOnce(t, { timeoutMs = 60_000, sample = 0, samples = 1, preview = false, captureNext = false, svgOverlay = false, surface = null } = {}) {
    this.drawnOnce = true;
    /* the sample is said with the frame: a page's noise is seeded by it, so it may be why */
    const frame = `frame(${Number(t.toFixed(3))}${samples > 1 ? `, sample ${sample} of ${samples}` : ''})`;
    const describe = (message, registration = false) => {
      const why = String(message).replace(/^page\.evaluate: /, '').split('\n')[0].replace(/^Error: /, '');
      const origin = new URL(this.page.url()).origin;
      const failed = [...new Set(this.problems.filter((p) => p.kind === 'request').map((p) => requestLabel(p.message, origin, registration)))]
        .filter((m) => !/^net::ERR_ABORTED /.test(m) && !why.includes(m.slice(m.indexOf(' ') + 1)));
      const said = /^clip "/.test(why) ? why : `${frame} threw: ${why}`;
      return `${said}${failed.length ? ` (failed to load: ${failed.join(', ')})` : ''}`;
    };
    const drawn = this.page.evaluate(async ([t, sampling, captureNext, stillPictures, surface, unseen]) => {
      if (!window.film || typeof window.film.frame !== 'function') throw new Error('window.film.frame is gone (the page reloaded or replaced it)');
      if (window.filmHost?.pictureClock) {
        window.filmHost.pendingPageReveals = new Set();
        window.filmHost.unobservedPageReveals = new Set();
      }
      // what is drawn from here on is another picture, to the window that hands them over (apps/desktop/src/pages-mark.cjs)
      if (unseen) window.dispatchEvent(new Event('openfilm:frame'));
      if (!window.__filmEditor && typeof window.__filmRecoverGL !== 'function') window.__filmGL?.clearUnpainted?.(window);
      window.filmHost?.time?.(t, sampling.sample);
      // the real clock (the page's own is the film's, see FILM_CLOCK)
      const realNow = () => (window.filmHost?.now ?? performance.now.bind(performance))();
      const startedAt = realNow();
      try { await window.film.frame(t, sampling); }
      catch (error) {
        const page = location.pathname.endsWith('/film.html') && typeof window.__filmFailedPage === 'function'
          ? window.__filmFailedPage(error) : null;
        return { frameError: String(error?.message ?? error),
          image: typeof page?.image === 'string' ? page.image : '',
          ready: page?.ready === true, readyReason: page?.readyReason,
          localVideoTimedOut: location.pathname.endsWith('/film.html') && typeof window.__filmLocalVideoTimeout === 'function' && window.__filmLocalVideoTimeout(error) === true,
          page: typeof page?.clip === 'string' && typeof page?.source === 'string' ? { clip: page.clip, source: page.source } : null };
      }
      const endedAt = realNow();
      /* asked for while drawing, and not waited for: a canvas text asks for its font when it is drawn. Read here, at
         the moment the drawing ended: by the time the videos and the two frames below are through, it has loaded */
      const asked = document.fonts?.status === 'loading';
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
      // The export canvas has its own decoder for checked backgrounds. A
      // released HTMLVideoElement cannot supply a second presentation.
      await Promise.all([...document.querySelectorAll('video')].map((v) => !surface?.supplies(v) && (v.seeking || v.readyState < 2)
        && v.networkState !== v.NETWORK_EMPTY && v.checkVisibility?.({ visibilityProperty: true }) !== false
        ? videoShown(v, 3000)
        : null));
      // A fresh video callback plus an immediate CDPScreenshotNewSurface capture needs no intervening
      // layout frame if the surrounding layers have already painted this exact state. Commit flat changes
      // once and keep both waits for filters, 3D, an author's loop or a layer just coming into view.
      const canPresent = captureNext && !asked && !waited.size;
      const svg = canPresent && captureNext !== 'canvas' && !unseen && window.__filmPresentedSvg?.();
      const overlay = captureNext === 'svg-video' && !unseen;
      const ready = svg || (canPresent && (captureNext === 'canvas'
        ? window.__filmPresentedCanvas?.() : window.__filmPresentedVideo?.(stillPictures, true, overlay)));
      // A drawable canvas signals its own completed paint. A synchronous,
      // same-origin card can wait for that exact record instead of polling
      // the display twice. Leave the media and author-loop waits intact.
      if (surface && !asked && !waited.size && surface.canPaint()) await surface.paint();
      else if (!ready) await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
      else if (ready !== 'video-only') await new Promise((r) => requestAnimationFrame(r));
      // the frame is drawn: a video in the picture now is followed until the next frame, and shows the frame it was
      // waited for; one out of the picture is not followed (its frames are said presented, yet none is drawn)
      for (const v of document.querySelectorAll('video')) {
        const seen = v.__filmShown;
        if (!seen || surface?.supplies(v)) continue;
        seen.steady = v.paused && inPicture(v);
        if (!seen.steady) { seen.since = null; unfollow(v, seen); continue; }
        // when it came into the picture, by the real clock: no later than this frame's wait began
        seen.since ??= began;
        if (waited.has(v) && !v.seeking && v.readyState >= 2) seen.at = frameHeld(v);
        follow(v, seen);
      }
      /* a file the drawing began and that came in after frame(t) returned: asked for, and not waited for. One the
         drawing waited for (SPEC §2 allows loading inside frame) ended before it returned, and is not this. A font's
         file comes in as `css`; any other is a file of its own, but the part of a recording its element reads for
         this moment, which is waited for above and which no page can have loaded before. */
      const lateEntries = performance.getEntriesByType('resource').filter((entry) => entry.startTime >= startedAt && entry.responseEnd > endedAt);
      const late = lateEntries.length > 0;
      const lateFile = lateEntries.some((entry) => !['css', 'video', 'audio'].includes(entry.initiatorType));
      const lostGL = await (window.__filmGL?.visibleLost(window, true) ?? []);
      if (!lostGL.length) window.__filmMarkCleanGL?.(t);
      const visibleStillLost = lostGL.reduce((n, x) => n + (x.stillLost || 0), 0);
      const onlyRestored = lostGL.length > 0 && visibleStillLost === 0;
      const glRecoverable = onlyRestored || (visibleStillLost > 0
        && typeof window.__filmCanRecoverGL === 'function' && window.__filmCanRecoverGL(t, visibleStillLost) === true);
      return {
        videos: window.__filmVideos?.() ?? null,
        pageReveals: !!window.filmHost?.pendingPageReveals?.size,
        asked,
        late,
        lateFile,
        svg: overlay ? ready === 'svg-video' : svg,
        lostGL,
        glRecoverable,
      };
    }, [t, { sample, samples, preview }, captureNext && !preview && samples === 1 && (this.captureCanvas ? 'canvas' : svgOverlay ? 'svg-video' : 'video'),
      captureNext && !this.captureCanvas ? this.stillPictures?.() : null, surface, !!this.context.unseen]).catch((e) => {
      throw new FrameError(describe(e.message));
    });
    const why = `${frame} did not finish within ${timeoutMs / 1000} s`;
    /* still a browser that failed (browser-pool.mjs): the render is drawn again in new ones, unless the page itself
       does not answer (stuck) */
    const stopped = `${why} of its last filmHost.progress()`;
    const result = await whileMoving(this.page, drawn, timeoutMs, why, { progress: drawingProgress, stopped })
      .catch(async (e) => { throw e.message === why || e.message === stopped ? new FrameError(`${e.message}${await stuck(this.page)}`) : e; });
    if (typeof result?.frameError === 'string') {
      const message = describe(result.frameError, result.ready);
      const image = result.image;
      const error = new PageFrameError(image && !message.includes(image) ? `${message} (visible image: ${image})` : message);
      error.localVideoTimedOut = result.localVideoTimedOut === true;
      if (result.page && result.ready) {
        error.pageReadyClip = result.page.clip;
        error.pageReadyReason = registrationReason(result.readyReason);
      } else if (result.page) error.pageFrameFailure = { ...result.page, time: t };
      throw error;
    }
    this.pageReveals = result?.pageReveals === true;
    const videos = result?.videos;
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
    return {
      asked: result?.asked === true,
      late: result?.late === true,
      lateFile: result?.lateFile === true,
      svg: result?.svg === true,
      lostGL: Array.isArray(result?.lostGL) ? result.lostGL : [],
      glRecoverable: result?.glRecoverable === true,
    };
  }

  _reportLostGL(t, options, lostGL) {
    if (!lostGL.length) return;
    const sample = options.sample ?? 0, samples = options.samples ?? 1;
    if (!this.lostGL.some((r) => r.t === t && r.sample === sample && r.samples === samples)) {
      this.lostGL.push({ t, sample, samples, lost: lostGL });
    }
    if (!options.preview) {
      const first = lostGL[0];
      const of = samples > 1 ? ` (sample ${sample} of ${samples})` : '';
      const what = `${first.count === 1 ? 'a visible WebGL context' : `${first.count} visible WebGL contexts`} (the browser's active WebGL context limit is ${this.maxGL}, or the page lost the context)`;
      const message = first.clip
        ? `clip "${first.clip}" (${first.source}) at its ${Number((first.local ?? 0).toFixed(3))}s${of}: lost ${what}`
        : `frame(${Number(t.toFixed(3))}${samples > 1 ? `, sample ${sample} of ${samples}` : ''}) lost ${what}`;
      const error = new PageFrameError(message);
      if (first.clip && first.source) error.pageFrameFailure = { clip: first.clip, source: first.source, time: t };
      throw error;
    }
  }

  async _beginGLRepair(t) {
    await this.page.evaluate((at) => {
      window.__filmRepairingGLAt = at;
      return window.__filmRecoverGL?.(at);
    }, t);
  }

  /**
   * Draw t; a drawing that asked for something it did not wait for (a canvas text asks for its font when it is
   * drawn; an image or a request it made may still be on its way) is drawn again once, after it has loaded: the
   * first drawing used what was not there yet, and the same t must draw the same picture whatever was drawn before
   * (SPEC §2: `ready` loads fonts, images, models and data; a page that did not load a face it draws with is not
   * left to draw it with whatever the browser has at hand). A page that loaded everything in `ready` asks for
   * nothing while it draws and is drawn once, as before.
   */
  async seek(t, options = {}) {
    this.svgReady = false;
    let glRecovered = Boolean(options._fromCapture);
    try {
      for (let round = 0; ; round++) {
        const before = this.asked;
        const { asked, late, lateFile, svg, lostGL, glRecoverable } = await this.drawOnce(t, options);
        /* what this drawing asked for and did not wait for: a font still loading when frame(t) returned, or a file it
           began while it drew that was not through by then (one still on its way is in `loading`; one it waited for
           came in before frame(t) returned and is neither). A page that loads inside frame(t) and waits for it, which
           SPEC §2 allows, is drawn once. */
        const onItsWay = [...this.loading.entries()].filter(([, ordinal]) => ordinal > before);
        if (round < 1 && (asked || late || onItsWay.length > 0)) {
          const file = lateFile || onItsWay.some(([r]) => !['font', 'media'].includes(r.resourceType()));
          if (round === 0 && (asked || file)) this.redrawn?.push({ t, font: asked, file });
          /* still loading when the time is up: a page that keeps asking for things while it draws is not waited for */
          if (await this.settle(before)) {
            if (!glRecovered && glRecoverable) {
              glRecovered = true;
              await this._beginGLRepair(t);
            }
            continue;
          }
        }
        if (!glRecovered && glRecoverable) {
          glRecovered = true;
          await this._beginGLRepair(t);
          continue;
        }
        this._lastSeek = { t, options, retriedCapture: glRecovered || lostGL.length > 0 };
        this._reportLostGL(t, options, lostGL);
        this.svgReady = svg && !round && !glRecovered && !this.pageReveals;
        return;
      }
    } finally {
      if (glRecovered && !options._fromCapture) {
        await this.page.evaluate(() => { window.__filmRepairingGLAt = null; }).catch(() => {});
      }
    }
  }

  /** Wait until what this drawing asked for has loaded; false when it is not quiet within SETTLE_MS. */
  async settle(since = 0) {
    const until = Date.now() + SETTLE_MS;
    for (;;) {
      const fonts = await this.page.evaluate(() => document.fonts?.status === 'loading').catch(() => false);
      const pending = [...this.loading.values()].some((ordinal) => ordinal > since);
      if (!fonts && !pending) return true;
      if (Date.now() >= until) return false;
      await new Promise((r) => setTimeout(r, SETTLE_POLL_MS));
    }
  }

  /**
   * PNG (or JPEG, or WebP) of the viewport as composited. `width`: that many pixels wide instead of the page's own
   * (a smaller picture of a page kept open at a larger scale, without opening it again at that one).
   */
  async unobservedReveals() {
    if (!this.revealContexts) {
      this.revealContexts = new Set();
      this.cdp.on('Runtime.executionContextCreated', ({ context }) => {
        if (context.auxData?.isDefault) this.revealContexts.add(context.id);
      });
      this.cdp.on('Runtime.executionContextDestroyed', ({ executionContextId }) => this.revealContexts.delete(executionContextId));
      this.cdp.on('Runtime.executionContextsCleared', () => this.revealContexts.clear());
      await inTime(this.cdp.send('Runtime.enable'), CAPTURE_MS, 'inspect the authored video contexts').catch(() => {});
    }
    const expression = '(' + inspectOwnPageReveals.toString() + ')()';
    const results = await Promise.all(Array.from(this.revealContexts, contextId =>
      inTime(this.cdp.send('Runtime.evaluate', { contextId, expression, includeCommandLineAPI: true, returnByValue: true }),
        CAPTURE_MS, 'inspect the authored video context').catch(() => null)));
    return results.some(x => !x?.exceptionDetails && x?.result?.value > 0);
  }

  async capture({ format = 'png', quality, width } = {}) {
    const unseen = this.context?.unseen;
    if (unseen) return this.picture(() => unseen.picture({ quality: format === 'jpeg' ? quality ?? 80 : undefined, width }));
    // Without a clip, headless Chromium returns CSS pixels; a clip returns the page's real pixels (its pixel ratio is
    // `scale`, held by this session: see open), times the clip's scale.
    const clip = { x: 0, y: 0, width: this.meta.width, height: this.meta.height, scale: width > 0 ? width / (this.meta.width * this.scale) : 1 };
    // Fast compression, for a PNG too: the same pixels in a larger file, two to four times sooner (a 4K frame of
    // footage: 240 ms instead of a second).
    return this.picture(async () => {
      const { data } = await inTime(this.cdp.send('Page.captureScreenshot', { format, quality, clip, fromSurface: true, optimizeForSpeed: true }),
        CAPTURE_MS, `the picture did not come within ${CAPTURE_MS / 1000} s`);
      // An empty CDP reply contains no image. Keep the rendered frame in place while retrying its readback.
      if ((process.platform === 'darwin' || process.platform === 'win32') && data === '') throw new Error('Unable to capture screenshot: Chromium returned an empty picture');
      return Buffer.from(data, 'base64');
    });
  }

  /** The picture of the page as it was last set, by `take`: taken again for what the page showed late. @template T @param {() => Promise<T>} take */
  async picture(take) {
    const nextPicture = () => inTime(this.page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(undefined))))),
      CAPTURE_MS, `the picture did not come within ${CAPTURE_MS / 1000} s`);
    for (let tries = 1; ; tries++) {
      try {
        const taken = await take();
        if (this.pageReveals) {
          this.pageReveals = false;
          const eligible = await this.unobservedReveals();
          if (!eligible) {
            // The page observes seeks. Let Chromium present the newly visible video without moving its clock again.
            await nextPicture();
            tries--;
            continue;
          }
          const refreshed = await inTime(this.page.evaluate(() => window.__filmRefreshPageReveals?.()),
            CAPTURE_MS, 'the revealed page video did not return to its authored time');
          if (refreshed) { tries--; continue; }
        }
        if (this._lastSeek && typeof this.page.evaluate === 'function') {
          const seekState = this._lastSeek;
          const postLost = await inTime(this.page.evaluate(() => (
            window.__filmGL ? window.__filmGL.visibleLost(window, true) : null
          )), CAPTURE_MS, 'inspect WebGL contexts after capture');
          if (postLost?.length) {
            if (!seekState.retriedCapture) {
              seekState.retriedCapture = true;
              try {
                await this._beginGLRepair(seekState.t);
                await this.seek(seekState.t, { ...seekState.options, _fromCapture: true });
              } finally {
                await this.page.evaluate(() => { window.__filmRepairingGLAt = null; }).catch(() => {});
              }
              tries--;
              continue;
            }
            this._reportLostGL(seekState.t, seekState.options, postLost);
          }
        }
        return taken;
      } catch (e) {
        /* Chromium had no picture to give (its compositor had none ready, or the GPU's readback failed: a busy machine
           drawing heavy footage): asked again after two more frames. Still none, the render is drawn again in new
           browsers (browserFailed) */
        if (tries >= CAPTURE_TRIES || !/Unable to capture screenshot/i.test(e instanceof Error ? e.message : '')) throw e;
        await nextPicture();
      }
    }
  }

  /** What the page leaves unpainted from now on: clear (a capture keeps it transparent), else black. */
  async ground(/** @type {boolean} */ clear) {
    await this.cdp.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: clear ? 0 : 1 } });
  }

  /**
   * The chip that draws the page, as its driver names it. A page that cannot say in `ms` has graphics that stopped
   * answering, its main thread waiting on them: a GraphicsStuck, not an answer waited for for ever.
   * @param {{ ms?: number }} [opts]
   */
  async gpu({ ms = GPU_ANSWER_MS } = {}) {
    const why = `the browser drawing the film did not say which graphics chip draws it in ${ms / 1000} s: its graphics stopped answering`;
    return inTime((async () => {
      await this.page.evaluate(() => true);
      return rendererOf(this.browser);
    })(), ms, why, GraphicsStuck);
  }

  async close() { await this.context.close(); }
}
