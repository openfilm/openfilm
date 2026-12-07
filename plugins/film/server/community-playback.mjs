// @ts-check
/**
 * What a shared film is played from in the Community, made from its render on the computer sharing it (as YouTube cuts
 * an upload, but here, so it costs the Community nothing): the render cut for streaming (HLS: `master.m3u8` names the
 * sizes it comes in, each size its own playlist, an init piece and 4-second pieces in fMP4, their key frames every 2
 * seconds in every size, so a player moves between sizes at any piece), a few seconds with no sound for its card
 * (`preview.mp4`), and its frames in one picture for the bar's pointer (`frames.jpg`, every `step` seconds). A size is
 * made only up to the render's own: a 720p film comes in 720p, 480p and 360p.
 *
 * Made once per render: kept in Studio's folder of the project (never shared as one of its files) under the render's
 * SHA-256, and used again for the next share of the same render while every size in it is whole.
 *
 * A render made with the film's caption tracks out of its picture (Publish's) is played with them beside it, as the
 * video sites carry subtitles (playbackCaptions): each track's file as it is, named in a master playlist of its own as
 * HLS subtitles, which any player of HLS shows and the Community's player draws as the film does, on until it is
 * turned off (River, 2026-12-06: make them soft subtitles).
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';

/** The sizes a film comes in, by height, and the bit rate each is made at (video; sound is 128 kb/s in each). */
export const PLAYBACK_LADDER = [
  { height: 1080, kbps: 5000 },
  { height: 720, kbps: 2800 },
  { height: 480, kbps: 1200 },
  { height: 360, kbps: 700 },
];
/** A frame of the bar's picture, and how many across. */
const FRAME = { width: 160, height: 90, columns: 10 };
/** At most this many frames in the bar's picture, however long the film. */
const MAX_FRAMES = 120;
/** Where in a project it is kept: Studio's own folder, by the render's SHA-256. */
export const PLAYBACK_DIR = '.openfilm/community/playback';
/** Where its captions are put for a share: beside it, by the render's SHA-256, written again each share. */
export const PLAYBACK_CAPTIONS_DIR = '.openfilm/community/captions';
/** The master playlist that names the captions as well, and the folder they are in. */
const CAPTIONED_MASTER = 'captioned.m3u8';
const SUBS = 'subs';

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

/** What a render is: its picture's size and frame rate, its length, whether it has sound. @param {string} file */
export async function probe(file) {
  const out = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file]);
  const info = /** @type {{ streams?: Array<Record<string, any>>, format?: { duration?: string } }} */ (JSON.parse(String(out)));
  const video = info.streams?.find((s) => s.codec_type === 'video');
  if (!video) throw new Error('The render has no picture.');
  const [n, d] = String(video.avg_frame_rate || video.r_frame_rate || '30/1').split('/').map(Number);
  const fps = n && d ? n / d : 30;
  return {
    width: Number(video.width) || 1920, height: Number(video.height) || 1080, fps: Number.isFinite(fps) && fps > 0 ? fps : 30,
    seconds: Number(info.format?.duration) || 0, sound: Boolean(info.streams?.some((s) => s.codec_type === 'audio')),
  };
}

/** The sizes made of a render `height` high: those up to its own (one at its own height when it is smaller than all). @param {number} height */
export function ladderFor(height) {
  const fit = PLAYBACK_LADDER.filter((rung) => rung.height <= height);
  return fit.length ? fit : [{ height: Math.max(2, Math.floor(height / 2) * 2), kbps: 700 }];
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
  const rungs = ladderFor(info.height);
  /* every size from the one picture: scaled, its frame rate at most 60 (30 for the small ones), key frames every 2 s */
  const filters = [`[0:v]split=${rungs.length}${rungs.map((_, i) => `[s${i}]`).join('')}`,
    ...rungs.map((rung, i) => `[s${i}]scale=-2:${rung.height}:flags=bicubic,fps=${rung.height <= 480 ? Math.min(30, fps) : fps},format=yuv420p[o${i}]`)];
  const args = ['-v', 'error', '-y', '-nostats', '-progress', 'pipe:1', '-i', render, '-filter_complex', filters.join(';')];
  rungs.forEach((rung, i) => {
    args.push('-map', `[o${i}]`);
    args.push(`-c:v:${i}`, 'libx264', `-b:v:${i}`, `${rung.kbps}k`, `-maxrate:v:${i}`, `${Math.round(rung.kbps * 1.07)}k`, `-bufsize:v:${i}`, `${Math.round(rung.kbps * 1.5)}k`);
  });
  if (info.sound) rungs.forEach(() => args.push('-map', '0:a:0'));
  args.push('-preset', 'veryfast', '-profile:v', 'high', '-force_key_frames', 'expr:gte(t,n_forced*2)', '-sc_threshold', '0');
  if (info.sound) args.push('-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-ar', '48000');
  /*
   * Written from inside the folder, by names with `/` alone: ffmpeg puts each size's init piece beside its playlist by
   * the last `/` in the playlist's path, and names each size in the master by its path from there. With Windows paths
   * (`\`) the init pieces went to ffmpeg's own folder, never shared, and the master said `v0\index.m3u8`.
   */
  args.push('-f', 'hls', '-hls_time', '4', '-hls_playlist_type', 'vod', '-hls_flags', 'independent_segments', '-hls_segment_type', 'fmp4',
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
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '28', '-movflags', '+faststart', join(dir, 'preview.mp4')]);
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
  await writeFile(madeFile, `${JSON.stringify(made, null, 2)}\n`);
  onProgress(1);
  return { ...made, dir, files };
}

/** A value of a playlist's attribute: one line, no quotes. @param {string} text */
const attr = (text) => text.replace(/[\u0000-\u001f"]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
/** A language as HLS takes it (BCP 47), or null. @param {unknown} lang */
const hlsLanguage = (lang) => (typeof lang === 'string' && /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/.test(lang) ? lang : null);

/**
 * A film's caption tracks beside its playback, for a player to draw over the picture (a render made without them): in
 * `dir` (emptied first), each track's file as it is (`subs/<n>.vtt`), a playlist of it alone (`subs/<n>.m3u8`, the
 * whole film long), and a master playlist that is the playback's own with them named as HLS subtitles, the first on
 * by default (`captioned.m3u8`): its paths those the playback's files are shared under. The tracks in the film's order
 * (its first track is drawn on top). Answers that master and the files written (with the playback's, what is shared).
 * @param {string} dir @param {Playback} playback @param {{ abs: string, srclang?: string, label?: string }[]} tracks @param {number} seconds the film's length
 * @returns {Promise<{ master: string, files: PlaybackFile[] }>}
 */
export async function playbackCaptions(dir, playback, tracks, seconds) {
  await rm(dir, { recursive: true, force: true });
  await mkdir(join(dir, SUBS), { recursive: true });
  const long = Math.max(1, seconds);
  const named = [];
  for (const [i, track] of tracks.entries()) {
    await writeFile(join(dir, SUBS, `${i}.vtt`), await readFile(track.abs));
    await writeFile(join(dir, SUBS, `${i}.m3u8`), ['#EXTM3U', '#EXT-X-VERSION:3', `#EXT-X-TARGETDURATION:${Math.ceil(long)}`, '#EXT-X-MEDIA-SEQUENCE:0',
      '#EXT-X-PLAYLIST-TYPE:VOD', `#EXTINF:${long.toFixed(3)},`, `${i}.vtt`, '#EXT-X-ENDLIST', ''].join('\n'));
    const lang = hlsLanguage(track.srclang);
    const name = attr(track.label || lang || `Captions ${i + 1}`) || `Captions ${i + 1}`;
    named.push(`#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="cc",NAME="${name}",${lang ? `LANGUAGE="${lang}",` : ''}DEFAULT=${i === 0 ? 'YES' : 'NO'},AUTOSELECT=YES,URI="${SUBS}/${i}.m3u8"`);
  }
  /* the playback's master with them: named before its first size, each size told where they are */
  const lines = (await readFile(join(playback.dir, playback.master), 'utf8')).split(/\r?\n/);
  const first = lines.findIndex((line) => line.startsWith('#EXT-X-STREAM-INF:'));
  if (first < 0) throw new Error('The film could not be cut for streaming.');
  const sized = lines.map((line) => (line.startsWith('#EXT-X-STREAM-INF:') && !/(?:^|,)SUBTITLES=/.test(line.slice(18)) ? `${line},SUBTITLES="cc"` : line));
  await writeFile(join(dir, CAPTIONED_MASTER), [...sized.slice(0, first), ...named, ...sized.slice(first)].join('\n'));
  return { master: CAPTIONED_MASTER, files: await filesIn(dir) };
}
