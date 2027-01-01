// @ts-check
// A closed timeline of still HTML pages has a small set of presentation
// events. Send one JPEG per event. Repeat decoded pictures inside ffmpeg,
// after the delivery color conversion, on the exact rational frame grid.
import { readFileSync, statSync } from 'node:fs';
import { fileOf, readableFile } from 'openfilm/kernel/media-links';
import { clipEnd, readFilmFile, kindOf, srcHref } from './film-doc.mjs';
import { pageBehavior } from './metal-timeline.mjs';
import { inspect, EMPTY_PAGE_FRAME } from './metal-pages.mjs';
import { HOST_FLAG, watchPagePlanning } from './host.mjs';

const activeTimeline = /\bon[a-z]+\s*=|<meta\b[^>]*http-equiv|<(?:base|script|link|svg|object|canvas)\b|@(?:keyframes|import)|\b(?:animation|transition)[-\w]*\s*:|(?:url|image-set|paint)\s*\(/i;

/** Check each distinct document before allowing a browser without display
 * pacing. The surrounding timeline and run-time packet checks are separate.
 * @param {string} root @param {string} entry @param {string} src @param {boolean} layered */
function clockedSvg(root, entry, src, layered) {
  const file = fileOf(root, entry, src);
  if (!readableFile(root, file)) return false;
  const info = statSync(file);
  if (!info.isFile() || info.size > 128 * 1024) return false;
  const html = readFileSync(file, 'utf8');
  const elements = [...html.matchAll(/<([a-z][\w:-]*)/gi)].map(m => m[1].toLowerCase());
  if (elements.filter(tag => tag === 'svg').length !== 1
    || elements.some(tag => !/^(?:html|head|body|meta|title|style|script|svg|g|path|rect|circle|ellipse|line|polyline|polygon|desc)$/.test(tag))
    || /\b(?:on[a-z]+|src|href|http-equiv)\s*=|@import|\b(?:url|image-set|paint)\s*\(|\b(?:filter|mask|transition)[-\w]*\s*:/i.test(html)) return false;
  const tags = [...html.matchAll(/<\/?script\b[^>]*>/gi)];
  if (tags.length !== 2 || tags[0][0] !== '<script>' || tags[1][0] !== '</script>') return false;
  const body = html.slice(tags[0].index + tags[0][0].length, tags[1].index);
  if (EMPTY_PAGE_FRAME.test(body)) return /@keyframes\b/i.test(html);
  // Leave author loops, asynchronous drawing and arbitrary script calls at
  // normal cadence. Only synchronous attribute updates need this path.
  if (!/^\s*window\.film\s*=\s*\{\s*(?:(?:width|height|duration)\s*:\s*[\d.]+\s*,\s*)*frame\s*\(\s*\w+\s*\)\s*\{[^{}]*\}\s*,?\s*\}\s*;?\s*$/.test(body)
    || !/\.setAttribute\s*\(/.test(body)
    || /\.setAttribute\s*\((?!\s*["'](?:transform|opacity|x|y)["']\s*,)/.test(body)) return false;
  const code = body.replace(/"[^"\\]*"|'[^'\\]*'/g, '');
  // A layer must not control another document or sample its animation clock.
  if (layered && /\b(?:parent|top|frames|contentWindow|contentDocument|timeline|currentTime|innerHTML|outerHTML)\b/.test(code)) return false;
  return !/["'\\$[\]\x60]|\b(?:Date|performance|async|await|new|requestAnimationFrame|setTimeout|setInterval)\b/.test(code)
    && [...code.matchAll(/\b(\w+)\s*\(/g)].every(([, name]) =>
      /^(?:frame|getElementById|querySelector|setAttribute|sin|cos|abs|min|max|round|floor|ceil|pow|sqrt|String)$/.test(name));
}

/** The ordinary screenshot path is limited to a single page. WebCodecs
 * can also draw several clocked pages above consecutive MP4 clips.
 * @param {{root:string,entry:string}} snapshot @param {string} timeline
 * @param {boolean} [overVideo] @param {boolean} [allowLayers] */
export function svgCapturePage({ root, entry }, timeline, overVideo = false, allowLayers = true) {
  if (activeTimeline.test(timeline)) return false;
  try {
    const { doc, problems } = readFilmFile(timeline);
    if (!doc || problems.length || doc.tracks.length < (overVideo ? 2 : 1)) return false;
    const single = doc.tracks.length === (overVideo ? 2 : 1) && doc.tracks.every(t => t.clips.length === 1);
    if (!single && (!overVideo || !allowLayers)) return false;
    const pages = [], videos = [], files = new Set(), sources = new Set();
    for (const track of doc.tracks) {
      if (track.hidden || track.captions || !track.clips.length) return false;
      const video = overVideo && kindOf(track.clips[0]) === 'video';
      // All overlays must be above the footage. Different video tracks
      // may carry successive shots, never two backgrounds at the same time.
      if (video ? !pages.length : videos.length) return false;
      for (const clip of track.clips) {
        const src = srcHref(clip.src);
        if (clip.disabled || clip.overrides?.length || kindOf(clip) !== (video ? 'video' : 'page')
          || /^(?:[a-z][\w+.-]*:|\/\/)/i.test(src)) return false;
        if (overVideo && (clip.style || clip.class || clip.box || clip.speed || clip.speedCurve || clip.reverse
          || (clip.attrs && (single || !video || Object.keys(clip.attrs).some(k => k !== 'data-openfilm-frame-cut')))
          || (video && !/\.mp4$/i.test(clip.src)))) return false;
        const at = clip.at ?? 0;
        const end = clip.time?.length === 2 ? clipEnd(clip, clip.time[1] - clip.time[0]) : at;
        if (!single && !(end > at)) return false;
        if (video) {
          videos.push({ at, end });
          sources.add(src);
        } else {
          pages.push({ at, end });
          files.add(src);
        }
      }
    }
    if ((overVideo && !videos.length) || files.size > 128 || sources.size > 32) return false;
    if (single) {
      if (!clockedSvg(root, entry, srcHref(doc.tracks[0].clips[0].src), false)) return false;
      const [page] = pages, [video] = videos;
      const sharedSeconds = video && !video.at && !page.at && page.end === video.end ? video.end : 0;
      return { single, sharedSeconds, cuts: [] };
    }
    // Source in-points can differ. Only the timeline positions must join.
    videos.sort((a, b) => a.at - b.at);
    let end = 0;
    for (const shot of videos) {
      if (shot.at !== end) return false;
      end = shot.end;
    }
    // Count overlapping overlays only once, as in preferSurface.
    let covered = 0, until = 0;
    for (const page of pages.sort((a, b) => a.at - b.at)) {
      if (page.end > end) return false;
      if (page.end <= until) continue;
      covered += page.end - Math.max(page.at, until);
      until = page.end;
    }
    if (covered < end / 2) return false;
    for (const src of files) if (!clockedSvg(root, entry, src, true)) return false;
    return { single, sharedSeconds: end, cuts: videos.slice(1).map(c => c.at) };
  } catch { return false; }
}

/** Eligibility hint only. Inspect the live document again at both ends of each event.
 * @param {string} root @param {string} entry @param {string} timeline @param {AbortSignal} [signal] */
export async function pageSourceType(root, entry, timeline, signal) {
  if (activeTimeline.test(timeline)) return false;
  try {
    const { doc, problems } = readFilmFile(timeline);
    if (!doc || problems.length || doc.tracks.some(t => t.captions)) return false;
    const files = new Set();
    for (const track of doc.tracks) for (const clip of track.clips) {
      if (kindOf(clip) === 'sound') continue;
      if (kindOf(clip) !== 'page') return false;
      files.add(fileOf(root, entry, srcHref(clip.src)));
    }
    if (!files.size || files.size > 128) return false;
    const queue = files.values();
    let animated = false;
    const check = async () => {
      for (const file of queue) {
        const type = await pageBehavior(file, signal, true);
        if (type === 'css') animated = true;
        else if (type !== 'static') return false;
      }
      return true;
    };
    if (!(await Promise.all([check(), check()])).every(Boolean)) return false;
    return animated ? 'css' : 'static';
  } catch { signal?.throwIfAborted(); return false; }
}

/** @typedef {{id:string, at:number, end:number}} Span */
export function timing() {
  const stage = /** @type {any} */ (window).__filmEditor?.stage;
  if (!stage || stage.captions().length) return null;
  const clips = /** @type {any[]} */ (stage.clips()).filter(c => !c.hidden && !c.disabled && c.kind !== 'sound');
  if (!clips.length || clips.some(c => c.missing || c.kind !== 'page' || c.fade || c.moves || c.overrides?.length)) return null;
  return clips.map(c => ({ id: String(c.id), at: Number(c.at), end: Number(c.end) }));
}

/** Locate the first actual sampled time at or after each boundary. In particular
 * do not round a cut between frames to the preceding frame.
 * @param {Span[]} clips @param {number} a @param {number} b @param {(f:number)=>number} time */
export function pageEvents(clips, a, b, time) {
  const boundaries = new Set([a, b]);
  for (const clip of clips) {
    if (!(Number.isFinite(clip.at) && Number.isFinite(clip.end) && clip.at < clip.end)) return null;
    for (const t of [clip.at, clip.end]) {
      let lo = a, hi = b;
      while (lo < hi) {
        const mid = lo + Math.floor((hi - lo) / 2);
        if (time(mid) < t) lo = mid + 1;
        else hi = mid;
      }
      boundaries.add(lo);
    }
  }
  // Bound the filter chain, allocated pictures and the cost of speculative checks.
  if (boundaries.size > 17 || 4 * (boundaries.size - 1) > b - a) return null;
  const cuts = [...boundaries].sort((x,y) => x - y);
  return cuts.slice(0,-1).map((first, i) => {
    const t = time(first);
    const ids = clips.filter(c => c.at <= t && t < c.end).map(c => c.id);
    return { first, count: cuts[i + 1] - first, ids };
  });
}

/** Give every picture its first presentation tick. Append a terminal sample
 * so fps can always consume the final interval, even with a single input.
 * Keep integer time bases throughout, including at 30000/1001.
 * @param {{count:number}[]} events @param {{num:number, den:number}} rate */
export function eventFilter(events, rate) {
  const ticks = ['N'];
  let total = 0;
  for (const [i, { count }] of events.entries()) {
    if (count > 1) ticks.push(`gte(N,${i + 1})*${count - 1}`);
    total += count;
  }
  return `tpad=stop_mode=clone:stop=1,settb=expr=${rate.den}/${rate.num},setpts='${ticks.join('+')}',`
    + `fps=${rate.num}/${rate.den}:round=near,trim=end_frame=${total},setpts=N`;
}

/** A mismatch abandons the entire batch before the encoder is started. A
 * sampled equality is never enough on its own to authorize a moving page.
 * @param {import('./host.mjs').FilmPage} film @param {number} a @param {number} b
 * @param {(f:number)=>number} time @param {(t:number)=>Promise<void>} seek
 * @param {()=>Promise<Buffer>} shot @param {AbortSignal} [signal]
 * @param {{first:number, count:number, ids:string[]}[]} [sampled] */
export async function captureEvents(film, a, b, time, seek, shot, signal, sampled) {
  const unsafe = () => film.problems.length || film.externalRequests.size;
  if (b - a < 6 || unsafe()) return null;
  try {
    const clips = !sampled && await watchPagePlanning(film.page, film.page.evaluate(timing));
    const events = sampled ?? (clips && pageEvents(clips, a, b, time));
    if (!events || events.some(e => !e.ids.length)) return null;
    const batch = [];
    let bytes = 0;
    for (const { first, count, ids } of events) {
      const take = async (/** @type {number} */ f) => {
        signal?.throwIfAborted();
        await seek(time(f));
        const frame = await watchPagePlanning(film.page, film.page.evaluate(inspect,
          { ids, host: HOST_FLAG, empty: EMPTY_PAGE_FRAME.source, whole: true, cssClock: !!sampled }));
        if (!frame?.key || unsafe()) return null;
        const image = await shot();
        return { key: frame.key, image };
      };
      const start = await take(first);
      if (!start?.image.length || (bytes += start.image.length) > 16 * 1024 * 1024) return null;
      if (count > 1) {
        const end = await take(first + count - 1);
        if (end?.key !== start.key || !start.image.equals(end.image)) return null;
      }
      batch.push({ count, image: start.image });
    }
    return unsafe() ? null : batch;
  } catch { signal?.throwIfAborted(); return null; }
}
