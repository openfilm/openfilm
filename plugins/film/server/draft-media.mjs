// @ts-check
// Lossless draft-media work. All analysis covers every stored frame, including alpha=1 shadows.
import { execFile } from 'node:child_process';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { promisify } from 'node:util';
import { createHash, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative, isAbsolute, sep } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { homedir, release } from 'node:os';
import { exactRate, ffmpegRate } from '../lib/rate.mjs';
import { signature } from '../lib/render-resume.mjs';
import { cloneFile } from 'openfilm/kernel/server/clone';
const exec = promisify(execFile);
/** The versions of 剪映 installed on this Mac (Apple silicon), as each app says its own. @returns {Promise<string[]>} */
async function jianyingVersions() {
  /** @type {string[]} */
  const found = [];
  for (const base of ['/Applications', join(homedir(), 'Applications')]) for (const name of ['VideoFusion-macOS.app', 'JianyingPro.app', '剪映专业版.app']) {
    try {
      const { stdout } = await exec('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', join(base, name, 'Contents', 'Info.plist')]);
      if (stdout.trim()) found.push(stdout.trim());
    } catch { /* not this installation */ }
  }
  return found;
}

/** Whether version `v` (dotted numbers) is `least` or later. @param {string} v @param {string} least */
export const versionAtLeast = (v, least) => {
  const a = v.split('.').map(Number), b = least.split('.').map(Number);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] || 0, y = b[i] || 0;
    if (!Number.isFinite(x)) return false;
    if (x !== y) return x > y;
  }
  return true;
};

/** Only a target-editor build actually checked for RGB decode is allowed to use this profile.
 * @param {string | null} app @param {NodeJS.Platform} [platform] @param {string} [arch] */
export async function draftRgbProfile(app, platform = process.platform, arch = process.arch) {
  if (platform !== 'darwin' || arch !== 'arm64' || app !== 'jianying') return null;
  return (await jianyingVersions()).includes('11.8.0') ? 'jianying-macos-11.8.0-rgb-tv2' : null;
}

/** QuickTime Animation's RGBA path, checked by native editor readback in 剪映 11.8.0 for the Mac (Apple silicon) and
 * taken by every later one: an editor plays a codec it once played (a later 剪映 that did not would be said here).
 * @param {string | null} app @param {NodeJS.Platform} [platform] @param {string} [arch] */
export async function draftRleProfile(app, platform = process.platform, arch = process.arch) {
  if (platform !== 'darwin' || arch !== 'arm64' || app !== 'jianying') return null;
  return (await jianyingVersions()).some((v) => versionAtLeast(v, '11.8.0')) ? 'jianying-macos-11.8-rle-v2' : null;
}

/** Keep a single transparent material while reusing unchanged regions between frames. Never publish a larger
 * representation or one that changes a pixel, sample time, or sound stream. An unsupported encoder keeps PNG.
 * @param {string} file @param {{fps:number,signal:AbortSignal}} options */
export async function compactDraftPng(file, { fps, signal }) {
  const temporary = `${file}.rle.mov`;
  const sample = `${file}.png-sample.mov`;
  const rate = exactRate(fps), before = (await stat(file)).size;
  const probe = async (/** @type {string} */ path) => parseFfprobeJson((await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=codec_name,width,height:packet=pts_time,duration_time', '-of', 'json', path], { signal, maxBuffer: 32 << 20, windowsHide: true })).stdout);
  const pixels = async (/** @type {string} */ path) => (await exec('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-threads', '2', '-i', path,
    '-map', '0:v:0', '-vf', `fps=${ffmpegRate(rate)},format=rgba`, '-f', 'hash', '-hash', 'sha256', '-'], { signal, windowsHide: true })).stdout.trim();
  try {
    const original = await probe(file);
    const sourceCodec = original.streams?.[0]?.codec_name;
    if (!['png', 'qtrle'].includes(sourceCodec) || original.packets?.length < 12) return null;
    let codec = 'qtrle';
    if (sourceCodec === 'qtrle') {
      // Estimate PNG on a short middle sample before spending a full second encode on photographic frames.
      // The full candidate still has to earn its bytes and pass every pixel and timestamp below.
      const n = original.packets.length, take = Math.min(12, n), from = Math.floor((n - take) / 2);
      await exec('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-threads', '2', '-i', file,
        '-an', '-vf', `trim=start_frame=${from}:end_frame=${from + take},setpts=PTS-STARTPTS,format=rgba`,
        '-frames:v', String(take), '-fps_mode', 'passthrough', '-c:v', 'png', '-compression_level', '3', '-pred', 'sub', '-threads', '2', sample], { signal, windowsHide: true });
      if ((await stat(sample)).size * n / take < before * 0.9) codec = 'png';
    }
    await exec('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-threads', '2', '-i', file,
      '-map', '0:v:0', '-map', '0:a?', '-vf', codec === 'png' ? 'format=rgba' : 'format=argb', '-fps_mode', 'passthrough', '-c:v', codec,
      ...(codec === 'png' ? ['-compression_level', '3', '-pred', 'sub'] : ['-g', String(Math.max(1, Math.round(fps * 10)))]),
      '-threads', '2', '-enc_time_base', `${rate.den}:${rate.num}`,
      '-bsf:v', `setts=duration=1/((${ffmpegRate(rate)})*TB)`, '-c:a', 'copy', temporary], { signal, windowsHide: true });
    const after = (await stat(temporary)).size;
    if (after >= before * 0.9) return null;
    const made = await probe(temporary);
    const clock = (/** @type {any} */ p) => [Number(p.pts_time), Number(p.duration_time)].map((v) => Math.round(v * 1e6));
    if (made.streams?.[0]?.width !== original.streams[0].width || made.streams?.[0]?.height !== original.streams[0].height
      || made.packets?.length !== original.packets.length
      || made.packets.some((/** @type {any} */ p, /** @type {number} */ i) => JSON.stringify(clock(p)) !== JSON.stringify(clock(original.packets[i])))
      || await pixels(file) !== await pixels(temporary)) return null;
    await replace(temporary, file, signal);
    return { codec, before, after };
  } catch (e) {
    if (signal.aborted || /ENOSPC|no space left on device/i.test(String(e))) throw e;
    return null;
  } finally { await Promise.all([temporary, sample].map((path) => rm(path, { force: true }))); }
}

/** @type {Promise<string> | null} */
let premultiplying = null;
/**
 * The filters that multiply each pixel's color by its alpha: in 16 bits, so an opaque pixel keeps its color exactly
 * (ffmpeg's 8-bit premultiply divides by 256, a step darker), then said to be straight again. FFmpeg 8 marks multiplied
 * frames so, and an encoder that stores straight alpha (PNG) divides them back; one before it neither marks nor
 * divides, and has no such setting.
 * @returns {Promise<string>}
 */
export function premultiplyFilter() {
  return premultiplying ??= exec('ffmpeg', ['-hide_banner', '-h', 'filter=setparams'], { windowsHide: true, timeout: 10_000 })
    .then(({ stdout }) => /\balpha_mode\b/.test(stdout), () => false)
    .then((marks) => `format=gbrap16le,premultiply=inplace=1,${marks ? 'setparams=alpha_mode=straight,' : ''}format=rgba`);
}

/** @typedef {{from:number,to:number,opaque:boolean,suffix:string}} DraftPart */
/** @param {string} file @param {string} suffix */
export const draftPartPath = (file, suffix) => file.replace(/\.mov$/i, `${suffix}.mov`);

/** PNG alpha runs and lossless RGB opaque runs. Every decoded RGBA pixel is verified before publication.
 * @param {string} file @param {{spans:{from:number,to:number,opaque:boolean}[]}} analysis
 * @param {{fps:number,frames:number,signal:AbortSignal}} options */
export async function splitDraftPng(file, analysis, { fps, frames, signal }) {
  /** @type {DraftPart[]} */ const parts = [];
  for (const span of analysis.spans) {
    const opaque = span.opaque && span.to - span.from >= fps;
    const last = parts.at(-1);
    if (last && last.opaque === opaque) last.to = span.to;
    else parts.push({ ...span, opaque, suffix: parts.length ? `.part-${parts.length}` : '' });
  }
  if (parts.length < 2 || parts.length > 16 || !parts.some((p) => p.opaque) || parts[0].from !== 0 || parts.at(-1)?.to !== frames) return null;
  const rate = ffmpegRate(exactRate(fps));
  const temps = parts.map((_, i) => `${file}.split-${i}.mov`);
  const graph = (/** @type {DraftPart} */ p) => `fps=${rate},trim=start_frame=${p.from}:end_frame=${p.to},setpts=PTS-STARTPTS`;
  const pixels = async (/** @type {string} */ path, /** @type {string} */ filter, /** @type {number} */ count) => (await exec('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-threads', '2', '-i', path,
    '-map', '0:v:0', '-vf', `${filter},format=rgba`, '-frames:v', String(count), '-f', 'hash', '-hash', 'sha256', '-'], { signal, windowsHide: true })).stdout.trim();
  let accepted = false;
  try {
    for (const [i, part] of parts.entries()) {
      const count = part.to - part.from;
      // This editor build contracts RGB tagged full-range a second time. Its tested TV flag retains the RGB
      // samples (verified below) and avoids that decode bug. Never apply this profile to unverified editors.
      const codec = part.opaque ? ['-vf', `${graph(part)},format=rgb24`, '-c:v', 'libx264rgb', '-preset', 'veryfast', '-crf', '0', '-colorspace', 'rgb', '-color_range', 'tv']
        : ['-vf', `${graph(part)},format=rgba`, '-c:v', 'png', '-compression_level', '3', '-pred', 'sub'];
      await exec('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-threads', '2', '-i', file, '-an', ...codec,
        '-threads', '2', '-frames:v', String(count), '-r', rate, temps[i]], { signal, windowsHide: true });
      const { stdout } = await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=nb_frames', '-of', 'csv=p=0', temps[i]], { signal, windowsHide: true });
      if (Number(stdout.trim()) !== count || await pixels(file, graph(part), count) !== await pixels(temps[i], 'setpts=PTS-STARTPTS', count)) return null;
    }
    const sizes = await Promise.all(temps.map((p) => stat(p)));
    if (sizes.reduce((n, s) => n + s.size, 0) >= (await stat(file)).size * 0.9) return null;
    // Retain the full original until all parts pass. Export staging owns these names and is swept on cancellation.
    for (let i = 1; i < parts.length; i++) await replace(temps[i], draftPartPath(file, parts[i].suffix), signal);
    await replace(temps[0], file, signal);
    accepted = true;
    return parts;
  } catch (e) {
    if (signal.aborted || /ENOSPC|no space left on device/i.test(String(e))) throw e;
    return null; // Unsupported encoder, an exactness failure, or an unprofitable representation keeps the PNG.
  } finally {
    await Promise.all(temps.map((p) => rm(p, { force: true })));
    if (!accepted) await Promise.all(parts.slice(1).map((p) => rm(draftPartPath(file, p.suffix), { force: true })));
  }
}

/** @typedef {{ x: number, y: number, w: number, h: number }} Crop */
/* a 4:2:0 picture wants even dimensions: a frame drawn at an odd size loses its last column or row (render's encode) */
const EVEN = 'crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0';
/** Scan exact alpha, never a downscaled estimate. @param {string} file @param {AbortSignal} signal @param {number} [fps] */
export async function draftAlpha(file, signal, fps = 30) {
  const clock = exactRate(fps).fps;
  // Work on the gray mask alone on Windows. Measure alpha > 0 before inversion. Afterwards
  // blackframe counts 255-alpha < 1 and truncates its percentage, so even one 254 prevents 100.
  const scan = async (/** @type {boolean} */ mask) => {
    const filters = mask ? 'bbox=min_val=0,negate,blackframe=amount=0:threshold=1' : 'signalstats,bbox=min_val=0';
    const { stdout } = await exec('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-threads', '2', '-i', file, '-map', '0:v:0',
      ...(mask ? ['-filter_threads', '1'] : []), '-vf', `${EVEN},format=rgba,alphaextract,${filters},metadata=print:file=-`, '-f', 'null', '-'],
      { signal, maxBuffer: 256 << 20, windowsHide: true });
    return { stdout, metric: mask ? /lavfi\.blackframe\.pblack=(\d+)/ : /lavfi\.signalstats\.YMIN=(\d+)/, full: mask ? 100 : 255 };
  };
  const windows = process.platform === 'win32';
  const { stdout, metric, full } = await scan(windows).catch((error) => {
    if (!windows || signal.aborted || !/No such filter: ['"]?(negate|blackframe)\b/i.test(error.stderr)) throw error;
    return scan(false);
  });
  /** @type {{ opaque: boolean, from: number, to: number }[]} */
  const spans = [];
  let x1 = Infinity, y1 = Infinity, x2 = -1, y2 = -1, frames = 0;
  for (const block of stdout.split(/(?=frame:\d)/)) {
    if (!block.startsWith('frame:')) continue;
    const value = metric.exec(block);
    if (!value) throw new Error('draft alpha analysis missed a frame');
    const opaque = Number(value[1]) === full;
    const time = /pts_time:([\d.e+-]+)/.exec(block);
    const at = time ? Math.round(Number(time[1]) * clock) : frames;
    const last = spans.at(-1);
    if (last) last.to = at;
    if (last?.opaque === opaque) last.to = at + 1;
    else spans.push({ opaque, from: at, to: at + 1 });
    frames++;
    const values = Object.fromEntries([...block.matchAll(/lavfi.bbox.(x1|x2|y1|y2|w|h)=(\d+)/g)].map((m) => [m[1], Number(m[2])]));
    if (values.w > 0 && values.h > 0) {
      x1 = Math.min(x1, values.x1); y1 = Math.min(y1, values.y1);
      x2 = Math.max(x2, values.x2); y2 = Math.max(y2, values.y2);
    }
  }
  if (!frames) throw new Error('draft alpha analysis returned no frames');
  return { frames, spans, crop: x2 >= x1 && y2 >= y1 ? { x: x1, y: y1, w: x2 - x1 + 1, h: y2 - y1 + 1 } : null };
}

/**
 * The box a draft's picture is cut to (draftAlpha's `crop`, what any frame draws): grown outwards to even offsets
 * and sizes (editors round a half-pixel placement), within the picture; null when it would keep more than 60% of it
 * (cutting saves little then).
 * @param {Crop | null} box @param {{ w: number, h: number }} size
 * @returns {Crop | null}
 */
export function draftCrop(box, size) {
  if (!box) return null;
  const x = Math.floor(box.x / 2) * 2, y = Math.floor(box.y / 2) * 2;
  const right = Math.min(size.w, Math.ceil((box.x + box.w) / 2) * 2);
  const bottom = Math.min(size.h, Math.ceil((box.y + box.h) / 2) * 2);
  const crop = { x, y, w: right - x, h: bottom - y };
  return crop.w <= 0 || crop.h <= 0 || crop.w * crop.h > size.w * size.h * 0.6 ? null : crop;
}

/** The filters that make a draft's picture of a page drawn as the browser drew it: its even size, cut to `crop`,
 * its color multiplied by its alpha where any frame lets anything through (premultiplyFilter), for `codec`.
 * @param {{ crop: Crop | null, premultiply: boolean, codec: 'png' | 'qtrle' }} how */
async function draftFilters({ crop, premultiply, codec }) {
  let pixels = premultiply ? await premultiplyFilter() : 'format=rgba';
  // Some FFmpeg builds round alpha 128 to 129 on the 16-bit round trip.
  // Keep the browser's 8-bit mask and use the higher precision only for the colors.
  if ((process.platform === 'win32' || process.platform === 'darwin') && premultiply) {
    pixels = `format=rgba,split[color][mask];[mask]alphaextract[a];[color]${pixels}[rgb];[rgb][a]alphamerge,format=rgba`;
  }
  return [EVEN, ...(crop ? [`crop=${crop.w}:${crop.h}:${crop.x}:${crop.y}:exact=1`] : []),
    pixels, ...(codec === 'qtrle' ? ['format=argb'] : [])].join(',');
}

/** The encoder's options for a draft's transparent picture. @param {'png' | 'qtrle'} codec @param {number} fps */
const draftEncoder = (codec, fps) => (codec === 'png' ? ['-c:v', 'png', '-compression_level', '3', '-pred', 'sub']
  : ['-c:v', 'qtrle', '-g', String(Math.max(1, Math.round(fps * 10)))]);

/**
 * Which of QuickTime Animation and PNG keeps a draft's transparent picture in fewer bytes, from a run of its pictures
 * (up to 30 in a row from its middle, `kept` in all) encoded both ways: Animation's first picture is whole and the
 * rest only what changed, so it is counted once for every ten seconds of pictures. PNG only when it is a tenth smaller
 * (Animation is the quicker to write and for the editor to read); PNG for fewer than 12 pictures.
 * @param {string} file @param {number} kept @param {{ fps: number, crop: Crop | null, premultiply: boolean, signal: AbortSignal }} how
 * @returns {Promise<'png' | 'qtrle'>}
 */
export async function draftCodec(file, kept, { fps, crop, premultiply, signal }) {
  if (kept < 12) return 'png';
  const take = Math.min(30, kept), from = Math.floor((kept - take) / 2);
  const sizes = async (/** @type {'png' | 'qtrle'} */ codec) => {
    const sample = `${file}.${codec}-sample.mov`;
    try {
      await exec('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-threads', '2', '-i', file, '-map', '0:v:0', '-an',
        '-vf', `trim=start_frame=${from}:end_frame=${from + take},setpts=PTS-STARTPTS,${await draftFilters({ crop, premultiply, codec })}`,
        '-frames:v', String(take), '-fps_mode', 'passthrough', ...draftEncoder(codec, fps), '-threads', '2', sample], { signal, windowsHide: true });
      const { stdout } = await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=size', '-of', 'csv=p=0', sample], { signal, windowsHide: true });
      return stdout.split('\n').map(Number).filter((n) => n > 0);
    } finally { await rm(sample, { force: true }); }
  };
  const [png, rle] = await Promise.all([sizes('png'), sizes('qtrle')]);
  return smallerDraftCodec(kept, fps, png, rle);
}

/** @param {number} kept @param {number} fps @param {number[]} png @param {number[]} rle */
function smallerDraftCodec(kept, fps, png, rle) {
  if (!png.length || !rle.length) return 'png';
  const keys = Math.ceil(kept / Math.max(1, Math.round(fps * 10)));
  const changes = rle.length > 1 ? rle.slice(1).reduce((n, b) => n + b, 0) / (rle.length - 1) : rle[0];
  const asRle = rle[0] * keys + changes * Math.max(0, kept - keys);
  const asPng = (png.reduce((n, b) => n + b, 0) / png.length) * kept;
  return asPng < asRle * 0.9 ? 'png' : 'qtrle';
}

/** @typedef {{ fps: number, crop: Crop | null, premultiply: boolean, signal: AbortSignal }} PictureOptions */

/** @param {string} from @param {string} out @param {PictureOptions} how @param {'png' | 'qtrle'} codec */
async function encodeDraftPicture(from, out, { fps, crop, premultiply, signal }, codec) {
  const rate = exactRate(fps);
  await exec('ffmpeg', ['-hide_banner', '-nostdin', '-v', 'error', '-y', '-threads', '2', '-i', from, '-map', '0:v:0',
    '-vf', await draftFilters({ crop, premultiply, codec }), '-fps_mode', 'passthrough', ...draftEncoder(codec, fps), '-threads', '2',
    '-enc_time_base', `${rate.den}:${rate.num}`, '-bsf:v', `setts=duration=1/((${ffmpegRate(rate)})*TB)`, out], { signal, windowsHide: true });
}

/**
 * When the sample spans the whole layer, encode both candidates with the final
 * clock instead of resetting PTS and encoding the winner a third time.
 * @param {string} from @param {string} out @param {PictureOptions} how @param {number} kept
 * @returns {Promise<'png' | 'qtrle' | null>}
 */
async function finishShortDraftPicture(from, out, how, kept) {
  const { fps, signal } = how;
  const files = { png: `${from}.png-sample.mov`, qtrle: `${from}.qtrle-sample.mov` };
  /** @param {string} path */
  const probe = async (path) => {
    const { stdout } = await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'packet=pts_time,duration_time,size', '-of', 'json', path], { signal, windowsHide: true });
    /** @type {{ pts_time: string, duration_time: string, size: string }[]} */
    const packets = parseFfprobeJson(stdout).packets;
    return packets.map((p) => ({ at: Number(p.pts_time), duration: Number(p.duration_time), size: Number(p.size) }));
  };
  /** @param {'png' | 'qtrle'} codec */
  const candidate = async (codec) => {
    await encodeDraftPicture(from, files[codec], how, codec);
    return probe(files[codec]);
  };
  try {
    // Wait for both writers even on cancellation, before removing either file.
    const [source, png, rle] = await Promise.allSettled([probe(from), candidate('png'), candidate('qtrle')]);
    signal.throwIfAborted();
    if (source.status !== 'fulfilled' || png.status !== 'fulfilled' || source.value.length !== kept) return null;
    // Only compare complete, frame-identical clocks. An unavailable Animation
    // encoder still leaves the independently verified PNG candidate usable.
    for (const candidate of [png, rle]) {
      if (candidate.status !== 'fulfilled') continue;
      if (candidate.value.length !== kept || candidate.value.some((p, i) =>
        p.at !== source.value[i].at || p.duration !== source.value[i].duration || !(p.duration > 0 && p.size > 0))) return null;
    }
    const codec = smallerDraftCodec(kept, fps, png.value.map((p) => p.size),
      rle.status === 'fulfilled' ? rle.value.map((p) => p.size) : []);
    await replace(files[codec], out, signal);
    return codec;
  } finally {
    await Promise.all(Object.values(files).map((file) => rm(file, { force: true })));
  }
}

/**
 * A draft's transparent picture in one pass, from a page drawn as the browser drew it with each picture kept once
 * (`from`: keepChanges' file, each picture lasting until the next): cut to `crop`, in `codec`, each picture at its
 * time, and its color multiplied by its alpha where any frame lets anything through. 剪映 and CapCut draw a video's
 * color as already multiplied (associated alpha); PNG and QuickTime Animation can't say which theirs is, and the
 * browser's frames are straight, so every half-clear pixel came out as its full color added onto what is under it: a
 * soft shadow a white glow, an antialiased edge a light rim (a user's red sticker in a white and pink halo,
 * 2026-11-28). Opaque and clear pixels stay as they were. Every picture and its time kept (said so if not); pixels
 * are not compared again here: the tests hold this pass to the pixels.
 * @param {string} from @param {string} out
 * @param {PictureOptions & ({ codec: 'png' | 'qtrle' } | { codec: 'auto', kept: number })} how
 * @returns {Promise<'png' | 'qtrle'>}
 */
export async function finishDraftPicture(from, out, how) {
  const { fps, signal } = how;
  if (how.codec === 'auto' && how.kept >= 12 && how.kept <= 30) {
    const reused = await finishShortDraftPicture(from, out, how, how.kept);
    if (reused) return reused;
  }
  const codec = how.codec === 'auto' ? await draftCodec(from, how.kept, how) : how.codec;
  const rate = exactRate(fps);
  await encodeDraftPicture(from, out, how, codec);
  const times = async (/** @type {string} */ path) => (await exec('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time',
    '-of', 'csv=p=0', path], { signal, maxBuffer: 64 << 20, windowsHide: true })).stdout.split('\n').filter(Boolean).map((t) => Math.round(Number(t) * rate.fps));
  const [a, b] = await Promise.all([times(from), times(out)]);
  if (a.length !== b.length || a.some((f, i) => f !== b[i])) throw new Error(`a draft's picture lost its frames' times (${b.length} of ${a.length} pictures)`);
  return codec;
}

/** Antivirus software can retain a just-closed MOV for a moment on Windows.
 * @param {string} from @param {string} to @param {AbortSignal} signal */
async function replace(from, to, signal) {
  for (let n = 0;; n++) {
    signal?.throwIfAborted();
    try { return await rename(from, to); }
    catch (e) { if (n >= 30 || !['EBUSY', 'EPERM', 'EACCES'].includes(/** @type {NodeJS.ErrnoException} */ (e).code ?? '')) throw e; await delay(100, undefined, { signal }); }
  }
}

/** Full content hashes, including large videos. @param {string} path @param {number} [bytes] */
async function digest(path, bytes = 0) {
  const hash = createHash('sha256');
  // Larger reads amortize Windows I/O on media. Keep the small buffer for concurrent dependency checks.
  const options = process.platform === 'win32' && bytes >= (1 << 20) ? { highWaterMark: 512 << 10 } : undefined;
  for await (const chunk of createReadStream(path, options)) hash.update(chunk);
  return hash.digest('hex');
}

/** Overlap Windows reads in bounded batches. Hash in the same order and stop at the same unreadable file.
 * @template T,V @param {T[]} items @param {(item:T) => Promise<V>} read */
async function* readInOrder(items, read) {
  if (process.platform !== 'win32') {
    for (const item of items) yield await read(item);
    return;
  }
  const width = 8;
  for (let i = 0; i < items.length; i += width) {
    const batch = await Promise.allSettled(items.slice(i, i + width).map(read));
    for (const result of batch) {
      if (result.status === 'rejected') throw result.reason;
      yield result.value;
    }
  }
}

/** The implementation itself is part of a persistent cache key, also in source checkouts without a version bump. */
export async function draftEngineVersion() {
  const hash = createHash('sha256');
  hash.update(JSON.stringify([process.platform, process.arch, release()]));
  hash.update((await exec('ffmpeg', ['-version'], { windowsHide: true, timeout: 10_000 })).stdout);
  /* the film's own code and the kernel's it draws with (the openfilm package's src/ and studio/server/) */
  const kernel = import.meta.resolve('openfilm/package.json');
  for (const base of [new URL('../lib/', import.meta.url), new URL('./', import.meta.url), new URL('src/', kernel), new URL('studio/server/', kernel)]) {
    const names = (await readdir(base)).filter((n) => (/\.(mjs|js)$/.test(n) && !n.endsWith('.test.mjs'))
      || (process.platform === 'darwin' && /^metal-(render|reader)\.swift$/.test(n))).sort();
    for await (const { name, content } of readInOrder(names, async (name) => ({ name, content: await readFile(new URL(name, base)) }))) {
      hash.update(name); hash.update(content);
    }
  }
  if (process.platform === 'darwin' && process.env.OPENFILM_INSTALL_DIR) {
    const helper = join(process.env.OPENFILM_INSTALL_DIR, 'Contents', 'Resources', 'runtime', 'openfilm-metal');
    hash.update(await digest(helper).catch(() => 'missing-metal'));
  }
  // Bundled fonts can change without a JS or package version change.
  const fonts = new URL('library/text/fonts/', kernel);
  try { for (const name of (await readdir(fonts)).sort()) hash.update(await readFile(new URL(name, fonts))); } catch { /* a distribution without bundled fonts */ }
  // Local font installation/replacement changes the renderer even when no project file changes.
  const localFonts = process.platform === 'darwin' ? [join(homedir(), 'Library', 'Fonts'), '/Library/Fonts', '/System/Library/Fonts']
    : process.platform === 'win32' ? [join(process.env.WINDIR ?? 'C:\\Windows', 'Fonts'), join(process.env.LOCALAPPDATA ?? homedir(), 'Microsoft', 'Windows', 'Fonts')]
      : ['/usr/share/fonts', join(homedir(), '.local/share/fonts'), join(homedir(), '.fonts')];
  const inspect = async (/** @type {string} */ path, depth = 0) => {
    try {
      const names = (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
      const entries = readInOrder(names, async (name) => {
        const file = join(path, name.name);
        return { name, file, s: name.isFile() ? await stat(file, { bigint: true }) : null };
      });
      for await (const { name, file, s } of entries) {
        if (name.isDirectory() && depth < 4) await inspect(file, depth + 1);
        else if (s) hash.update(`${file}:${s.size}:${s.mtimeNs}:${s.ctimeNs}:${s.ino}`);
      }
    } catch { /* a font directory that is absent or not readable */ }
  };
  for (const path of localFonts) await inspect(path);
  return `draft-png-v2:${hash.digest('hex')}`;
}

/** Successful per-clip results, not render's crash-resume chunks. @param {string} root @param {string} version */
export function draftCache(root, version) {
  const folder = join(root, '.openfilm', 'cache', 'draft-media');
  /** @type {Map<string, {stamp:string, hash:Promise<string>}>} */ const hashes = new Map();
  const hashed = (/** @type {string} */ path) => {
    const stamp = signature(path), previous = hashes.get(path);
    if (previous?.stamp === stamp) return previous.hash;
    const hash = digest(path); hashes.set(path, { stamp, hash });
    return hash;
  };
  const keyOf = (/** @type {unknown} */ descriptor) => createHash('sha256').update(JSON.stringify([version, descriptor])).digest('hex');
  return {
    keyOf,
    /** @param {string} key @param {string} destination */
    async get(key, destination) {
      /** @type {string[]} */ const copied = [];
      let restored = false;
      try {
        const entry = join(folder, key);
        const value = JSON.parse(await readFile(join(entry, 'manifest.json'), 'utf8'));
        if (value.version !== version || !Array.isArray(value.dependencies) || !value.dependencies.length || !Array.isArray(value.media) || !value.media.length
          || !value.result || !Number.isInteger(value.result.durationFrames) || value.result.durationFrames <= 0) return null;
        const crop = value.result.crop;
        if (crop != null && (!['x', 'y', 'w', 'h'].every((k) => Number.isInteger(crop[k])) || crop.x < 0 || crop.y < 0 || crop.w <= 0 || crop.h <= 0)) return null;
        const parts = value.result.parts;
        const suffixes = parts == null ? [''] : Array.isArray(parts) && parts.length >= 2 && parts.length <= 16
          && parts.every((/** @type {DraftPart} */ p, /** @type {number} */ i) => Number.isInteger(p.from) && Number.isInteger(p.to) && p.to > p.from
            && p.from === (i ? parts[i - 1].to : 0) && p.suffix === (i ? `.part-${i}` : '') && typeof p.opaque === 'boolean')
          && parts.at(-1).to === value.result.durationFrames && !crop ? parts.map((/** @type {DraftPart} */ p) => p.suffix) : null;
        if (!suffixes || value.media.length !== suffixes.length || value.media.some((/** @type {{suffix:string}} */ m, /** @type {number} */ i) => m.suffix !== suffixes[i])) return null;
        for (const dep of value.dependencies) {
          if (typeof dep.path !== 'string' || typeof dep.hash !== 'string' || await hashed(dep.path) !== dep.hash) return null;
        }
        for (const media of value.media) {
          if (typeof media.artifact !== 'string' || !/^(?:|\.part-\d+)$/.test(media.suffix) || (await stat(media.artifact)).size !== media.bytes || await digest(media.artifact, media.bytes) !== media.hash) return null;
        }
        for (const media of value.media) {
          const to = draftPartPath(destination, media.suffix);
          copied.push(to);
          await cloneFile(media.artifact, to);
          if (await digest(to, media.bytes) !== media.hash) return null;
        }
        restored = true;
        return value.result;
      } catch (e) { if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ABORT_ERR') throw e; return null; }
      finally { if (!restored) await Promise.all(copied.map((p) => rm(p, { force: true }))); }
    },
    /** No hidden media duplicate: index the completed export and clone it only when a new export asks for it.
     * @param {string} key @param {string} source @param {string[]} dependencies @param {unknown} result @param {string} [artifact] @param {string[]} [suffixes]
     * @param {ReadonlyMap<string,string>} [snapshots] */
    async put(key, source, dependencies, result, artifact = source, suffixes = [''], snapshots) {
      const entry = join(folder, key), temporary = join(entry, `manifest.${process.pid}-${randomBytes(4).toString('hex')}.json`);
      try {
        // Never retain temporary wrapper documents. The descriptor carries their stable content instead.
        const paths = [...new Set(dependencies)].filter((p) => {
          const rel = relative(root, p);
          return isAbsolute(rel) || rel === '..' || rel.startsWith(`..${sep}`) || !rel.split(sep).includes('.openfilm');
        });
        if (!paths.length) return;
        const unchanged = () => !snapshots || paths.every((p) => snapshots.get(p) === signature(p));
        if (!unchanged()) return;
        const deps = await Promise.all(paths.map(async (path) => ({ path, hash: await hashed(path) })));
        await mkdir(entry, { recursive: true });
        const media = await Promise.all(suffixes.map(async (suffix) => {
          const file = draftPartPath(source, suffix), bytes = (await stat(file)).size;
          return { suffix, artifact: draftPartPath(artifact, suffix), bytes, hash: await digest(file, bytes) };
        }));
        if (!unchanged()) return; // Never label pixels already drawn with the bytes of an edit made during export.
        await writeFile(temporary, JSON.stringify({ version, dependencies: deps, media, result }));
        await rename(temporary, join(entry, 'manifest.json'));
      } finally { await rm(temporary, { force: true }); }
    },
  };
}
