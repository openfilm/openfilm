// Direct delivery is a whole-video decision. Keep the film's normal audio,
// manifest and output handling. Only replace the picture of an unambiguous
// sequence of full-frame shots with identical playback and source clocks.
import { execFile } from 'node:child_process';
import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { learnedLook, looksDir } from './browser-color.mjs';
import { fileOf } from 'openfilm/kernel/media-links';
import { mp4ChipDelivery } from 'openfilm/kernel/encoders';
import { planGradeDelivery } from 'openfilm/kernel/seekable';
import { kindOf, lutsOf, readFilmFile, srcHref } from './film-doc.mjs';

export class GradeDeliveryError extends Error {}

export function gradeShot(text) {
  if (!text || !/<video\b/i.test(text) ||
      /<(?:script|link|style|iframe|track|svg|object|base|canvas)\b|\bon\w+\s*=|<(?!video\b)[^>]+\bstyle\s*=/i.test(text)) return null;
  let parsed;
  try { parsed = readFilmFile(text); } catch { return null; }
  const { doc, problems } = parsed;
  if (!doc || problems.length || doc.tracks.some(track => track.hidden || track.captions)) return null;
  const visual = doc.tracks.flatMap(track => track.clips).filter(c => kindOf(c) !== 'sound');
  let overlay;
  if (visual.length >= 2 && kindOf(visual[0]) === 'still') {
    const image = visual.shift();
    if (!/\.png$/i.test(image.src) || (image.at ?? 0) !== 0 || image.time?.length !== 2 || image.time[0] !== 0
        || !Object.keys(image).every(k => ['src','id','time','at'].includes(k))
        || doc.tracks.some(track => track.clips.includes(image) && track.clips.some(c => kindOf(c) === 'video'))) return null;
    overlay = image;
  }
  if (!visual.length || visual.some(c => kindOf(c) !== 'video'
    || (c.style && (!lutsOf(c).length || !/^\s*--of-lut\s*:\s*(?:url\([^)]+\)\s*)+;?\s*$/i.test(c.style)))
    || !Object.keys(c).every(k => ['src','id','time','at','volume','style'].includes(k)))) return null;
  return { clips: visual.sort((a, b) => (a.at ?? 0) - (b.at ?? 0)), overlay };
}

// Intersect in integer frames. Never round a dissolve, gap, hold or
// fractional source trim to a nearby hard cut. A full-length shot can
// omit its end because the packet check also proves source coverage.
export function gradeSlices({ clips, overlay }, fps, first, count) {
  const end = first + count;
  if (overlay && end - 1 >= overlay.time[1] * fps) return null;
  const slices = [];
  let cursor = first;
  for (const clip of clips) {
    const at = (clip.at ?? 0) * fps;
    const start = (clip.time?.[0] ?? 0) * fps;
    const stop = clip.time?.[1] == null ? Infinity : clip.time[1] * fps;
    if (at >= end || at + stop - start <= first) continue;
    if (![at, start].every(Number.isSafeInteger) || (stop !== Infinity && !Number.isSafeInteger(stop))) return null;
    const a = Math.max(first, at), b = Math.min(end, at + stop - start);
    if (a !== cursor || b - a < 24) return null;
    slices.push({ clip, a, b, from: start + a - at });
    cursor = b;
  }
  return cursor === end && slices.length ? slices : null;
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
    const display = async hdr => {
      const kind = { source: 'video', codec: 'hevc', depth: 10, matrix: 'bt2020nc', primaries: 'bt2020',
        transfer: hdr === 'hlg' ? 'arib-std-b67' : 'smpte2084', range: 'tv' };
      const name = await learnedLook(browser, kind, '', { renderer });
      return name ? join(looksDir(), name) : null;
    };
    const parts = [];
    let bytes = 0;
    for (const { clip, a, b, from } of slices) {
      signal?.throwIfAborted();
      const file = fileOf(root, entry, srcHref(clip.src));
      const luts = lutsOf(clip).map(lut => fileOf(root, entry, srcHref(lut)));
      const grade = !luts.length ? { file, luts } : grades.find(g => g.file === file && same(luts, g.luts) && !g.steady);
      if (!grade) return null;
      const plan = await planGradeDelivery(grade, root, { size, fps, from, count: b - a, encoder, signal, display });
      if (!plan || (bytes += plan.tableBytes) > 64 * 1024 ** 2) return null;
      parts.push({ a, b, from, plan });
    }
    const layer = shot.overlay ? await title(fileOf(root, entry, srcHref(shot.overlay.src)), size, signal) : null;
    if (shot.overlay && !layer) return null;
    return { device: parts[0].plan.device, parts, quality: quality === 'high' ? 1 : 2, bits, gop,
      key: parts.map(({ a, b, from, plan }) => [a, b, from, plan.key]), overlay: layer?.file,
      async encode(plan, path, options) {
        const ready = await plan.encode(path, { ...options, overlay: layer?.pixels });
        return ready && (!layer || await layer.current());
      } };
  }
  return null;
}
