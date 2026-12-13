// @ts-check
// A closed timeline of still HTML pages has a small set of presentation
// events. Send one JPEG per event. Repeat decoded pictures inside ffmpeg,
// after the delivery color conversion, on the exact rational frame grid.
import { fileOf } from 'openfilm/kernel/media-links';
import { readFilmFile, kindOf, srcHref } from './film-doc.mjs';
import { pageBehavior } from './metal-timeline.mjs';
import { inspect, EMPTY_PAGE_FRAME } from './metal-pages.mjs';
import { HOST_FLAG, watchPagePlanning } from './host.mjs';

/** Eligibility hint only. Inspect the live document again at both ends of each event.
 * @param {string} root @param {string} entry @param {string} timeline @param {AbortSignal} [signal] */
export async function pageSourceType(root, entry, timeline, signal) {
  if (/\bon[a-z]+\s*=|<meta\b[^>]*http-equiv|<(?:base|script|link|svg|object|canvas)\b|@(?:keyframes|import)|\b(?:animation|transition)[-\w]*\s*:|(?:url|image-set|paint)\s*\(/i.test(timeline)) return false;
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
