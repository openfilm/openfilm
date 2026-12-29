// @ts-check
/**
 * What Studio works out from media files, with ffmpeg and ffprobe: a video's poster, a frame at a moment (timeline
 * thumbnails), a sound's waveform, the loudness of a part of it, and any media's length and size. Each is cached in `.openfilm/cache/`, keyed by the
 * file's path, size and modification time, so a changed file is worked out again and an unchanged one never is.
 *
 * ffmpeg runs a few at a time: a project opened with fifty clips must not start fifty decoders. The editor's sound of
 * each file (soundOf) is made a few at a time of its own, so a long recording's does not hold up the thumbnails.
 */
import { execFile, spawn } from 'node:child_process';
import { parseFfprobeJson } from '../../src/ffprobe-json.mjs';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, open, readFile, rename, rm, stat } from 'node:fs/promises';
import { availableParallelism, setPriority, tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { audioChannels, audioClips, audioDirection, clipTempo, curvedSound, knowAudioChannels, mix, retuned, soundIndex } from '../../src/media-tools.mjs';
import { RATE as MIX_RATE } from '../../src/sound-engine.mjs';
import { fileOf } from '../../src/media-links.mjs';
import { hardwareDecoding } from '../../src/encoders.mjs';
import { simdPeakCounter } from '../../src/waveform-kernel.mjs';
import { heicPicture } from '../../src/heic-picture.mjs';
import { clipKind, macHeic, soundOnly } from '../../src/media-kind.mjs';
import { displayTable, hasAlpha, hdrKind, keyFrameGap } from '../../src/seekable.mjs';
import { readable } from './files.mjs';
import { simpleKeyTimes } from './media-facts.mjs';
import { pcmWindow } from './pcm-window.mjs';
import { TOOL_DIR } from './projects.mjs';
import { replaceFile, writeAtomic } from './atomic.mjs';

/**
 * A sound as a mix lays it (the film's, as its host reads it): a file's stream, from `from` to `to` (s) of it, at `at`
 * (s), its volume, speed and whether it plays backwards, whether its pitch goes with its speed, its volume over its time,
 * and what it goes through before those (src/sound-engine.mjs clipChain).
 * @typedef {{ clip: string, src: string, stream?: number, at: number, from: number, to?: number, volume: number, speed: number, curve?: [number, number][], reverse?: boolean,
 *   preservesPitch?: false, levels?: readonly (readonly [number, number, string?])[], chain?: import('../../src/sound-engine.mjs').Step[] }} MixedSound
 */

export class MediaError extends Error {
  /** @param {string} message @param {number} status */
  constructor(message, status = 422) {
    super(message);
    this.status = status;
  }
}

/** @typedef {{ size: number, busy: number, waiting: (() => void)[], timeout?: number }} Slots */
/**
 * How many ffmpeg and ffprobe run at once for what the editor is waiting on (a file's facts, a poster, a frame, a
 * strip of key frames): three, and on a machine of more cores half of them, up to six.
 * @type {Slots}
 */
const SLOTS = { size: Math.max(3, Math.min(6, Math.floor(availableParallelism() / 2))), busy: 0, waiting: [] };
/** @type {Slots} */
const SOUND_SLOTS = { size: 2, busy: 0, waiting: [] };
/** Run `tool` with `args` when one of `slots` is free; resolves with its stdout (`stderr`: its stderr) as a Buffer. */
async function tool(/** @type {'ffmpeg' | 'ffprobe'} */ name, /** @type {string[]} */ args, slots = SLOTS, stderrOut = false, low = false, /** @type {AbortSignal | undefined} */ signal = undefined) {
  signal?.throwIfAborted();
  if (slots.busy >= slots.size) await new Promise((resolve, reject) => {
    const start = () => {
      signal?.removeEventListener('abort', cancel);
      resolve(undefined);
    };
    const cancel = () => {
      const i = slots.waiting.indexOf(start);
      if (i >= 0) slots.waiting.splice(i, 1);
      reject(signal?.reason);
    };
    slots.waiting.push(start);
    signal?.addEventListener('abort', cancel, { once: true });
  });
  slots.busy++;
  try {
    signal?.throwIfAborted();
    return await new Promise((resolve, reject) => {
      const child = execFile(name, args, { encoding: 'buffer', maxBuffer: 64 << 20, windowsHide: true, timeout: slots.timeout, signal }, (error, stdout, stderr) => {
        if (signal?.aborted) return reject(signal.reason);
        if (!error) return resolve(stderrOut ? stderr : stdout);
        if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') {
          return reject(new MediaError(`${name} is not installed (macOS: brew install ffmpeg · Debian/Ubuntu: sudo apt install ffmpeg · Windows: winget install ffmpeg)`, 501));
        }
        reject(new MediaError(stderr.toString().trim().split('\n').pop() || error.message));
      });
      /* `low`: work nobody is waiting on (a closer strip) gives way to the editor and the person's other apps */
      if (low) try { if (child.pid) setPriority(child.pid, 10); } catch { /* left as it is */ }
    });
  } finally {
    slots.busy--;
    slots.waiting.shift()?.();
  }
}

/** The cache key of a file at `rel` of this size and time (ms): it changes when the file does. */
const keyOf = (/** @type {string} */ rel, /** @type {number} */ size, /** @type {number} */ mtimeMs) => createHash('sha1').update(`${rel}\0${size}\0${Math.round(mtimeMs)}`).digest('hex').slice(0, 20);

/** The file, and the cache key that changes when it does. */
async function source(/** @type {string} */ root, /** @type {string} */ rel) {
  const abs = readable(root, rel);
  const info = await stat(abs).catch(() => null);
  if (!info?.isFile()) throw new MediaError(`${rel} is not there`, 404);
  return { abs, key: keyOf(rel, info.size, info.mtimeMs) };
}

/**
 * A folder under `root`, made when it is not there yet; `root` itself never is. A project or a library that was moved
 * away, or whose disk was taken out, while something was being made of one of its files would else stand where it was
 * again, empty, and be taken for the one there was.
 * @param {string} root @param {...string} place
 */
export async function roomIn(root, ...place) {
  let dir = root;
  for (const part of join(...place).split(sep)) {
    dir = join(dir, part);
    try { await mkdir(dir); } catch (e) {
      const { code } = /** @type {NodeJS.ErrnoException} */ (e);
      if (code === 'ENOENT') throw new MediaError(`${root} is not there`, 404);
      if (code !== 'EEXIST') throw e;
    }
  }
  return dir;
}

// Small thumbnail and probe files are often read again as the same bin scrolls into view.
// Validate the disk copy on every hit: a cache clear, replacement or revision is visible at once.
// Keep owned bytes only. An exposed image must never share storage with another request.
const SMALL_BYTES = 8 << 20;
const SMALL_ENTRIES = 2048;
/** @type {Map<string, { stamp: string, bytes: Buffer }>} */
const small = new Map();
let smallBytes = 0;
/** @param {string} file */
function dropSmall(file) {
  smallBytes -= small.get(file)?.bytes.length ?? 0;
  small.delete(file);
}
/** @param {string} file @param {import('node:fs').BigIntStats} info */
function smallCopy(file, info) {
  const stamp = [info.dev, info.ino, info.size, info.ctimeNs, info.mtimeNs].join('/');
  const old = small.get(file);
  if (old?.stamp === stamp) {
    small.delete(file);
    small.set(file, old);
    return { bytes: Buffer.from(old.bytes), stamp };
  }
  if (old) dropSmall(file);
  return { bytes: null, stamp };
}
/** @param {string} file @param {string} stamp @param {Buffer} bytes */
function keepSmall(file, stamp, bytes) {
  if (bytes.length > (256 << 10)) return bytes;
  dropSmall(file);
  while (small.size >= SMALL_ENTRIES || smallBytes + bytes.length > SMALL_BYTES) dropSmall(small.keys().next().value ?? '');
  // Avoid retaining an entire pooled slab for each small JSON file.
  const copy = Buffer.allocUnsafeSlow(bytes.length);
  bytes.copy(copy);
  small.set(file, { stamp, bytes: copy });
  smallBytes += copy.length;
  return bytes;
}
/** @param {string} file */
async function smallFile(file) {
  const info = await stat(file, { bigint: true });
  const { bytes, stamp } = smallCopy(file, info);
  return bytes ?? keepSmall(file, stamp, await readFile(file));
}

/** @type {Map<string, Promise<Buffer>>} A single reader or writer per project, source revision and output. */
const deriving = new Map();
/**
 * The bin, timeline and background scans can request an uncached result at
 * once. Join before reading the cache or taking a decoder slot. Keep the
 * entry until the atomic write finishes, including on errors. A later
 * request checks the disk again, even when the file is in the small cache.
 */
async function cached(/** @type {string} */ root, /** @type {string} */ kind, /** @type {string} */ name, /** @type {() => Promise<Buffer>} */ make, keptOnly = false) {
  const dir = join(root, TOOL_DIR, 'cache', kind);
  const file = join(dir, name);
  if (keptOnly) return smallFile(file).catch(() => { throw new MediaError('not made yet', 404); });
  const pending = deriving.get(file);
  if (pending) {
    // Images escape as mutable buffers. JSON consumers parse their own objects.
    return kind === 'posters' || kind === 'frames' ? Buffer.from(await pending) : pending;
  }
  const making = (async () => {
    try {
      if (kind === 'posters' || kind === 'frames' || kind === 'probe') return await smallFile(file);
      return await readFile(file);
    } catch (error) {
      dropSmall(file);
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw error;
    }
    const bytes = await make();
    await roomIn(root, TOOL_DIR, 'cache', kind);
    await writeAtomic(file, bytes);
    return bytes;
  })();
  deriving.set(file, making);
  try { return await making; }
  finally { deriving.delete(file); }
}

/**
 * The name a file's probe is kept under: a photograph's of its own (one kept before did not read its Exif, below), and
 * any other's since it says how many sounds the file has (one kept before did not).
 */
// DV and MPEG-2 often store non-square pixels. Their cached dimensions used to be the encoded raster.
const cameraContainer = (/** @type {string} */ rel) => process.platform === 'darwin' && /\.(?:dv|m2t|mpg|mpeg|mod|mkv|mov|avi)$/i.test(rel);
// Refresh opacity facts for containers that commonly store stereoscopic HEVC, and the count of sounds for those an
// iPhone's spatial sound comes in (it used to be counted, and was again by an FFmpeg 9 that names it).
const probeName = (/** @type {string} */ rel, /** @type {string} */ key) => `${key}.${/\.jpe?g$/i.test(rel) ? 6 : macHeic(rel) ? 8 : /\.(?:mov|mp4|m4v|mkv)$/i.test(rel) ? 15 : cameraContainer(rel) ? (/\.m2t$/i.test(rel) ? 11 : 10) : 7}.json`;

/** @type {Promise<Set<string> | null> | undefined} */
let decoded;
/**
 * The codecs this ffmpeg decodes, by the names ffprobe gives them (`ffmpeg -codecs`, those marked D); null when it does
 * not say. FFmpeg 9 names an iPhone's spatial sound (apple_apac) and has no decoder for it.
 */
const decodedCodecs = () => decoded ??= tool('ffmpeg', ['-hide_banner', '-codecs'])
  .then((out) => {
    const names = new Set(String(out).split('\n').flatMap((line) => /^ D[.E][VASDT][.I][.L][.S] (\S+)/.exec(line)?.[1] ?? []));
    return names.size ? names : null;
  })
  .catch(() => null);

/** A camera card can replace a movie at its old path, with its old size and modification time.
 * @param {string} root @param {string} rel @param {string} key */
function cameraRevision(root, rel, key) {
  if (process.platform === 'darwin' && /\.(?:mov|mp4|m4v)$/i.test(rel)) {
    const s = statSync(readable(root, rel), { bigint: true });
    key = createHash('sha1').update([key, s.dev, s.ino, s.ctimeNs, s.mtimeNs].join('/')).digest('hex').slice(0, 20);
  }
  return key;
}

/** @param {string} root @param {string} rel @param {string} key */
function probeFileName(root, rel, key) {
  return probeName(rel, cameraRevision(root, rel, key));
}

/**
 * Length and picture size of a media file: `{ duration (s), width, height, fps, audio, sounds, codec, pixfmt, profile,
 * level }`; a still has no duration. `sounds`: how many sounds a clip of it can play (film.html's #track=) when that is
 * more than one (a recording with the microphone and the computer's sound apart). The size is the picture as it is
 * shown: a video turned a quarter (a phone's portrait video) has its sides swapped. `codec`, `pixfmt`, `profile` and
 * `level` are its picture's (proxies.mjs tells heavy footage by them, and asks the editor whether its browser decodes
 * it). `hdr`: it is HDR footage, `hlg` or `pq`.
 * @param {string} root @param {string} rel
 */
export async function probe(root, rel) {
  return probeSource(root, rel, await source(root, rel));
}

/** @param {string} root @param {string} rel @param {Awaited<ReturnType<typeof source>>} file */
async function probeSource(root, rel, { abs, key }) {
  /* a photograph a phone took upright has its pixels on their side and an Exif that says so, which ffprobe does not
     say: its size is as it is shown, like a turned video's (kept under a name of its own: one read before was not) */
  const photo = /\.jpe?g$/i.test(rel);
  const bytes = await cached(root, 'probe', probeFileName(root, rel, key), async () => {
    if (macHeic(rel)) {
      const picture = await open(await heicPicture(root, abs), 'r');
      try {
        const { buffer, bytesRead } = await picture.read(Buffer.alloc(24), 0, 24, 0);
        if (bytesRead !== 24 || buffer.toString('ascii', 12, 16) !== 'IHDR') throw new MediaError(`invalid decoded picture for ${rel}`);
        return Buffer.from(JSON.stringify({ width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20), codec: 'heic', audio: false }));
      } finally { await picture.close(); }
    }
    const out = parseFfprobeJson((await tool('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', abs])).toString());
    const video = out.streams?.find((/** @type {{ codec_type: string, disposition?: { attached_pic?: number } }} */ s) =>
      s.codec_type === 'video' && !s.disposition?.attached_pic);
    const held = out.streams?.filter((/** @type {{ codec_type: string }} */ s) => s.codec_type === 'audio') ?? [];
    const audio = held.length > 0;
    /* up to the last one this ffmpeg decodes: the spatial sound an iPhone keeps after the stereo one is none a clip
       could play (FFmpeg before 9 has no name for it; 9 names it and has no decoder for it) */
    const decodes = held.length > 1 ? await decodedCodecs() : null;
    const sounds = held.findLastIndex((/** @type {{ codec_name?: string }} */ s) => s.codec_name && (!decodes || decodes.has(s.codec_name))) + 1;
    const legacy = cameraContainer(rel) && ['dvvideo', 'mpeg2video'].includes(video?.codec_name);
    // The raw DV demuxer can report its 60 kHz timestamp clock as the average frame rate.
    const rawRate = video?.r_frame_rate;
    let rate = video?.avg_frame_rate;
    if (legacy && rawRate && Number.parseFloat(rawRate) > 0) {
      if (video.codec_name === 'dvvideo') rate = rawRate;
      else if (rawRate !== rate && /\.m2t$/i.test(rel)) {
        // Some HDV1 tapes carry a 50 Hz transport but only 25 distinct presentation times per second.
        const [rn, rd] = String(rawRate).split('/').map(Number);
        const sample = await tool('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-read_intervals', '%+#32',
          '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'json', abs]).catch(() => null);
        const ticks = sample ? parseFfprobeJson(sample.toString()).frames?.map((/** @type {{best_effort_timestamp_time?: string}} */ frame) => Number(frame.best_effort_timestamp_time)) : null;
        // Stopping on a packet count can flush a reordered future frame across unread B-pictures.
        // Check consecutive instants well inside the bounded sample, before that flush.
        if (rd > 0 && ticks?.length >= 12 && ticks.slice(1, 9).every((/** @type {number} */ t, /** @type {number} */ i) =>
            Math.abs(t - ticks[i] - rd / rn) < 0.00005)) rate = rawRate;
      }
    }
    const [n, d] = String(rate ?? '0/1').split('/').map(Number);
    const [sarN, sarD] = String(video?.sample_aspect_ratio ?? '1:1').split(':').map(Number);
    const nonSquare = legacy && sarN > 0 && sarD > 0 && sarN !== sarD;
    const shownWidth = nonSquare ? Math.max(1, Math.round(video.width * sarN / sarD)) : video?.width;
    const duration = Number(out.format?.duration);
    const turn = Number(video?.side_data_list?.find((/** @type {{ rotation?: number }} */ s) => s.rotation != null)?.rotation ?? video?.tags?.rotate ?? 0);
    const quarter = photo ? await jpegOrientation(abs) >= 5 : Math.abs(Math.round(turn / 90)) % 2 === 1;
    return Buffer.from(JSON.stringify({
      ...(Number.isFinite(duration) && duration > 0 && !/image|png|mjpeg/.test(String(out.format?.format_name)) ? { duration } : {}),
      ...(video ? (quarter ? { width: video.height, height: shownWidth } : { width: shownWidth, height: video.height }) : {}),
      ...(nonSquare ? { codedWidth: video.width, codedHeight: video.height } : {}),
      ...(d && n ? { fps: Math.round((n / d) * 100) / 100 } : {}),
      ...(video?.codec_name ? { codec: String(video.codec_name), pixfmt: String(video.pix_fmt ?? '') } : {}),
      ...(video?.profile ? { profile: String(video.profile) } : {}),
      ...(video && hasAlpha(video) ? { alpha: true } : {}),
      ...(hdrKind(video?.color_transfer) ? { hdr: hdrKind(video.color_transfer) } : {}),
      ...(Number(video?.level) > 0 ? { level: Number(video.level) } : {}),
      audio: Boolean(audio),
      ...(sounds > 1 ? { sounds } : {}),
    }));
  });
  return JSON.parse(bytes.toString());
}

/**
 * What probing a file found, when it was probed before as it is now (its path, size and time, as `probe` keeps it);
 * null when it was not. Nothing is run: what lists a project's files does not wait for ffprobe.
 * @param {string} root @param {string} rel @param {number} size @param {number} mtimeMs
 * @returns {{ width?: number, height?: number, audio?: boolean, sounds?: number, duration?: number, codec?: string } | null}
 */
export function probedBefore(root, rel, size, mtimeMs) {
  try {
    const file = join(root, TOOL_DIR, 'cache', 'probe', probeFileName(root, rel, keyOf(rel, size, mtimeMs)));
    const info = statSync(file, { bigint: true, throwIfNoEntry: false });
    if (!info) { dropSmall(file); return null; }
    const { bytes, stamp } = smallCopy(file, info);
    return JSON.parse((bytes ?? keepSmall(file, stamp, readFileSync(file))).toString());
  } catch { return null; }
}

/**
 * A project's files (files.mjs listFiles) with each video file that is a sound alone (a song kept as an .mp4,
 * film-doc soundOnly) listed as the sound it is, `kind: 'audio'`: the media pane shows it with its waveform, and it is
 * placed as a sound. As far as probes made before tell (probedBefore); the editor probes every file it lists, and
 * tells a file it has just probed itself.
 *
 * Each video and sound probed before carries what was found (`facts`: length, size, frame rate, whether it has a
 * sound and how many): a clip of it dropped on the timeline shows its sound at once. Asked for apart, the editor's
 * probes waited behind every thumbnail in its few lanes, and a video stood without its sound for seconds.
 * @template {{ files: { path: string, kind: string, size: number, mtime: number }[] }} L @param {string} root @param {L} listing @returns {L}
 */
export function soundsOfVideoFiles(root, listing) {
  // A new project has no probes yet. Avoid a synchronous failed open and its
  // exception for every clip. Re-check on each listing so the first probe shows up.
  if (listing.files.length >= 32 && !existsSync(join(root, TOOL_DIR, 'cache', 'probe'))) return { ...listing, files: listing.files.slice() };
  return { ...listing, files: listing.files.map((f) => {
    if (f.kind !== 'video' && f.kind !== 'audio') return f;
    const found = probedBefore(root, f.path, f.size, f.mtime);
    if (!found) return f;
    const { duration, width, height, fps, audio, sounds } = /** @type {{ duration?: number, width?: number, height?: number, fps?: number, audio?: boolean, sounds?: number }} */ (found);
    const facts = { ...(duration ? { duration } : {}), ...(width ? { width } : {}), ...(height ? { height } : {}), ...(fps ? { fps } : {}),
      audio: Boolean(audio), ...(sounds && sounds > 1 ? { sounds } : {}) };
    return { ...f, ...(f.kind === 'video' && soundOnly(f.path, found) ? { kind: 'audio' } : {}), facts };
  }) };
}

/**
 * How far apart a video's key frames are (s; null when it cannot tell): what a seek in it costs (src/seekable.mjs
 * keyFrameGap). Kept with the file's probe.
 * @param {string} root @param {string} rel @returns {Promise<number | null>}
 */
export async function keyGap(root, rel) {
  return gapOf(root, await source(root, rel));
}

/** @param {string} root @param {Awaited<ReturnType<typeof source>>} file */
async function gapOf(root, { abs, key }) {
  const bytes = await cached(root, 'probe', `${key}.gop.json`, async () => Buffer.from(JSON.stringify({ gap: await keyFrameGap(abs) })));
  return JSON.parse(bytes.toString()).gap ?? null;
}

/** A path as an ffmpeg filter's option takes it: its own signs passed by the option, then by the chain it is in. */
const inFilter = (/** @type {string} */ path) => path.replaceAll('\\', '/').replace(/[:'[\],;]/g, (sign) => (sign === ':' ? '\\\\:' : sign === "'" ? "\\\\\\'" : `\\${sign}`));

/**
 * What turns a frame of HDR footage into one for the screen, as ffmpeg filters after the one that sizes it ('' for any
 * other footage): the table the film plays it through. Without it a phone's HDR video had thumbnails flatter and paler
 * than what it plays, and its color was measured on them. `mark` goes into the name such a picture is kept under. The
 * table is written beside the pictures: ffmpeg cannot read it out of the app's archive.
 * @param {string} root @param {string} rel @returns {Promise<{ turned: string, mark: string }>}
 */
async function forScreen(root, rel) {
  const hdr = /** @type {'hlg' | 'pq' | undefined} */ ((await probe(root, rel).catch(() => null))?.hdr);
  if (!hdr) return { turned: '', mark: '' };
  const table = displayTable(hdr);
  const file = join(await roomIn(root, TOOL_DIR, 'cache', 'frames'), table.name);
  if (!existsSync(file)) await writeAtomic(file, table.body);
  return { turned: `,scale=in_color_matrix=bt2020:in_range=tv:out_range=pc,format=gbrp,lut3d=file=${inFilter(file)}:interp=tetrahedral`, mark: '.sdr' };
}

/**
 * A video's or a picture's poster: one frame a second in (or its first), 480 px wide, as JPEG; as PNG when it has an
 * alpha in its pixels (a ProRes 4444, a PNG), so what it leaves clear stays clear. A picture file's is the picture
 * itself, small (the timeline draws a picture clip's cells from it: the file itself, a photograph of twelve million
 * pixels, was read and decoded whole by the editor for a cell a few dozen pixels wide, each time the project opened).
 * `keptOnly`, here and of a frame: the one made already, or an error (404): nothing is made.
 */
export async function poster(/** @type {string} */ root, /** @type {string} */ rel, keptOnly = false) {
  const { abs, key } = await source(root, rel);
  const facts = await probeSource(root, rel, { abs, key }).catch(() => null);
  const clear = macHeic(rel) || hasAlpha({ pix_fmt: facts?.pixfmt });
  const nonSquare = Number.isFinite(facts?.codedWidth);
  const as = clear ? ['-pix_fmt', 'rgba', '-vcodec', 'png'] : ['-vcodec', 'mjpeg', '-q:v', '4'];
  const still = clipKind(rel) === 'still';
  /* a picture's is kept under a name of its own: one kept before could be empty (below) */
  const camera = process.platform === 'darwin' && !still && facts?.codec === 'hevc';
  const revision = camera ? cameraRevision(root, rel, key) : key;
  const { turned, mark } = await forScreen(root, rel);
  const name = `${revision}${still ? '.p' : nonSquare ? '.display' : ''}${mark}.${clear ? 'png' : 'jpg'}`;
  return cached(root, 'posters', name, async () => {
    if (still) return stillPicture(macHeic(rel) ? await heicPicture(root, abs) : abs, rel, 480, as);
    const grab = (/** @type {string[]} */ reading) => tool('ffmpeg', ['-v', 'error', ...reading, '-i', abs, '-frames:v', '1', '-vf', `${nonSquare ? 'scale=480:2*round(240/dar),setsar=1' : 'scale=480:-2'}${turned}`, '-f', 'image2pipe', ...as, '-']);
    const frame = await grab(['-ss', '1']).catch(() => Buffer.alloc(0));
    return frame.length ? frame : grab(['-ss', '0']);
  }, keptOnly);
}

/**
 * The first page of a PDF, small, as PNG, for a tile to show what one wrote and not only that it is a PDF. The Mac
 * draws it itself; anywhere else there is none (404), and the tile stays a sheet with its type on it.
 */
export async function firstPage(/** @type {string} */ root, /** @type {string} */ rel) {
  if (process.platform !== 'darwin' || !/\.pdf$/i.test(rel)) throw new MediaError('no picture of its first page', 404);
  const { abs, key } = await source(root, rel);
  return cached(root, 'posters', `${key}.page.png`, async () => {
    const room = await mkdtemp(join(tmpdir(), 'openfilm-page-'));
    try {
      const to = join(room, 'page.png');
      await new Promise((done, failed) => { execFile('/usr/bin/sips', ['-s', 'format', 'png', '-Z', '640', abs, '--out', to], { timeout: 15_000 }, (error) => (error ? failed(error) : done(undefined))); });
      return await readFile(to);
    } finally { await rm(room, { recursive: true, force: true }).catch(() => {}); }
  });
}

/** What turns a JPEG upright, by the orientation its Exif says (2 to 8), as ffmpeg filters before the next. */
const TURNED = /** @type {Record<number, string>} */ ({ 2: 'hflip,', 3: 'hflip,vflip,', 4: 'vflip,', 5: 'transpose=0,', 6: 'transpose=1,', 7: 'transpose=3,', 8: 'transpose=2,' });

/** A JPEG's orientation as its Exif says (1 to 8); 1, as stored, when it says none or cannot be read. */
async function jpegOrientation(/** @type {string} */ abs) {
  const file = await open(abs, 'r').catch(() => null);
  if (!file) return 1;
  try {
    /* the Exif is in a segment before the picture's data, at most 64 KB, after at most a few others */
    const { buffer, bytesRead } = await file.read(Buffer.alloc(262144), 0, 262144, 0);
    const b = buffer.subarray(0, bytesRead);
    if (b.readUInt16BE(0) !== 0xffd8) return 1;
    for (let i = 2; b[i] === 0xff && b[i + 1] !== 0xda && b[i + 1] !== 0xd9; i += 2 + b.readUInt16BE(i + 2)) {
      if (b[i + 1] !== 0xe1 || b.toString('latin1', i + 4, i + 10) !== 'Exif\0\0') continue;
      const tiff = i + 10;
      const little = b.toString('latin1', tiff, tiff + 2) === 'II';
      const u16 = (/** @type {number} */ at) => (little ? b.readUInt16LE(at) : b.readUInt16BE(at));
      const ifd = tiff + (little ? b.readUInt32LE(tiff + 4) : b.readUInt32BE(tiff + 4));
      for (let n = u16(ifd), entry = ifd + 2; n > 0; n -= 1, entry += 12) {
        if (u16(entry) === 0x0112) return u16(entry + 8) >= 1 && u16(entry + 8) <= 8 ? u16(entry + 8) : 1;
      }
      return 1;
    }
  } catch { /* cut short, or not as a JPEG is written: as stored */ } finally {
    await file.close().catch(() => {});
  }
  return 1;
}

/**
 * A still picture made `w` px wide, as `as` says (a poster, a frame the person's agent looks at); one narrower than
 * that stays as wide as it is: made larger it is only a bigger file, and looks out of focus to who measures it
 * (library-looks.mjs). A picture has one
 * frame, at no moment: sought (even to 0), a JPEG gives none (ffmpeg 8), and what was kept was an empty file. A
 * photograph is turned as its Exif says, as a browser shows it: said here, since an ffmpeg before 7 does not turn it by
 * itself. Refused when nothing could be read, so no empty picture is kept.
 * @param {string} abs @param {string} rel @param {number} w @param {string[]} as
 */
async function stillPicture(abs, rel, w, as) {
  const turned = /\.jpe?g$/i.test(rel) ? TURNED[await jpegOrientation(abs)] ?? '' : null;
  const made = await tool('ffmpeg', ['-v', 'error', ...(turned == null ? [] : ['-noautorotate']), '-i', abs, '-frames:v', '1',
    '-vf', `${turned ?? ''}scale='trunc(min(iw,${w})/2)*2':-2`, '-f', 'image2pipe', ...as, '-']);
  if (!made.length) throw new MediaError(`no picture could be read from ${rel}`);
  return made;
}

/**
 * The input options that decode a video's picture on the graphics chip, where that is the faster way to its
 * thumbnails; none where the processor is. Measured on Apple silicon, 4K: an HEVC file's key frames come 1.4 times
 * sooner from the chip, a frame deep in a long group of pictures twice, the whole file three times; H.264 is the other
 * way round (the processor decodes it on every core, the chip at a few times the speed it plays), so it and every
 * other codec stay on the processor. What the chip cannot take, ffmpeg decodes on the processor by itself.
 * @param {string} root @param {string} rel @returns {Promise<string[]>}
 */
async function chipDecoding(root, rel) {
  const codec = (await probe(root, rel).catch(() => null))?.codec;
  return codec === 'hevc' ? hardwareDecoding().catch(() => []) : [];
}

/** The frame of a video at `ms`, `width` px wide (the timeline's thumbnails), or a picture's (the agent looks at). */
export async function frame(/** @type {string} */ root, /** @type {string} */ rel, /** @type {number} */ ms, /** @type {number} */ width, /** @type {string | null} */ lighter = null, keptOnly = false) {
  if (!(Number.isFinite(ms) && ms >= 0)) throw new MediaError('which moment?', 400);
  const w = Math.max(32, Math.min(1280, Math.round(width / 2) * 2 || 160));
  const { abs, key } = await source(root, rel);
  /* a picture is the same at every moment (stillPicture): one kept at each width, under a name of its own, since one
     kept before was sought and empty (a cover's picture the agent was to look at, 2026-11-30) */
  if (clipKind(rel) === 'still') return cached(root, 'frames', `${key}-${w}.p.jpg`, async () => stillPicture(macHeic(rel) ? await heicPicture(root, abs) : abs, rel, w, ['-vcodec', 'mjpeg', '-q:v', '5']), keptOnly);
  const { turned, mark } = await forScreen(root, rel);
  const cut = (/** @type {string} */ from, /** @type {string[]} */ decoding = []) => tool('ffmpeg', [
    '-v', 'error', ...decoding, '-ss', String(ms / 1000), '-i', from, '-frames:v', '1', '-vf', `scale=${w}:-2${turned}`, '-f', 'image2pipe', '-vcodec', 'mjpeg', '-q:v', '5', '-',
  ]);
  /* from the file itself, on the graphics chip where that is the faster way (chipDecoding), else by the processor */
  const own = async () => {
    const chip = await chipDecoding(root, rel);
    return chip.length ? cut(abs, chip).catch(() => cut(abs)) : cut(abs);
  };
  /* `lighter`: a copy of the file with the same frames at the same times, smaller and with key frames close together
     (the preview's proxy): a frame is cut from it several times sooner (a seek decodes from the key frame before it),
     and is the same picture at a thumbnail's size; from the file itself when that fails */
  // Opposite sides of a frame boundary can round to the same millisecond.
  // A proxy request must also never provide pixels to an original-only caller.
  const variant = lighter ? `.${createHash('sha1').update(lighter).digest('hex').slice(0, 20)}` : '';
  return cached(root, 'frames', `${key}-${ms}-${w}${variant}${mark}.jpg`, async () => {
    if (lighter) {
      const picture = await cut(lighter).catch(() => null);
      // FFmpeg can exit successfully with zero frames at a truncated proxy's tail.
      if (picture?.length) return picture;
    }
    return own();
  }, keptOnly);
}

/*
 * A video's strip: pictures from all along it, in one image, made by one run of ffmpeg and kept. The timeline draws a
 * clip's thumbnails from its file's strip at once (as an editor does, from the pictures it keeps of each recording),
 * at any zoom and through any trim, split or move, where each cell was a frame of its own to ask for and to cut: a
 * file opened, sought and decoded for every one, two at a time, and a row stood empty or borrowed until they came.
 * The frames asked for one by one (frame) still come after, where a cell stands between two of the strip's pictures.
 *
 * A file's key frames are read without decoding anything between them, in a fraction of a second however long it is:
 * where they are as close as the pictures wanted, they are the strip. Where they are further apart (a generated clip
 * with a single one, a screen recording), they are its first strip, there at once, and a closer one is made behind
 * it by decoding the whole file, one such file at a time at low priority; whoever asked is told a closer one is coming.
 */
/** A strip's pictures: at most STRIP_MOST, no closer than STRIP_STEP (s), each inside a STRIP_SIDE box (two device
    pixels to a timeline cell's px), STRIP_COLS to a row. */
const STRIP_MOST = 120, STRIP_STEP = 0.5, STRIP_SIDE = 160, STRIP_COLS = 12;
/** How much decoding a closer strip may cost, in 1080p frames (ten minutes of 1080p at 30 a second): past that a
    file keeps its key frames' strip, and the frames asked for one by one fill in. */
const STRIP_DECODE_MOST = 20_000;
/** Closer strips are made one at a time, apart from everything else ffmpeg is asked: each decodes a whole file. */
/** @type {Slots} */
const STRIP_SLOTS = { size: 1, busy: 0, waiting: [] };
/** Hard cuts in one source range, in source seconds. Decode at the original cadence, but compare
 * small RGB pictures so a color change with little change in brightness is still visible. Only cut
 * timestamps leave FFmpeg. Share the single background strip slot for these full decodes.
 * @param {string} root @param {string} rel @param {number} from @param {number} to
 * @returns {Promise<number[]>}
 */
export async function sceneCuts(root, rel, from, to) {
  if (!Number.isFinite(from) || from < 0 || !Number.isFinite(to) || to <= from) {
    throw new MediaError('Expected a video range in seconds', 400);
  }
  const { abs } = await source(root, rel);
  const output = await tool('ffmpeg', [
    '-v', 'error', '-nostdin', '-threads', '2', '-filter_threads', '1', '-ss', String(from), '-t', String(to - from),
    '-i', abs, '-map', '0:v:0', '-an', '-sn', '-dn', '-vf',
    "scale=160:90:flags=area,format=rgb24,select='gt(scene,0.30)',metadata=mode=print:key=lavfi.scene_score:file=-",
    '-fps_mode', 'passthrough', '-f', 'null', '-',
  ], STRIP_SLOTS, false, true);
  const times = [];
  for (const match of output.toString().matchAll(/\bpts_time:(\S+)/g)) {
    const at = from + Number(match[1]);
    if (at > from && at < to) times.push(at);
  }
  return times;
}

/** @typedef {{ cols: number, rows: number, w: number, h: number, times: number[] }} StripIndex its grid, each picture's size, and each one's moment in the file (ms), in the grid's order */
/** @typedef {{ index: StripIndex, picture: string, part: 'keys' | 'all', closer: boolean }} Strip `part`: of its key frames alone, or all it will ever be; `closer`: a closer one is being made */
/** @type {Map<string, Promise<{ index: StripIndex, picture: string }>>} strips being made, by their picture's file */
const stripping = new Map();
/** @type {Set<string>} closer strips that could not be made (by their picture's file): not tried again this launch */
const stripFailed = new Set();

/** A strip kept at `picture` with its index at `list`; null when it is not (the index is written last). */
const keptStrip = async (/** @type {string} */ picture, /** @type {string} */ list) => {
  /* an index cut short (a disk that filled, a folder synced halfway) is no index: the strip is made again */
  const index = await readFile(list, 'utf8').then((t) => /** @type {StripIndex} */ (JSON.parse(t))).catch(() => null);
  return index && Array.isArray(index.times) && existsSync(picture) ? { index, picture } : null;
};

/**
 * Make one strip of `abs` into `picture` and `list`: `keys`, of its key frames alone (no closer than `step` s);
 * else of every frame decoded, at low priority in a line of its own.
 * @param {string} abs @param {string} rel @param {string} picture @param {string} list
 * @param {{ step: number, w: number, h: number, rows: number, turned: string }} plan its grid, and what turns HDR footage for the screen (forScreen) @param {boolean} keys
 * @param {string[]} [chip] the input options that decode it on the graphics chip, where that is the faster way
 */
function makeStrip(abs, rel, picture, list, plan, keys, chip = []) {
  let making = stripping.get(picture);
  if (making) return making;
  making = (async () => {
    const part = `${picture}.${process.pid}.part.jpg`;
    const most = STRIP_COLS * plan.rows;
    const drawn = `scale=${plan.w}:${plan.h}${plan.turned},tile=${STRIP_COLS}x${plan.rows}`;
    const run = (/** @type {string[]} */ reading, /** @type {string} */ select, slots = SLOTS, low = false) => tool('ffmpeg', ['-hide_banner', '-nostdin', '-y', '-v', 'info', ...reading, '-i', abs, '-an', '-sn', '-dn',
      '-vf', `select='${select}',showinfo,${drawn}`, '-frames:v', '1', '-fps_mode', 'passthrough', '-q:v', '5', '-update', '1', part], slots, true, low);
    /* the first picture, then each one at least a step (less a tenth: frames are not on the step) after the last */
    const apart = `isnan(prev_selected_t)+gte(t-prev_selected_t\\,${(plan.step * 0.9).toFixed(4)})`;
    /* each picture's moment as the filter says it passed (showinfo), in the grid's order */
    const said = (/** @type {Buffer} */ log) => [...log.toString().matchAll(/Parsed_showinfo[^\n]*pts_time:\s*(-?[\d.]+)/g)]
      .map((m) => Math.max(0, Math.round(Number(m[1]) * 1000))).slice(0, most);
    try {
      /** @type {number[]} */
      let times = [];
      if (keys) {
        /* its key frames alone, left unread by the file's reader (`-discard`): read so, the decoder says a key frame's
           moment wrong (up to a few frames off), so the moments are the file's own list of them, and the ones drawn
           are picked from that list by their place in it */
        const { picked, times: moments } = await stripKeys(abs, plan.step * 0.9, most);
        const unread = ['-discard:v', 'nokey', '-skip_frame', 'nokey'];
        const these = picked.map((i) => `eq(n\\,${i})`).join('+');
        /* as many pictures as were picked, or the list is not of the frames the decoder gives (a key frame the file
           says to leave out, another stream than the one ffmpeg reads): each would stand at another one's moment */
        const ran = picked.length
          ? await (chip.length ? run([...chip, ...unread], these).catch(() => run(unread, these)) : run(unread, these))
            .then((log) => said(log).length === picked.length, () => false)
          : false;
        if (ran) times = moments;
        /* a file whose key frames cannot be listed or read apart: decoded as they come, the others skipped, each at
           the moment the decoder says (right, read so) */
        else times = said(await run(['-skip_frame', 'nokey'], apart));
      } else {
        /* every frame: on the chip where that is faster; else without what a small picture does not show (the loop
           filter), nor the frames nothing is built on */
        const light = () => run(['-skip_loop_filter', 'all', '-skip_frame', 'noref'], apart, STRIP_SLOTS, true).catch(() => run([], apart, STRIP_SLOTS, true));
        times = said(await (chip.length ? run(chip, apart, STRIP_SLOTS, true).catch(light) : light()));
      }
      if (!times.length || !existsSync(part)) throw new MediaError(`${rel}: no picture could be read from it`, 422);
      await replaceFile(part, picture);
      /** @type {StripIndex} */
      const index = { cols: STRIP_COLS, rows: Math.ceil(times.length / STRIP_COLS), w: plan.w, h: plan.h, times };
      await writeAtomic(list, Buffer.from(JSON.stringify(index)));
      return { index, picture };
    } finally {
      await rm(part, { force: true }).catch(() => {});
    }
  })().finally(() => stripping.delete(picture));
  stripping.set(picture, making);
  return making;
}

/**
 * Match the same interval test as a sequential walk. A camera recording may have a key
 * frame at every sample, so find each next frame directly in its presentation order.
 * @param {string} abs @param {number} step @param {number} most
 */
export async function stripKeys(abs, step, most) {
  let keys = await simpleKeyTimes(abs).catch(() => null);
  if (!keys) {
    const at = await keyTimes(abs).catch(() => /** @type {number[]} */ ([]));
    keys = { length: at.length, time: i => at[i] };
  }
  /** @type {number[]} */
  const picked = [], times = [];
  for (let i = 0; i < keys.length && picked.length < most;) {
    picked.push(i);
    const time = keys.time(i);
    times.push(Math.max(0, Math.round(time * 1000)));
    let hi = keys.length;
    i++;
    while (i < hi) {
      const mid = Math.floor((i + hi) / 2);
      if (keys.time(mid) - time >= step) hi = mid;
      else i = mid + 1;
    }
  }
  return { picked, times };
}

/**
 * When each key frame of a video's picture is (s), in order: the file's own list, read without decoding anything.
 * Streams ffprobe's packet output line by line so long high-fps recordings do not buffer megabytes of CSV in memory.
 * @param {string} abs @returns {Promise<number[]>}
 */
export async function keyTimes(abs) {
  if (SLOTS.busy >= SLOTS.size) await new Promise((r) => SLOTS.waiting.push(() => r(undefined)));
  SLOTS.busy++;
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time,flags', '-of', 'csv=p=0', abs],
        { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      /** @type {number[]} */
      const out = [];
      let tail = '';
      let err = '';
      const pushLine = (/** @type {string} */ line) => {
        if (!line) return;
        const comma = line.indexOf(',');
        if (comma < 0) return;
        const flags = line.slice(comma + 1).trim();
        /* `K`: a key frame; `D` after it: one the file says to leave out (before an edit's start), which is decoded and not given */
        if (!flags.startsWith('K') || flags[1] === 'D') return;
        const t = Number(line.slice(0, comma));
        if (Number.isFinite(t)) out.push(t);
      };
      child.stdout.on('data', (/** @type {Buffer} */ chunk) => {
        const text = tail + chunk.toString('utf8');
        const lines = text.split('\n');
        tail = lines.pop() ?? '';
        for (const line of lines) pushLine(line);
      });
      child.stderr.on('data', (/** @type {Buffer} */ chunk) => { err = (err + chunk.toString('utf8')).slice(-8192); });
      child.on('error', (e) => {
        if (/** @type {NodeJS.ErrnoException} */ (e).code === 'ENOENT') {
          return reject(new MediaError('ffprobe is not installed (macOS: brew install ffmpeg · Debian/Ubuntu: sudo apt install ffmpeg · Windows: winget install ffmpeg)', 501));
        }
        reject(new MediaError(e.message));
      });
      child.on('close', (code) => {
        pushLine(tail);
        if (code === 0) resolve(out.sort((a, b) => a - b));
        else reject(new MediaError(err.trim().split('\n').pop() || `ffprobe exited with code ${code}`));
      });
    });
  } finally {
    SLOTS.busy--;
    SLOTS.waiting.shift()?.();
  }
}

/**
 * The strip of video `rel` as it is now: the one of all it will ever be when that is made (or its key frames are it),
 * else the one of its key frames, made at once, a closer one begun behind it.
 * @param {string} root @param {string} rel @returns {Promise<Strip>}
 */
export async function strip(root, rel) {
  const { abs, key } = await source(root, rel);
  const { turned, mark } = await forScreen(root, rel);
  const dir = join(root, TOOL_DIR, 'cache', 'strips');
  const all = { picture: join(dir, `${key}.2${mark}.jpg`), list: join(dir, `${key}.2${mark}.json`) };
  const whole = await keptStrip(all.picture, all.list);
  if (whole) return { ...whole, part: 'all', closer: false };
  const facts = await probeSource(root, rel, { abs, key });
  const seconds = Number(facts.duration), width = Number(facts.width), height = Number(facts.height);
  if (!(seconds > 0 && width > 0 && height > 0)) throw new MediaError(`${rel} has no moving picture`, 422);
  const most = Math.max(1, Math.min(STRIP_MOST, Math.round(seconds / STRIP_STEP)));
  const even = (/** @type {number} */ n) => Math.max(2, Math.round(n / 2) * 2);
  const k = STRIP_SIDE / Math.max(width, height);
  const plan = { step: seconds / most, w: even(width * k), h: even(height * k), rows: Math.ceil((most + 1) / STRIP_COLS), turned };
  const gap = await gapOf(root, { abs, key }).catch(() => null);
  const chip = facts.codec === 'hevc' ? await hardwareDecoding().catch(() => []) : [];
  await roomIn(root, TOOL_DIR, 'cache', 'strips');
  /* its key frames are as close as the pictures wanted: they are all its strip will ever be */
  if (gap != null && gap <= plan.step * 2) return { ...await makeStrip(abs, rel, all.picture, all.list, plan, true, chip), part: 'all', closer: false };
  const keys = { picture: join(dir, `${key}.2k${mark}.jpg`), list: join(dir, `${key}.2k${mark}.json`) };
  const first = await keptStrip(keys.picture, keys.list) ?? await makeStrip(abs, rel, keys.picture, keys.list, plan, true, chip);
  /* a closer one, of every frame, where decoding the whole file is not too much; made behind, and kept for next time */
  const decoding = seconds * (Number(facts.fps) > 0 ? Number(facts.fps) : 30) * ((width * height) / (1920 * 1080));
  const closer = decoding <= STRIP_DECODE_MOST && !stripFailed.has(all.picture);
  if (closer) void makeStrip(abs, rel, all.picture, all.list, plan, false, chip).catch(() => {
    if (stripFailed.size >= 512) stripFailed.delete(stripFailed.keys().next().value ?? '');
    stripFailed.add(all.picture);
  });
  return { ...first, part: 'keys', closer };
}

/** Where a strip's picture is kept: of its key frames (`keys`), or all it will ever be; null when not made. */
export async function stripPicture(/** @type {string} */ root, /** @type {string} */ rel, /** @type {'keys' | 'all'} */ part) {
  const { key } = await source(root, rel);
  const { mark } = await forScreen(root, rel);
  const picture = join(root, TOOL_DIR, 'cache', 'strips', `${key}.${part === 'keys' ? '2k' : '2'}${mark}.jpg`);
  return existsSync(picture) ? picture : null;
}

/** Keep a compact overview for long files. At close zoom, read only the chunks on screen. */
const PEAKS_PER_SECOND = 40;
const DETAIL_PEAKS_PER_SECOND = 1000;
const WAVE_CHUNK_SECONDS = 15;
const RATE = 24000;

/** Version the on-disk format together with the ahead queue and mixes. */
const waveName = (/** @type {string} */ key, index = 0, /** @type {number | null} */ chunk = null) =>
  `v4-${key}${index ? `.a${index}` : ''}${chunk == null ? '' : `.chunk${chunk}`}.json`;

/**
 * A sound's waveform (or a video's sound). `stream`: which of the file's sounds, from 1 (film.html's #track=).
 * `chunk`: a zero-based slice in source time. Without it the overview tells the client how to ask for detail.
 * @param {string} root @param {string} rel @param {number} [stream]
 * @param {{ soon?: boolean, chunk?: number | null }} [options]
 */
export async function waveform(root, rel, stream = 1, { soon = false, chunk = null } = {}) {
  if (chunk != null && (!Number.isSafeInteger(chunk) || chunk < 0 || !Number.isSafeInteger(chunk * WAVE_CHUNK_SECONDS))) {
    throw new MediaError('Invalid waveform chunk', 400);
  }
  const { abs, key } = await source(root, rel);
  const index = soundIndex(stream);
  const name = waveName(key, index, chunk);
  const id = join(root, TOOL_DIR, 'cache', 'waves', name);
  /* asked for now: one to be made ahead and still waiting its turn (soundAhead) is made now instead */
  if (!soon) ahead.waiting = ahead.waiting.filter((w) => w.id !== id);
  const bytes = await cached(root, 'waves', name, async () => {
    if (index && index >= ((await probe(root, rel)).sounds ?? 1)) throw new MediaError(`${rel} has no sound ${stream}`, 404);
    /* read as ffmpeg writes it: a two-hour recording is never held in memory whole. The file's first sound (or its
       numbered one), as the film plays it: ffmpeg would otherwise take the one of most channels */
    // MP3 and AAC frames can depend on earlier frames. Decode a second of lead-in, then trim it on output.
    const start = (chunk ?? 0) * WAVE_CHUNK_SECONDS;
    const seek = start ? ['-ss', String(start - 1)] : [];
    const trim = chunk == null ? [] : ['-ss', start ? '1' : '0', '-t', String(WAVE_CHUNK_SECONDS)];
    // Match playback's source clock, including silence before a delayed audio track.
    // With input seeking FFmpeg already rebases timestamps to the start of the lead-in.
    const align = audioDirection({ from: 0, reverse: false });
    const wave = await streamedPeaks(['-v', 'error', '-nostdin', ...seek, '-i', abs, ...trim, '-map', `0:a:${index}`, '-vn', '-af', align, '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'],
      soon ? SOON_SLOTS : SLOTS, soon, chunk == null ? PEAKS_PER_SECOND : DETAIL_PEAKS_PER_SECOND);
    return Buffer.from(JSON.stringify(chunk == null ? { ...wave, chunkSeconds: WAVE_CHUNK_SECONDS } : wave));
  });
  return JSON.parse(bytes.toString());
}

/** The lane of the waveforms made ahead: one at a time, behind the editor's own work and the person's other apps. @type {Slots} */
const SOON_SLOTS = { size: 1, busy: 0, waiting: [] };
/** The files whose sound is made ready ahead, smallest first, and whether one is being made. @type {{ waiting: { root: string, rel: string, id: string, size: number }[], busy: boolean }} */
const ahead = { waiting: [], busy: false };

/**
 * Make what the editor wants of the sound in `rel` (its first) ahead, before anyone asks: its waveform, and the copy
 * the preview plays (soundOf). For a file just imported: a clip of it put on the timeline shows its sound at once, and
 * is heard as soon as it plays. One file at a time, smallest queued files first, its waveform at a low priority; one
 * whose waveform is asked for meanwhile is made at once instead (waveform).
 * @param {string} root @param {string} rel
 */
export function soundAhead(root, rel) {
  let info;
  try { info = statSync(readable(root, rel)); } catch { return; }
  if (!info.isFile()) return;
  const id = join(root, TOOL_DIR, 'cache', 'waves', waveName(keyOf(rel, info.size, info.mtimeMs)));
  if (existsSync(id) || deriving.has(id) || ahead.waiting.some((w) => w.id === id)) return;
  const entry = { root, rel, id, size: info.size };
  const at = ahead.waiting.findIndex((w) => w.size > entry.size);
  if (at < 0) ahead.waiting.push(entry);
  else ahead.waiting.splice(at, 0, entry);
  void nextAhead();
}

async function nextAhead() {
  if (ahead.busy) return;
  const next = ahead.waiting.shift();
  if (!next) return;
  ahead.busy = true;
  try {
    await waveform(next.root, next.rel, 1, { soon: true });
    await soundOf(next.root, next.rel);
  } catch { /* made when it is asked for, or said then */ }
  ahead.busy = false;
  void nextAhead();
}

/** Sounds of a mix are named from the project's top (a page there names them so). */
const TOP = '';

/**
 * A compound clip's waveform, mixed on the source timeline so every use can trim its own slice.
 * @param {string} root @param {MixedSound[]} sounds @param {number} duration
 */
export async function mixedWaveform(root, sounds, duration) {
  const clips = audioClips(root, TOP, sounds).filter((clip) => clip.at < duration && clip.volume > 0);
  if (!clips.length) return { duration, peaks: [] };
  const versions = await Promise.all([...new Set(clips.map((clip) => clip.file))].map(async (file) => {
    const info = await stat(file);
    return [file, info.size, info.mtimeMs];
  }));
  const key = createHash('sha256').update(JSON.stringify([duration, clips, versions])).digest('hex').slice(0, 24);
  const name = waveName(`mix-${key}`);
  const bytes = await cached(root, 'waves', name, async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'openfilm-wave-'));
    const pcm = join(scratch, 'mix.pcm');
    try {
      await mix(clips, duration, pcm, ['-ac', '1', '-ar', String(RATE), '-f', 's16le']);
      // A mix is rendered as a whole. Keep fine peaks for short mixes without scaling long mixes up unboundedly.
      const peaks = peakCounter(duration <= 60 ? DETAIL_PEAKS_PER_SECOND : duration <= 300 ? 200 : PEAKS_PER_SECOND);
      for await (const piece of createReadStream(pcm)) peaks.add(piece);
      return Buffer.from(JSON.stringify(peaks.done()));
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
  return JSON.parse(bytes.toString());
}

/**
 * How loud the film's sound is as mixed (EBU R128): `{ lufs, peak }` of the sounds the preview plays, added together
 * as a render adds them, before any loudness target or limiter (`lufs` null: silence). What the preview turns the
 * mix by so it is heard at the loudness the film is delivered at. Kept by the sounds and their files' versions.
 * @param {string} root @param {MixedSound[]} sounds @param {number} duration
 * @returns {Promise<{ lufs: number | null, peak: number | null }>}
 */
export async function mixLoudness(root, sounds, duration) {
  await knowAudioChannels(sounds.flatMap((s) => { try { return [{ file: fileOf(root, TOP, s.src), stream: s.stream }]; } catch { return []; } }));
  const clips = audioClips(root, TOP, sounds).filter((clip) => clip.at < duration && clip.volume > 0);
  if (!clips.length) return { lufs: null, peak: null };
  const versions = await Promise.all([...new Set(clips.map((clip) => clip.file))].map(async (file) => {
    const info = await stat(file);
    return [file, info.size, info.mtimeMs];
  }));
  const name = `mix-${createHash('sha256').update(JSON.stringify([duration, clips, versions])).digest('hex').slice(0, 24)}.json`;
  const bytes = await cached(root, 'loudness', name, async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'openfilm-mix-'));
    const wav = join(scratch, 'mix.wav');
    try {
      /* 32-bit float: sounds added together pass full scale, and are measured as they are */
      await mix(clips, duration, wav, ['-c:a', 'pcm_f32le']);
      const log = (await tool('ffmpeg', ['-nostdin', '-hide_banner', '-nostats', '-i', wav, '-af', 'ebur128=peak=true', '-f', 'null', '-'], SLOTS, true)).toString();
      return Buffer.from(JSON.stringify(loudnessOf(log)));
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  });
  return JSON.parse(bytes.toString());
}

/**
 * ffmpeg's mono 16-bit samples at RATE, made into `{ duration (s), peaks }` as they come out of it (peakCounter), in
 * one of `slots`: any length of sound in the memory of one window of samples. `low`: work nobody waits on yet, behind
 * the editor and the person's other apps.
 * @param {string[]} args @param {Slots} [slots] @param {boolean} [low] @param {number} [peaksPerSecond]
 * @returns {Promise<{ duration: number, peaks: number[], peakMs: number }>}
 */
async function streamedPeaks(args, slots = SLOTS, low = false, peaksPerSecond = PEAKS_PER_SECOND) {
  if (slots.busy >= slots.size) await new Promise((r) => slots.waiting.push(() => r(undefined)));
  slots.busy++;
  try {
    return await new Promise((resolve, reject) => {
      const child = spawn('ffmpeg', ['-hide_banner', ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      if (low) try { if (child.pid) setPriority(child.pid, 10); } catch { /* left as it is */ }
      const counter = peakCounter(peaksPerSecond);
      let err = '';
      child.stdout.on('data', counter.add);
      child.stderr.on('data', (/** @type {Buffer} */ d) => { err = (err + d.toString()).slice(-4000); });
      child.on('error', (error) => reject(/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT'
        ? new MediaError('ffmpeg is not installed (macOS: brew install ffmpeg · Debian/Ubuntu: sudo apt install ffmpeg · Windows: winget install ffmpeg)', 501)
        : error));
      child.on('close', (code) => {
        if (code !== 0) return reject(new MediaError(err.trim().split('\n').pop() || `ffmpeg ended with ${code}`));
        resolve(counter.done());
      });
    });
  } finally {
    slots.busy--;
    slots.waiting.shift()?.();
  }
}

/**
 * Mono 16-bit samples at RATE, taken a piece at a time (`add`) → `{ duration (s), peaks }` (`done`): the loudest
 * sample of each window, between 0 and 1. A piece may end inside a sample: its byte waits for the next.
 */
export function peakCounter(peaksPerSecond = PEAKS_PER_SECOND) {
  return simdPeakCounter(RATE, peaksPerSecond) ?? scalarPeakCounter(peaksPerSecond);
}

/** Fine detail windows and runtimes without WebAssembly SIMD. */
export function scalarPeakCounter(peaksPerSecond = PEAKS_PER_SECOND) {
  const per = RATE / peaksPerSecond;
  /** @type {number[]} */
  const peaks = [];
  let max = 0;
  let inWindow = 0;
  let count = 0;
  /** @type {Buffer | null} */
  let half = null;
  // Five decimals distinguish every 16-bit sample from silence, including the quietest click.
  const peak = () => peaks.push(Math.round((max / 32768) * 100000) / 100000);
  return {
    add: (/** @type {Buffer} */ piece) => {
      const bytes = half ? Buffer.concat([half, piece]) : piece;
      const n = bytes.length >> 1;
      half = bytes.length & 1 ? bytes.subarray(bytes.length - 1) : null;
      for (let i = 0; i < n; i++) {
        const v = Math.abs(bytes.readInt16LE(i * 2));
        if (v > max) max = v;
        if (++inWindow === per) { peak(); max = 0; inWindow = 0; }
      }
      count += n;
    },
    done: () => {
      if (inWindow) peak();
      return { duration: count / RATE, peaks, peakMs: 1000 / peaksPerSecond };
    },
  };
}

/** Sound files small and compressed enough to be played as they are (when a browser decodes them: playsAsIs). */
const COMPACT = /\.(mp3|m4a|qta|aac|ogg|oga|opus)$/i;
const COMPACT_BYTES = 16 << 20;
/** @type {Map<string, Promise<string | null>>} copies being made, by where they go */
const makingSound = new Map();

/** Sound files no browser plays, whatever they hold: AIFF (macOS's `say` writes it), Core Audio's CAF. */
const NEVER_PLAYED = /\.(aif|aiff|aifc|caf)$/i;
/**
 * Sound files that may hold a sound no browser decodes: Apple Lossless (ALAC), as Voice Memos and QuickTime keep a
 * recording made in their lossless quality, in an .m4a or a QuickTime Audio file (.qta, Voice Memos' own since iOS 26).
 */
const MAYBE_UNDECODED = /\.(m4a|qta)$/i;
/** The sounds Chrome, Safari and Firefox decode in those. */
const DECODED_SOUNDS = new Set(['aac', 'mp3', 'opus', 'flac']);
/** @type {Map<string, Promise<boolean>>} whether a file's sound is decoded, by its cache key */
const decodedSounds = new Map();

/**
 * Whether every browser plays a sound file as it is: not AIFF or CAF, nor Apple Lossless in an .m4a or .qta (its codec
 * probed once per version of the file, then kept). The editor's mixer is given a copy of any other (soundOf), and so
 * is a preview of the file (playableSound). Anything that is not a sound file (a video, a page) is taken as played.
 * @param {string} root @param {string} rel
 */
export async function playsAsIs(root, rel) {
  if (clipKind(rel) !== 'sound') return true;
  if (NEVER_PLAYED.test(rel)) return false;
  if (!MAYBE_UNDECODED.test(rel)) return true;
  const { abs, key } = await source(root, rel);
  const id = [abs, key].join('\0');
  let known = decodedSounds.get(id);
  if (!known) {
    known = cached(root, 'probe', `${key}.sound-codec.json`, async () => {
      const out = parseFfprobeJson((await tool('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_name', '-of', 'json', abs])).toString());
      return Buffer.from(JSON.stringify({ codec: String(out.streams?.[0]?.codec_name ?? '') }));
    }).then((bytes) => {
      const { codec } = JSON.parse(bytes.toString());
      /* no sound in it at all: nothing to copy, and the mixer is told so (soundOf) */
      return !codec || DECODED_SOUNDS.has(codec);
    });
    if (decodedSounds.size >= 2048) decodedSounds.delete(decodedSounds.keys().next().value ?? '');
    decodedSounds.set(id, known);
    known.catch(() => { if (decodedSounds.get(id) === known) decodedSounds.delete(id); });
  }
  return known;
}

const PLAYABLE_DIR = join(TOOL_DIR, 'cache', 'playable');
/** @type {Map<string, Promise<string | null>>} playable copies being made, by where they go */
const makingPlayable = new Map();

/**
 * A copy of a sound file a browser plays (playsAsIs said it does not play the file as it is): a WAV in
 * `.openfilm/cache/playable/`, named by the file's version, made once; what a preview of the file plays (the projects'
 * origin, pages.mjs, and Saved's files). Null when ffmpeg cannot read it. The editor's mixer has its own (soundOf).
 * @param {string} root @param {string} rel
 */
export async function playableSound(root, rel) {
  const { abs, key } = await source(root, rel);
  const out = join(root, PLAYABLE_DIR, `${key}.wav`);
  if (existsSync(out)) return out;
  let made = makingPlayable.get(out);
  if (!made) {
    made = (async () => {
      await roomIn(root, PLAYABLE_DIR);
      const part = `${out}.part.wav`;
      try {
        await tool('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', abs, '-map', '0:a:0', '-vn', '-sn', '-dn', '-c:a', 'pcm_s16le', part], SOUND_SLOTS);
        await rename(part, out);
        return out;
      } catch {
        await rm(part, { force: true });
        return null;
      }
    })().finally(() => makingPlayable.delete(out));
    makingPlayable.set(out, made);
  }
  return made;
}

/**
 * The sound of a media file as the editor plays it, small: a compressed sound file of up to COMPACT_BYTES that every
 * browser decodes (playsAsIs) is its own; any other (a video, a WAV, a long recording, Apple Lossless) gets a copy of
 * its sound in `.openfilm/cache/audio/`, AAC in .m4a: the file's own AAC as it is, any other sound encoded at 128 kb/s,
 * stereo at most. Made once per version of the file; returns the path to play, or null when there is no sound in it.
 * Exports mix from the files themselves. `stream`: which of the file's sounds, from 1 (film.html's #track=): another
 * than the first always gets a copy of its own (a browser plays a file's first). `copy`: the copy whatever the file is
 * (the mixer asks for it when its browser did not decode the file as it is).
 * @param {string} root @param {string} rel @param {number} [stream]
 * @param {[number, number]} [reverse] The source interval to cache in reverse order, starting at time zero in the copy.
 * @param {{ copy?: boolean, curve?: import('../../src/media-tools.mjs').CurvedPart }} [how] `curve`: the part a clip plays, laid over
 * its speed curve (speed-curve.mjs), as long as the clip, from time zero in the copy.
 */
export async function soundOf(root, rel, stream = 1, reverse, { copy = false, curve = undefined } = {}) {
  const { abs, key } = await source(root, rel);
  const index = soundIndex(stream);
  if (!reverse && !curve && !index && !copy && COMPACT.test(rel) && (await stat(abs)).size <= COMPACT_BYTES && await playsAsIs(root, rel)) return abs;
  const out = join(root, TOOL_DIR, 'cache', 'audio', `${key}${index ? `.a${index}` : ''}${reverse ? `.reverse-${reverse.join('-')}` : ''}${curve ? `.curve-${createHash('sha256').update(JSON.stringify(curve)).digest('hex').slice(0, 20)}` : ''}.m4a`);
  if (existsSync(out)) return out;
  let made = makingSound.get(out);
  if (!made) {
    made = (async () => {
      const facts = await probe(root, rel);
      if (!facts.audio || index >= (facts.sounds ?? 1)) return null;
      if (reverse && reverse[1] > (facts.duration ?? 0) + 0.002) throw new MediaError('the reversed sound ends past the source', 400);
      if (curve) return await curvedCopy(root, abs, index + 1, curve, out);
      const info = parseFfprobeJson((await tool('ffprobe', ['-v', 'error', '-select_streams', `a:${index}`, '-show_entries', 'stream=codec_name,channels', '-of', 'json', abs])).toString());
      const stream = info.streams?.[0] ?? {};
      const channels = Number(stream.channels) || 2;
      /* AAC is what a browser decodes everywhere: kept as it is when it is that already (no loss, no time) */
      const codec = !reverse && stream.codec_name === 'aac' && channels <= 2 ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '128k', '-ac', String(Math.min(2, channels))];
      const seek = reverse ? ['-ss', String(reverse[0]), '-t', String(reverse[1] - reverse[0])] : [];
      const filters = reverse ? ['-af', audioDirection({ from: reverse[0], to: reverse[1], reverse: true })] : [];
      await roomIn(root, TOOL_DIR, 'cache', 'audio');
      const part = `${out}.part`;
      try {
        await tool('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...seek, '-i', abs, '-map', `0:a:${index}`, '-vn', '-sn', '-dn', ...filters, ...codec, '-f', 'mp4', part], SOUND_SLOTS);
        await rename(part, out);
      } catch (e) {
        await rm(part, { force: true });
        throw e;
      }
      return out;
    })().finally(() => makingSound.delete(out));
    makingSound.set(out, made);
  }
  return made;
}

/** A clip's sound laid over its speed curve, as soundOf keeps it. @param {string} root @param {string} abs @param {number} stream @param {import('../../src/media-tools.mjs').CurvedPart} curve @param {string} out */
async function curvedCopy(root, abs, stream, curve, out) {
  await roomIn(root, TOOL_DIR, 'cache', 'audio');
  const wav = `${out}.part.wav`, part = `${out}.part`;
  try {
    await curvedSound({ ...curve, file: abs, stream }, wav);
    await tool('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-i', wav, '-c:a', 'aac', '-b:a', '192k', '-f', 'mp4', part], SOUND_SLOTS);
    await rename(part, out);
    return out;
  } finally {
    await rm(wav, { force: true });
    await rm(part, { force: true });
  }
}

/* Short speed changes should not queue behind a whole recording's AAC copy. Keep only the most recent
   cuts in memory across seeks and reloads. A trim or speed dragged in the editor leaves no files behind. */
/** @type {Slots} */
const TEMPO_SLOTS = { size: 2, busy: 0, waiting: [], timeout: 4000 };
/** How much more than a clip a copy at its speed may hold (s, as it plays): sound-engine.mjs chainReach. */
const TEMPO_ROOM = 5;
/** @typedef {{ result: Promise<Buffer | null>, controller: AbortController, users: number }} TempoJob */
/** @type {Map<string, TempoJob>} */
const preparingTempo = new Map();
/** @type {Map<string, Buffer>} */
const recentTempo = new Map();
let tempoBytes = 0;

/** One seek can drop its request while another player still needs the same cut. Stop the decoder and
 * free the pending slot immediately when the last listener leaves, even if a new seek asks again.
 * @param {string} id @param {TempoJob} job @param {AbortSignal} [signal]
 * @returns {Promise<Buffer | null>}
 */
function listenForTempo(id, job, signal) {
  job.users++;
  if (!signal) return job.result;
  return new Promise((resolve, reject) => {
    const leave = () => {
      if (--job.users === 0 && preparingTempo.get(id) === job) {
        preparingTempo.delete(id);
        job.controller.abort();
      }
      reject(signal.reason);
    };
    signal.addEventListener('abort', leave, { once: true });
    void job.result.then(resolve, reject).finally(() => signal.removeEventListener('abort', leave));
  });
}

/**
 * A short clip at the speed of the edit, its pitch intact, as a float WAV ready for the player's audio clock.
 * Leave gain and fades to the player. Use the export's source clock, trim and atempo sequence. In particular,
 * seek by decoded samples in MP3s — a byte seek in a variable-rate recording can land on another word.
 * `pitch`: how much of that speed its pitch goes with, as a tape's does (1: none of it). 30 seconds at most, and
 * TEMPO_ROOM as it plays of what is beside the clip in its file, for the processors its sound goes through.
 * @param {string} root @param {string} rel @param {number} stream
 * @param {number} from @param {number} to @param {number} speed @param {AbortSignal} [signal] @param {number} [pitch]
 */
export async function tempoSound(root, rel, stream, from, to, speed, signal, pitch = 1) {
  const length = (to - from) / speed;
  const frames = Math.round(length * MIX_RATE);
  if (!(from >= 0 && frames > 0 && speed >= 0.125 && speed <= 8 && pitch >= 0.05 && pitch <= 100 && to - from <= 30 + TEMPO_ROOM * speed && length <= 30 + TEMPO_ROOM)) {
    throw new MediaError('invalid sound tempo interval', 400);
  }
  const { abs, key } = await source(root, rel);
  signal?.throwIfAborted();
  const index = soundIndex(stream);
  if (speed === 1 && pitch === 1 && !index && /\.wav$/i.test(rel)) {
    const pcm = await pcmWindow(abs, from, frames);
    signal?.throwIfAborted();
    if (pcm) return pcm;
  }
  const id = JSON.stringify([abs, key, index, from, to, speed, pitch]);
  const hit = recentTempo.get(id);
  if (hit) {
    recentTempo.delete(id);
    recentTempo.set(id, hit);
    return hit;
  }
  const pending = preparingTempo.get(id);
  if (pending) return listenForTempo(id, pending, signal);
  if (preparingTempo.size >= 16) throw new MediaError('too many sound previews pending', 429);
  const controller = new AbortController();
  const making = (async () => {
    const facts = await probe(root, rel);
    controller.signal.throwIfAborted();
    if (!facts.audio || index >= (facts.sounds ?? 1)) return null;
    if (from >= facts.duration) throw new MediaError('sound starts past the source', 400);
    const seek = /\.mp3$/i.test(rel) ? 0 : Math.max(0, Math.floor(from) - 1);
    const start = Number((from - seek).toFixed(6)), end = Number((to - seek).toFixed(6));
    /* its pitch gone with its speed first, then what is left of the speed (the viewer's) with that pitch kept */
    const clip = { from, to: from + (to - from) / pitch, speed: speed / pitch, at: 0 };
    const filter = `atrim=start=${start}:end=${end},${audioDirection({ from, to }, start)}${pitch === 1 ? '' : `,${retuned(pitch)}`}${clipTempo(clip)}` +
      `,aformat=sample_rates=${MIX_RATE}:channel_layouts=mono|stereo,atrim=end_sample=${frames}`;
    const raw = await tool('ffmpeg', ['-v', 'error', '-nostdin', '-threads', '1', '-vn', ...(seek ? ['-ss', String(seek)] : []),
      '-i', abs, '-map', `0:a:${index}`, '-af', filter, '-map_metadata', '-1', '-bitexact', '-c:a', 'pcm_f32le', '-f', 'wav', 'pipe:1'], TEMPO_SLOTS, false, false, controller.signal);
    /* A pipe cannot seek back to fill in the two WAV lengths. Match the mix's zero padding if atempo
       runs short, but let the player fall back if the cut was too short to stretch at all. */
    const data = raw.indexOf('data');
    if (data < 0 || data + 8 >= raw.length) throw new MediaError('sound too short to stretch', 400);
    const stride = raw.readUInt16LE(32);
    if (stride !== 4 && stride !== 8) throw new MediaError('unexpected sound preview format');
    const size = data + 8 + frames * stride;
    const wav = raw.length === size ? raw : Buffer.alloc(size);
    if (wav !== raw) raw.copy(wav);
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.writeUInt32LE(wav.length - data - 8, data + 4);
    recentTempo.set(id, wav);
    tempoBytes += wav.length;
    for (const [old, bytes] of recentTempo) {
      if (tempoBytes <= (16 << 20) && recentTempo.size <= 128) break;
      recentTempo.delete(old);
      tempoBytes -= bytes.length;
    }
    return wav;
  })().finally(() => {
    if (preparingTempo.get(id)?.controller === controller) preparingTempo.delete(id);
  });
  const job = { controller, result: making, users: 0 };
  preparingTempo.set(id, job);
  return listenForTempo(id, job, signal);
}

/**
 * The loudness of the part of a media file's sound from `from` to `to` (its own seconds; no `to`: to its end), as
 * EBU R128 measures it: `{ lufs, peak }`, the integrated loudness (LUFS) and the true peak (dBTP); `lufs` is null when
 * there is no sound in it. Measured as a film plays it, on two sides: a mono sound on both at its own level (3 LU
 * louder than on one), more than two brought down to them. What a clip's volume is set by to bring it to a loudness.
 * `stream`: which of the file's sounds, from 1 (film.html's #track=).
 * @param {string} root @param {string} rel @param {number} from @param {number} [to] @param {number} [stream]
 * @returns {Promise<{ lufs: number | null, peak: number | null }>}
 */
export async function loudness(root, rel, from = 0, to, stream = 1) {
  if (!(Number.isFinite(from) && from >= 0) || (to != null && !(Number.isFinite(to) && to > from))) throw new MediaError('which part? from < to, in seconds', 400);
  const { abs, key } = await source(root, rel);
  const index = soundIndex(stream);
  // Retain the old cache names for exact milliseconds. Sub-ms cuts can
  // include different audio samples, so keep the full precision there.
  const tick = (/** @type {number} */ s) => Math.round(s * 1000) / 1000 === s ? Math.round(s * 1000) : `${s}s`;
  const span = `${tick(from)}-${to == null ? 'end' : tick(to)}`;
  const bytes = await cached(root, 'loudness', `${key}${index ? `.a${index}` : ''}-${span}.v2.json`, async () => {
    const facts = await probe(root, rel);
    if (!facts.audio || index >= (facts.sounds ?? 1)) return Buffer.from(JSON.stringify({ lufs: null, peak: null }));
    await knowAudioChannels([{ file: abs, stream }]);
    const sides = audioChannels(abs, stream) === 1 ? 'pan=stereo|c0=c0|c1=c0' : 'aformat=channel_layouts=stereo';
    const part = ['-ss', String(from), ...(to == null ? [] : ['-t', String(to - from)])];
    const log = (await tool('ffmpeg', ['-nostdin', '-hide_banner', '-nostats', ...part, '-i', abs, '-map', `0:a:${index}`, '-vn', '-af', `${sides},ebur128=peak=true`, '-f', 'null', '-'], SLOTS, true)).toString();
    return Buffer.from(JSON.stringify(loudnessOf(log)));
  });
  return JSON.parse(bytes.toString());
}

/** ebur128's summary → `{ lufs, peak }`; silence (−70 LUFS, the gate) has no loudness. @param {string} log */
export function loudnessOf(log) {
  const summary = log.slice(log.lastIndexOf('Summary:'));
  const number = (/** @type {RegExp} */ re) => {
    const m = re.exec(summary);
    const v = m ? Number(m[1]) : NaN;
    return Number.isFinite(v) ? v : null;
  };
  const lufs = number(/\bI:\s+(-?[\d.]+|-inf) LUFS/);
  return { lufs: lufs != null && lufs > -70 ? lufs : null, peak: number(/\bPeak:\s+(-?[\d.]+|-inf) dBFS/) };
}
