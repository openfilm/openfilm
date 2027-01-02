// Direct delivery is a whole-video decision. Keep the film's normal audio,
// manifest and output handling. Only replace the picture of an unambiguous
// sequence of full-frame shots with identical playback and source clocks.
import { execFile } from 'node:child_process';
import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { learnedLook, lookKind, looksDir } from './browser-color.mjs';
import { fileOf } from 'openfilm/kernel/media-links';
import { mp4ChipDelivery } from 'openfilm/kernel/encoders';
import { planGradeDelivery } from 'openfilm/kernel/seekable';
import { clipEnd, declarations, frameCutRate, kindOf, lutsOf, readFilmFile, srcHref } from './film-doc.mjs';

export class GradeDeliveryError extends Error {}

// Studio records who owns a grade alongside its LUTs. Only the LUT chain
// affects the picture, including whether adjacent edits can coalesce.
export function withoutGradeOwnership(style = '') {
  if (!style.includes('--of-lut')) return style;
  return declarations(style).filter(([name]) => name !== '--of-shot-file' && name !== '--of-match-file')
    .map(([name, value]) => `${name}: ${value}`).join('; ');
}

export function gradeShot(text) {
  if (!text || !/<video\b/i.test(text) ||
      /<(?:script|link|style|iframe|track|svg|object|base|canvas)\b|\bon\w+\s*=|<(?!video\b)[^>]+\bstyle\s*=/i.test(text)) return null;
  let parsed;
  try { parsed = readFilmFile(text); } catch { return null; }
  const { doc, problems } = parsed;
  if (!doc || problems.length || doc.tracks.some(track => track.hidden || track.captions)) return null;
  const clips = [], overlays = [];
  for (const track of doc.tracks) {
    const before = clips.length;
    for (const clip of track.clips) {
      const kind = kindOf(clip);
      if (kind === 'sound') continue;
      if (kind === 'still') {
        if (clips.length || !/\.png$/i.test(clip.src) || clip.time?.length !== 2 || clip.time[0] !== 0
          || !Object.keys(clip).every(k => ['src','id','time','at'].includes(k))) return null;
        overlays.push(clip);
      } else {
        if (clip.style) clip.style = withoutGradeOwnership(clip.style);
        clips.push(clip);
      }
    }
    if (clips.length > before && track.clips.some(c => kindOf(c) === 'still')) return null;
  }
  if (!clips.length || clips.some(c => kindOf(c) !== 'video'
    || (c.style && (!lutsOf(c).length || !/^\s*--of-lut\s*:\s*(?:url\([^)]+\)\s*)+;?\s*$/i.test(c.style)))
    // A Studio split preserves its frame rate. Volume automation belongs
    // to the separate sound mix. Fades, including clip fades, affect pixels.
    || (c.attrs && (!frameCutRate(c) || !Object.keys(c.attrs).every(k => k === 'data-openfilm-frame-cut')))
    || (c.overrides && !c.overrides.every(o => Object.keys(o).every(k => k === 'volume' || k === 'audio')))
    || !Object.keys(c).every(k => ['src','id','time','at','volume','style','attrs','overrides'].includes(k)))) return null;
  const byStart = (a, b) => (a.at ?? 0) - (b.at ?? 0);
  return { clips: clips.sort(byStart), overlays: overlays.sort(byStart) };
}

// Work in the export interval. Never round a gap, a dissolve or a source
// trim into a hard cut. Only coalesce cuts when the picture is continuous.
// Audio remains on the film clock, including independent per-clip volumes.
export function gradeSlices({ clips, overlays = [] }, fps, first, count) {
  const end = first + count;
  if (![first, count, end].every(Number.isSafeInteger) || first < 0 || count < 24 || !Number.isFinite(fps) || fps <= 0) return null;
  // Multiplication alone can miss an exact editor split (e.g. 31 / 30).
  // Only accept the same JS timestamp as the frame the player samples.
  const frameOf = t => {
    const f = Math.round(t * fps);
    return Number.isSafeInteger(f) && f / fps === t ? f : NaN;
  };
  const cards = [];
  for (const image of overlays) {
    const start = (image.at ?? 0) * fps, stop = start + image.time[1] * fps;
    if (start >= end || stop <= first) continue;
    const a = Math.max(start, first), b = Math.min(stop, end);
    if (![a, b].every(Number.isSafeInteger) || b <= a || a < (cards.at(-1)?.b ?? first)) return null;
    cards.push({ a, b, src: image.src });
  }
  const slices = [];
  let cursor = first, i = 0;
  for (const clip of clips) {
    const time = clip.at ?? 0;
    const [inPoint = 0, outPoint = Infinity] = clip.time ?? [];
    const until = clipEnd(clip, outPoint - inPoint);
    if (time >= end / fps || until <= first / fps) continue;
    const at = frameOf(time), start = frameOf(inPoint);
    const stop = outPoint === Infinity ? Infinity : frameOf(outPoint);
    const boundary = at + stop - start;
    if (![at, start].every(Number.isSafeInteger) || (stop !== Infinity && !Number.isSafeInteger(stop))
      || until !== boundary / fps) return null;
    const last = Math.min(end, boundary);
    if (Math.max(first, at) !== cursor || last <= cursor) return null;
    while (cursor < last) {
      while (i < cards.length && cards[i].b <= cursor) i++;
      const card = cards[i];
      const overlay = card && card.a <= cursor ? card.src : undefined;
      const b = Math.min(last, !card ? last : overlay ? card.b : card.a);
      const from = start + cursor - at;
      const prev = slices.at(-1);
      if (prev && prev.clip.src === clip.src && prev.clip.style === clip.style && prev.overlay === overlay
        && prev.from + prev.b - prev.a === from) prev.b = b;
      else slices.push({ clip, a: cursor, b, from, overlay });
      cursor = b;
    }
  }
  return cursor === end && slices.length && slices.every(s => s.b - s.a >= 24) ? slices : null;
}

const version = s => [s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join('/');

// Admit only unprofiled or sRGB, unanimated RGBA8 PNGs at the exact
// delivery size. Process one snapshot, never the background video, on CPU.
async function title(file, {w,h}, signal) {
  const fd = await open(file, 'r');
  let data, before;
  try {
    const info = await fd.stat();
    if (!info.isFile() || info.size < 45 || info.size > 48 * 1024 ** 2) return null;
    before = version(info);
    data = await fd.readFile({ signal });
    if (version(await fd.stat()) !== before) return null;
  } finally { await fd.close(); }
  if (data.readBigUInt64BE() !== 0x89504e470d0a1a0an || data.readUInt32BE(8) !== 13 ||
      data.toString('ascii',12,16) !== 'IHDR' || data.readUInt32BE(16) !== w || data.readUInt32BE(20) !== h ||
      data[24] !== 8 || data[25] !== 6 || data[28] !== 0) return null;
  let ended = false;
  for (let i = 33; i + 12 <= data.length;) {
    const kind = data.toString('latin1', i + 4, i + 8);
    if (!['IDAT','sRGB','pHYs','tEXt','IEND'].includes(kind)) return null;
    i += 12 + data.readUInt32BE(i);
    if (kind === 'IEND') { ended = i === data.length; break; }
  }
  if (!ended) return null;
  const pixels = await new Promise((resolve, reject) => {
    const child = execFile('ffmpeg', ['-v','error','-xerror','-nostdin','-threads:v','1','-f','image2pipe',
      '-c:v','png','-i','pipe:0','-frames:v','1','-pix_fmt','rgba','-f','rawvideo','pipe:1'],
    { encoding: 'buffer', windowsHide: true, timeout: 8000, signal, maxBuffer: w*h*4 + 4096 },
    (err, bytes, errors) => err || errors.length || bytes.length !== w*h*4
      ? reject(new Error('invalid title')) : resolve(bytes));
    child.stdin.on('error', () => {});
    child.stdin.end(data);
  });
  return { file, pixels, current: async () => version(await stat(file)) === before };
}

export async function gradeDelivery({ shot, grades, root, entry, format, encoder, browser, renderer, size, fps, first, count, signal }) {
  if (!shot || !format.ceiling || !['h264_nvenc', 'h264_videotoolbox'].includes(encoder)) return null;
  const bits = format.ceiling.bits / 2.5;
  const gop = Math.round(fps * 2);
  const same = (a,b) => Array.isArray(a) && a.length === b?.length && a.every((v,i) => v === b[i]);
  if (!Number.isFinite(bits) || bits < 2e6 || bits > 120e6) return null;
  for (const quality of ['high','standard']) {
    const expected = mp4ChipDelivery(encoder, bits, { gop, quality });
    if (!same(expected.video,format.video) || !same(expected.ceiling?.video,format.ceiling.video)) continue;
    const slices = gradeSlices(shot, fps, first, count);
    if (!slices) return null;
    const mixed = slices.some(s => s.clip.style || s.overlay);
    const display = async stream => {
      const kind = lookKind(stream);
      if (!kind || (!mixed && kind.matrix !== 'bt2020nc')) return null;
      const name = await learnedLook(browser, kind, '', { renderer });
      return name ? join(looksDir(), name) : null;
    };
    const parts = [];
    let bytes = 0;
    const cards = new Map();
    for (const { clip, a, b, from, overlay } of slices) {
      signal?.throwIfAborted();
      const file = fileOf(root, entry, srcHref(clip.src));
      const luts = lutsOf(clip).map(lut => fileOf(root, entry, srcHref(lut)));
      const grade = !luts.length ? { file, luts } : grades.find(g => g.file === file && same(luts, g.luts) && !g.treat);
      if (!grade) return null;
      const plan = await planGradeDelivery(grade, root, { size, fps, from, count: b - a, encoder, signal, display });
      if (!plan || (bytes += plan.tableBytes) > 64 * 1024 ** 2) return null;
      let layer;
      if (overlay) {
        const path = fileOf(root, entry, srcHref(overlay));
        layer = cards.get(path);
        if (!layer) {
          // Bound decoded RGBA even on long sequences of distinct cards.
          if ((cards.size + 1) * size.w * size.h * 4 > 96 * 1024 ** 2) return null;
          layer = await title(path, size, signal);
          if (!layer) return null;
          cards.set(path, layer);
        }
      }
      parts.push({ a, b, from, plan, layer });
    }
    return { device: parts[0].plan.device, parts, quality: quality === 'high' ? 1 : 2, bits, gop,
      key: parts.map(({ a, b, from, plan, layer }) => [a, b, from, plan.key, layer?.file ?? null]),
      overlays: [...cards.keys()],
      async encode({ plan, layer }, path, options) {
        if (layer && !await layer.current()) return false;
        const ready = await plan.encode(path, { ...options, overlay: layer?.pixels });
        return ready && (!layer || await layer.current());
      } };
  }
  return null;
}
