import { execFile, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { FilmPage, FrameError, launch, serve } from './host.mjs';
import { FILM_FILE, readFilmFile } from './film-doc.mjs';
import { readableLink, referenceSource } from './media-links.mjs';
import { projectAround } from './project-folder.mjs';
import { Bus, RATE, clipChain } from './sound-engine.mjs';
import { renderSound } from './sound-render.mjs';

/**
 * A film argument (a project folder with film.html, a folder inside one, a folder with index.html, or an .html file)
 * → { root, entry, dir, name }. `root` is what gets served: the film's project (the nearest folder with film.html, up
 * to the current folder), so a scene page can load ../fonts like the film that holds it; else the film's own
 * folder. Never a plain folder above it: a web page runs code from anywhere, and the files beside its project (other
 * projects, the person's own) are none of its business. A host that keeps an edit elsewhere in a project names the
 * project as `base`, and it is served when the film is inside it.
 * `dir` is the film's own folder, where .film/ output goes.
 */
export function locate(target = '.', base = undefined) {
  const abs = resolve(target);
  if (!existsSync(abs)) throw new UsageError(`${target}: no such file or folder`);
  const isDir = statSync(abs).isDirectory();
  // A folder is its film.html (the edit) when it has one, otherwise its index.html (a single page). Run from a
  // folder inside a project (scenes/), it is the project around it: the nearest film.html above.
  let file = isDir ? (existsSync(join(abs, FILM_FILE)) ? join(abs, FILM_FILE) : join(abs, 'index.html')) : abs;
  if (!existsSync(file) && isDir) {
    for (let up = dirname(abs); up !== dirname(up); up = dirname(up)) {
      if (existsSync(join(up, FILM_FILE))) { file = join(up, FILM_FILE); break; }
    }
  }
  if (!existsSync(file)) {
    const project = isDir ? projectAround(abs) : null;
    throw new Error(project ? `${target}: the project ${project} has no ${FILM_FILE} yet: it has a film once one is written (the edit starts it in Studio)`
      : `${target}: no ${FILM_FILE} here or above, and no index.html ('openfilm open' makes a project)`);
  }
  const dir = dirname(file);
  const root = base !== undefined && file.startsWith(resolve(base) + sep) ? resolve(base) : projectOf(dir);
  const entry = relative(root, file).split(sep).join('/');
  const name = basename(file) === 'index.html' || basename(file) === FILM_FILE ? basename(dir) : basename(file).replace(/\.html?$/i, '');
  return { root, entry: encodeURI(entry), dir, name, isFilm: basename(file) === FILM_FILE };
}

/** The nearest folder with film.html from `dir` up to the current folder, else `dir`. */
function projectOf(dir) {
  const cwd = resolve(process.cwd());
  for (let up = dir; up === cwd || up.startsWith(cwd + sep); up = dirname(up)) if (existsSync(join(up, FILM_FILE))) return up;
  return dir;
}

/**
 * Positional arguments in any order: a time (`7.5`), a range (`6-9`), or the film (a path). Anything else is an error,
 * so a typo never silently means "the whole film".
 */
/** A command written wrong (a range that ends before it starts, a path that is not there): exit status 2. */
export class UsageError extends Error {}

/**
 * `moments`: every time and range given, in their order (look draws several in one sheet); `at` and `range` are the
 * last of each.
 * @returns {{ film: string, at: number | null, range: [number, number] | null, moments: Array<number | [number, number]> }}
 */
export function parseTarget(args) {
  let film = '.';
  let at = null;
  let range = null;
  /** @type {Array<number | [number, number]>} */
  const moments = [];
  for (const arg of args) {
    if (/^\d+(\.\d+)?$/.test(arg)) { at = Number(arg); moments.push(at); }
    else if (/^\d+(\.\d+)?-\d+(\.\d+)?$/.test(arg)) { const [a, b] = arg.split('-').map(Number); if (!(b > a)) throw new UsageError(`range ${arg}: the end must be after the start`); range = [a, b]; moments.push(range); }
    else film = arg;
  }
  return { film, at, range, moments };
}

/**
 * Serve the film's folder, open it in Chromium, wait for window.film and `ready`. `playable`: its picture is wanted,
 * so footage this browser does not decode (ProRes; HEVC without a chip for it) is served as a copy it plays, made
 * before the film opens (seekable.mjs): the film's video clips (`true`), or these files. `browser`: one to open it in
 * (a render's, from a BrowserPool), which close() leaves open: only the film's tab is closed.
 */
export async function open(target, opts = {}) {
  const dir = resolve(target);
  const base = resolve(opts.root ?? target);
  const loc = opts.timeline !== undefined && dir === base
    ? { root: base, entry: FILM_FILE, dir: base, name: basename(base), isFilm: true }
    : locate(target, opts.root);
  const timeline = loc.entry === FILM_FILE ? opts.timeline : undefined;
  /* an edit is read before anything opens: its problems, every one, at once */
  if (loc.isFilm) {
    const { problems } = readFilmFile(timeline ?? readFileSync(join(loc.dir, FILM_FILE), 'utf8'));
    if (problems.length) throw new FrameError(problems.length === 1 ? problems[0] : `${FILM_FILE} has ${problems.length} problems:\n  ${problems.join('\n  ')}`);
  }
  /** @type {Map<string, string>} */
  const copies = new Map();
  /** @type {Map<string, string>} the graded copies of the film's videos graded by LUTs, by their keys (seekable.mjs) */
  const graded = new Map();
  /** @type {{ key: typeof import('./seekable.mjs').gradeKey, range: typeof import('./seekable.mjs').gradeRange } | null} seekable.mjs's names of graded copies, once it is loaded */
  let keyOf = null;
  const site = await serve(loc.root, {
    timeline: opts.timeline,
    renderRanges: opts.renderRanges,
    swap: (file, query, source) => opts.swap?.(file, query, source) ?? graded.get(query?.get('of-grade') ?? '') ?? copies.get(file) ?? null,
    missed: opts.missed,
    grade: opts.grade ?? ((file, luts, time) => {
      const range = keyOf?.range(time) ?? null, key = keyOf?.key(file, luts, false, range);
      return key && graded.has(key) ? { key, from: range?.from ?? 0 } : null;
    }),
  });
  const lent = opts.browser ?? null;
  let browser;
  try { browser = lent ?? await launch(opts.launch); }
  catch (e) { await site.close(); throw e; }
  if (opts.playable) {
    try {
      const { browserCopies, filmGrades, filmVideos, gradedCopies, gradeKey, gradeRange, sweepSeek } = await import('./seekable.mjs');
      keyOf = { key: gradeKey, range: gradeRange };
      const files = Array.isArray(opts.playable) ? opts.playable : loc.isFilm ? filmVideos(loc.root, loc.entry, { timeline, renderRanges: loc.entry === FILM_FILE ? opts.renderRanges : undefined }) : [];
      for (const [file, copy] of await browserCopies(browser, site.url, loc.root, files, { signal: opts.signal })) copies.set(file, copy);
      /* the film's videos graded by LUTs, as the preview and an export show them (the project's film, for a page drawn
         around it, as a render's) */
      const film = loc.isFilm ? loc.entry : opts.root ? FILM_FILE : null;
      const options = film === FILM_FILE ? { timeline: opts.timeline, renderRanges: opts.renderRanges } : undefined;
      if (film) for (const [key, copy] of await gradedCopies(filmGrades(loc.root, film, options), loc.root, { signal: opts.signal })) graded.set(key, copy);
      /* the copies shown here are said to be used: the ones no one used for a month go (once a day) */
      await sweepSeek(loc.root);
    } catch { /* the footage as it is */ }
  }
  /** @type {FilmPage} */
  let film;
  const end = async () => { if (lent) await film?.close().catch(() => {}); else await browser.close(); await site.close(); };
  try { film = await FilmPage.open(browser, site.url, loc.entry, opts); }
  catch (e) { await end(); throw e; }
  return { ...loc, site, browser, film, close: end };
}

/**
 * Where a tool's output belongs: the project the agent is working in (src/project-folder.mjs: the nearest above the
 * current folder that Studio has, or that holds a film), else the one above `start`, else `start` itself. A page in
 * scenes/ or a file in a materials folder outside the project still writes into the project's .film/cache.
 */
export function homeFor(start) {
  return projectAround(process.cwd()) ?? projectAround(start) ?? resolve(start);
}

export function outDir(root, sub) {
  const dir = join(root, '.film', 'cache', sub);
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
  if (process.platform === 'win32' && proc.pid) spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => proc.kill());
  else proc.kill('SIGKILL');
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

/**
 * Where an address the film asks for (a sound's `src`, resolved from the entry as the browser would; a clip's src made
 * one by film-doc's srcHref) lives on disk. The
 * file is inside the film's folder; a link out of it is followed only to media the person linked (`readableLink`,
 * src/media-links.mjs), as the file server does.
 */
export function fileOf(root, entry, src) {
  const path = new URL(String(src), `http://film/${entry}`).pathname
    .replace(/(?:%[0-9a-f]{2})+/gi, (m) => { try { return decodeURIComponent(m); } catch { return m; } });
  /* the URL takes care of `..` before the path is decoded: `%2F` decoded after it is a `/` the join resolves, so
     the file is checked to be inside the folder, and, when it is there, not a link out of it */
  const home = resolve(root);
  const file = resolve(join(root, path));
  if (file !== home && !file.startsWith(home + sep)) throw new Error(`${src}: outside the film's folder`);
  const linked = referenceSource(home, file);
  if (linked) return linked;
  if (existsSync(file)) {
    const real = realpathSync(file), base = realpathSync(home);
    if (real !== base && !real.startsWith(base + sep) && !readableLink(home, file)) throw new Error(`${src}: a link out of the film's folder`);
  }
  return file;
}

/** A sound as a film or a page lists it: a path, and numbers where numbers go (they end up in ffmpeg's filters). */
export function checkSound(c) {
  if (!c || typeof c.src !== 'string' || !c.src) throw new Error(`sound ${c?.clip ?? '?'}: src must be a path in the film's folder`);
  const finite = (v) => typeof v === 'number' && Number.isFinite(v);
  for (const key of ['at', 'from', 'to', 'volume', 'speed']) if (c[key] != null && !finite(c[key])) throw new Error(`sound ${c.src}: ${key} must be a number`);
  if (c.reverse != null && typeof c.reverse !== 'boolean') throw new Error(`sound ${c.src}: reverse must be a boolean`);
  if (c.reverse && !finite(c.to)) throw new Error(`sound ${c.src}: reverse needs a source end`);
  if (c.fade != null && !(Array.isArray(c.fade) && c.fade.length === 2 && c.fade.every(finite))) throw new Error(`sound ${c.src}: fade must be two numbers`);
  if (c.stream != null && !(Number.isInteger(c.stream) && c.stream >= 1)) throw new Error(`sound ${c.src}: stream must be which of the file's sounds, a whole number from 1`);
  return c;
}

/**
 * The film's sounds that exist on disk, moved so that `from` is film time 0. A sound's fades (`fade: [in, out]`,
 * film seconds) go along as its ramps: `length` its seconds on the film, `skip` how many of them were cut off its
 * start by `from`.
 */
export function audioClips(root, entry, clips, from = 0) {
  return soundSources(root, entry, clips, from).filter((c) => hasAudio(c.file, c.stream));
}

function soundSources(root, entry, clips, from) {
  return (clips ?? []).map((c) => {
    checkSound(c);
    const speed = c.speed ?? 1;
    const at = (c.at ?? 0) - from;
    const skip = Math.max(0, -at);
    const start = (c.from ?? 0) + (c.reverse ? 0 : skip * speed);
    const to = c.reverse ? c.to - skip * speed : c.to;
    const fade = Array.isArray(c.fade) && c.to != null && (c.fade[0] > 0 || c.fade[1] > 0)
      ? { in: c.fade[0], out: c.fade[1], length: (c.to - (c.from ?? 0)) / speed, skip } : undefined;
    /* which of its file's sounds: the first unless it names another (film.html's #track=) */
    const stream = c.stream > 1 ? { stream: c.stream } : {};
    return { file: fileOf(root, entry, c.src), ...stream, at: Math.max(0, at), from: start, to, volume: c.volume ?? 1, speed,
      ...(c.reverse ? { reverse: true } : {}), ...(fade ? { fade } : {}) };
  }).filter((c) => (c.to == null || c.to > c.from) && existsSync(c.file));
}

/**
 * The sound of [from, …) as mix clips: the film's sound clips and its videos' own sound, as its timeline plays them
 * (a single page has none), mixed as Studio's export mixes it.
 */
export async function filmSound(s, from, signal) {
  const sounds = s.film.meta.sounds;
  if (!sounds.length) return [];
  const clips = soundSources(s.root, s.entry, sounds, from);
  await knowAudioChannels(clips, signal);
  return clips.filter((clip) => hasAudio(clip.file, clip.stream));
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
 * A sound's fades as a filter: its gain, sample by sample, from its time on the film (`t` is the stream's, from 0;
 * `skip` seconds of the clip were cut off before it), the ramps of fadeGain (film-doc.mjs). Empty without fades.
 */
export function fadeFilter(fade) {
  if (!fade) return '';
  const n = (v) => String(Number(v.toFixed(6)));
  const u = fade.skip > 0 ? `(t+${n(fade.skip)})` : 't';
  const parts = [];
  if (fade.in > 0) parts.push(`min(1,${u}/${n(fade.in)})`);
  if (fade.out > 0) parts.push(`min(1,(${n(fade.length)}-${u})/${n(fade.out)})`);
  if (!parts.length) return '';
  return `aeval='val(ch)*clip(${parts.join('*')},0,1)':c=same`;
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
  const args = [...(c.from > 0 ? ['-ss', String(c.from)] : []), ...(c.to != null ? ['-t', String(c.to - c.from)] : []), '-vn', '-i', c.file,
    '-map', `0:a:${soundIndex(c.stream)}`, '-af', `${audioDirection(c)}${speed}${mono},aresample=${RATE},aformat=channel_layouts=stereo`];
  const fade = c.fade;
  const ramp = (/** @type {number} */ u) => {
    let g = 1;
    if (fade.in > 0) g *= Math.min(1, u / fade.in);
    if (fade.out > 0) g *= Math.min(1, (fade.length - u) / fade.out);
    return Math.max(0, Math.min(1, g));
  };
  return { args, start: Math.round(c.at * 1000) * (RATE / 1000), chain: /** @type {import('./sound-engine.mjs').Processor} */ (clipChain(c.chain)),
    gain: fade && (fade.in > 0 || fade.out > 0) ? (i) => c.volume * ramp(i / RATE + fade.skip) : () => c.volume };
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
 * (a clip's `stream`) counts as a file of its own.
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
      inputs.push(...(c.from > 0 ? ['-ss', String(c.from)] : []), ...(c.to != null ? ['-t', String(c.to - c.from)] : []), '-vn', '-i', path);
      source[at[0]] = `[${sound}]`;
    } else {
      inputs.push('-vn', '-i', path);
      splits.push(`[${sound}]asplit=${at.length}${at.map((i) => `[s${i}]`).join('')}`);
      for (const i of at) {
        const c = clips[i];
        const cut = c.from > 0 || c.to != null ? `atrim=${c.from > 0 ? `start=${c.from}` : ''}${c.from > 0 && c.to != null ? ':' : ''}${c.to != null ? `end=${c.to}` : ''},` : '';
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

/**
 * How different two renders of the same t really are: the largest channel difference after averaging 8×8 blocks.
 * Anti-aliasing noise (text and edges rasterized a little differently) averages out below ~20; content that moved,
 * changed color or appeared does not.
 */
export async function blockDiff(browser, a, b) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async ([a, b]) => {
      const load = async (b64) => createImageBitmap(await (await fetch(`data:image/*;base64,${b64}`)).blob());
      const [x, y] = await Promise.all([load(a), load(b)]);
      if (x.width !== y.width || x.height !== y.height) return 255;
      const w = Math.max(1, Math.round(x.width / 8)), h = Math.max(1, Math.round(x.height / 8));
      const px = (img) => { const c = new OffscreenCanvas(w, h).getContext('2d'); c.imageSmoothingQuality = 'high'; c.drawImage(img, 0, 0, w, h); return c.getImageData(0, 0, w, h).data; };
      const p = px(x), q = px(y);
      let max = 0;
      for (let i = 0; i < p.length; i += 4) for (let k = 0; k < 4; k++) max = Math.max(max, Math.abs(p[i + k] - q[i + k]));
      return max;
    }, [a.toString('base64'), b.toString('base64')]);
  } finally { await page.close(); }
}

/** How far apart the lightest and darkest parts of a picture are (0–255, after 8×8 averaging, over black): a picture
 * under 6 is one flat color. */
export async function spread(browser, png) {
  const page = await browser.newPage();
  try {
    return await page.evaluate(async (b64) => {
      const img = await createImageBitmap(await (await fetch(`data:image/*;base64,${b64}`)).blob());
      const w = Math.max(1, Math.round(img.width / 8)), h = Math.max(1, Math.round(img.height / 8));
      const c = new OffscreenCanvas(w, h).getContext('2d');
      c.fillStyle = '#000'; c.fillRect(0, 0, w, h); c.drawImage(img, 0, 0, w, h);
      const d = c.getImageData(0, 0, w, h).data;
      let lo = 255, hi = 0;
      for (let i = 0; i < d.length; i += 4) { const y = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; lo = Math.min(lo, y); hi = Math.max(hi, y); }
      return hi - lo;
    }, png.toString('base64'));
  } finally { await page.close(); }
}

/**
 * Text a viewer cannot read whole, in the page the function runs in: partly outside the page's frame (`edge`), or
 * partly cut off by a box that hides its overflow (`box`). Text entirely out of view is left alone (it is on its way
 * in or out). Runs inside the page (look evaluates it in every web page's frame).
 */
export function cutText() {
  const W = innerWidth, H = innerHeight, out = [];
  const name = (el) => {
    if (el.id) return `#${el.id}`;
    const tag = el.tagName.toLowerCase();
    const cls = [...el.classList].slice(0, 2).map((c) => `.${c}`).join('');
    const up = el.parentElement && el.parentElement !== document.body ? name(el.parentElement) + ' > ' : '';
    return up + tag + cls;
  };
  const shows = (el) => {
    if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    for (let e = el; e; e = e.parentElement) if (Number(getComputedStyle(e).opacity) < 0.05) return false;
    return true;
  };
  const partly = (r, b) => {
    const inside = Math.max(0, Math.min(r.right, b.right) - Math.max(r.left, b.left)) * Math.max(0, Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top));
    const over = r.left < b.left - 2 || r.right > b.right + 2 || r.top < b.top - 2 || r.bottom > b.bottom + 2;
    return over && inside > 0;
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let n = walker.nextNode(); n && out.length < 50; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || seen.has(el) || !n.textContent.trim() || /^(SCRIPT|STYLE|NOSCRIPT|TITLE)$/.test(el.tagName)) continue;
    seen.add(el);
    const range = document.createRange(); range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (!(r.width > 1 && r.height > 1) || !shows(el)) continue;
    if (partly(r, { left: 0, top: 0, right: W, bottom: H })) { out.push({ sel: name(el), why: 'edge', text: n.textContent.trim().slice(0, 40) }); continue; }
    for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (!/hidden|clip/.test(cs.overflowX + cs.overflowY)) continue;
      if (partly(r, a.getBoundingClientRect())) out.push({ sel: name(el), why: 'box', text: n.textContent.trim().slice(0, 40) });
      break;
    }
  }
  return out;
}

/** A fixed shuffle: the same order every run, but not one a film would happen to be drawn in. */
export function shuffled(list, seed) {
  const out = [...list];
  let s = seed >>> 0;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Above this (0–255, after 8×8 averaging) two renders of the same t are different pictures. */
export const SAME_LIMIT = 32;
