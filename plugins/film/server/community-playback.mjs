// @ts-check
/**
 * Compatibility for services without server encoding. Only a confirmed share can start a local cut.
 * The render is cut for streaming (HLS: `master.m3u8` names the
 * sizes it comes in, each size its own playlist, an init piece and 4-second pieces in fMP4, their key frames every 2
 * seconds in every size, so a player moves between sizes at any piece), a few seconds with no sound for its card
 * (`preview.mp4`), and its frames in one picture for the bar's pointer (`frames.jpg`, every `step` seconds). A size is
 * made only up to the render's own: a 720p film comes in 720p, 480p and 360p. Each at one quality, its bits at most its
 * share: never more than the render's own picture holds, all of them within what the Community takes (playbackRates).
 *
 * Made once per render: kept in Studio's folder of the project (never shared as one of its files) under the render's
 * SHA-256, and used again for the next share of the same render while every size in it is whole.
 *
 * Only the render's picture and sound: what it shows is what plays, its captions with it when they are drawn in, never
 * beside it (River, 2026-12-10: "what a person exports is a video file; it is what was exported, just a plain video
 * file").
 */
import { spawn } from 'node:child_process';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import { HttpError } from 'openfilm/kernel/server/http';

/** The sizes a film comes in, by height, and the most bits each one's picture takes (kb/s; sound is 128 kb/s in each). */
export const PLAYBACK_LADDER = [
  { height: 1080, kbps: 5000 },
  { height: 720, kbps: 2800 },
  { height: 480, kbps: 1200 },
  { height: 360, kbps: 700 },
];
const MIB = 1024 * 1024;
/** What a film is played from is at most this, all of it (@openfilm/core COMMUNITY_FILM_PLAYBACK_MAX_BYTES). */
export const PLAYBACK_MAX_BYTES = 512 * MIB;
/** The sound in each size, kb/s. */
const AUDIO_KBPS = 128;
/** Its card's few seconds, the bar's frames and the playlists, at most: kept out of what the sizes may take. */
const BESIDE_BYTES = 8 * MIB;
/** What the pieces' own boxes add, and a little more: the sizes are made to this share of what is left. */
const FILL = 0.94;
/** A size's picture is made at this quality (x264's CRF), never past its most bits: a still page takes few. */
const QUALITY = 23;
/** The fewest bits a size's picture is given, kb/s. */
const LEAST_KBPS = 120;
/** A render's own bits, a little more, are the most its largest size takes (the ladder scaled with it). */
const OWN_ROOM = 1.15;
/** A frame of the bar's picture, and how many across. */
const FRAME = { width: 160, height: 90, columns: 10 };
/** At most this many frames in the bar's picture, however long the film. */
const MAX_FRAMES = 120;
/** Where in a project it is kept: Studio's own folder, by the render's SHA-256. */
export const PLAYBACK_DIR = '.openfilm/community/playback';

/** @typedef {{ path: string, abs: string, bytes: number }} PlaybackFile */
/** @typedef {{ dir: string, files: PlaybackFile[], master: string, preview: string, frames: { path: string, step: number, width: number, height: number, columns: number, count: number } }} Playback */

/**
 * A program's output, or why it failed: run in `cwd` when given, `onLine` hearing each line it writes.
 * @param {string} program @param {string[]} args @param {{ onLine?: (line: string) => void, cwd?: string }} [o]
 */
function run(program, args, { onLine, cwd } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], ...(cwd ? { cwd } : {}) });
    let out = '', err = '', partial = '';
    child.stdout.on('data', (chunk) => {
      const text = String(chunk);
      out += text.length + out.length < 1_000_000 ? text : '';
      if (!onLine) return;
      partial += text;
      const lines = partial.split('\n');
      partial = lines.pop() ?? '';
      for (const line of lines) onLine(line);
    });
    child.stderr.on('data', (chunk) => { err = (err + String(chunk)).slice(-4000); });
    child.on('error', fail);
    child.on('close', (code) => (code === 0 ? done(out) : fail(new Error(err.trim().split('\n').slice(-3).join(' ') || `${program} ${code}`))));
  });
}

/** What a render is: its picture's size and frame rate, its length, whether it has sound.
 * @param {string} file @param {boolean} [shared] */
export async function probe(file, shared = false) {
  const inputs = shared ? ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm'] : [];
  const out = await run('ffprobe', ['-v', 'error', ...inputs, '-print_format', 'json', '-show_streams', '-show_format', file]);
  const info = /** @type {{ streams?: Array<Record<string, any>>, format?: { duration?: string } }} */ (parseFfprobeJson(String(out)));
  const video = info.streams?.find((s) => s.codec_type === 'video');
  if (!video) throw new Error('The render has no picture.');
  const [n, d] = String(video.avg_frame_rate || video.r_frame_rate || '30/1').split('/').map(Number);
  const fps = n && d ? n / d : 30;
  const audio = info.streams?.find((s) => s.codec_type === 'audio');
  /* the picture's bits: its own when the file says them, else the file's less its sound's (0: not known) */
  const whole = Number(/** @type {Record<string, any>} */ (info.format ?? {}).bit_rate) || 0;
  const kbps = (Number(video.bit_rate) || Math.max(0, whole - (Number(audio?.bit_rate) || 0))) / 1000;
  return {
    width: Number(video.width) || 1920, height: Number(video.height) || 1080, fps: Number.isFinite(fps) && fps > 0 ? fps : 30,
    seconds: Number(info.format?.duration) || 0, sound: Boolean(audio), kbps: Number.isFinite(kbps) ? kbps : 0,
  };
}

/** The sizes made of a render `height` high: those up to its own (one at its own height when it is smaller than all). @param {number} height */
export function ladderFor(height) {
  const fit = PLAYBACK_LADDER.filter((rung) => rung.height <= height);
  return fit.length ? fit : [{ height: Math.max(2, Math.floor(height / 2) * 2), kbps: 700 }];
}

/**
 * The sizes a render is made in and the most bits each one's picture may take (kb/s). The ladder up to its height
 * (ladderFor), scaled down with the render's own picture where it holds fewer bits than the largest size would take: a
 * film of a still page exported at 0.9 Mb/s was cut at 3 Mb/s in 1080p, 1353 MiB in all from a 222 MB render, and refused
 * by the Community after the whole cut (River, 2026-12-11). Then all of them, their sound with them, made to fit what the
 * Community takes (PLAYBACK_MAX_BYTES) for the film's length: lowered together, the largest sizes left out where they
 * would go under a quarter (a long film plays in fewer, smaller sizes, but plays on a slow connection). A film too long
 * to fit even in one size is said before anything is made.
 * @param {{ height: number, seconds: number, kbps?: number, sound?: boolean }} render
 * @returns {{ height: number, kbps: number }[]}
 */
export function playbackRates({ height, seconds, kbps = 0, sound = true }) {
  let rungs = ladderFor(height);
  const own = kbps > 0 ? Math.min(1, (kbps * OWN_ROOM) / rungs[0].kbps) : 1;
  rungs = rungs.map((rung) => ({ height: rung.height, kbps: Math.max(LEAST_KBPS, Math.round(rung.kbps * own)) }));
  /* what all the sizes may take together, kb/s */
  const room = (((PLAYBACK_MAX_BYTES - BESIDE_BYTES) * 8) / 1000 / Math.max(1, seconds)) * FILL;
  for (;;) {
    const heard = sound ? AUDIO_KBPS * rungs.length : 0;
    const seen = rungs.reduce((sum, rung) => sum + rung.kbps, 0);
    const f = Math.min(1, (room - heard) / seen);
    const fitted = rungs.map((rung) => ({ height: rung.height, kbps: Math.floor(rung.kbps * f) }));
    const enough = fitted.every((rung) => rung.kbps >= LEAST_KBPS);
    if (enough && (f >= 0.25 || rungs.length === 1)) return fitted;
    if (rungs.length === 1) {
      const most = Math.floor(((PLAYBACK_MAX_BYTES - BESIDE_BYTES) * 8 * FILL) / 1000 / (LEAST_KBPS + (sound ? AUDIO_KBPS : 0)) / 3600 * 10) / 10;
      throw new HttpError(422, `This film is too long to be played in the Community: what it is played from is at most ${PLAYBACK_MAX_BYTES / MIB} MiB, about ${most} hours of it.`,
        { code: 'playback-long', detail: String(most) });
    }
    /* the largest left out: the others, each its share of more, still play where a connection is slow */
    rungs = rungs.slice(1);
  }
}

/** Every file below `dir`, by its path in it. @param {string} dir @returns {Promise<PlaybackFile[]>} */
async function filesIn(dir) {
  /** @type {PlaybackFile[]} */
  const out = [];
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name === 'made.json' || entry.name.startsWith('.')) continue;
    const abs = join(entry.parentPath, entry.name);
    out.push({ path: relative(dir, abs).split(sep).join('/'), abs, bytes: (await stat(abs)).size });
  }
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

/** The names a playlist lists (its lines that are not tags): each size's playlist in a master, the pieces in a size's. @param {string} text */
const listedIn = (text) => text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));

/** A name a player reaches from beside its playlist: below it, `/` between folders (never `\`), no scheme. @param {string} name */
const reachable = (name) => Boolean(name) && !name.includes('\\') && !name.startsWith('/') && !/^[a-z][a-z0-9+.-]*:/i.test(name)
  && !name.split('/').some((part) => part === '..' || part === '');

/**
 * Whether a cut in `dir` can be played: its master names each size by a reachable name, and each size's playlist is
 * there with its init piece and every piece it lists. A player missing one cannot start: a film shared from Windows went
 * up without its init pieces (ffmpeg had written them outside the folder) and could not be played in the Community.
 * @param {string} dir @param {string} [master]
 */
export async function playbackWhole(dir, master = 'master.m3u8') {
  const sizes = listedIn(await readFile(join(dir, master), 'utf8').catch(() => ''));
  if (!sizes.length) return false;
  for (const size of sizes) {
    if (!reachable(size)) return false;
    const text = await readFile(join(dir, ...size.split('/')), 'utf8').catch(() => null);
    if (text === null) return false;
    const init = [...text.matchAll(/#EXT-X-MAP:URI="([^"]*)"/g)].map((m) => m[1]);
    const pieces = listedIn(text);
    const beside = size.split('/').slice(0, -1);
    if (!init.length || !pieces.length) return false;
    if (![...init, ...pieces].every((name) => reachable(name) && existsSync(join(dir, ...beside, ...name.split('/'))))) return false;
  }
  return true;
}

/** @type {Map<string, { promise: Promise<Playback>, progress: number, hear: Set<(p: number) => void> }>} each playback being made, by its folder */
const making = new Map();

/**
 * The playback of a project's render, made now or found made: `sha256` is the render's (what it is kept under).
 * `onProgress` hears how far it is, 0 to 1. One already being made for that render (begun as Publish opened, or by
 * another share) is waited for, not begun again.
 * @param {string} root @param {string} render @param {string} sha256 @param {{ onProgress?: (p: number) => void, signal?: AbortSignal }} [o]
 * @returns {Promise<Playback>}
 */
export async function filmPlayback(root, render, sha256, { onProgress = () => {} } = {}) {
  const dir = join(root, ...PLAYBACK_DIR.split('/'), sha256.slice(0, 32));
  let run = making.get(dir);
  if (!run) {
    /** @type {{ promise: Promise<Playback>, progress: number, hear: Set<(p: number) => void> }} */
    const begun = { promise: Promise.resolve(/** @type {Playback} */ (/** @type {unknown} */ (null))), progress: 0, hear: new Set() };
    begun.promise = makePlayback(dir, render, (p) => { begun.progress = p; for (const hear of begun.hear) hear(p); }).finally(() => making.delete(dir));
    making.set(dir, begun);
    run = begun;
  }
  onProgress(run.progress);
  run.hear.add(onProgress);
  try { return await run.promise; } finally { run.hear.delete(onProgress); }
}

/** Whether the playback of this render is being made now, and how far (0 to 1); null when it is not. @param {string} root @param {string} sha256 */
export function playbackMaking(root, sha256) {
  return making.get(join(root, ...PLAYBACK_DIR.split('/'), sha256.slice(0, 32)))?.progress ?? null;
}

/**
 * The playback made before in `dir`, while whole (one cut by an older OpenFilm on Windows lacks its init pieces); null
 * when there is none to use. @param {string} dir @returns {Promise<Playback | null>}
 */
async function keptPlayback(dir) {
  const before = await readFile(join(dir, 'made.json'), 'utf8').then((t) => /** @type {Omit<Playback, 'dir' | 'files'>} */ (JSON.parse(t)), () => null);
  if (!before) return null;
  const files = await filesIn(dir).catch(() => []);
  /* one larger than the Community takes (cut by an older OpenFilm at the ladder's whole bit rates) is cut again */
  if (files.reduce((sum, f) => sum + f.bytes, 0) > PLAYBACK_MAX_BYTES) return null;
  return files.some((f) => f.path === before.master) && files.some((f) => f.path === before.preview) && await playbackWhole(dir, before.master) ? { ...before, dir, files } : null;
}

/** Whether the playback of this render was made before and can be used as it is. @param {string} root @param {string} sha256 */
export async function playbackMade(root, sha256) {
  return Boolean(await keptPlayback(join(root, ...PLAYBACK_DIR.split('/'), sha256.slice(0, 32))));
}

/**
 * The playback made in `dir`, or found made there. @param {string} dir @param {string} render @param {(p: number) => void} onProgress
 * @returns {Promise<Playback>}
 */
async function makePlayback(dir, render, onProgress) {
  const madeFile = join(dir, 'made.json');
  /* made before for this render: used again */
  const kept = await keptPlayback(dir);
  if (kept) { onProgress(1); return kept; }
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  render = resolve(render);
  const info = await probe(render);
  const seconds = info.seconds || 1;
  const fps = Math.min(60, Math.round(info.fps * 1000) / 1000);
  const rungs = playbackRates({ height: info.height, seconds, kbps: info.kbps, sound: info.sound });
  /* every size from the one picture: scaled, its frame rate at most 60 (30 for the small ones), key frames every 2 s */
  const filters = [`[0:v]split=${rungs.length}${rungs.map((_, i) => `[s${i}]`).join('')}`,
    ...rungs.map((rung, i) => `[s${i}]scale=-2:${rung.height}:flags=bicubic,fps=${rung.height <= 480 ? Math.min(30, fps) : fps},format=yuv420p[o${i}]`)];
  const args = ['-v', 'error', '-y', '-nostats', '-progress', 'pipe:1', '-i', render, '-filter_complex', filters.join(';')];
  /* each size at one quality, its bits never past its most (capped CRF): what is still takes few, what moves no more than
     its share (at a set bit rate, every second took its bits, a still page as much as a chase) */
  rungs.forEach((rung, i) => {
    args.push('-map', `[o${i}]`);
    args.push(`-c:v:${i}`, 'libx264', `-maxrate:v:${i}`, `${rung.kbps}k`, `-bufsize:v:${i}`, `${rung.kbps * 2}k`);
  });
  if (info.sound) rungs.forEach(() => args.push('-map', '0:a:0'));
  args.push('-crf', String(QUALITY), '-preset', 'veryfast', '-profile:v', 'high', '-force_key_frames', 'expr:gte(t,n_forced*2)', '-sc_threshold', '0');
  if (info.sound) args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000');
  /*
   * Written from inside the folder, by names with `/` alone: ffmpeg puts each size's init piece beside its playlist by
   * the last `/` in the playlist's path, and names each size in the master by its path from there. With Windows paths
   * (`\`) the init pieces went to ffmpeg's own folder, never shared, and the master said `v0\index.m3u8`.
   */
  /* nor does it say what the render says of itself: a film brought in may name where it was filmed */
  args.push('-map_metadata', '-1', '-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod', '-hls_flags', 'independent_segments', '-hls_segment_type', 'fmp4',
    '-hls_fmp4_init_filename', 'init.mp4', '-hls_segment_filename', 'v%v/seg_%05d.m4s', '-master_pl_name', 'master.m3u8',
    '-var_stream_map', rungs.map((_, i) => (info.sound ? `v:${i},a:${i}` : `v:${i}`)).join(' '), 'v%v/index.m3u8');
  await run('ffmpeg', args, {
    cwd: dir,
    onLine: (line) => {
      const m = /^out_time_us=(\d+)/.exec(line);
      if (m) onProgress(Math.min(0.9, (Number(m[1]) / 1e6 / seconds) * 0.9));
    },
  });
  /* a few seconds for its card: from a fifth of the way in, no sound, small */
  const from = seconds > 10 ? Math.round(seconds * 0.2 * 10) / 10 : 0;
  await run('ffmpeg', ['-v', 'error', '-y', '-ss', String(from), '-t', '6', '-i', render, '-an', '-vf', 'scale=-2:360:flags=bicubic,fps=30,format=yuv420p',
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-map_metadata', '-1', '-movflags', '+faststart', join(dir, 'preview.mp4')]);
  onProgress(0.95);
  /* its frames in one picture: every `step` seconds, at most MAX_FRAMES */
  const step = Math.max(1, Math.ceil(seconds / MAX_FRAMES));
  const count = Math.max(1, Math.floor(seconds / step) + 1);
  const rows = Math.ceil(count / FRAME.columns);
  await run('ffmpeg', ['-v', 'error', '-y', '-i', render, '-vf',
    `fps=1/${step},scale=${FRAME.width}:${FRAME.height}:force_original_aspect_ratio=decrease,pad=${FRAME.width}:${FRAME.height}:(ow-iw)/2:(oh-ih)/2,tile=${FRAME.columns}x${rows}`,
    '-frames:v', '1', '-q:v', '5', join(dir, 'frames.jpg')]);
  const made = { master: 'master.m3u8', preview: 'preview.mp4', frames: { path: 'frames.jpg', step, ...FRAME, count } };
  const files = await filesIn(dir);
  if (!files.some((f) => f.path === 'master.m3u8') || !(await playbackWhole(dir))) throw new Error('The film could not be cut for streaming.');
  const bytes = files.reduce((sum, f) => sum + f.bytes, 0);
  if (bytes > PLAYBACK_MAX_BYTES) throw new HttpError(422, `What the film is played from came to ${Math.ceil(bytes / MIB)} MiB; the Community takes at most ${PLAYBACK_MAX_BYTES / MIB} MiB.`,
    { code: 'playback-large', detail: `${Math.ceil(bytes / MIB)} MiB` });
  await writeFile(madeFile, `${JSON.stringify(made, null, 2)}\n`);
  onProgress(1);
  return { ...made, dir, files };
}

/* ── a render too large to send, made smaller ───────────────────────────────── */

/** A smaller render is made to this share of what a render may be: the box and the encoder's swing kept in it. */
const SMALLER_FILL = 0.85;
/** The most bits a smaller render's picture takes, kb/s, by its height: a film to keep and download, well above what
 * streaming takes (PLAYBACK_LADDER), well below what an export at its best quality takes. */
const SMALLER_KBPS = [{ height: 2160, kbps: 40_000 }, { height: 1440, kbps: 24_000 }, { height: 1080, kbps: 14_000 }, { height: 720, kbps: 8_000 }, { height: 0, kbps: 5_000 }];
/** Its sound, kb/s. */
const SMALLER_AUDIO_KBPS = 192;
/** Fewer bits than this for its picture and it is no longer the film: such a render is said to be too long. */
const SMALLER_LEAST_KBPS = 800;
/** Where in a project it is kept: Studio's own folder (never shared as one of the project's files). */
export const SMALLER_DIR = '.openfilm/community/render';

/**
 * The most bits a smaller render's picture takes (kb/s): what its height takes (SMALLER_KBPS), less where its length
 * would take it past `maxBytes`. Throws, said so, for a film too long to fit even so.
 * @param {{ height: number, seconds: number, sound?: boolean }} render @param {number} maxBytes
 */
export function smallerRate({ height, seconds, sound = true }, maxBytes) {
  const most = (SMALLER_KBPS.find((rung) => height >= rung.height) ?? SMALLER_KBPS[SMALLER_KBPS.length - 1]).kbps;
  const room = Math.floor((maxBytes * SMALLER_FILL * 8) / 1000 / Math.max(1, seconds) - (sound ? SMALLER_AUDIO_KBPS : 0));
  if (room < SMALLER_LEAST_KBPS) {
    const hours = Math.floor(((maxBytes * SMALLER_FILL * 8) / 1000 / (SMALLER_LEAST_KBPS + SMALLER_AUDIO_KBPS) / 3600) * 10) / 10;
    throw Object.assign(new Error(`This film is too long for its render to be made small enough to share (${Math.round(maxBytes / MIB)} MiB, about ${hours} hours of it).`), { code: 'render-long' });
  }
  return Math.min(most, room);
}

/** @type {Map<string, { promise: Promise<{ abs: string, bytes: number }>, progress: number, hear: Set<(p: number) => void> }>} */
const shrinking = new Map();

/**
 * A render larger than the Community takes (`maxBytes`), made smaller to send in its place: the same picture, size and
 * frame rate, and its sound, at fewer bits (smallerRate), as an MP4. #679: a minute's film exported at its best quality
 * came to more than a gigabyte and could not be shared at all. The person's own render is left as it is; the smaller one
 * is kept in Studio's folder of the project, by the render's size and time, so sharing it again makes nothing anew.
 * @param {string} root the project's folder @param {string} render @param {number} maxBytes
 * @param {{ onProgress?: (p: number) => void }} [o]
 * @returns {Promise<{ abs: string, bytes: number }>}
 */
export async function smallerRender(root, render, maxBytes, { onProgress = () => {} } = {}) {
  const info = await stat(render);
  const key = createHash('sha256').update(`1\0${resolve(render)}\0${info.size}\0${Math.round(info.mtimeMs)}\0${maxBytes}`).digest('hex').slice(0, 32);
  const dir = join(root, ...SMALLER_DIR.split('/'));
  const out = join(dir, `${key}.mp4`);
  let run = shrinking.get(out);
  if (!run) {
    /** @type {{ promise: Promise<{ abs: string, bytes: number }>, progress: number, hear: Set<(p: number) => void> }} */
    const begun = { promise: Promise.resolve({ abs: out, bytes: 0 }), progress: 0, hear: new Set() };
    begun.promise = makeSmaller(dir, out, render, maxBytes, (p) => { begun.progress = p; for (const hear of begun.hear) hear(p); }).finally(() => shrinking.delete(out));
    shrinking.set(out, begun);
    run = begun;
  }
  onProgress(run.progress);
  run.hear.add(onProgress);
  try { return await run.promise; } finally { run.hear.delete(onProgress); }
}

/** @param {string} dir @param {string} out @param {string} render @param {number} maxBytes @param {(p: number) => void} onProgress */
async function makeSmaller(dir, out, render, maxBytes, onProgress) {
  /* made before for this render: used again */
  const kept = await stat(out).catch(() => null);
  if (kept?.isFile() && kept.size > 0 && kept.size <= maxBytes) { onProgress(1); return { abs: out, bytes: kept.size }; }
  /* one render's at a time: another render's smaller one, made before, goes */
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const info = await probe(render);
  const seconds = info.seconds || 1;
  const kbps = smallerRate({ height: info.height, seconds, sound: info.sound }, maxBytes);
  const partial = join(dir, `.${basename(out)}.making.mp4`);
  /* at one quality, its bits never past its most (capped CRF): what is still takes few, what moves no more than its share */
  const args = ['-v', 'error', '-y', '-nostats', '-progress', 'pipe:1', '-i', render, '-map', '0:v:0', '-map', '0:a:0?',
    '-c:v', 'libx264', '-preset', 'faster', '-crf', '18', '-maxrate', `${kbps}k`, '-bufsize', `${kbps * 2}k`, '-profile:v', 'high', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', `${SMALLER_AUDIO_KBPS}k`, '-ac', '2', '-movflags', '+faststart', partial];
  try {
    await run('ffmpeg', args, {
      onLine: (line) => {
        const m = /^out_time_us=(\d+)/.exec(line);
        if (m) onProgress(Math.min(0.99, Number(m[1]) / 1e6 / seconds));
      },
    });
    const made = await stat(partial);
    if (made.size > maxBytes) throw new Error(`The render made smaller came to ${Math.round(made.size / MIB)} MiB; the Community takes at most ${Math.round(maxBytes / MIB)} MiB.`);
    await rename(partial, out);
    onProgress(1);
    return { abs: out, bytes: made.size };
  } finally {
    await rm(partial, { force: true }).catch(() => {});
  }
}
