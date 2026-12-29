import { execFile, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { FilmPage, FrameError, launch, serve } from './host.mjs';
import { FILM_FILE, kindOf, readFilmFile } from './film-doc.mjs';
import { fileOf, readableFile } from 'openfilm/kernel/media-links';

/* where an address the film asks for lives on disk (media-links.mjs), as what reads a film imports it from here */
export { fileOf };
import { outerProject, projectAround } from 'openfilm/kernel/project-folder';
import { Bus, RATE, clipChain } from 'openfilm/kernel/sound-engine';
import { renderSound } from 'openfilm/kernel/sound-render';
import {
  outDir, shown, fmt, hash, kill, renameWithRetry, ffmpeg, write, checkSound, curvedSound, audioClips, soundSources, soundIndex, audioChannels, knowAudioChannels, hasAudio, fadeFilter, mix, COMMAND_ROOM, audioDirection, mixGraph, filterScriptOption,
} from 'openfilm/kernel/media-tools';

/* the kernel's media tools (media-tools.mjs), as the film's code imports them from here */
export {
  outDir, shown, fmt, hash, kill, renameWithRetry, ffmpeg, write, checkSound, curvedSound, audioClips, soundSources, soundIndex, audioChannels, knowAudioChannels, hasAudio, fadeFilter, mix, COMMAND_ROOM, audioDirection, mixGraph, filterScriptOption,
};

/**
 * A film argument (a project folder with film.html, a folder inside one, a folder with index.html, or an .html file)
 * → { root, entry, dir, name }. `root` is what gets served: the film's project (the nearest folder with film.html, up
 * to the current folder), so a scene page can load ../fonts like the film that holds it; else the film's own
 * folder. Never a plain folder above it: a web page runs code from anywhere, and the files beside its project (other
 * projects, the person's own) are none of its business. A host that keeps an edit elsewhere in a project names the
 * project as `base`, and it is served when the film is inside it. A film that is a part of a project (a timeline of it,
 * `timelines/<name>/`, a compound clip's: kernel outerProject) names the project's files from there
 * (`../../assets/a.mp4`): that project is served.
 * `dir` is the film's own folder, where .openfilm/ output goes.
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
  const root = outerProject(base !== undefined && file.startsWith(resolve(base) + sep) ? resolve(base) : projectOf(dir));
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
import { UsageError } from 'openfilm/kernel/usage-error';
export { UsageError };

/** Serialize an export selection on its submitted clock. Plain decimals are required by parseTarget.
 * Nine decimal places resolve individual sound samples and frame-rate fractions. @param {number[]} range */
export function rangeArgument(range) {
  return `${range[0].toFixed(9)}-${range[1].toFixed(9)}`;
}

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
 * (a render's, from a BrowserPool), which close() leaves open: only the film's tab is closed. `launch`: how one is
 * started, or what starts it, given the edit's text (none for a page). `skipMissing`: a clip or a
 * caption track whose file is not there is left out, its time kept, as an editor's preview does it.
 */
export async function open(target, opts = {}) {
  const dir = resolve(target);
  const base = resolve(opts.root ?? target);
  /* a host's own film (its text frozen, `timeline`): served from its project, which is the project around it when it is
     a part of one (a timeline of it: kernel outerProject) */
  const served = outerProject(base);
  const located = opts.timeline !== undefined && dir === base
    ? { root: served, entry: encodeURI(relative(served, join(base, FILM_FILE)).split(sep).join('/')), dir: base, name: basename(base), isFilm: true }
    : locate(target, opts.root);
  /* the film the frozen text and the ranges are of: the project's own (`film.html`), or a part's (`timelines/<name>/film.html`)
     drawn alone or around which the page drawn (`root`) is */
  const own = opts.root !== undefined ? base : located.isFilm && outerProject(located.dir) !== resolve(located.dir) ? located.dir : located.root;
  const loc = { ...located, main: encodeURI(relative(located.root, join(own, FILM_FILE)).split(sep).join('/')) };
  let frozenTimeline = opts.timeline;
  let shotStarts;
  let pageObserver = opts.pageObserver;
  /** @type {string | undefined} the edit's text; a page has none */
  let text;
  /* an edit is read before anything opens: its problems, every one, at once */
  if (loc.isFilm) {
    const file = join(loc.dir, FILM_FILE);
    // Resolve the actual entry first. A caller's timeline can also belong
    // to a film embedded in a clip or subtitle wrapper, not to that wrapper.
    const freeze = opts.freezeTimeline && opts.timeline === undefined && opts.root === undefined
      && !opts.clipView && loc.entry === loc.main;
    // Frozen responses bypass the file server's link check. Apply it before
    // reading a disk snapshot, never to an already submitted in-memory edit.
    if (freeze && !readableFile(loc.root, file)) throw new FrameError(`${FILM_FILE}: a link out of the film's folder`);
    text = (loc.entry === loc.main ? opts.timeline : undefined) ?? readFileSync(file, 'utf8');
    const { problems, doc } = readFilmFile(text);
    if (problems.length) throw new FrameError(problems.length === 1 ? problems[0] : `${FILM_FILE} has ${problems.length} problems:\n  ${problems.join('\n  ')}`);
    if (freeze) frozenTimeline = text;
    // A delivery review samples the edit opened for this render, never a later read of film.html.
    if (opts.review) shotStarts = doc?.tracks.filter(t => !t.hidden).flatMap(t =>
      t.clips.filter(c => !c.disabled && kindOf(c) !== 'sound').map(c => c.at ?? 0));
    const snapshot = loc.entry === loc.main && !opts.clipView && frozenTimeline === text
      ? { root: loc.root, entry: loc.entry } : undefined;
    pageObserver = opts.onTimeline?.(text, snapshot, snapshot ? doc?.stage : undefined)?.pageObserver ?? pageObserver;
  }
  /** @type {Map<string, string>} */
  const copies = new Map();
  /** @type {Map<string, string>} the graded copies of the film's videos graded by LUTs, by their keys (seekable.mjs) */
  const graded = new Map();
  /** @type {{ key: typeof import('openfilm/kernel/seekable').gradeKey, range: typeof import('openfilm/kernel/seekable').gradeRange } | null} seekable.mjs's names of graded copies, once it is loaded */
  let keyOf = null;
  // Use the same color tags for nested pages and composition checks as Studio's video.
  // Explicit grades and the render's own media substitutions still take priority.
  const matrix = process.platform === 'win32' ? await import('openfilm/kernel/seekable') : null;
  const site = await serve(loc.root, {
    film: decodeURI(loc.main),
    clipView: opts.clipView ? { file: join(loc.dir, FILM_FILE), html: opts.clipView } : undefined,
    timeline: frozenTimeline,
    renderRanges: opts.renderRanges,
    skipMissingAudio: opts.skipMissingAudio,
    pictureOnly: opts.pictureOnly,
    prepare: (file, query, source) => opts.prepare?.(file, query, source)
      ?? (!query?.has('of-grade') ? matrix?.preparePreviewMatrix(source, loc.root) : undefined),
    onSource: opts.onSource,
    swap: (file, query, source, referer) => opts.swap?.(file, query, source, referer) ?? graded.get(query?.get('of-grade') ?? '') ?? copies.get(file)
      ?? (source && !query?.has('of-grade') ? matrix?.readyPreviewMatrix(source, loc.root) : null) ?? null,
    missed: opts.missed,
    grade: opts.grade ?? ((file, luts, time, treat) => {
      const range = keyOf?.range(time) ?? null, key = keyOf?.key(file, luts, false, range, treat ?? null);
      return key && graded.has(key) ? { key, from: range?.from ?? 0 } : null;
    }),
  });
  const lent = opts.browser ?? null;
  let browser;
  try { browser = lent ?? await (typeof opts.launch === 'function' ? opts.launch(text) : launch(opts.launch)); }
  catch (e) { await site.close(); throw e; }
  if (opts.playable) {
    try {
      const { browserCopies, gradedCopies, gradeKey, gradeRange, sweepSeek } = await import('openfilm/kernel/seekable');
      const { filmGrades, filmVideos } = await import('./film-videos.mjs');
      keyOf = { key: gradeKey, range: gradeRange };
      const options = { timeline: frozenTimeline, renderRanges: opts.renderRanges };
      const files = Array.isArray(opts.playable) ? opts.playable : loc.isFilm ? filmVideos(loc.root, loc.entry, loc.entry === loc.main ? options : undefined) : [];
      for (const [file, copy] of await browserCopies(browser, site.url, loc.root, files, { signal: opts.signal })) copies.set(file, copy);
      /* the film's videos graded by LUTs, as the preview and an export show them (the project's film, for a page drawn
         around it, as a render's) */
      const film = loc.isFilm ? loc.entry : opts.root ? loc.main : null;
      if (film) for (const [key, copy] of await gradedCopies(filmGrades(loc.root, film, film === loc.main ? options : undefined), loc.root, { signal: opts.signal })) graded.set(key, copy);
      /* the copies shown here are said to be used: the ones no one used for a month go (once a day) */
      await sweepSeek(loc.root);
    } catch { /* the footage as it is */ }
  }
  /** @type {FilmPage} */
  let film;
  const end = async () => { if (lent) await film?.close().catch(() => {}); else await browser.close(); await site.close(); };
  try { film = await FilmPage.open(browser, site.url, opts.skipMissing ? `${loc.entry}?film-missing=skip` : loc.entry, { ...opts, pageObserver }); }
  catch (e) { await end(); throw e; }
  return { ...loc, site, browser, film, frozenTimeline, ...(shotStarts ? { shotStarts } : {}), close: end };
}

/**
 * Where a tool's output belongs: the project the agent is working in (src/project-folder.mjs: the nearest above the
 * current folder that Studio has, or that holds a film), else the one above `start`, else `start` itself. A page in
 * scenes/ or a file in a materials folder outside the project still writes into the project's .openfilm/cache.
 */
export function homeFor(start) {
  return projectAround(process.cwd()) ?? projectAround(start) ?? resolve(start);
}

/**
 * The sound of [from, …) as mix clips: the film's sound clips and its videos' own sound, as its timeline plays them
 * (a single page has none), mixed as Studio's export mixes it. An export requires explicitly numbered tracks
 * audible in its chosen ranges, given in the rebased mix clock.
 */
export async function filmSound(s, from, signal, requiredRanges) {
  const sounds = s.film.meta.sounds;
  if (!sounds.length) return [];
  const clips = soundSources(s.root, s.entry, sounds, from);
  await knowAudioChannels(clips, signal);
  return clips.filter((clip) => {
    if (hasAudio(clip.file, clip.stream)) return true;
    if (clip.stream > 1 && requiredRanges) {
      /* The mix places clips on its sample clock. Decimal cuts touching at e.g. 0.1 + 0.2 and 0.3 own no shared sample. */
      const first = Math.round(clip.at * RATE);
      const last = Math.round((clip.at + ((clip.to ?? Infinity) - clip.from) / clip.speed) * RATE);
      if (requiredRanges.some(({ from, to }) => Math.max(first, Math.round(from * RATE)) < Math.min(last, Math.round(to * RATE)))) {
        const file = relative(s.root, clip.file).split(sep).join('/');
        throw new Error(`Audio track #track=${clip.stream} is missing or unreadable in "${file}".`);
      }
    }
    return false;
  });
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
 * partly cut off by a box that hides its overflow (`box`), with where it and what cuts it are (`place`): text moving
 * through its cut is on its way in or out. Text entirely out of view is left alone (it is on its way in or out). Runs
 * inside the page (look evaluates it in every web page's frame).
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
  /* where the text and what cuts it are: the same in two frames, it stands there cut off */
  const place = (r, b) => [r.left, r.top, b.left, b.top, b.right, b.bottom].map((n) => Math.round(n)).join(' ');
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let n = walker.nextNode(); n && out.length < 50; n = walker.nextNode()) {
    const el = n.parentElement;
    if (!el || seen.has(el) || !n.textContent.trim() || /^(SCRIPT|STYLE|NOSCRIPT|TITLE)$/.test(el.tagName)) continue;
    seen.add(el);
    const range = document.createRange(); range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (!(r.width > 1 && r.height > 1) || !shows(el)) continue;
    const frame = { left: 0, top: 0, right: W, bottom: H };
    if (partly(r, frame)) { out.push({ sel: name(el), why: 'edge', text: n.textContent.trim().slice(0, 40), place: place(r, frame) }); continue; }
    for (let a = el.parentElement; a && a !== document.body && a !== document.documentElement; a = a.parentElement) {
      const cs = getComputedStyle(a);
      if (!/hidden|clip/.test(cs.overflowX + cs.overflowY)) continue;
      const box = a.getBoundingClientRect();
      if (partly(r, box)) out.push({ sel: name(el), why: 'box', text: n.textContent.trim().slice(0, 40), place: place(r, box) });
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

/** A timeline with explicit trims can be checked without opening any media.
 * Playback also supplies ends known only after loading. Ignore up to 1 ms of rounding. */
export function overlapWarning(spans) {
  const byTrack = new Map();
  for (const s of spans) {
    if (!Number.isFinite(s.at)) continue;
    if (!byTrack.has(s.track)) byTrack.set(s.track, []);
    byTrack.get(s.track).push(s);
  }
  const found = [];
  for (const [track, list] of byTrack) {
    let before;
    for (const clip of list.sort((a, b) => a.at - b.at)) {
      if (before && clip.at < before.end - 0.001) {
        found.push(`track ${track}: ${clip.id} starts at ${fmt(clip.at)}, before ${before.id} ends (${fmt(before.end)})`);
      }
      if (Number.isFinite(clip.end) && (!before || clip.end > before.end)) before = clip;
    }
  }
  return found.length ? `clips overlap on a track (clips on one track follow each other; move one, or put it on a track of its own): ${found.slice(0, 5).join('; ')}${found.length > 5 ? ` and ${found.length - 5} more` : ''}` : null;
}
