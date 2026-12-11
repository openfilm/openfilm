/**
 * The kernel's tools for media through ffmpeg (moved out of shared.mjs, which re-exports them for the film's code): a
 * project's cache folder (`outDir`), ffmpeg run and stopped (`ffmpeg`, `kill`), a file's sounds known (`audioChannels`,
 * `knowAudioChannels`, `hasAudio`), sounds as clips of a mix and mixed (`checkSound`, `audioClips`, `soundSources`,
 * `mix`, `mixGraph`, `fadeFilter`, `audioDirection`), and small helpers (`hash`, `fmt`, `shown`, `write`). Nothing here
 * knows a film: a sound is a file and where and how it plays.
 */
import { execFile, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileOf } from './media-links.mjs';
import { Bus, RATE, clipChain } from './sound-engine.mjs';
import { renderSound } from './sound-render.mjs';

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
  if (c.reverse != null && typeof c.reverse !== 'boolean') throw new Error(`sound ${c.src}: reverse must be a boolean`);
  if (c.reverse && !finite(c.to)) throw new Error(`sound ${c.src}: reverse needs a source end`);
  if (c.fade != null && !(Array.isArray(c.fade) && c.fade.length === 2 && c.fade.every(finite))) throw new Error(`sound ${c.src}: fade must be two numbers`);
  if (c.levels != null && !(Array.isArray(c.levels) && c.levels.every((p) => Array.isArray(p) && finite(p[0]) && finite(p[1]) && p[1] >= 0
    && (p.length === 2 || (p.length === 3 && LEVEL_CURVES.includes(p[2]))))
    && c.levels.every((p, i) => i === 0 || p[0] > c.levels[i - 1][0]))) {
    throw new Error(`sound ${c.src}: levels must be [seconds into it, level] pairs in order of time, levels 0 or more, each with the curve to the next as a third when it has one (${LEVEL_CURVES.join(', ')})`);
  }
  if (c.stream != null && !(Number.isInteger(c.stream) && c.stream >= 1)) throw new Error(`sound ${c.src}: stream must be which of the file's sounds, a whole number from 1`);
  return c;
}

/**
 * The film's sounds that exist on disk, moved so that `from` is film time 0. A sound's fades (`fade: [in, out]`,
 * film seconds) and its volume over its time (`levels: [[seconds into it, level, curve?], …]`) go along as its ramps
 * (`fade`: `in`, `out`, `levels`): `length` its seconds on the film, `skip` how many of them were cut off its start by
 * `from`.
 */
export function audioClips(root, entry, clips, from = 0) {
  return soundSources(root, entry, clips, from).filter((c) => hasAudio(c.file, c.stream));
}

export function soundSources(root, entry, clips, from) {
  return (clips ?? []).map((c) => {
    checkSound(c);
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
    return { file: fileOf(root, entry, c.src), ...stream, at: Math.max(0, at), from: start, to, volume: c.volume ?? 1, speed,
      ...(c.reverse ? { reverse: true } : {}), ...(fade ? { fade } : {}) };
  })
    /* a sound is in the mix when at least one sample of it is left after `from`: one that ends there is left a few
       1e-17 s by rounding (0.3 - 0.1 is 0.19999999999999998), which is no sound, and no length ffmpeg reads */
    .filter((c) => (c.to == null || (c.to - c.from) / c.speed >= 1 / RATE) && existsSync(c.file));
}

/** ffmpeg's index of a file's `stream`th sound (film.html's #track=, from 1): `a:0` for the first. */
export const soundIndex = (stream) => (stream > 1 ? stream - 1 : 0);

const audioStreams = new Map();
/**
 * How many channels a file's `stream`th sound has (the first without one): 0 when it has no such sound (a video clip
 * may be silent). Kept by the file's version, so a file made again at the same path (Studio runs for days) is asked
 * again; a file ffprobe could not read is not kept as silent.
 */
export function audioChannels(file, stream = 1) {
  let version = '';
  try { const s = statSync(file); version = `${s.mtimeMs}:${s.size}`; } catch { /* gone: asked as it is */ }
  const key = `${file}\0${version}\0${soundIndex(stream)}`;
  if (!audioStreams.has(key)) {
    const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', `a:${soundIndex(stream)}`, '-show_entries', 'stream=channels', '-of', 'csv=p=0', file], { encoding: 'utf8', windowsHide: true });
    if (r.error) throw new Error(`ffprobe: ${/** @type {NodeJS.ErrnoException} */ (r.error).code === 'ENOENT' ? 'not found on the PATH (it comes with ffmpeg)' : r.error.message}`);
    const out = (r.stdout ?? '').trim();
    const channels = out ? Number.parseInt(out, 10) || 2 : 0;
    if (r.status !== 0) return channels;
    audioStreams.set(key, channels);
  }
  return audioStreams.get(key);
}

/**
 * audioChannels of each of `files` (a path, its first sound; or `{ file, stream }`) asked beforehand, in parallel
 * without holding the process (a server answering other requests meanwhile): audioChannels then answers from what is
 * kept.
 * @param {(string | { file: string, stream?: number })[]} files @param {AbortSignal} [signal]
 */
export async function knowAudioChannels(files, signal) {
  const unique = [...new Map(files.map((f) => (typeof f === 'string' ? { file: f, stream: 1 } : { file: f.file, stream: f.stream ?? 1 }))
    .map((f) => [`${f.file}\0${soundIndex(f.stream)}`, f])).values()];
  const probe = async ({ file, stream }) => {
    let version = '';
    try { const s = statSync(file); version = `${s.mtimeMs}:${s.size}`; } catch { return; }
    const key = `${file}\0${version}\0${soundIndex(stream)}`;
    if (audioStreams.has(key)) return;
    const said = await new Promise((done) => execFile('ffprobe',
      ['-v', 'error', '-select_streams', `a:${soundIndex(stream)}`, '-show_entries', 'stream=channels', '-of', 'csv=p=0', file],
      { signal, windowsHide: true }, (error, out) => done(error ? null : out.trim())));
    /* not read: audioChannels asks again, and says why */
    if (said != null) audioStreams.set(key, said ? Number.parseInt(said, 10) || 2 : 0);
  };
  for (let i = 0; i < unique.length; i += 4) {
    signal?.throwIfAborted();
    await Promise.all(unique.slice(i, i + 4).map(probe));
  }
  signal?.throwIfAborted();
}

/** Whether a file has its `stream`th sound (the first without one; a video clip may be silent). */
export function hasAudio(file, stream = 1) {
  return audioChannels(file, stream) > 0;
}

/** atempo chain for a playback rate (pitch kept); each stage takes 0.5–2. */
function tempo(speed) {
  const out = [];
  let s = speed;
  while (s > 2) { out.push('atempo=2'); s /= 2; }
  while (s < 0.5) { out.push('atempo=0.5'); s /= 0.5; }
  if (Math.abs(s - 1) > 1e-6) out.push(`atempo=${s}`);
  return out.join(',');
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
 * straight steps on it (straightLevels), written as a sum of clamped ramps so a hundred points nest nothing.
 * Empty without points.
 * @param {([number, number] | [number, number, string])[] | undefined} levels @param {string} u
 */
export function levelsExpression(levels, u) {
  if (!levels?.length) return '';
  const roots = straightLevels(levels).map(([x, v]) => [x, Math.cbrt(v)]);
  const terms = [];
  for (let i = 1; i < roots.length; i++) {
    const dy = roots[i][1] - roots[i - 1][1];
    if (Math.abs(dy) < 1e-9) continue;
    terms.push(`${dy < 0 ? '-' : '+'}${num(Math.abs(dy))}*clip((${u}-${num(roots[i - 1][0])})/${num(roots[i][0] - roots[i - 1][0])},0,1)`);
  }
  if (!terms.length) return num(levels[0][1]);
  return `pow(${num(roots[0][1])}${terms.join('')},3)`;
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
 * it is (to be measured). ffmpeg mixes; the bus, and a clip's chain (`chain`, sound-engine.mjs clipChain: none has one
 * today), are the sound engine's, run in Node on the samples (src/sound-render.mjs).
 */
export async function mix(clips, duration, file, codec = ['-c:a', 'aac', '-b:a', '192k'], { limit = false, signal = undefined } = {}) {
  signal?.throwIfAborted();
  // Bound the samples areverse buffers to the part the export actually uses.
  const all = clips.filter((c) => !c.reverse || c.at < duration).map((c) => ({
    ...c,
    ...(c.reverse ? { from: Math.max(c.from, c.to - (duration - c.at) * (c.speed ?? 1)) } : {}),
    channels: c.channels ?? audioChannels(c.file, c.stream),
  }));
  const chained = all.filter((c) => c.chain?.length);
  const plain = chained.length ? all.filter((c) => !c.chain?.length) : all;
  const { inputs, filter } = plain.length ? mixGraph(plain, duration) : { inputs: [], filter: '' };
  /* a mix takes seconds; one that has not ended in minutes never will */
  const timeoutMs = (120 + duration * 2) * 1000;
  /* a long graph goes in a file of its own: a command line has a limit (32,767 characters on Windows), and a film of
     hundreds of sounds passes it */
  const long = filter.length + inputs.reduce((n, a) => n + a.length + 3, 0) > COMMAND_ROOM;
  const script = long ? `${file}.${process.pid}.filter` : null;
  if (script) writeFileSync(script, filter);
  try {
    const graph = script ? [await filterScriptOption(), script] : ['-filter_complex', filter];
    const source = [...inputs, ...graph, '-map', '[out]', '-t', String(duration)];
    if (!limit && plain.length && !chained.length) { await ffmpeg([...source, ...codec, file], { signal, timeoutMs, what: 'mixing the sound' }).done; return; }
    await renderSound({ source: plain.length ? source : null, clips: chained.map(chainClip), bus: limit ? new Bus() : null,
      frames: Math.round(duration * RATE), out: file, codec, signal, timeoutMs, what: 'mixing the sound' });
  } finally {
    if (script) rmSync(script, { force: true });
  }
}

/**
 * A clip with a chain, for renderSound: its sound alone decoded by ffmpeg (cut, at its speed, on both sides, at the
 * mix's rate), its chain run on it, then its volume and fades (fadeFilter's ramps), from where the mix places it (to
 * the millisecond, as mixGraph's adelay).
 * @returns {import('./sound-render.mjs').ChainClip}
 */
function chainClip(c) {
  const speed = c.speed && c.speed !== 1 ? `,${tempo(c.speed)}` : '';
  const mono = c.channels === 1 ? ',pan=stereo|c0=c0|c1=c0' : '';
  const args = [...(c.from > 0 ? ['-ss', num(c.from)] : []), ...(c.to != null ? ['-t', num(c.to - c.from)] : []), '-vn', '-i', c.file,
    '-map', `0:a:${soundIndex(c.stream)}`, '-af', `${audioDirection(c)}${speed}${mono},aresample=${RATE},aformat=channel_layouts=stereo`];
  const fade = c.fade;
  const ramp = (/** @type {number} */ u) => {
    let g = 1;
    if (fade.in > 0) g *= Math.min(1, u / fade.in);
    if (fade.out > 0) g *= Math.min(1, (fade.length - u) / fade.out);
    return Math.max(0, Math.min(1, g)) * levelOf(fade.levels, u);
  };
  return { args, start: Math.round(c.at * 1000) * (RATE / 1000), chain: /** @type {import('./sound-engine.mjs').Processor} */ (clipChain(c.chain)),
    gain: fade && (fade.in > 0 || fade.out > 0 || fade.levels?.length) ? (i) => c.volume * ramp(i / RATE + fade.skip) : () => c.volume };
}

/** How long a mix's command may be before its graph goes in a file: well under Windows' limit, with room for the rest. */
export const COMMAND_ROOM = 24_000;

/** Reset the source clock and, for reversed footage, turn any silence at the end of its window into a lead-in. */
export function audioDirection({ from, to, reverse }) {
  if (!reverse || to == null) return 'asetpts=PTS-STARTPTS';
  const length = String(Number((to - from).toFixed(9)));
  return `asetpts=N/SR/TB,apad=whole_dur=${length},atrim=0:${length},areverse,asetpts=N/SR/TB`;
}

/**
 * The inputs and the filter graph of a mix. A file used by one sound is an input that seeks to its part (-ss/-t: a
 * clip deep inside a long recording is not decoded from the start); one used by several is read once and split, each
 * part cut from it, so a film that uses one sound a hundred times has one input, not a hundred. Each of a file's sounds
 * (a clip's `stream`) counts as a file of its own. A part's times are written by `num`: a range cut on a clip's edge
 * leaves a start like 2.7755575615628914e-17, and ffmpeg fails on an exponent in -ss, -t and atrim alike.
 */
export function mixGraph(clips, duration) {
  /** @type {Map<string, number[]>} */
  const uses = new Map();
  clips.forEach((c, i) => { const key = `${soundIndex(c.stream)}\0${c.file}`; uses.set(key, [...(uses.get(key) ?? []), i]); });
  const inputs = [];
  const splits = [];
  /** @type {string[]} */
  const source = [];
  for (const at of uses.values()) {
    const n = inputs.filter((a) => a === '-i').length;
    const first = clips[at[0]];
    const path = first.file;
    /* its sound: `[n:a]` is the file's first, `[n:a:1]` its second */
    const sound = `${n}:a${soundIndex(first.stream) ? `:${soundIndex(first.stream)}` : ''}`;
    if (at.length === 1) {
      const c = first;
      inputs.push(...(c.from > 0 ? ['-ss', num(c.from)] : []), ...(c.to != null ? ['-t', num(c.to - c.from)] : []), '-vn', '-i', path);
      source[at[0]] = `[${sound}]`;
    } else {
      inputs.push('-vn', '-i', path);
      splits.push(`[${sound}]asplit=${at.length}${at.map((i) => `[s${i}]`).join('')}`);
      for (const i of at) {
        const c = clips[i];
        const cut = c.from > 0 || c.to != null ? `atrim=${c.from > 0 ? `start=${num(c.from)}` : ''}${c.from > 0 && c.to != null ? ':' : ''}${c.to != null ? `end=${num(c.to)}` : ''},` : '';
        source[i] = `[s${i}]${cut}`;
      }
    }
  }
  const chains = clips.map((c, i) => {
    const fade = fadeFilter(c.fade);
    const trim = `${audioDirection(c)}${c.speed && c.speed !== 1 ? `,${tempo(c.speed)}` : ''}${fade ? `,${fade}` : ''}`;
    const delay = Math.round(c.at * 1000);
    /* a mono sound on both sides at its own level, as a browser plays it (ffmpeg's own upmix puts it 3 dB lower) */
    const mono = c.channels === 1 ? ',pan=stereo|c0=c0|c1=c0' : '';
    return `${source[i]}${trim},volume=${c.volume},adelay=${delay}:all=1${mono},aresample=48000,aformat=channel_layouts=stereo[a${i}]`;
  });
  /* padded to the film's length and no further, and cut there: the mix always ends. The mix is given its timestamps
     first, from its samples (it starts at 0 and has no gaps): at times amix's frames come without any (ffmpeg 8 on
     Linux, about one mix in 25 with three inputs), and apad, which pads by them, then padded nothing and a film whose
     last sound ended before it did got a mix that ended there */
  const sum = `${clips.map((_, i) => `[a${i}]`).join('')}amix=inputs=${clips.length}:normalize=0:dropout_transition=0,asetpts=N/SR/TB,apad=whole_dur=${duration},atrim=0:${duration}[out]`;
  return { inputs, filter: [...splits, ...chains, sum].join(';') };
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

