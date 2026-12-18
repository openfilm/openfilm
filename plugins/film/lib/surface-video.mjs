// A movie below a scripted page normally pays for a new HTMLVideoElement
// presentation at every export tick. Read its AVC packets once per interval,
// leaving the author clock, text, transitions and captions in the film.
import { stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileOf } from 'openfilm/kernel/media-links';
import { lutsOf, srcHref, sourceAt } from './film-doc.mjs';
import { pageBehavior } from './metal-timeline.mjs';
import { samplesFor } from './windows-pictures.mjs';
import { sampleRevision } from './avc-samples.mjs';
import { SEEK_NUDGE_SECONDS } from './rate.mjs';

// Preserve cheap still/title event paths and direct cuts. The entire MP4 has
// one encoder so a short title must not switch hours of footage to Chromium.
export async function preferSurface({ film, root, entry, a, b, fps, plain, index, signal }) {
  if (b - a < fps * 4 || plain.size > 32) return false;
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

export function backgroundTimes(clip, a, b, fps, end) {
  const { at, span, row } = clip;
  const times = [];
  let first;
  for (let i = a; i < b; i++) {
    const t = Math.min(i / fps, end - 1e-4);
    if (t < at || t >= clip.end) continue;
    first ??= i - a;
    const want = Math.max(0, sourceAt(span, t - at, row) - (clip.copyFrom ?? 0));
    const nudge = clip.precise && want > 0 ? 1e-6 : SEEK_NUDGE_SECONDS;
    times.push(Math.floor((want + nudge) * 1e6));
  }
  return { first, times };
}

export async function backgroundWindows({ film, a, b, rate, config, signal }, { root, entry, plain, graded, grade, index, played, end }) {
  if (!plain.size && !graded.size) return [];
  const fps = rate.num / rate.den;
  const candidates = await film.page.evaluate(([from, to]) => {
    const visible = window.__filmEditor.stage.clips().filter(c => c.kind !== 'sound'
      && !c.hidden && !c.disabled && !c.missing && c.at < to && c.end > from);
    const basic = ['src', 'id', 'at', 'time', 'volume', 'speed'];
    return Promise.all(visible.filter(c => c.kind === 'video' && !c.fade && !c.moves
      && c.span.speed > 0 && Object.keys(c.row).every(k => basic.includes(k) || (k === 'style'
        && /^\s*--of-lut\s*:\s*(?:url\([^)]+\)\s*)+;?\s*$/i.test(c.row.style)))
      && !visible.some(other => other !== c && other.ti >= c.ti && other.end > c.at && other.at < c.end))
      .slice(0, 4).map(async c => ({ id: c.id, row: c.row, at: c.at, end: c.end, span: c.span,
        precise: await window.__filmEditor.stage.preciseVideoSeek(c) })));
  }, [a / fps, b / fps]);
  const windows = [];
  // The packet reader retains one compressed range of at most 12 MiB.
  // Bound the total I/O separately from the live buffer size.
  let remaining = 512 * 1024 ** 2;
  for (const clip of candidates) {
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
        file = played(original);
      }
      if (!file) continue;
      const { first, times } = backgroundTimes(clip, a, b, fps, end);
      if (times.length < 8) continue;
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
  return windows;
}
