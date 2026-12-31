/**
 * The kernel's tools for media through ffmpeg (moved out of shared.mjs, which re-exports them for the film's code): a
 * project's cache folder (`outDir`), ffmpeg run and stopped (`ffmpeg`, `kill`), a file's sounds known (`audioChannels`,
 * `knowAudioChannels`, `hasAudio`), sounds as clips of a mix and mixed (`checkSound`, `audioClips`, `soundSources`,
 * `mix`, `mixGraph`, `fadeFilter`, `audioDirection`), and small helpers (`hash`, `fmt`, `shown`, `write`). Nothing here
 * knows a film: a sound is a file and where and how it plays.
 */
import { execFile, spawn, spawnSync } from 'node:child_process';
import { parseFfprobeJson } from './ffprobe-json.mjs';
import { createHash } from 'node:crypto';
import { prepareTempoTails, preparedTempo, slowEndGuard } from './short-tempo.mjs';
import { constants, existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { mkdtemp, open as openMedia, rm, stat, statfs } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { probeByDisk, warmWindowsStorage, windowsStorage } from './windows-storage.mjs';
import { fileOf } from './media-links.mjs';
import { Bus, RATE, chainReach, clipChain } from './sound-engine.mjs';
import { writeCurvedSound } from './curved-sound.mjs';
import { curveClock, curveProblem } from './speed-curve.mjs';
import { renderSound, roundPcm16 } from './sound-render.mjs';

export { warmWindowsStorage, windowsStorage };

export function outDir(root, sub) {
  const dir = join(root, '.openfilm', 'cache', sub);
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** A path as the user should see it: relative when it is under the current folder. */
export function shown(path) {
  const rel = relative(process.cwd(), path);
  return rel && !rel.startsWith('..') ? rel : path;
}

export const fmt = (t) => `${Number(t.toFixed(3))}s`;
export const hash = (buf) => createHash('sha1').update(buf).digest('hex').slice(0, 12);

/**
 * Stop a process at once. On Windows ffmpeg is often a shim (Chocolatey, Scoop) that runs the real one as its child:
 * the whole tree goes, or the real one runs on and holds the pipes open.
 * @param {import('node:child_process').ChildProcess} proc
 */
export function kill(proc) {
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  if (process.platform === 'win32' && proc.pid) {
    const killer = spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    const fallback = () => { if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL'); };
    killer.on('error', fallback);
    killer.on('exit', (code) => { if (code !== 0) fallback(); });
  } else proc.kill('SIGKILL');
}

/**
 * Rename a finished file into place, retrying brief Windows antivirus/indexer locks (`EPERM`, `EACCES`, `EBUSY`).
 * @param {string} part @param {string} out @param {AbortSignal} [signal]
 * @param {{ rename?: (from: string, to: string) => void, delayMs?: number }} [opts]
 */
export async function renameWithRetry(part, out, signal, { rename = renameSync, delayMs = 100 } = {}) {
  for (let i = 1; ; i++) {
    signal?.throwIfAborted();
    try {
      rename(part, out);
      return;
    } catch (e) {
      if (i >= 12 || !['EPERM', 'EACCES', 'EBUSY'].includes(/** @type {NodeJS.ErrnoException} */ (e).code ?? '')) throw e;
      await new Promise((r) => setTimeout(r, i * delayMs));
    }
  }
}

/** Run ffmpeg; `timeoutMs`: stop it and fail with `what` when it has not finished by then. `cwd`: the folder it runs
    in, which a file named in a filter is read from. `onFrames`: told how many frames it has written so far, as it
    goes (its `-progress` report, about twice a second). */
export function ffmpeg(args, { input = false, timeoutMs = 0, what = 'ffmpeg', cwd = undefined, signal = undefined, onFrames = undefined } = {}) {
  /* -nostdin: ffmpeg never reads keys from a terminal it was started in (an agent's shell is one) */
  const progress = onFrames ? ['-progress', 'pipe:1', '-stats_period', '0.25'] : [];
  const proc = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...progress, ...args], { stdio: [input ? 'pipe' : 'ignore', onFrames ? 'pipe' : 'inherit', 'pipe'], windowsHide: true, cwd });
  if (onFrames && proc.stdout) {
    let rest = '';
    proc.stdout.on('data', (d) => {
      const lines = (rest + d).split('\n');
      rest = lines.pop() ?? '';
      for (const line of lines) {
        const m = /^frame=(\d+)/.exec(line);
        if (m) onFrames(Number(m[1]));
      }
    });
  }
  let err = '';
  proc.stderr.on('data', (d) => { err += d; });
  let late = false;
  const timer = timeoutMs > 0 ? setTimeout(() => { late = true; kill(proc); }, timeoutMs) : null;
  timer?.unref();
  const cancel = () => kill(proc);
  signal?.addEventListener('abort', cancel, { once: true });
  if (signal?.aborted) cancel();
  const done = new Promise((ok, fail) => {
    proc.on('error', (e) => fail(new Error(`ffmpeg: ${e.code === 'ENOENT' ? 'not found on the PATH' : e.message}`)));
    proc.on('close', (code) => {
      if (timer) clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      if (signal?.aborted) fail(new Error('cancelled'));
      else if (late) fail(new Error(`${what} did not finish within ${Math.round(timeoutMs / 1000)} s`));
      else if (code === 0) ok();
      else fail(new Error(`ffmpeg: ${err.trim() || `exit ${code}`}`));
    });
  });
  /* a caller that gave up first (a frame threw) may never wait for it: its failure must not take the process down */
  done.catch(() => {});
  return { proc, done };
}

export async function write(stream, buf) {
  if (!stream.write(buf)) await new Promise((r) => stream.once('drain', r));
}

/** A sound as a film or a page lists it: a path, and numbers where numbers go (they end up in ffmpeg's filters). */
export function checkSound(c) {
  if (!c || typeof c.src !== 'string' || !c.src) throw new Error(`sound ${c?.clip ?? '?'}: src must be a path in the film's folder`);
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  for (const key of ['at', 'from', 'to', 'volume', 'speed']) if (c[key] != null && !finite(c[key])) throw new Error(`sound ${c.src}: ${key} must be a number`);
  for (const key of ['reverse', 'preservesPitch']) if (c[key] != null && typeof c[key] !== 'boolean') throw new Error(`sound ${c.src}: ${key} must be a boolean`);
  if (c.reverse && !finite(c.to)) throw new Error(`sound ${c.src}: reverse needs a source end`);
  if (c.curve != null) {
    const wrong = curveProblem(c.curve, 0, Infinity) ?? (finite(c.to) ? null : 'needs a source end');
    if (wrong) throw new Error(`sound ${c.src}: its speed curve ${wrong}`);
  }
  if (c.fade != null && !(Array.isArray(c.fade) && c.fade.length === 2 && c.fade.every(finite))) throw new Error(`sound ${c.src}: fade must be two numbers`);
  if (c.levels != null && !(Array.isArray(c.levels) && c.levels.every((p) => Array.isArray(p) && finite(p[0]) && finite(p[1]) && p[1] >= 0
    && (p.length === 2 || (p.length === 3 && LEVEL_CURVES.includes(p[2]))))
    && c.levels.every((p, i) => i === 0 || p[0] > c.levels[i - 1][0]))) {
    throw new Error(`sound ${c.src}: levels must be [seconds into it, level] pairs in order of time, levels 0 or more, each with the curve to the next as a third when it has one (${LEVEL_CURVES.join(', ')})`);
  }
  const plain = (v) => typeof v === 'string' || typeof v === 'boolean' || finite(v) || (Array.isArray(v) ? v.every(plain) : v != null && typeof v === 'object' && Object.values(v).every(plain));
  if (c.chain != null && !(Array.isArray(c.chain) && c.chain.every((step) => step && typeof step.name === 'string' && plain(step)))) throw new Error(`sound ${c.src}: chain must be the processors it goes through, each { name, … } with plain settings`);
  const cleanup = c.chain?.filter((step) => step.name === 'voice-clean') ?? [];
  if (cleanup.length > 1 || cleanup.some(({ amount }) => !finite(amount) || amount < 0 || amount > 1)) throw new Error('invalid voice cleanup');
  if (c.joined != null && !(Array.isArray(c.joined) && c.joined.length === 2 && c.joined.every((v) => finite(v) && v >= 0))) throw new Error(`sound ${c.src}: joined must be the seconds of it that go on before and after`);
  if (c.stream != null && !(Number.isInteger(c.stream) && c.stream >= 1)) throw new Error(`sound ${c.src}: stream must be which of the file's sounds, a whole number from 1`);
  return c;
}

/**
 * The film's sounds that exist on disk, moved so that `from` is film time 0. A sound's fades (`fade: [in, out]`,
 * film seconds) and its volume over its time (`levels: [[seconds into it, level, curve?], …]`) go along as its ramps
 * (`fade`: `in`, `out`, `levels`): `length` its seconds on the film, `skip` how many of them were cut off its start by
 * `from`. One with a `chain` says `skip` too, and `joined` (how many seconds of the same sound, heard the same way, are
 * right before it on the film and right after it): its processors are fed what is around it. One whose speed changes
 * (`curve`, speed-curve.mjs) is given as it will be mixed, a sound as long as its clip that plays as it is, with nothing
 * around it, and what it is made from (`bent`: mix makes it).
 */
export function audioClips(root, entry, clips, from = 0) {
  return soundSources(root, entry, clips, from).filter((c) => hasAudio(c.file, c.stream));
}

export function soundSources(root, entry, clips, from) {
  // Resolve repeated sounds once within this synchronous pass. Each new request
  // still validates the project links and checks for replaced files.
  const resolved = new Map();
  const present = new Map();
  return (clips ?? []).map((c) => {
    checkSound(c);
    const bent = c.curve ? { from: c.from ?? 0, to: c.to, speed: c.speed ?? 1, curve: c.curve, ...(c.reverse ? { reverse: true } : {}), ...(c.preservesPitch === false ? { preservesPitch: false } : {}) } : null;
    if (bent) c = { ...c, from: 0, to: (bent.to - bent.from) / bent.speed, speed: 1, reverse: undefined, preservesPitch: undefined };
    const speed = c.speed ?? 1;
    const at = (c.at ?? 0) - from;
    const skip = Math.max(0, -at);
    const start = (c.from ?? 0) + (c.reverse ? 0 : skip * speed);
    const to = c.reverse ? c.to - skip * speed : c.to;
    const fades = Array.isArray(c.fade) && c.to != null && (c.fade[0] > 0 || c.fade[1] > 0);
    const levels = Array.isArray(c.levels) && c.levels.length ? c.levels.map((p) => (p[2] && p[2] !== 'linear' ? [p[0], p[1], p[2]] : [p[0], p[1]])) : null;
    const fade = fades || levels
      ? { in: fades ? c.fade[0] : 0, out: fades ? c.fade[1] : 0, length: c.to != null ? (c.to - (c.from ?? 0)) / speed : Infinity, skip, ...(levels ? { levels } : {}) }
      : undefined;
    /* which of its file's sounds: the first unless it names another (film.html's #track=) */
    const stream = c.stream > 1 ? { stream: c.stream } : {};
    const file = resolved.get(c.src) ?? fileOf(root, entry, c.src);
    if (process.platform === 'win32') resolved.set(c.src, file);
    return { file, ...stream, at: Math.max(0, at), from: start, to, volume: c.volume ?? 1, speed,
      ...(c.role ? { role: c.role } : {}),
      ...(bent ? { bent } : {}), ...(c.reverse ? { reverse: true } : {}), ...(c.preservesPitch === false && speed !== 1 ? { preservesPitch: false } : {}), ...(fade ? { fade } : {}),
      ...(c.chain?.length ? { chain: c.chain, ...(skip > 0 ? { skip } : {}), ...(c.joined && !bent ? { joined: c.joined } : {}) } : {}) };
  })
    /* a sound is in the mix when at least one sample of it is left after `from`: one that ends there is left a few
       1e-17 s by rounding (0.3 - 0.1 is 0.19999999999999998), which is no sound, and no length ffmpeg reads */
    .filter((c) => {
      if (!(c.to == null || (c.to - c.from) / c.speed >= 1 / RATE)) return false;
      if (process.platform !== 'win32') return existsSync(c.file);
      if (!present.has(c.file)) present.set(c.file, existsSync(c.file));
      return present.get(c.file);
    });
}

/** ffmpeg's index of a file's `stream`th sound (film.html's #track=, from 1): `a:0` for the first. */
export const soundIndex = (stream) => (stream > 1 ? stream - 1 : 0);

const audioStreams = new Map();
const audioProbeLimit = process.platform === 'win32' ? { timeout: 20_000, killSignal: 'SIGKILL' } : {};
const aacContainer = (file) => /\.(?:mov|mp4|m4a|m4v)$/i.test(file);
const audioTrack = (file, stream) => file + "\0" + soundIndex(stream);
function audioVersion(file, stream, facts) {
  if (facts === undefined) {
    try { facts = statSync(file); } catch { /* probe reports a missing file */ }
  }
  const identity = facts && process.platform === 'win32' ? `${facts.dev}:${facts.ino}:${facts.ctimeMs}:` : '';
  const version = facts ? `${identity}${facts.mtimeMs}:${facts.size}` : '';
  return `${file}\0${version}\0${soundIndex(stream)}`;
}

function channelArgs(file, stream) {
  const select = ['-v', 'error', '-select_streams', `a:${soundIndex(stream)}`];
  if (!aacContainer(file)) return [...select, '-show_entries', 'stream=channels', '-of', 'csv=p=0', file];
  // Keep the sample bounded. The first two packets also identify a skipped priming packet on macOS.
  return [...select, '-read_intervals', '%+#24', '-show_packets', '-show_frames', '-show_entries',
    'stream=channels,codec_name,sample_rate,time_base,start_time:packet=pts_time,duration_time:packet_side_data=side_data_type:frame=pts,pts_time,nb_samples', '-of', 'json', file];
}

// Some screen recorders round AAC timestamps to 10 ms despite advertising a sample clock.
// Require a sustained 20/30 ms cadence with bounded error against decoded samples. A single
// missing packet or a small edit on an otherwise accurate clock must not turn this on.
function roundedAacClock(stream, rows, rate) {
  if (stream?.codec_name !== 'aac' || ![44100, 48000].includes(rate) || stream.time_base !== `1/${rate}`) return false;
  const tick = rate / 100;
  let first, previous, steps = 0;
  for (const frame of rows) {
    if (frame.type !== 'frame') continue;
    const pts = frame.pts;
    if (!Number.isInteger(pts) || frame.nb_samples !== 1024) { previous = undefined; continue; }
    const delta = pts - previous;
    if ((delta === 2 * tick || delta === 3 * tick) && Math.abs(pts - first - (steps + 1) * 1024) < tick) {
      if (++steps >= 8) return true;
    } else { first = pts; steps = 0; }
    previous = pts;
  }
  return false;
}

function readChannels(file, out) {
  if (!aacContainer(file)) return { channels: out ? Number.parseInt(out, 10) || 2 : 0, lead: 0 };
  const data = parseFfprobeJson(out);
  const stream = data.streams?.[0];
  const rows = data.packets_and_frames ?? [];
  const first = rows[0];
  const next = rows[1];
  const decoded = rows[2];
  const duration = Number(first?.duration_time);
  const rate = Number(stream?.sample_rate);
  const skipped = process.platform === 'darwin' && stream?.codec_name === 'aac' && Number(stream.start_time) === 0 && first?.type === 'packet'
    && Number(first.pts_time) === 0 && !first.side_data_list?.length && next?.type === 'packet' && decoded?.type === 'frame'
    && Number(decoded.pts_time) === Number(next.pts_time) && Number(decoded.nb_samples) === 1024
    && Math.abs(Number(decoded.pts_time) * rate - 1024) < 0.5 && Math.abs(duration * rate - 1024) < 0.5;
  const sampleClock = process.platform === 'darwin' && !skipped && stream?.codec_name === 'aac' && rate === 48000 && stream.time_base === '1/48000';
  return { channels: Number(stream?.channels) || 0, lead: skipped ? 1024 / rate : 0, sampleClock, rounded: roundedAacClock(stream, rows, rate) };
}

/** How many channels the selected sound has. Keep the decoder clock with the same versioned probe. */
export function audioChannels(file, stream = 1) {
  const key = audioVersion(file, stream);
  if (!audioStreams.has(key)) {
    const r = spawnSync('ffprobe', channelArgs(file, stream), { encoding: 'utf8', windowsHide: true, ...audioProbeLimit });
    if (r.error) throw new Error(`ffprobe: ${/** @type {NodeJS.ErrnoException} */ (r.error).code === 'ENOENT' ? 'not found on the PATH (it comes with ffmpeg)' : r.error.message}`);
    try {
      const info = readChannels(file, (r.stdout ?? '').trim());
      if (r.status === 0) audioStreams.set(key, info);
      return info.channels;
    } catch { return 0; } // An incomplete probe is retried on the next request.
  }
  return audioStreams.get(key).channels;
}

// A disconnected volume can stall stat before ffprobe even starts. Let a
// cancellation finish now. A late stat result cannot schedule any new reads.
async function windowsAudioFacts(file, signal) {
  let timer, abort;
  const stop = new Promise((_, fail) => {
    abort = () => fail(signal.reason);
    signal?.addEventListener('abort', abort, { once: true });
    timer = setTimeout(() => fail(new Error('ffprobe: audio file lookup timed out')), 20_000);
    timer.unref();
  });
  try { return await Promise.race([stat(file).catch(() => null), stop]); }
  finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/**
 * Prime the same audio metadata cache asynchronously. On Windows prefer
 * independent readers and share the stat result with the volume lookup.
 * @param {(string | { file: string, stream?: number })[]} files @param {AbortSignal} [signal]
 */
export async function knowAudioChannels(files, signal) {
  await probeAudioChannels(files, signal);
}

async function probeAudioChannels(files, signal) {
  const tracks = new Map();
  const unique = [...new Map(files.map((f) => (typeof f === 'string' ? { file: f, stream: 1 } : { file: f.file, stream: f.stream ?? 1 }))
    .map((f) => [audioTrack(f.file, f.stream), f])).values()];
  const probe = async ({ file, stream, facts }) => {
    signal?.throwIfAborted();
    const key = audioVersion(file, stream, facts);
    const track = audioTrack(file, stream);
    if (audioStreams.has(key)) { tracks.set(track, audioStreams.get(key)); return; }
    const said = await new Promise((done, fail) => execFile('ffprobe', channelArgs(file, stream),
      { signal, windowsHide: true, ...audioProbeLimit }, (error, out) => {
        // A timed out network read must not be repeated synchronously by audioChannels.
        if (process.platform === 'win32' && error?.killed && !signal?.aborted) fail(new Error('ffprobe: audio track lookup timed out'));
        else done(error ? null : out.trim());
      }));
    if (said != null) {
      try {
        const info = readChannels(file, said);
        audioStreams.set(key, info);
        tracks.set(track, info);
      } catch { /* retried by audioChannels */ }
    }
  };
  if (process.platform === 'win32') {
    signal?.throwIfAborted();
    if (unique.length >= 12 && unique.some(item => isAbsolute(item.file))) void warmWindowsStorage();
    const metadataSignal = signal && AbortSignal.any([signal]);
    await probeByDisk(unique, item => {
      signal?.throwIfAborted();
      if (!isAbsolute(item.file)) return windowsStorage(item.file);
      return windowsAudioFacts(item.file, metadataSignal).then(facts => {
        item.facts = facts;
        return windowsStorage(item.file, facts?.dev);
      });
    }, probe);
  } else for (let i = 0; i < unique.length; i += 4) await Promise.all(unique.slice(i, i + 4).map(probe));
  signal?.throwIfAborted();
  return tracks;
}

/** Get the clock once per track. For a possible macOS AAC priming packet at zero,
 * confirm the decoder's skip annotation before shifting the source cut. */
async function sourceClocks(clips, signal) {
  const tracks = new Map();
  for (const clip of clips) {
    if (aacContainer(clip.file)) tracks.set(audioTrack(clip.file, clip.stream), clip);
  }
  if (!tracks.size) return new Map();
  const clocks = await probeAudioChannels([...tracks.values()], signal);
  for (const [track, clip] of tracks) {
    const info = clocks.get(track);
    if (!info?.lead) continue;
    if (info.confirmed == null) {
      const text = await new Promise((done) => execFile('ffprobe', ['-v', 'error', '-flags2', '+skip_manual',
        '-select_streams', `a:${soundIndex(clip.stream)}`, '-read_intervals', '%+#1', '-show_frames',
        '-show_entries', 'frame=pts_time,nb_samples:frame_side_data=side_data_type', '-of', 'json', clip.file],
      { signal, windowsHide: true }, (error, out) => done(error ? null : out)));
      signal?.throwIfAborted();
      if (!text) continue;
      try {
        const f = parseFfprobeJson(text).frames?.[0];
        info.confirmed = Number(f?.pts_time) === 0 && f?.nb_samples === 1024
          && f.side_data_list?.some((item) => item.side_data_type === 'Skip samples') === true;
      } catch { continue; }
    }
  }
  return clocks;
}

/** Whether a file has its `stream`th sound (the first without one; a video clip may be silent). */
export function hasAudio(file, stream = 1) {
  return audioChannels(file, stream) > 0;
}

/** atempo chain for a playback rate (pitch kept); each stage takes 0.5–2. */
function tempo(speed) {
  if (!(Number.isFinite(speed) && speed > 0)) throw new Error('audio speed must be a positive number');
  const out = [];
  let s = speed;
  while (s > 2) { out.push('atempo=2'); s /= 2; }
  while (s < 0.5) { out.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 1e-6) out.push(`atempo=${s}`);
  return out.join(',');
}

/** Played `speed` times as fast as a tape is, its pitch with it: the same samples, so many more or fewer a second. */
export const retuned = (/** @type {number} */ speed) => `aresample=${RATE},asetrate=${Math.max(1, Math.round(RATE * speed))},aresample=${RATE}`;

/** atempo can emit more samples than a clip lasts. Keep its result inside the same sample grid as its placement.
 * A clip whose pitch goes with its speed (`preservesPitch: false`) is no stretch at all. */
export function clipTempo(c, index = 0) {
  if (c.speed == null || c.speed === 1) return '';
  const prepared = preparedTempo(c, index);
  if (prepared) return prepared;
  const follows = c.preservesPitch === false;
  const stages = follows ? retuned(c.speed) : tempo(c.speed);
  const stretch = stages ? ',' + stages : '';
  if (c.to == null) return stretch;
  if (follows) return stretch + `,atrim=end_sample=${Math.max(0, Math.round((c.at + (c.to - (c.from ?? 0)) / c.speed) * RATE) - Math.round(c.at * RATE))}`;
  const start = Math.round(c.at * RATE);
  const end = Math.round((c.at + (c.to - (c.from ?? 0)) / c.speed) * RATE);
  // Flush atempo's analysis windows after a finite slowed cut. The mix still ends on its authored sample.
  const flush = process.platform === 'darwin' && c.speed < 1 ? ',apad=pad_dur=0.1' : '';
  return slowEndGuard(c, index) + flush + stretch + `,aresample=${RATE},atrim=end_sample=${Math.max(0, end - start)}`;
}

/**
 * A sound's fades and its volume over its time as a filter: its gain, sample by sample, from its time on the film (`t`
 * is the stream's, from 0; `skip` seconds of the clip were cut off before it), the ramps of fadeGain and the line of
 * levelAt (film-doc.mjs). Empty without either.
 */
export function fadeFilter(fade) {
  if (!fade) return '';
  const u = fade.skip > 0 ? `(t+${num(fade.skip)})` : 't';
  const parts = [];
  if (fade.in > 0) parts.push(`min(1,${u}/${num(fade.in)})`);
  if (fade.out > 0) parts.push(`min(1,(${num(fade.length)}-${u})/${num(fade.out)})`);
  const gain = [parts.length ? `clip(${parts.join('*')},0,1)` : '', levelsExpression(fade.levels, u)].filter(Boolean);
  if (!gain.length) return '';
  return `aeval='val(ch)*${gain.join('*')}':c=same`;
}

/**
 * A number as ffmpeg reads one, in a filter or as a time: plain digits to the millionth, never an exponent (it reads
 * none, and keeps a time to the microsecond).
 */
const num = (/** @type {number} */ v) => String(Number(v.toFixed(6)));

/**
 * The curves a stretch between two volume points may take (film-doc.mjs VOLUME_EASES), each a CSS easing's handles:
 * how far it has gone at a share of its time. Linear is none.
 */
const CURVES = { 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1] };
const LEVEL_CURVES = ['linear', ...Object.keys(CURVES)];
/** How many straight steps a curved stretch is heard as (within a tenth of a dB of the curve). */
const CURVE_STEPS = 16;
/** The most ramps levelsExpression adds up in one sum: a curve's own. */
const RAMPS_ADDED = CURVE_STEPS;
/** @type {WeakMap<object, [number, number][]>} */
const straightened = new WeakMap();

/** A cubic bezier easing's progress at x (0–1), as CSS's cubic-bezier (film-doc.mjs eased). */
function curved(/** @type {number[]} */ [x1, y1, x2, y2], /** @type {number} */ x) {
  const at = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ s) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  let lo = 0, hi = 1;
  for (let i = 0; i < 30; i++) { const mid = (lo + hi) / 2; if (at(x1, x2, mid) < x) lo = mid; else hi = mid; }
  return at(y1, y2, (lo + hi) / 2);
}

/**
 * A volume over time with every curved stretch as CURVE_STEPS straight ones, points on its curve (its level's cube
 * root going the curve's way from one point's to the next's): what levelsExpression and levelOf hear, both alike.
 * @param {([number, number] | [number, number, string])[]} levels @returns {[number, number][]}
 */
function straightLevels(levels) {
  if (!levels.some((p) => p[2] && CURVES[/** @type {keyof CURVES} */ (p[2])])) return /** @type {[number, number][]} */ (levels);
  /* levelOf asks sample by sample: each line's steps worked out once */
  const known = straightened.get(levels);
  if (known) return known;
  /** @type {[number, number][]} */
  const out = [];
  straightened.set(levels, out);
  for (let i = 0; i < levels.length; i++) {
    const [a, va, ease] = levels[i];
    out.push([a, va]);
    const next = levels[i + 1];
    const handles = ease ? CURVES[/** @type {keyof CURVES} */ (ease)] : null;
    if (!next || !handles || next[1] === va) continue;
    const ca = Math.cbrt(va), cb = Math.cbrt(next[1]);
    for (let k = 1; k < CURVE_STEPS; k++) out.push([a + ((next[0] - a) * k) / CURVE_STEPS, (ca + (cb - ca) * curved(handles, k / CURVE_STEPS)) ** 3]);
  }
  return out;
}

/**
 * A volume over time, `[[seconds into the sound, level, curve?], …]` in order, as an ffmpeg expression of `u` (its
 * seconds): the first level before the first point, the last after the last, and between two the level's cube root
 * straight from one to the next, or its curve's way when the first names one (film-doc.mjs levelAt), heard as
 * straight steps on it (straightLevels), written as a sum of clamped ramps. ffmpeg nests a sum one level deeper with
 * each term and refuses one of about a hundred ("Cannot allocate memory", with any amount of it free), which music
 * that gives way to three stretches of speech has: a longer line is halved by time until each piece is a short sum,
 * so a sample also asks for a few ramps only, however long the line. Empty without points.
 * @param {([number, number] | [number, number, string])[] | undefined} levels @param {string} u
 */
export function levelsExpression(levels, u) {
  if (!levels?.length) return '';
  const roots = straightLevels(levels).map(([x, v]) => [x, Math.cbrt(v)]);
  if (roots.every(([, y]) => Math.abs(y - roots[0][1]) < 1e-9)) return num(levels[0][1]);
  /** The line from its point `a` to its point `b`. @param {number} a @param {number} b @returns {string} */
  const line = (a, b) => {
    if (b - a > RAMPS_ADDED) {
      const half = (a + b) >> 1;
      return `if(lt(${u},${num(roots[half][0])}),${line(a, half)},${line(half, b)})`;
    }
    let sum = num(roots[a][1]);
    for (let i = a + 1; i <= b; i++) {
      const dy = roots[i][1] - roots[i - 1][1];
      if (Math.abs(dy) < 1e-9) continue;
      sum += `${dy < 0 ? '-' : '+'}${num(Math.abs(dy))}*clip((${u}-${num(roots[i - 1][0])})/${num(roots[i][0] - roots[i - 1][0])},0,1)`;
    }
    return sum;
  };
  return `pow(${line(0, roots.length - 1)},3)`;
}

/** A volume over time's level at `u` seconds into its sound: as levelsExpression says it (film-doc.mjs levelAt). */
export function levelOf(levels, u) {
  if (!levels?.length) return 1;
  levels = straightLevels(levels);
  if (!(u > levels[0][0])) return levels[0][1];
  for (let i = 1; i < levels.length; i++) {
    if (u < levels[i][0]) {
      const [a, va] = levels[i - 1], [b, vb] = levels[i];
      const ca = Math.cbrt(va), cb = Math.cbrt(vb);
      return (ca + ((cb - ca) * (u - a)) / (b - a)) ** 3;
    }
  }
  return levels[levels.length - 1][1];
}

/**
 * Mix clips into one track of `duration` seconds. `limit`: through the film's bus (src/sound-engine.mjs Bus, its peaks
 * caught under the delivery ceiling), as a film's sound is delivered and the preview hears it; without it, the sum as
 * it is (to be measured). ffmpeg mixes the plain clips. The sound engine runs the bus and any clip processing
 * such as voice cleanup on the samples in Node (src/sound-render.mjs).
 */
export async function mix(clips, duration, file, codec = ['-c:a', 'aac', '-b:a', '192k'], { limit = false, signal = undefined } = {}) {
  signal?.throwIfAborted();
  const curved = await curvedSounds(clips, duration, signal);
  try { await mixPlain(curved.clips, duration, file, codec, { limit, signal }); }
  finally { if (curved.dir) rmSync(curved.dir, { recursive: true, force: true }); }
}

/**
 * The sound of a part of a file whose speed changes, as the mix has it (its source's clock, its decoder), written as a
 * WAV as long as its clip on the film; with `preservesPitch: false`, its pitch gone with its speed.
 * @param {{ file: string, stream?: number, from: number, to: number, speed: number, curve: [number, number][], reverse?: boolean, preservesPitch?: false }} c
 * @param {string} out @param {AbortSignal} [signal]
 */
export async function curvedSound(c, out, signal) {
  const clock = (await sourceClocks([c], signal)).get(audioTrack(c.file, c.stream));
  const lead = clock?.confirmed ? clock.lead : 0;
  const channels = clock?.channels ?? audioChannels(c.file, c.stream);
  const cut = { ...c, from: c.from + lead, to: c.to + lead, ...(clock?.rounded ? { roundedAac: true } : {}) };
  const input = audioInput(cut);
  const mono = channels === 1 ? ',pan=stereo|c0=c0|c1=c0' : '';
  await writeCurvedSound({
    args: [...input.seek, '-vn', '-i', c.file, '-map', `0:a:${soundIndex(c.stream)}`,
      '-af', `${input.trim}${audioDirection(cut)}${mono},aresample=${RATE},aformat=channel_layouts=stereo`],
    from: c.from, to: c.to, clock: curveClock(c.curve, c.from, c.to, c.speed), length: (c.to - c.from) / c.speed, reverse: c.reverse, tape: c.preservesPitch === false, out, signal,
  });
}

/** The mix's clips with every one whose speed changes (`bent`) made into a sound that plays as it is, in `dir`. */
async function curvedSounds(clips, duration, signal) {
  const bent = clips.filter((c) => c.bent && c.at < duration);
  if (!bent.length) return { clips, dir: null };
  const dir = await mkdtemp(join(tmpdir(), 'openfilm-curved-'));
  try {
    /** one for all the clips that play the same part alike @type {Map<string, { of: any, file: string }>} */
    const made = new Map();
    const key = (c) => JSON.stringify([c.file, c.stream ?? 1, c.bent]);
    for (const c of bent) if (!made.has(key(c))) made.set(key(c), { of: { file: c.file, stream: c.stream, ...c.bent }, file: join(dir, `${made.size}.wav`) });
    const jobs = [...made.values()];
    for (let i = 0; i < jobs.length; i += 4) await Promise.all(jobs.slice(i, i + 4).map((job) => curvedSound(job.of, job.file, signal)));
    return { dir, clips: clips.map((c) => {
      const { bent: was, stream: _stream, ...plain } = c;
      return was ? { ...plain, file: made.get(key(c))?.file ?? c.file, channels: 2 } : c;
    }) };
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

async function mixPlain(clips, duration, file, codec, { limit, signal }) {
  // Bound the samples areverse buffers to the part the export actually uses, and what a chain hears ahead of it.
  const used = clips.filter((c) => !c.reverse || c.at < duration);
  const clocks = await sourceClocks(used, signal);
  const channels = new Map();
  const all = used.map(aroundChain).map((c) => {
    const from = c.reverse ? Math.max(c.from, c.to - (duration - c.at + (c.around?.after ?? 0) / RATE) * (c.speed ?? 1)) : c.from;
    const track = audioTrack(c.file, c.stream);
    const clock = clocks.get(track);
    const lead = clock?.confirmed ? clock.lead : 0;
    const count = c.channels ?? clock?.channels ?? channels.get(track) ?? audioChannels(c.file, c.stream);
    if (process.platform === 'win32' && c.channels == null) channels.set(track, count);
    return { ...c, from: (from ?? 0) + lead, ...(c.to == null ? {} : { to: c.to + lead }),
      channels: count, ...(clock?.rounded ? { roundedAac: true } : {}) };
  });
  const tempoDir = await prepareTempoTails(all, { signal, audioDirection, soundIndex, audioInput });
  try {
    return await withPcmEdits(all, limit, signal, (clips) => mixPrepared(clips, duration, file, codec, { limit, signal }));
  } finally {
    if (tempoDir) rmSync(tempoDir, { recursive: true, force: true });
  }
}

// For adjacent edits from the same recording, splitting every decoded frame into every
// cut makes the cost grow with both the number of edits and the length of the recording.
// Route each sample to just one cut. A gap in the source is discarded, never a gap in the mix.
function pcmEdits(clips, at) {
  const first = clips[at[0]];
  if (at.length < 8 || at.length > 512 || !/\.wav$/i.test(first.file) || soundIndex(first.stream)) return;
  // Crossing another input changes the order of floating-point additions in amix.
  if (at[at.length - 1] - at[0] + 1 !== at.length || first.volume !== 1) return;
  const edits = [];
  let source = 0, timeline;
  for (const i of at) {
    const c = clips[i];
    if (c.reverse || (c.speed ?? 1) !== 1 || c.fade || c.chain?.length || c.channels !== first.channels || c.volume !== first.volume) return;
    const times = [c.at, c.from, c.to].map(t => t * RATE);
    if (!times.every(t => t >= 0 && Number.isSafeInteger(Math.round(t)) && Math.abs(t - Math.round(t)) < 1e-5)) return;
    const [start, from, to] = times.map(Math.round);
    if (to <= from || from < source || (timeline != null && start !== timeline)) return;
    edits.push({ from, to });
    source = to;
    timeline = start + (to - from);
  }
  return edits;
}

// Only PCM with an exact sample clock can be read by byte offset. A regular FFmpeg WAV
// puts a LIST/INFO chunk before data. Allow that and RIFF padding, never a list of
// audio segments, a second data chunk, RF64 or a truncated recording.
async function canonicalWave(file, channels, end) {
  let fd;
  try {
    fd = await openMedia(file, constants.O_RDONLY | constants.O_NONBLOCK);
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size < 44 || (channels !== 1 && channels !== 2)) return false;
    const h = Buffer.alloc(Math.min(stat.size, 64 * 1024));
    const block = 2 * channels;
    const { bytesRead } = await fd.read(h, 0, h.length, 0);
    if (bytesRead < 44 || h.toString('latin1', 0, 4) !== 'RIFF' || h.readUInt32LE(4) !== stat.size - 8
      || h.toString('latin1', 8, 16) !== 'WAVEfmt ' || h.readUInt32LE(16) !== 16
      || h.readUInt16LE(20) !== 1 || h.readUInt16LE(22) !== channels || h.readUInt32LE(24) !== RATE
      || h.readUInt32LE(28) !== RATE * block || h.readUInt16LE(32) !== block || h.readUInt16LE(34) !== 16) return false;
    let at = 36;
    while (at + 8 <= bytesRead) {
      const kind = h.toString('latin1', at, at + 4);
      const size = h.readUInt32LE(at + 4);
      at += 8;
      if (kind === 'data') {
        return size === stat.size - at && size % block === 0 && end * block <= size && h.subarray(0, at);
      }
      if (at + size > bytesRead) return false;
      if (kind === 'LIST') {
        if (size < 4 || h.toString('latin1', at, at + 4) !== 'INFO') return false;
        // A malformed embedded tag can make the normal WAV decoder reject the recording.
        for (let tag = at + 4; tag < at + size; ) {
          if (tag + 8 > at + size) return false;
          const length = h.readUInt32LE(tag + 4);
          tag += 8 + length + (length & 1);
          if (tag > at + size) return false;
        }
      } else if (kind !== 'JUNK') return false;
      at += size + (size & 1);
    }
    return false;
  } catch {
    return false;
  } finally {
    await fd?.close().catch(() => {});
  }
}

const PCM_BUDGET = 64 * 1024 * 1024;

// Copy only the ranges that play. Keep a single bounded buffer and write a private
// temporary WAV so the regular decoder, gain, bus and encoder still run unchanged.
async function writePcmEdits(first, edits, bytes, dest, expected, signal) {
  const block = first.channels * 2;
  const input = await openMedia(first.file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const initial = await input.stat();
    const output = await openMedia(dest, 'wx', 0o600);
    try {
      const offset = expected.length;
      const original = Buffer.alloc(offset);
      if ((await input.read(original, 0, offset, 0)).bytesRead !== offset || !original.equals(expected)
          || initial.size !== original.readUInt32LE(4) + 8) return false;
      // The private mix input is always a plain WAV, independent of the source's metadata.
      const header = Buffer.concat([original.subarray(0, 36), original.subarray(offset - 8)]);
      header.writeUInt32LE(bytes + 36, 4);
      header.writeUInt32LE(bytes, 40);
      await output.writeFile(header, { signal });
      const buf = Buffer.allocUnsafe(Math.min(bytes, 256 * 1024));
      for (const { from, to } of edits) {
        for (let pos = from * block; pos < to * block; ) {
          signal?.throwIfAborted();
          const size = Math.min(buf.length, to * block - pos);
          if ((await input.read(buf, 0, size, offset + pos)).bytesRead !== size) return false;
          await output.writeFile(buf.subarray(0, size), { signal });
          pos += size;
        }
      }
      const after = await input.stat();
      return initial.size === after.size && initial.mtimeMs === after.mtimeMs && (await output.stat()).size === 44 + bytes;
    } finally {
      await output.close();
    }
  } finally {
    await input.close();
  }
}

async function withPcmEdits(all, limit, signal, render) {
  if (process.platform !== 'darwin' || all.length < 8) return render(all);
  let dir, remaining = PCM_BUDGET;
  const combined = new Map(), skipped = new Set();
  try {
    const groups = Array.from(soundGroups(all).values(), at => ({ at, edits: pcmEdits(all, at) }));
    // When ffmpeg writes directly, changing the first input's packet boundaries
    // can round fractional samples on *other* tracks differently by one LSB.
    if (!limit && groups.some(g => !g.edits)) return await render(all);
    for (const { at, edits } of groups) {
      const first = all[at[0]];
      if (!edits) continue;
      const frames = edits.reduce((n, e) => n + e.to - e.from, 0);
      const bytes = frames * first.channels * 2;
      if (bytes > remaining) continue;
      const header = await optionalAudioProbe(() => canonicalWave(first.file, first.channels, edits[edits.length - 1].to), signal);
      if (!header) continue;
      try {
        if (!dir) {
          const scratch = tmpdir();
          const { bavail, bsize } = await statfs(scratch);
          // Leave room for the actual export on a nearly full startup disk.
          if (bavail * bsize < PCM_BUDGET + 512 * 1024 * 1024) break;
          dir = await mkdtemp(join(scratch, 'openfilm-edits-'));
        }
        const file = join(dir, `${at[0]}.wav`);
        remaining -= bytes;
        if (!await writePcmEdits(first, edits, bytes, file, header, signal)) {
          await rm(file, { force: true });
          continue;
        }
        combined.set(at[0], { ...first, file, from: 0, to: frames / RATE });
        for (const i of at.slice(1)) skipped.add(i);
      } catch {
        signal?.throwIfAborted();
        // Release even a partially written file before trying the original decoder.
        if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
        return await render(all);
      }
    }
    signal?.throwIfAborted();
    if (!limit && combined.size !== groups.length) return await render(all);
    const clips = combined.size ? all.map((c, i) => combined.get(i) ?? c).filter((_, i) => !skipped.has(i)) : all;
    return await render(clips);
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

// Hundreds of adjacent repetitions otherwise mix hundreds of increasingly long prefixes of silence.
// Loop a short, sample-exact period only after checking its decoded clock. The bus still runs once,
// continuously across every cut. Keep the general graph for gaps, priming offsets and mixed tracks.
async function repeatedPeriod(clips, duration, signal) {
  if (clips.length < 8 || clips.length > 4096) return;
  const first = clips[0];
  const size = Math.round(first.to * RATE);
  if (!aacContainer(first.file) || !(size >= 1024 && size <= 16 * RATE)
      || size / RATE !== first.to || Math.round(duration * RATE) !== size * clips.length
      || (first.channels !== 1 && first.channels !== 2)) return;
  if (!clips.every((c, i) => c.file === first.file && soundIndex(c.stream) === soundIndex(first.stream)
      && (c.from ?? 0) === 0 && c.to === first.to && Math.round(c.at * RATE) === i * size
      && !c.reverse && (c.speed ?? 1) === 1 && !c.fade && !c.chain?.length
      && c.volume === first.volume && c.channels === first.channels)) return;
  if (!audioStreams.get(audioVersion(first.file, first.stream))?.sampleClock) return;
  const args = ['-v', 'error', '-select_streams', `a:${soundIndex(first.stream)}`,
    '-read_intervals', `%+${first.to + 0.1}`, '-show_frames', '-show_entries',
    'frame=pts,nb_samples,channels:stream=codec_name,time_base,sample_rate', '-of', 'json', first.file];
  const out = await new Promise((done) => execFile('ffprobe', args,
    { signal, timeout: 1500, maxBuffer: 512 * 1024, windowsHide: true },
    (error, text, warning) => done(error || warning ? null : text)));
  signal?.throwIfAborted();
  if (!out) return;
  try {
    const { streams, frames } = parseFfprobeJson(out);
    const track = streams[0];
    if (track.codec_name !== 'aac' || track.time_base !== '1/48000' || Number(track.sample_rate) !== RATE) return;
    let end = 0;
    for (const frame of frames) {
      if (frame.pts !== end || frame.channels !== first.channels || !Number.isInteger(frame.nb_samples) || frame.nb_samples <= 0) return;
      end += frame.nb_samples;
      if (end >= size) return size;
    }
  } catch { /* An incomplete optional probe leaves the regular mix intact. */ }
}

async function mixPrepared(all, duration, file, codec, { limit, signal }) {
  const chained = all.filter((c) => c.chain?.length);
  const plain = chained.length ? all.filter((c) => !c.chain?.length) : all;
  const uses = soundGroups(plain);
  const seekable = new Set();
  if (process.platform === 'darwin') for (const at of uses.values()) {
    const file = plain[at[0]].file;
    if (at.length < 2 || !/\.flac$/i.test(file)) continue;
    const from = at.reduce((earliest, i) => Math.min(earliest, plain[i].from ?? 0), Infinity);
    if (from >= 90 && await optionalAudioProbe(() => nativeFlac(file, from), signal)) seekable.add(at);
  }
  const period = process.platform === 'darwin' && limit && !chained.length && uses.size === 1
    ? await repeatedPeriod(plain, duration, signal) : undefined;
  const { inputs, filter: graphFilter } = plain.length ? groupedMixGraph(plain, duration, uses, seekable, period) : { inputs: [], filter: '' };
  const direct = !limit && plain.length > 0 && !chained.length;
  const round = direct && roundPcm16(codec);
  const filter = round ? graphFilter + ';[out]aformat=sample_fmts=dbl[pcm]' : graphFilter;
  /* a mix takes seconds; one that has not ended in minutes never will */
  const timeoutMs = (120 + duration * 2) * 1000;
  /* a long graph goes in a file of its own: a command line has a limit (32,767 characters on Windows), and a film of
     hundreds of sounds passes it */
  const long = filter.length + inputs.reduce((n, a) => n + a.length + 3, 0) > COMMAND_ROOM;
  const script = long ? `${file}.${process.pid}.filter` : null;
  if (script) writeFileSync(script, filter);
  try {
    const graph = script ? [await filterScriptOption(), script] : ['-filter_complex', filter];
    const source = [...inputs, ...graph, '-map', round ? '[pcm]' : '[out]', '-t', String(duration)];
    if (direct) { await ffmpeg([...source, ...codec, file], { signal, timeoutMs, what: 'mixing the sound' }).done; return; }
    await renderSound({ source: plain.length ? source : null, clips: chained.map(chainClip), bus: limit ? new Bus() : null,
      frames: Math.round(duration * RATE), out: file, codec, signal, timeoutMs, what: 'mixing the sound' });
  } finally {
    if (script) rmSync(script, { force: true });
  }
}

// A raw DV demuxer estimates the sample clock after input seeking. NTSC tape can have a
// different number of PCM samples at each video frame; a nonzero seek then changes the sound.
/** @param {string} file */
const rawMacDv = (file) => process.platform === 'darwin' && /\.dv$/i.test(file);

// In sample units, PTS - N is the offset of the current continuous recording. Keep that
// offset in register 0 while the clock only wobbles within one tick. Anchor again at a
// real discontinuity, leaving audioDirection to preserve the gap. Correct *before* splitting
// and trimming so multiple cuts of the same recording use the same samples at their edges.
const alignRoundedAac = "asettb=1/sr,asetpts='N+if(eq(N,0)+gte(abs(PTS-N-ld(0)),SR/100),st(0,PTS-N),ld(0))',";

function audioInput(c) {
  if (rawMacDv(c.file) && c.from > 0) {
    const start = Math.round(c.from * RATE);
    const stop = c.to == null ? '' : ':end_sample=' + Math.round(c.to * RATE);
    return { seek: [], trim: `aresample=${RATE},atrim=start_sample=${start}${stop},asetpts=N/SR/TB,` };
  }
  return { seek: [...(c.from > 0 ? ['-ss', num(c.from)] : []), ...(c.to == null ? [] : ['-t', num(c.to - (c.from ?? 0))])], trim: c.roundedAac ? alignRoundedAac : '' };
}

/**
 * A clip with a chain, with what its chain is given beside it (sound-engine.mjs chainReach) in its cut: its file's sound
 * before and after it, none of it heard; of one played backwards, only what was cut off its start. `around` says what of
 * the cut is the clip: `start` on the film and `length`, frames, from `before` frames into it.
 */
function aroundChain(c) {
  if (!c.chain?.length) return c;
  const frames = (/** @type {number} */ s) => Math.round(s * RATE);
  const speed = c.speed ?? 1, skip = c.skip ?? 0, from = frames(skip), start = frames(c.at);
  const length = c.to == null ? Infinity : Math.max(0, frames(c.at + (c.to - (c.from ?? 0)) / speed) - start);
  const place = c.reverse ? 0 : Math.max(0, frames((c.from ?? 0) / speed - skip));
  const reach = chainReach(c.chain, { place, from, length: from + length, joined: /** @type {[number, number]} */ ((c.joined ?? [0, 0]).map(frames)), stretched: speed !== 1 });
  const before = (reach.before / RATE) * speed, after = c.reverse ? 0 : (reach.after / RATE) * speed;
  return { ...c, at: c.at - reach.before / RATE, ...(c.reverse ? { to: c.to + before } : { from: Math.max(0, (c.from ?? 0) - before) }),
    ...(c.reverse || c.to == null ? {} : { to: c.to + after }), around: { ...reach, start, length } };
}

/**
 * A clip with a chain (as aroundChain has it), for renderSound: its sound alone decoded by ffmpeg (cut, at its speed, on
 * both sides, at the mix's rate), its chain run on it, then its volume and fades (fadeFilter's ramps), from the same
 * sample as mixGraph.
 * @returns {import('./sound-render.mjs').ChainClip}
 */
function chainClip(c) {
  const speed = clipTempo(c);
  const mono = c.channels === 1 ? ',pan=stereo|c0=c0|c1=c0' : '';
  const input = audioInput(c);
  const args = [...input.seek, '-vn', '-i', c.file,
    '-map', `0:a:${soundIndex(c.stream)}`, '-af', `${input.trim}${audioDirection(c)}${speed}${mono},aresample=${RATE},aformat=channel_layouts=stereo`];
  const fade = c.fade;
  const ramp = (/** @type {number} */ u) => {
    let g = 1;
    if (fade.in > 0) g *= Math.min(1, u / fade.in);
    if (fade.out > 0) g *= Math.min(1, (fade.length - u) / fade.out);
    return Math.max(0, Math.min(1, g)) * levelOf(fade.levels, u);
  };
  const { start, length, before, at, film } = c.around;
  return { args, start, length, warm: before, chain: /** @type {import('./sound-engine.mjs').ClipChain} */ (clipChain(c.chain, RATE, at, film)),
    gain: fade && (fade.in > 0 || fade.out > 0 || fade.levels?.length) ? (i) => c.volume * ramp(i / RATE + fade.skip) : () => c.volume };
}

/** How long a mix's command may be before its graph goes in a file: well under Windows' limit, with room for the rest. */
export const COMMAND_ROOM = 24_000;

/** A native FLAC starts at sample zero and its output is independent of the earlier decoder history.
 * Check the STREAMINFO header as a renamed compressed file or a container with an edit list needs its original path.
 * @param {string} file @param {number} from */
async function nativeFlac(file, from) {
  let fd;
  try {
    fd = await openMedia(file, constants.O_RDONLY | constants.O_NONBLOCK);
    const stat = await fd.stat();
    if (!stat.isFile()) return false;
    const info = Buffer.alloc(42);
    if ((await fd.read(info, 0, 42, 0)).bytesRead !== 42 || info.toString('latin1', 0, 4) !== 'fLaC'
      || (info[4] & 0x7f) !== 0 || info.readUIntBE(5, 3) !== 34) return false;
    const rate = info.readUIntBE(18, 3) >>> 4;
    const samples = (info[21] & 15) * 2 ** 32 + info.readUInt32BE(22);
    if (!rate || !(from * rate < samples) || info.readUInt16BE(8) < 16 || info.readUInt16BE(10) < info.readUInt16BE(8)) return false;
    // Skip the metadata payloads (including cover art) using their declared lengths.
    const header = Buffer.alloc(4);
    let offset = 42;
    let last = info[4] & 0x80;
    for (let blocks = 0; !last; blocks++) {
      if (blocks >= 64 || offset + 4 >= stat.size || (await fd.read(header, 0, 4, offset)).bytesRead !== 4) return false;
      const type = header[0] & 0x7f;
      if (type === 0 || type === 127) return false;
      last = header[0] & 0x80;
      offset += 4 + header.readUIntBE(1, 3);
    }
    return offset + 4 < stat.size && (await fd.read(header, 0, 4, offset)).bytesRead === 4
      && header[0] === 0xff && (header[1] & 0xfe) === 0xf8;
  } catch {
    return false;
  } finally {
    await fd?.close().catch(() => {});
  }
}

// The header is an optional optimization. Keep a delayed volume from occupying more than one
// filesystem worker in this process. After the brief budget, use the existing decoder path.
let probingHeader = false;
async function optionalAudioProbe(probe, signal) {
  signal?.throwIfAborted();
  if (probingHeader) return false;
  probingHeader = true;
  const read = probe().finally(() => { probingHeader = false; });
  let timer, stop;
  const limit = new Promise((resolve) => {
    stop = () => resolve(false);
    timer = setTimeout(stop, 150);
    signal?.addEventListener('abort', stop, { once: true });
  });
  try {
    const known = await Promise.race([read, limit]);
    signal?.throwIfAborted();
    return known;
  } finally {
    clearTimeout(timer);
    if (stop) signal?.removeEventListener('abort', stop);
  }
}

/** Reset the source clock and, for reversed footage, turn any silence at the end of its window into a lead-in. */
export function audioDirection({ from, to, reverse }, sourceOrigin = 0, sampleClock = false) {
  // A sought input starts on the cut's clock; atrim on a shared input keeps its source timestamps.
  // Align at the input rate before reversing or changing speed. A millisecond tolerates coarse container timestamps.
  const shift = sourceOrigin ? `asetpts=PTS-${num(sourceOrigin)}/TB,` : '';
  // AAC camera tracks with a one-sample time base can have small gaps or overlaps. Both
  // thresholds must allow correction. Keep one sample of timestamp jitter undisturbed.
  const correction = sampleClock ? 'min_comp=0.00004:min_hard_comp=0.00004' : 'min_hard_comp=0.001';
  const aligned = `${shift}aresample=async=1:${correction}:first_pts=0`;
  if (!reverse || to == null) return aligned;
  const length = String(Number((to - from).toFixed(9)));
  return `${aligned},asetpts=N/SR/TB,apad=whole_dur=${length},atrim=0:${length},areverse,asetpts=N/SR/TB`;
}

/**
 * The inputs and the filter graph of a mix. A file used by one sound is an input that seeks to its part (-ss/-t: a
 * clip deep inside a long recording is not decoded from the start, except raw DV whose audio clock needs its prefix);
 * one used by several is read once and split, each
 * part cut from it, so a film that uses one sound a hundred times has one input, not a hundred. Each of a file's sounds
 * (a clip's `stream`) counts as a file of its own. A part's times are written by `num`: a range cut on a clip's edge
 * leaves a start like 2.7755575615628914e-17, and ffmpeg fails on an exponent in -ss, -t and atrim alike.
 */
export function mixGraph(clips, duration) {
  return groupedMixGraph(clips, duration, soundGroups(clips), new Set());
}

function soundGroups(clips) {
  /** @type {Map<string, number[]>} */
  const uses = new Map();
  clips.forEach((c, i) => {
    const key = audioTrack(c.file, c.stream);
    const indices = uses.get(key);
    if (indices) indices.push(i);
    else uses.set(key, [i]);
  });
  return uses;
}

// A recording with many short excerpts can otherwise send every decoded frame
// down dozens of filter chains. Decode continuously to preserve AAC history.
// Keep complete frames at the edges and the original PTS for each cut's atrim.
function sparseAudio(clips, at) {
  if (process.platform !== 'win32' || at.length < 8 || at.length > 128 || !/\.(mp4|mov|m4a)$/i.test(clips[at[0]].file)) return '';
  const windows = [];
  for (const i of [...at].sort((a, b) => clips[a].from - clips[b].from)) {
    const { from, to, reverse } = clips[i];
    if (reverse || !(from >= 0 && Number.isFinite(to) && to > from)) return '';
    const prior = windows.at(-1);
    if (prior && from - prior[1] < 4) prior[1] = Math.max(prior[1], to);
    else windows.push([from, to]);
  }
  const end = windows.at(-1)[1], span = end - windows[0][0];
  if (span < 120 || windows.length > 32 || windows.reduce((n, [a, b]) => n + b - a, 0) * 3 > span) return '';
  const keep = windows.map(([a, b]) => `lte(t,${num(b + 0.2)})*gte(t+samples_n/sample_rate,${num(a - 0.2)})`).join('+');
  return `atrim=end=${num(end + 0.2)},aselect='isnan(t)+${keep}',`;
}

// Identical sped-up effects can share the time stretch through stereo conversion.
// clipTempo includes the trim length rounded at this placement on the sample grid.
function tempoInputs(clips, at, repeats) {
  if (process.platform !== 'win32' || at.length < 4) return at;
  const cuts = new Map();
  return at.filter(i => {
    const c = clips[i];
    if (!(c.speed > 1) || c.reverse || c.fade || c.chain?.length || c.to == null) return true;
    const key = JSON.stringify([c.from, c.to, c.channels, c.volume, clipTempo(c, i)]);
    const first = cuts.get(key);
    if (first === undefined) { cuts.set(key, i); return true; }
    if (!repeats.has(first)) repeats.set(first, [first]);
    repeats.get(first).push(i);
    return false;
  });
}

/** From this many sounds on, they are cut and placed in groups: one by one, the work grows with their number squared. */
const GROUPED = 16;

// Sent straight to every cut, each decoded frame passes as many trims as the recording has cuts.
// Send it to groups of cuts near each other in the recording first, each taking whole frames
// around its own (as sparseAudio does), so every cut still gets the frames it got.
function splitCuts(clips, takes, input) {
  const split = (from, list) => `${from}asplit=${list.length}${list.map((i) => `[s${i}]`).join('')}`;
  if (takes.length < GROUPED) return [split(input, takes)];
  const size = Math.ceil(Math.sqrt(takes.length));
  const sorted = [...takes].sort((a, b) => (clips[a].from ?? 0) - (clips[b].from ?? 0));
  const near = Array.from({ length: Math.ceil(sorted.length / size) }, (_, g) => sorted.slice(g * size, (g + 1) * size));
  return [`${input}asplit=${near.length}${near.map((list) => `[near${list[0]}]`).join('')}`, ...near.map((list) => {
    const end = Math.max(...list.map((i) => clips[i].to ?? Infinity));
    const until = Number.isFinite(end) ? `atrim=end=${num(end + 0.2)},` : '';
    return split(`[near${list[0]}]${until}aselect='isnan(t)+gte(t+samples_n/sample_rate,${num((clips[list[0]].from ?? 0) - 0.2)})',`, list);
  })];
}

// Sounds that follow one another, in groups: delayed from the film's start, each would add its own
// silence up to there to the mix. No two sounds of a group play at once, so the sum of the groups
// adds the same numbers in the same order.
function followingSounds(clips) {
  if (clips.length < GROUPED) return clips.map((_, i) => [i]);
  const size = Math.ceil(Math.sqrt(clips.length));
  const groups = [];
  let end = Infinity;
  clips.forEach((c, i) => {
    const group = groups.at(-1);
    if (group && group.length < size && Math.round(c.at * RATE) >= end) group.push(i);
    else groups.push([i]);
    end = c.to == null ? Infinity : Math.round((c.at + (c.to - (c.from ?? 0)) / (c.speed ?? 1)) * RATE);
  });
  return groups;
}

function groupedMixGraph(clips, duration, uses, seekable, period = undefined) {
  const repetitions = period ? clips.length : 1;
  if (period) {
    clips = clips.slice(0, 1);
    uses = soundGroups(clips);
  }
  const inputs = [];
  const splits = [];
  /** @type {string[]} */
  const source = [];
  /** @type {number[]} source time still present after trimming a shared input */
  const origins = [];
  const sampleClocks = new Set();
  const repeats = new Map();
  // Each file and stream pair contributes one input, regardless of its seek options.
  let inputIndex = 0;
  for (const at of uses.values()) {
    const n = inputIndex++;
    const first = clips[at[0]];
    if (process.platform === 'darwin' && at.length === 1 && !first.reverse && (first.speed ?? 1) === 1 && aacContainer(first.file)
        && audioStreams.get(audioVersion(first.file, first.stream))?.sampleClock) sampleClocks.add(at[0]);
    const path = first.file;
    /* its sound: `[n:a]` is the file's first, `[n:a:1]` its second */
    const sound = `${n}:a${soundIndex(first.stream) ? `:${soundIndex(first.stream)}` : ''}`;
    if (period) {
      inputs.push('-vn', '-i', path);
      source[0] = `[${sound}]atrim=end_sample=${period},`;
    } else if (at.length === 1) {
      const c = first;
      const input = audioInput(c);
      inputs.push(...input.seek, '-vn', '-i', path);
      source[at[0]] = `[${sound}]${input.trim}`;
    } else {
      // Every cut uses the original source clock. Native FLAC can skip the unused minutes before its
      // first cut. Restore the timestamp removed by input seeking so every downstream atrim keeps its original units.
      const earliest = at.reduce((from, i) => Math.min(from, clips[i].from ?? 0), Infinity);
      if (seekable.has(at)) {
        const seek = String(Math.floor(earliest) - 4);
        inputs.push('-ss', seek, '-itsoffset', seek);
      }
      inputs.push('-vn', '-i', path);
      const takes = tempoInputs(clips, at, repeats);
      const prefix = earliest > 0 ? `atrim=start=${num(earliest)},` : '';
      const clock = first.roundedAac ? alignRoundedAac : rawMacDv(path) && at.some(i => clips[i].from > 0) ? `aresample=${RATE},` : '';
      splits.push(...splitCuts(clips, takes, `[${sound}]${clock}${prefix}${sparseAudio(clips, takes)}`));
      for (const i of takes) {
        const c = clips[i];
        const cut = c.from > 0 || c.to != null ? `atrim=${c.from > 0 ? `start=${num(c.from)}` : ''}${c.from > 0 && c.to != null ? ':' : ''}${c.to != null ? `end=${num(c.to)}` : ''},` : '';
        source[i] = `[s${i}]${cut}`;
        origins[i] = c.from ?? 0;
      }
    }
  }
  const groups = followingSounds(clips);
  const starts = groups.flatMap((group) => group.map(() => (group.length > 1 ? Math.round(clips[group[0]].at * RATE) : 0)));
  const chains = clips.map((c, i) => {
    // Delay each placement separately and preserve the original floating-point sum order.
    const place = period ? `aloop=loop=${repetitions - 1}:size=${period}:start=0[a${i}]` : `adelay=${Math.round(c.at * RATE) - starts[i]}S:all=1[a${i}]`;
    if (!source[i]) return `[repeat${i}]${place}`;
    const fade = fadeFilter(c.fade);
    const trim = `${audioDirection(c, origins[i], sampleClocks.has(i))}${clipTempo(c, i)}${fade ? `,${fade}` : ''}`;
    /* a mono sound on both sides at its own level, as a browser plays it (ffmpeg's own upmix puts it 3 dB lower) */
    const mono = c.channels === 1 ? ',pan=stereo|c0=c0|c1=c0' : '';
    const processed = `${source[i]}${trim},volume=${c.volume}${mono},aresample=${RATE},aformat=channel_layouts=stereo`;
    const same = repeats.get(i);
    if (!same) return `${processed},${place}`;
    splits.push(`${processed},asplit=${same.length}${same.map(j => `[repeat${j}]`).join('')}`);
    return `[repeat${i}]${place}`;
  });
  /* padded to the film's length and no further, and cut there: the mix always ends. The mix is given its timestamps
     first, from its samples (it starts at 0 and has no gaps): at times amix's frames come without any (ffmpeg 8 on
     Linux, about one mix in 25 with three inputs), and apad, which pads by them, then padded nothing and a film whose
     last sound ended before it did got a mix that ended there */
  const added = (/** @type {string[]} */ sounds) => `${sounds.join('')}amix=inputs=${sounds.length}:normalize=0:dropout_transition=0,asetpts=N/SR/TB`;
  const placed = groups.map((group) => (group.length > 1 ? `[g${group[0]}]` : `[a${group[0]}]`));
  const joins = groups.filter((group) => group.length > 1)
    .map((group) => `${added(group.map((i) => `[a${i}]`))},adelay=${starts[group[0]]}S:all=1[g${group[0]}]`);
  const sum = `${added(placed)},apad=whole_dur=${duration},atrim=0:${duration}[out]`;
  return { inputs, filter: [...splits, ...chains, ...joins, sum].join(';') };
}

/** @type {Promise<string> | null} */
let scriptOption = null;
/**
 * The option that reads a filter graph from a file: `-/filter_complex` since ffmpeg 7, `-filter_complex_script` before
 * (the one older builds know; newer ones drop it).
 */
export function filterScriptOption() {
  scriptOption ??= new Promise((done) => {
    const r = spawnSync('ffmpeg', ['-hide_banner', '-version'], { encoding: 'utf8', windowsHide: true });
    const major = Number(/^ffmpeg version n?(\d+)\./m.exec(String(r.stdout ?? ''))?.[1]);
    done(Number.isFinite(major) && major < 7 ? '-filter_complex_script' : '-/filter_complex');
  });
  return scriptOption;
}

