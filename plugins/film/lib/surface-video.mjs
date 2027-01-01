// A movie below a scripted page normally pays for a new HTMLVideoElement
// presentation at every export tick. Read its AVC packets once per interval,
// leaving the author clock, text, transitions and captions in the film.
import { freemem } from 'node:os';
import { stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileOf } from 'openfilm/kernel/media-links';
import { lutsOf, srcHref, sourceAt } from './film-doc.mjs';
import { pageBehavior } from './metal-timeline.mjs';
import { samplesFor } from './windows-pictures.mjs';
import { sampleRevision } from './avc-samples.mjs';
import { SEEK_NUDGE_SECONDS } from './rate.mjs';

// A working FFmpeg hardware encoder doesn't imply that Chromium exposes one.
// Keep the usual device whenever available. On NVIDIA, D3D12 can supply AVC
// independently of the Windows Media Foundation encoder. Probe per export.
export async function surfaceDevice(page, config, encoder, renderer, platform = process.platform) {
  const supported = await page.evaluate(async c => Boolean(globalThis.VideoEncoder &&
    (await VideoEncoder.isConfigSupported(c)).supported), config);
  if (supported) return 'default';
  return platform === 'win32' && encoder === 'h264_nvenc' && /NVIDIA/i.test(renderer) ? 'd3d12' : null;
}

// Preserve cheap still/title event paths and direct cuts. The entire MP4 has
// one encoder so a short title must not switch hours of footage to Chromium.
export function surfaceCandidate(frames, fps, sources) {
  return frames >= fps * 4 && sources <= 32;
}

export const MIN_BACKGROUND_FRAMES = 8;

export function surfaceWindow(frames, fps, workers) {
  const second = Math.max(1, Math.round(fps));
  return Math.max(1, Math.min(10, Math.floor(frames / (second * workers))));
}

// Until the worker count is known, allow for one-second parts. Longer
// windows absorb a short tail into the preceding part (chunksOf).
export function svgSurfaceCandidate(seconds, fps, request, workers = Infinity) {
  const frames = Math.round(seconds * fps);
  const second = Math.max(1, Math.round(fps));
  if (!request || (request === true ? frames < second : !surfaceCandidate(frames, fps, 1))) return false;
  const window = surfaceWindow(frames, fps, workers);
  return (window > 1 ? window * second : frames % second || second) >= MIN_BACKGROUND_FRAMES;
}

export async function preferSurface({ film, root, entry, a, b, fps, plain, index, signal }) {
  if (!surfaceCandidate(b - a, fps, plain.size)) return false;
  try {
    const pages = await film.page.evaluate(([from, to]) => window.__filmEditor.stage.clips()
      .filter(c => c.kind === 'page' && !c.hidden && !c.disabled && !c.missing && c.at < to && c.end > from)
      .map(c => ({ src: c.row.src, at: Math.max(from, c.at), end: Math.min(to, c.end) })), [a / fps, b / fps]);
    const files = new Map();
    let covered = 0, until = a / fps;
    for (const p of pages.sort((x, y) => x.at - y.at)) {
      if (p.end <= until) continue;
      if (!files.has(p.src)) {
        const path = fileOf(root, entry, srcHref(p.src));
        files.set(p.src, path && await pageBehavior(path, signal, true, true));
      }
      if (files.get(p.src) !== 'moving') continue;
      covered += p.end - Math.max(until, p.at);
      until = p.end;
      if (covered * fps >= (b - a) / 2) break;
    }
    if (covered * fps < (b - a) / 2) return false;
    // No unverified high-bit-depth, HDR, rotated or unfamiliar video source
    // can force a delivery off the original compositor.
    for (const file of plain) await index.get(file, signal);
    return true;
  } catch { signal?.throwIfAborted(); return false; }
}

// Locate a cut on the actual sampled clock, including the final clamped tick.
// A cut between samples belongs to the first frame at or after it.
function boundary(second, lo, hi, fps, end) {
  while (lo < hi) {
    const m = lo + Math.floor((hi - lo) / 2);
    if (Math.min(m / fps, end - 1e-4) < second) lo = m + 1;
    else hi = m;
  }
  return lo;
}

// A long clip can leave only a few frames on one side of a worker seam.
// Keep the original partition and keyframes when that needs DOM playback.
export function fitsBackgroundCuts(cuts, chunks, fps, end, limit) {
  let next = 0;
  for (const { a, b } of chunks) {
    let cursor = a, count = 1;
    while (next < cuts.length) {
      const first = boundary(cuts[next], a, b, fps, end);
      if (first === b) break;
      next++;
      if (first === a) continue;
      if (first - cursor < MIN_BACKGROUND_FRAMES || ++count > limit) return false;
      cursor = first;
    }
    if (b - cursor < MIN_BACKGROUND_FRAMES) return false;
  }
  return next === cuts.length;
}

export function backgroundTimes(clip, a, b, fps, end) {
  const { at, span, row } = clip;
  const times = [];
  const start = boundary(at, a, b, fps, end), stop = boundary(clip.end, a, b, fps, end);
  const first = start < stop ? start - a : undefined;
  for (let i = start; i < stop; i++) {
    const t = Math.min(i / fps, end - 1e-4);
    const want = Math.max(0, sourceAt(span, t - at, row) - (clip.copyFrom ?? 0));
    const nudge = clip.precise && want > 0 ? 1e-6 : SEEK_NUDGE_SECONDS;
    times.push(Math.floor((want + nudge) * 1e6));
  }
  return { first, times };
}

// Only one video decoder is live, but each additional cut may require a
// lossless reference. Bound those by the delivery raster and available RAM.
export function backgroundLimit({ width, height }, available = Math.min(freemem(), process.availableMemory?.() ?? Infinity)) {
  const bytes = Math.min(256 * 2 ** 20, available / 32);
  return Math.max(4, Math.min(16, Math.floor(bytes / (width * height * 4)) - 3));
}

export async function backgroundWindows({ film, a, b, rate, config, signal }, { root, entry, plain, graded, grade, index, played, end }) {
  if (!plain.size && !graded.size) return [];
  const fps = rate.num / rate.den;
  const limit = backgroundLimit(config);
  const candidates = await film.page.evaluate(([from, to, limit, fps, minimum]) => {
    const visible = window.__filmEditor.stage.clips().filter(c => c.kind !== 'sound'
      && !c.hidden && !c.disabled && !c.missing && c.at < to && c.end > from);
    const basic = ['src', 'id', 'at', 'time', 'volume', 'speed'];
    const span = c => Math.min(to, c.end) - Math.max(from, c.at);
    const ordinary = row => Object.keys(row).every(k => basic.includes(k)
      || (k === 'style' && /^\s*--of-lut\s*:\s*(?:url\([^)]+\)\s*)+;?\s*$/i.test(row.style))
      || (k === 'attrs' && Object.keys(row.attrs).every(name => name === 'data-openfilm-frame-cut'))
      || (k === 'overrides' && row.overrides.every(o => Object.keys(o).every(name => name === 'volume' || name === 'audio'))));
    // Rank before checking for overlapping tracks. On a long series of
    // hard cuts we only have to scan for overlaps for the first few.
    const ranked = visible.filter(c => c.kind === 'video' && !c.fade && !c.moves
      && span(c) * fps > minimum - 1 && c.span.speed > 0 && ordinary(c.row)).sort((a, b) => span(b) - span(a));
    const picked = [];
    for (const c of ranked) {
      if (visible.some(other => other !== c && other.ti >= c.ti && other.end > c.at && other.at < c.end)) continue;
      picked.push(c);
      if (picked.length === 2 * limit) break;
    }
    return Promise.all(picked.map(async c => ({ id: c.id, row: c.row, at: c.at, end: c.end, span: c.span,
      precise: await window.__filmEditor.stage.preciseVideoSeek(c) })));
  }, [a / fps, b / fps, limit, fps, MIN_BACKGROUND_FRAMES]);
  const windows = [];
  // The packet reader retains one compressed range of at most 12 MiB.
  // Bound the total I/O separately from the live buffer size.
  let remaining = 512 * 1024 ** 2;
  for (const clip of candidates) {
    if (windows.length === limit || !remaining) break;
    signal.throwIfAborted();
    try {
      let src = srcHref(clip.row.src);
      const original = fileOf(root, entry, src);
      let file;
      if (clip.row.style) {
        const luts = lutsOf(clip.row).map(path => fileOf(root, entry, srcHref(path)));
        if (!luts.length) continue;
        const copy = grade(original, luts, clip.row.time?.length === 2 ? clip.row.time : null);
        if (!copy) continue;
        file = graded.get(copy.key);
        src += '?of-grade=' + encodeURIComponent(copy.key);
        clip.copyFrom = copy.from;
        clip.precise = false;
      } else {
        if (!plain.has(original)) continue;
        file = await played(original);
      }
      if (!file) continue;
      const { first, times } = backgroundTimes(clip, a, b, fps, end);
      if (times.length < MIN_BACKGROUND_FRAMES) continue;
      const track = await index.get(file, signal);
      if (track.width * config.height !== track.height * config.width) continue;
      const { input, offset, size, revision } = samplesFor(track, times, remaining);
      const info = await stat(file);
      if (sampleRevision(info) !== revision) continue;
      // The folder server fingerprints the actual file after proxy selection.
      const identity = createHash('sha256').update([file, info.size, info.mtimeMs, info.ctimeMs, info.ino].join('\0')).digest('hex');
      windows.push({ id: clip.id, graded: clip.copyFrom != null, first, last: first + times.length, input, source: { src, offset, size, identity } });
      remaining -= size;
    } catch { signal.throwIfAborted(); } // Keep ordinary presentation for this clip.
  }
  return windows.sort((a, b) => a.first - b.first);
}
