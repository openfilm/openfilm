// openfilm film look: the agent's eyes. Draws the film (or one frame, or a range), checks it while drawing, and prints
// what is wrong before the path of the picture.
import { spawnSync } from 'node:child_process';
import { parseFfprobeJson } from 'openfilm/kernel/ffprobe-json';
import { setTimeout as delay } from 'node:timers/promises';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import { FrameError, launch, SOFTWARE_GL } from './host.mjs';
import { LOUDNESS_SLACK, TRUE_PEAK } from './loudness.mjs';
import { FILM_FILE, filmHtml, kindOf, readFilmFile } from './film-doc.mjs';
import { hasAlpha, streamTag } from 'openfilm/kernel/seekable';
import { blockDiff, checkSound, cutText, fileOf, ffmpeg, filmSound, fmt, hash, homeFor, locate, mix, open, outDir, parseTarget, SAME_LIMIT, shown, shuffled, soundIndex, spread, UsageError } from './shared.mjs';
import { MOMENT_FRAMES, momentTimes, sheetTimes } from './samples.mjs';
import { watch } from './watch.mjs';
import { mediaRevision, sheetLayout, SHEET_BYTES, videoSheet } from './look-sheets.mjs';

const MEDIA = /\.(mp4|mov|m4v|webm|mkv|avi|png|jpe?g|webp|gif|mp3|wav|m4a|qta|aac|ogg|flac|aiff?|caf)$/i;
/* a stretch with no picture longer than this is black on screen (a shorter one is clip times rounded) */
const GAP_S = 0.02;
/* the long edge of a single frame look writes: about what a model service reads a picture at without shrinking it */
const FRAME_EDGE = 1568;
/* VP9's and VP8's alpha is a side channel ffmpeg's own decoders drop: libvpx reads it, when this ffmpeg has it */
const LIBVPX = { vp9: 'libvpx-vp9', vp8: 'libvpx' };
let decoders;
const hasDecoder = (name) => {
  decoders ??= spawnSync('ffmpeg', ['-hide_banner', '-decoders'], { encoding: 'utf8', windowsHide: true }).stdout ?? '';
  return new RegExp(`^\\s*\\S+\\s+${name}\\s`, 'm').test(decoders);
};

export async function look(args, opts = {}) {
  if (opts.apply && opts.loudness == null) throw new UsageError('--apply sets the volumes --loudness says: openfilm film look --loudness=-14 --apply');
  const { film: target, at, range, moments } = parseTarget(args);
  const perRange = Math.max(1, Math.round(opts.count ?? (moments.length > 1 ? MOMENT_FRAMES : 12)));
  const count = moments.length > 1 ? moments.reduce((n, t) => n + (Array.isArray(t) ? perRange : 1), 0) : perRange;
  if (!Number.isFinite(count) || count > 200) throw new UsageError('One contact sheet holds up to 200 frames. Split the ranges or reduce --count.');
  if (MEDIA.test(target)) return lookMedia(target, at, range, opts, moments);
  /* several times or ranges: one sheet of them all, drawn in one opening of the film */
  const several = moments.length > 1;
  if (opts.full) return lookRendered(target, at, range, opts);
  let s;
  /* `playable`: footage the browser does not decode (ProRes; HEVC without a chip for it) is looked at through a copy it plays */
  try { s = await open(target, { root: opts.root, offline: opts.offline, network: opts.network, transparent: true, launch: opts.launch, playable: true }); }
  catch (e) { if (e instanceof FrameError) return { ok: false, lines: [`✗ ${e.message}`], files: [] }; throw e; }
  const { film, browser } = s;
  const m = film.meta;
  /* a page without a duration has no end: it is looked at by a range or at a time */
  const end = m.duration ?? Infinity;
  const errors = [];
  const warnings = [];
  const files = [];
  const passed = [];
  const sounds = [];
  /* the sound clips heard (a video without a sound track is none), once listed: the head counts them, --loudness names them */
  let heard = null;
  /* each sheet's frame times, said under its path: a model that reads the picture small cannot read their labels */
  const sheetTimesOf = new Map();
  const dir = outDir(homeFor(s.dir), 'look');
  const rel = shown;
  try {
    // The contract
    if (m.duration != null && !(Number.isFinite(m.duration) && m.duration > 0)) errors.push('film.duration, when set, must be a finite number of seconds > 0');
    if (m.duration == null && at == null && !range) throw new UsageError('this page has no duration, so it has no end: say what to look at, a range (openfilm film look 0-6) or a time (openfilm film look 2)');
    if (!(Number.isInteger(m.width) && m.width > 0 && Number.isInteger(m.height) && m.height > 0)) errors.push('film.width and film.height, when set, must both be positive whole numbers of CSS pixels');
    for (const clip of m.sounds) if (!existsSync(fileOf(s.root, s.entry, clip.src))) errors.push(`sound not found: ${clip.src}`);
    /* a page plays no sound of its own: what it still lists in `audio` is heard nowhere until it is a clip */
    for (const page of await pagesWithAudio()) warnings.push(`${page}: window.film.audio is not played: a sound is a clip in film.html`);
    const gpu = await film.gpu();
    if (SOFTWARE_GL.test(gpu)) warnings.push(`WebGL runs in software (${gpu}): slow, and pictures may differ from a GPU`);
    if (errors.length) return finish();

    try { await draw(); } catch (e) {
      if (!(e instanceof FrameError)) throw e;
      errors.push(e.message);
      film.problems.length = 0; // already part of the message
    }
    const missing = await film.page.evaluate(() => [...(document.fonts ?? [])].filter((f) => f.status === 'error').map((f) => f.family)).catch(() => []);
    for (const family of new Set(missing)) errors.push(`font failed to load: ${family}`);
    /* what film.html's `overrides` change in a clip (the person's edits in Studio, Motion's keyframes, an agent's fades):
       said, so a page that draws differently from its source is not a surprise, and a change that lost its element
       (the page was rewritten) is caught. Not said to be the person's: an agent took its own fades for theirs; what
       the person changed while it worked comes in Studio's note */
    const edits = await film.page.evaluate(() => window.__filmOverrides?.() ?? []).catch(() => []);
    for (const clip of edits) {
      const fade = clip.fade ? [`fades ${[clip.fade[0] > 0 && `in ${fmt(clip.fade[0])}`, clip.fade[1] > 0 && `out ${fmt(clip.fade[1])}`].filter(Boolean).join(', ')}`] : [];
      const audio = clip.audio ? [`audio ${Object.entries(clip.audio).map(([k, v]) => `${k} ${v}`).join(', ')}`] : [];
      sounds.push(`✎ ${clip.id}  overrides: ${[...fade, ...audio, ...clip.overrides.map((o) => `${o.at} ${[o.text != null && 'text', o.runs?.length && 'characters styled apart', o.t && 'moved', o.s != null && 'scaled', o.r != null && 'rotated', ...Object.keys(o.style ?? {})].filter(Boolean).join(', ')}`)].join(' · ')}`);
      for (const o of clip.overrides) {
        if (clip.drawn && !o.found) warnings.push(`${clip.id}: the override of ${o.at} finds nothing in ${clip.src} any more; keep that element (and its id) in the page, or drop the entry from the clip's overrides`);
      }
    }
    return finish();
  } finally {
    await s.close();
  }

  async function draw() {
    const dur = end;
    const clamp = (t) => Math.min(Math.max(0, t), dur - 1e-3);
    // PNG with alpha: a page meant as a layer (white type, nothing behind it) is judged by what it draws, not by a
    // default white it never asked for. Every picture of a look is a preview (SPEC §2): a page that takes many
    // samples of its own takes few here, and its check is of those.
    const shoot = async (t) => { await film.seek(clamp(t), { preview: true }); return film.capture({ format: 'png' }); };

    /* the stretch the sheet and its sound cover */
    let span = at != null ? [at, at] : range ?? [0, end];
    if (at != null && !several) {
      // One frame, and the same frame again after another one: it must not change.
      const t = clamp(at);
      if (at >= dur) warnings.push(`${fmt(at)} is past the film's end (${fmt(dur)}): its last frame is drawn`);
      const png = await shoot(t);
      const frame = framePicture(png, dir);
      const file = join(dir, `${fmt(t)}.${frame.ext}`);
      writeFileSync(file, frame.data);
      files.push(file);
      /* another frame between: half the film away, or a second on for a page with no end */
      await shoot(Number.isFinite(dur) ? (t < dur / 2 ? t + dur / 2 : t - dur / 2) : t + 1);
      await film.seek(t, { preview: true });
      const again = await film.capture({ format: 'png' });
      if (await compare([[t, png, again]], 'png')) passed.push('drawn again after another frame: same picture');
    } else {
      for (const r of several ? moments.filter(Array.isArray) : range ? [range] : []) {
        if (r[0] >= dur) throw new UsageError(`range ${fmt(r[0])}-${fmt(r[1])} starts at or after the film's end (${fmt(dur)})`);
        if (r[1] > dur) warnings.push(`${fmt(r[0])}-${fmt(r[1])} runs past the film's end (${fmt(dur)}): the sheet stops there`);
      }
      for (const t of several ? moments.filter((x) => !Array.isArray(x)) : []) if (t >= dur) warnings.push(`${fmt(t)} is past the film's end (${fmt(dur)}): its last frame is drawn`);
      /* several moments: each time once and each range MOMENT_FRAMES frames across it (--count frames), in their order */
      const times = several ? momentTimes(moments, Math.max(1, Math.round(opts.count ?? MOMENT_FRAMES))).map(clamp)
        : sheetTimes(...(range ? [clamp(range[0]), Math.min(range[1], dur)] : [0, dur]), Math.max(1, Math.round(opts.count ?? 12))).map(clamp);
      const from = several ? Math.min(...times) : range ? clamp(range[0]) : 0;
      /* moments all at one time still span a frame, for the sound under them */
      const to = several ? Math.max(...times, from + 0.04) : range ? Math.min(range[1], dur) : dur;
      span = [from, to];
      const count = times.length;
      // Twice, each time in its own shuffled order, the way a person scrubs: a frame that depends on what was
      // drawn before it shows up as two different pictures.
      const cut = new Map();
      const pass = async (order, scan) => {
        const out = new Map();
        for (const t of order) { out.set(t, await shoot(t)); if (scan) await scanText(t, cut); }
        return out;
      };
      /* an agent's shell shows nothing until the command ends: say what is being done, so a long look never looks hung */
      if (!process.stderr.isTTY) (opts.say ?? console.error)(`  drawing ${count} frames twice (${fmt(from)}–${fmt(to)}) and mixing the sound…`);
      const first = await pass(shuffled(times, 1), true);
      const second = await pass(shuffled(times, 2));
      const shots = times.map((t) => ({ t, png: first.get(t) }));
      if (await compare(times.map((t) => [t, first.get(t), second.get(t)]), 'png')) passed.push(`${times.length} frames drawn twice, in two shuffled orders: same t, same picture`);
      if (new Set(shots.map((x) => hash(x.png))).size === 1 && shots.length > 1) warnings.push('every frame looks the same: frame(t) may not draw anything that changes with t');
      /* text standing cut off, in the same place in two frames or more: text moving through its cut (a word rising
         from behind its mask, a title flying in) is on its way in or out, however closely it is looked at (bench,
         2026-12-07: two frames of a word on its way up were named, and the agent went searching OpenFilm's own code) */
      for (const [key, seen] of cut) {
        const still = seen.times.filter((_, i) => seen.places.indexOf(seen.places[i]) !== seen.places.lastIndexOf(seen.places[i]));
        if (still.length < 2) continue;
        const when = still.sort((x, y) => x - y).map(fmt);
        warnings.push(`text cut off ${seen.why === 'edge' ? 'by the edge of the frame' : 'by its box'} at ${when.length > 4 ? `${when.slice(0, 3).join(', ')} … (${when.length} frames)` : when.join(', ')}: "${seen.text}" (${key.split('\n')[1]} in ${seen.page})`);
      }
      await checkCuts(from, to);
      await checkGaps(from, to);
      await checkOverlaps();
      const wave = await waveform(s, from, to, from <= 1e-3 && to >= dur - 1e-3);
      const marks = joinPieces(m.sounds).filter((c) => (c.at ?? 0) >= from && (c.at ?? 0) < to).map((c) => ({ t: c.at ?? 0, name: basename(fileOf(s.root, s.entry, c.src)) }));
      const layout = sheetLayout(count, m, Boolean(wave));
      const picture = await sheet(browser, shots.map((x) => ({ ...x, png: cellPicture(x.png, dir, layout) })), layout, from, to, wave, marks);
      const file = join(dir, `${Number(from.toFixed(3))}-${fmt(to)}${several ? `-${count}-moments` : ''}.${picture.ext}`);
      writeFileSync(file, picture.data);
      files.push(file);
      sheetTimesOf.set(file, times);
    }
    heard = [];
    sounds.push(...listSounds(s, m, span, warnings, heard));
    if (s.loudness) sounds.push(s.loudness);
    /* --loudness is the whole film's, whatever is looked at (a stretch's own is no measure of it, and --apply sets the
       whole film's volumes) */
    if (opts.loudness != null && !(span[0] <= 1e-3 && span[1] >= dur - 1e-3) && Number.isFinite(dur)) {
      const whole = await filmLoudness(s, dur);
      s.mixLoudness = whole ? { lufs: whole.lufs, peak: whole.peak } : undefined;
      if (whole) sounds.push(`♪ film    ${whole.said} (the whole film)`);
    }
    /* --loudness: how far the mix is from the target, and the one change to every volume that gets as close as volume can */
    if (opts.loudness != null && s.mixLoudness) sounds.push(`♪ target  ${towards(s.mixLoudness, opts.loudness, heard)}`);
    /* --apply: those volumes set in film.html at once, so the mix is done in one look, not by hand (an agent multiplied
       a dozen volumes with string replaces and looked again, three times, 12-06) */
    if (opts.apply) sounds.push(applyLoudness(s, heard, /** @type {number} */ (opts.loudness), opts.timeline));
  }

  /* every web page drawn in this frame, checked for text a viewer cannot read whole */
  async function scanText(t, cut) {
    for (const frame of film.page.frames()) {
      const owner = await frame.frameElement().catch(() => null);
      if (owner && !(await owner.evaluate((el) => getComputedStyle(el).visibility !== 'hidden' && Number(getComputedStyle(el).opacity) > 0.05).catch(() => false))) continue;
      const isPage = await frame.evaluate(() => Boolean(window.film && typeof window.film.frame === 'function')).catch(() => false);
      /* the film itself is no page of words: its clips are */
      if (!isPage || (s.isFilm && frame === film.page.mainFrame())) continue;
      const found = await frame.evaluate(cutText).catch(() => []);
      const page = decodeURIComponent(new URL(frame.url()).pathname).replace(/^\//, '') || s.entry;
      for (const f of found) {
        const key = `${f.why}\n${f.sel}\n${page}`;
        const seen = cut.get(key) ?? { why: f.why, text: f.text, page, times: [], places: [] };
        if (!seen.times.includes(t)) {
          seen.times.push(t);
          seen.places.push(f.place);
        }
        cut.set(key, seen);
      }
    }
  }

  /* the web pages of the film (its clips, or the page itself) that still set window.film.audio, each once */
  async function pagesWithAudio() {
    const pages = new Set();
    for (const frame of film.page.frames()) {
      if (s.isFilm && frame === film.page.mainFrame()) continue;
      if (await frame.evaluate(() => Boolean(window.film && 'audio' in window.film)).catch(() => false)) {
        pages.add(decodeURIComponent(new URL(frame.url()).pathname).replace(/^\//, '') || s.entry);
      }
    }
    return [...pages];
  }

  /* clips on one track follow each other: one that starts before the one before it ends (by more than the
     millisecond rounding can make, SPEC) is a mistake in film.html, and what plays there is undefined */
  async function checkOverlaps() {
    const spans = await film.page.evaluate(() => window.__filmSpans?.() ?? []).catch(() => []);
    const byTrack = new Map();
    for (const s of spans) if (Number.isFinite(s.at) && Number.isFinite(s.end)) byTrack.set(s.track, [...(byTrack.get(s.track) ?? []), s]);
    const found = [];
    for (const [track, list] of byTrack) {
      list.sort((a, b) => a.at - b.at);
      for (let i = 1; i < list.length; i += 1) {
        const before = list[i - 1], clip = list[i];
        if (clip.at < before.end - 0.001) found.push(`track ${track}: ${clip.id} starts at ${fmt(clip.at)}, before ${before.id} ends (${fmt(before.end)})`);
      }
    }
    if (found.length) warnings.push(`clips overlap on a track (clips on one track follow each other; move one, or put it on a track of its own): ${found.slice(0, 5).join('; ')}${found.length > 5 ? ` and ${found.length - 5} more` : ''}`);
  }

  /* where nothing is drawn, no picture clip there: black, between the film's pictures or after the last of them while
     its sound plays on (bench, 2026-12-07: a person deleting a shot left the music six seconds past the pictures, and
     the agent, its look of the film from before, said nothing of it) */
  async function checkGaps(from, to) {
    const cuts = await film.page.evaluate(() => window.__filmCuts?.() ?? []).catch(() => []);
    if (!cuts.length || !Number.isFinite(end)) return;
    const holes = [];
    let reach = 0;
    for (const [a, b] of cuts.map((c) => [c.at, Math.min(c.end, end)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0])) {
      if (a > reach + GAP_S) holes.push([reach, a]);
      reach = Math.max(reach, b);
    }
    if (end > reach + GAP_S) holes.push([reach, end]);
    for (const [a, b] of holes) {
      if (b <= from || a >= to) continue;
      warnings.push(a > 0 && b >= end - 1e-3
        ? `nothing is drawn after ${fmt(a)}, to the film's end at ${fmt(b)}: only sound plays there, over black; if that is not meant, end the sound with the pictures`
        : `nothing is drawn from ${fmt(a)} to ${fmt(b)}: the film is black there; if that is not meant, close the gap or put a picture in it`);
    }
  }

  /* each picture of a project halfway through its time (its ends may fade from or to black, drawn by the page): a flat
     picture there is a page or media that did not draw */
  async function checkCuts(from, to) {
    const cuts = await film.page.evaluate(() => window.__filmCuts?.() ?? []).catch(() => []);
    const flat = [];
    for (const c of cuts.slice(0, 60)) {
      const t = c.at + (Math.min(c.end, end) - c.at) / 2;
      if (t < from || t >= Math.min(to, c.end, end)) continue;
      await film.seek(t, { preview: true });
      if (await spread(browser, await film.capture({ format: 'png' })) < 6) flat.push(`${fmt(t)} (${c.id})`);
    }
    if (flat.length) warnings.push(`the picture is one flat color halfway through ${flat.length === 1 ? 'a clip' : 'clips'}: ${flat.join(', ')}; if that is not meant, its page or media drew nothing there`);
  }

  async function compare(pairs, ext) {
    const bad = [];
    for (const [t, a, b] of pairs) {
      if (hash(a) === hash(b)) continue;
      if (await blockDiff(browser, a, b) <= SAME_LIMIT) continue; // anti-aliasing noise on text and edges, not the film
      if (!bad.length) { writeFileSync(join(dir, `${fmt(t)}-a.${ext}`), a); writeFileSync(join(dir, `${fmt(t)}-b.${ext}`), b); }
      bad.push(t);
    }
    if (bad.length) {
      const t = bad[0];
      errors.push(`the same t drew two different pictures at ${bad.sort((x, y) => x - y).map(fmt).join(', ')}\n`
        + `        compare ${rel(join(dir, `${fmt(t)}-a.${ext}`))} with ${rel(join(dir, `${fmt(t)}-b.${ext}`))}\n`
        + '        something besides t decides the picture: a clock, unseeded randomness, state kept between calls,\n'
        + '        a tween that took its start value from the screen (use fromTo), or media still seeking');
    }
    return bad.length === 0;
  }

  function finish() {
    /* a frame drawn again because its drawing asked for something it had not loaded: said, so the page's author loads
       it in ready instead of the check passing in silence */
    if (film.redrawn?.length) {
      const times = [...new Set(film.redrawn.map((r) => r.t))].sort((a, b) => a - b);
      const what = [film.redrawn.some((r) => r.font) && 'a font', film.redrawn.some((r) => r.file) && 'a file'].filter(Boolean).join(' and ');
      warnings.push(`drawn again at ${times.slice(0, 5).map(fmt).join(', ')}${times.length > 5 ? ' …' : ''}: its drawing asked for ${what} it had not loaded; load it in ready`);
    }
    for (const p of film.problems) errors.push(`${p.kind === 'request' ? 'request' : 'page'}: ${p.message}`);
    const n = heard ? heard.length : m.sounds.length;
    const head = `film  ${m.width}×${m.height} · ${m.duration != null ? fmt(m.duration) : 'no duration'} · ${n} sound${n === 1 ? '' : 's'}`;
    const lines = [head, ...sounds, ...errors.map((e) => `✗ ${e}`), ...warnings.map((w) => `! ${w}`),
      ...(errors.length ? [] : passed.map((p) => `✓ ${p}`)),
      ...files.flatMap((f) => [`→ ${rel(f)}`, ...(sheetTimesOf.has(f) ? [framesLine(sheetTimesOf.get(f))] : [])])];
    return { ok: errors.length === 0, lines, files };
  }
}

/**
 * A sheet's frame times in words, said under its path: a model that sees the sheet small cannot read the labels on it,
 * and cut pieces out of it to read them (bench, 12-06). @param {number[]} times
 */
const framesLine = (times) => `  frames  ${times.map((t, i) => `#${i + 1} ${Number(t.toFixed(2))}s`).join(' · ')}`;

/** The film's sounds in the order they start, each with where it ends on the film. */
function joinPieces(list = []) {
  return [...list].sort((x, y) => (x.at ?? 0) - (y.at ?? 0))
    .map((c) => ({ ...c, end: c.to != null ? (c.at ?? 0) + (c.to - (c.from ?? 0)) / (c.speed ?? 1) : null }));
}

/** One line per sound that plays in [a, b]: where it starts, how long it plays, how loud it peaks. */
function listSounds(s, m, [a, b], warnings, heard = []) {
  const lines = [];
  for (const c of joinPieces(m.sounds)) {
    checkSound(c);
    const file = c?.src ? fileOf(s.root, s.entry, c.src) : '';
    if (!c?.src || !existsSync(file)) continue;
    const at = c.at ?? 0;
    const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', file], { encoding: 'utf8', windowsHide: true });
    const facts = (() => { try { return parseFfprobeJson(probe.stdout); } catch { return {}; } })();
    /* a video without a sound track is in the film's sounds too (the player cannot tell): it has nothing to hear */
    const sounds = facts.streams?.filter((st) => st.codec_type === 'audio').length;
    if (facts.streams && !sounds) continue;
    /* as the file is called: its src has a name's spaces and Chinese in codes */
    const name = `${relative(s.root, file).replaceAll('\\', '/')}${c.stream > 1 ? ` #track=${c.stream}` : ''}`;
    if (facts.streams && soundIndex(c.stream) >= sounds) {
      warnings.push(`${name}: the file has ${sounds} sound${sounds === 1 ? '' : 's'}, so its sound ${c.stream} plays nothing`);
      continue;
    }
    /* named as film.html names it: a clip's id, else its file (a sound inside a film used as a clip is `outer/inner`) */
    heard.push({ name: c.clip ? `#${c.clip}` : basename(file), volume: c.volume ?? 1, clip: c.clip });
    const source = Number(facts.format?.duration) || 0;
    const length = Math.max(0, Math.min(c.to ?? source, source) - (c.from ?? 0)) / (c.speed ?? 1);
    if (at > b || at + length < a) continue;
    /* seek to the used part and read only the sound: a minute from deep inside a long recording must not decode the
       whole file (slow, and enough warnings on stderr to overflow the buffer, which read as silence) */
    const from = c.from ?? 0;
    const span = c.to != null ? ['-t', String(Math.max(0, c.to - from))] : [];
    const stats = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-loglevel', 'info', '-ss', String(from), ...span, '-i', file, '-vn',
      '-map', `0:a:${soundIndex(c.stream)}`, '-af', `volume=${c.volume ?? 1},astats=metadata=0`, '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 << 20, windowsHide: true });
    const peak = Number((/Overall[\s\S]*?Peak level dB:\s*(-?[\d.]+|-inf)/.exec(stats.stderr) ?? [])[1] ?? NaN);
    const loud = Number.isFinite(peak) ? `peak ${peak.toFixed(0)} dB` : 'silent';
    lines.push(`♪ ${fmt(at).padEnd(7)} ${name}  ${fmt(length)}  ${loud}`);
    if (!(peak > -30)) warnings.push(`${name} peaks at ${Number.isFinite(peak) ? `${peak.toFixed(0)} dB` : '-inf'}: too quiet to hear in the mix`);
  }
  return lines;
}

/**
 * How far a mix's loudness is from `target` LUFS, and the one change to every sound's volume that brings it as close as
 * volume can: all the way when the true peak stays under its ceiling (the mix's loudness and its peaks move with every
 * volume, dB for dB), else as loud as the peak lets it be, which is then done. `heard` (the clips heard, `{ name,
 * volume }`) are named with their new volumes. An agent sets the volumes once: told only the distance, it tried value
 * after value (bench, 12-06), and told the factor, it still changed only the music, kept under 1, or chased a true peak
 * a few tenths over the ceiling, a look of ten seconds or more each time.
 * @param {{ lufs: number, peak: number }} mix @param {number} target @param {{ name: string, volume: number }[]} [heard]
 */
export function towards(mix, target, heard = []) {
  const off = mix.lufs - target;
  const level = Math.abs(off) <= LOUDNESS_SLACK ? `on ${target} LUFS` : `${Math.abs(off).toFixed(1)} LU ${off > 0 ? 'above' : 'below'} ${target} LUFS`;
  const over = mix.peak - TRUE_PEAK;
  const peak = over > LOUDNESS_SLACK ? `, true peak ${over.toFixed(1)} dB over ${TRUE_PEAK} dBTP` : '';
  if (!Number.isFinite(mix.lufs) || !Number.isFinite(mix.peak)) return `${level}${peak}`;
  if (level.startsWith('on') && !peak) return level;
  const louder = `render --loudness=${target} gets there by limiting the peaks, when the person asks for a delivery loudness`;
  const step = volumeFactor(mix, target);
  if (!step) return `${level}${peak}: as loud as its true peak lets volume make it; leave the volumes${off < -2 ? `, and ${louder}` : ''}`;
  const { gain, k, capped } = step;
  /* named with their new volumes, unless one plays inside a film used as a clip: its volume is that clip's times its own */
  const named = heard.length && heard.length <= 8 && !heard.some((c) => c.name.includes('/')) ? ` (${heard.map((c) => `${c.name} ${Number(c.volume.toFixed(2))} → ${Number((c.volume * k).toFixed(2))}`).join(', ')})` : '';
  const to = capped ? `${(mix.lufs + gain).toFixed(1)} LUFS, as loud as its true peak lets it be` : `${target} LUFS`;
  return `${level}${peak}: every sound's volume ×${k.toFixed(2)} (${gain >= 0 ? '+' : '−'}${Math.abs(gain).toFixed(1)} dB) brings it to ${to}${named}`;
}

/**
 * The one change to every sound's volume that brings a mix to `target` LUFS, or as close as its true peak lets volume
 * bring it (towards): its gain in dB, as a factor (`k`), and whether the peak held it back (`capped`). Null when the
 * volumes are to stay: the mix is on the target, or the peak lets it go no further.
 * @param {{ lufs: number, peak: number }} mix @param {number} target @returns {{ gain: number, k: number, capped: boolean } | null}
 */
export function volumeFactor(mix, target) {
  if (!Number.isFinite(mix.lufs) || !Number.isFinite(mix.peak)) return null;
  const off = mix.lufs - target;
  const over = mix.peak - TRUE_PEAK;
  if (Math.abs(off) <= LOUDNESS_SLACK && over <= LOUDNESS_SLACK) return null;
  /* as far towards the target as the true peak lets volume go (down, when the peak is over) */
  const gain = Math.min(-off, -over);
  if (Math.abs(gain) < LOUDNESS_SLACK) return null;
  return { gain, k: 10 ** (gain / 20), capped: -over < -off };
}

/** The most a clip's volume goes: 500%, +14 dB, as Studio's volume slider (Cut's lib/loudness VOLUME_MAX). */
const VOLUME_MOST = 5;

/**
 * look --apply: the change towards() names, made in the project's film.html to the clips heard, and said as the line
 * under it.
 * @param {{ isFilm?: boolean, entry: string, main: string, dir: string, mixLoudness?: { lufs: number, peak: number } }} s
 * @param {{ clip?: string }[]} heard the sounds heard (listSounds) @param {number} target @param {unknown} timeline
 */
function applyLoudness(s, heard, target, timeline) {
  if (!s.isFilm || s.entry !== s.main || timeline !== undefined) return '! --apply sets the volumes of the project\'s own film.html: look at the film itself';
  if (!s.mixLoudness) return '! --apply: the film has no sound to set';
  const step = volumeFactor(s.mixLoudness, target);
  if (!step) return '♪ applied  nothing: the volumes stay as they are';
  /* the clips of film.html that are heard (a video with no sound track is not): each sound's own, or the film used as
     a clip that a sound plays inside */
  const ids = new Set(heard.map((c) => String(c.clip ?? '').split('/')[0]).filter(Boolean));
  const changed = applyVolumes(join(s.dir, FILM_FILE), step.k, ids);
  if (!changed.length) return '! --apply: no clip of film.html has a volume to set';
  const most = changed.filter((c) => c.most).map((c) => c.id);
  const num = (/** @type {number} */ v) => Number(v.toFixed(3));
  const to = `${(s.mixLoudness.lufs + step.gain).toFixed(1)} LUFS · true peak ${(s.mixLoudness.peak + step.gain).toFixed(1)} dBTP`;
  return `♪ applied  every sound's volume ×${step.k.toFixed(2)} in film.html: ${changed.map((c) => `${c.id} ${num(c.from)} → ${num(c.to)}`).join(', ')}; ${most.length ? `that brings the mix towards ${to}, short of it: ${most.join(', ')} at the most a volume goes (${VOLUME_MOST})` : `that brings the mix to ${to}`}`;
}

/**
 * Every clip of film.html in `ids` that has a volume (a sound, a video) at `k` times it, at most VOLUME_MOST: its volume
 * over time and its fades go with it, being of its volume. Read and written at once, so what anyone changed before is
 * kept. The clips changed: each one's volume before and after, and whether it stopped at the most (`most`).
 * @param {string} file @param {number} k @param {Set<string>} ids
 * @returns {{ id: string, from: number, to: number, most: boolean }[]}
 */
export function applyVolumes(file, k, ids) {
  const text = readFileSync(file, 'utf8');
  const { value } = readFilmFile(text);
  if (!value) throw new UsageError(`${basename(file)} does not read as a film: nothing was changed`);
  const changed = [];
  for (const clip of value.tracks.flatMap((t) => t.clips)) {
    if (!ids.has(clip.id) || !['sound', 'video'].includes(kindOf(clip))) continue;
    const from = clip.volume ?? 1;
    const to = Math.min(VOLUME_MOST, Math.round(from * k * 1000) / 1000);
    if (to === from) continue;
    if (to === 1) delete clip.volume;
    else clip.volume = to;
    changed.push({ id: clip.id, from, to, most: from * k > VOLUME_MOST });
  }
  if (changed.length) writeFileSync(file, filmHtml(value, text));
  return changed;
}

/** How loud a mix is as a whole (EBU R128): its integrated loudness and true peak, and as look says them. @param {string} wav */
function loudnessOf(wav) {
  const meter = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', wav, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8', windowsHide: true }).stderr ?? '';
  const summary = meter.slice(meter.lastIndexOf('Summary'));
  const lufs = /I:\s*(-?[\d.]+) LUFS/.exec(summary)?.[1];
  const peak = /Peak:\s*(-?[\d.]+|-inf) dBFS/.exec(summary)?.[1];
  if (!lufs) return null;
  return { lufs: Number(lufs), peak: peak && peak !== '-inf' ? Number(peak) : -Infinity, said: `${lufs} LUFS integrated${peak ? ` · true peak ${peak} dBTP` : ''}` };
}

/**
 * The whole film's mix, measured: what --loudness is of, whatever stretch is looked at. Null when it has no sound.
 * @param {Parameters<typeof filmSound>[0]} s @param {number} dur
 */
async function filmLoudness(s, dur) {
  const clips = await filmSound(s, 0);
  if (!clips.length) return null;
  const wav = join(outDir(homeFor(s.dir), 'look'), '.film-mix.wav');
  try {
    await mix(clips, dur, wav, ['-c:a', 'pcm_s16le']);
    return loudnessOf(wav);
  } finally {
    rmSync(wav, { force: true });
  }
}

/**
 * The mix of [from, to) as a PNG waveform, or null when the film has no sound. How loud it is, said with the stretch
 * when it is not the whole film (`whole`): an agent took the last second and a half of a fade out for the film's.
 */
async function waveform(s, from, to, whole = true) {
  const clips = await filmSound(s, from);
  if (!clips.length) return null;
  const dir = outDir(homeFor(s.dir), 'look');
  const wav = join(dir, '.mix.wav');
  const png = join(dir, '.mix.png');
  try {
    await mix(clips, to - from, wav, ['-c:a', 'pcm_s16le']);
    await ffmpeg(['-i', wav, '-filter_complex', 'aformat=channel_layouts=mono,showwavespic=s=1920x160:colors=#ff8a4c:scale=sqrt', '-frames:v', '1', png]).done;
    /* how loud the mix is as a whole (EBU R128): the waveform shows where sound is, not how loud it reads */
    const loud = loudnessOf(wav);
    if (loud) {
      s.loudness = `♪ mix     ${whole ? '' : `${fmt(from)}–${fmt(to)} only: `}${loud.said}`;
      s.mixLoudness = { lufs: loud.lufs, peak: loud.peak };
    }
    return readFileSync(png);
  } finally {
    rmSync(wav, { force: true });
    rmSync(png, { force: true });
  }
}

const thumbnail = ({ cellW, cellH }) => `scale=${cellW}:${cellH}:force_original_aspect_ratio=decrease,format=rgb24|rgba`;

/**
 * A frame as small as its cell on the sheet (alpha kept): the sheet is one HTML string given to the
 * browser, and the full frames of a 4K stage (5 to 11 MB each as PNG) pass the 100 MB a page can be given. Through files,
 * not a pipe, and given up on after 30 s: the frame as it is when ffmpeg cannot.
 * @param {Buffer} png @param {string} dir
 */
function cellPicture(png, dir, layout) {
  const stem = join(dir, `.cell-${process.pid}-${hash(png)}`);
  try {
    writeFileSync(`${stem}-in.png`, png);
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', `${stem}-in.png`, '-vf', thumbnail(layout), '-frames:v', '1', `${stem}.png`],
      { timeout: 30_000, windowsHide: true });
    return r.status === 0 ? readFileSync(`${stem}.png`) : png;
  } catch { return png; }
  finally { rmSync(`${stem}-in.png`, { force: true }); rmSync(`${stem}.png`, { force: true }); }
}

/**
 * A single frame as look writes it: a JPEG at most FRAME_EDGE on its long edge, light enough for an agent to keep
 * several in a conversation (a full 4K frame as PNG is 5 to 11 MB, sent again with every request after it). A frame
 * with alpha stays a PNG, at most as large, so what a layer draws is judged without a ground it never asked for. The
 * frame as it is when ffmpeg cannot.
 * @param {Buffer} png @param {string} dir @returns {{ data: Buffer, ext: 'jpg' | 'png' }}
 */
export function framePicture(png, dir) {
  /* the browser and ffmpeg write RGB when nothing shows through: alpha is the color types with it */
  const alpha = png[25] === 4 || png[25] === 6;
  if (alpha && Math.max(png.readUInt32BE(16), png.readUInt32BE(20)) <= FRAME_EDGE) return { data: png, ext: 'png' };
  const ext = alpha ? 'png' : 'jpg';
  const stem = join(dir, `.frame-${process.pid}-${hash(png)}`);
  try {
    writeFileSync(`${stem}-in.png`, png);
    const fit = `scale=w='min(${FRAME_EDGE},iw)':h='min(${FRAME_EDGE},ih)':force_original_aspect_ratio=decrease:flags=lanczos`;
    const r = spawnSync('ffmpeg', ['-v', 'error', '-y', '-i', `${stem}-in.png`, '-vf', `${fit},format=${alpha ? 'rgba' : 'yuvj444p'}`,
      ...(alpha ? [] : ['-q:v', '2']), '-frames:v', '1', '-update', '1', `${stem}.${ext}`], { timeout: 30_000, windowsHide: true });
    return r.status === 0 ? { data: readFileSync(`${stem}.${ext}`), ext } : { data: png, ext: 'png' };
  } catch { return { data: png, ext: 'png' }; }
  finally { rmSync(`${stem}-in.png`, { force: true }); rmSync(`${stem}.${ext}`, { force: true }); }
}

// All cells are already frozen. Retry a busy compositor without sampling
// the media again or extending the original screenshot deadline.
export async function captureSheet(page, options = {}, until = performance.now() + 30_000) {
  for (let attempt = 1; ; attempt++) {
    try {
      const picture = await page.screenshot({ ...options, fullPage: true, timeout: Math.max(1, Math.ceil(until - performance.now())) });
      if (!picture.length) throw new Error('Unable to capture screenshot: empty sheet');
      return picture;
    } catch (error) {
      if (attempt >= 4 || page.isClosed() || !/Unable to capture screenshot/i.test(error?.message)
          || performance.now() + 40 >= until) throw error;
      await delay(40);
    }
  }
}

// Flat artwork and waveforms usually fit as lossless PNG. For photographic sheets ask Chromium for a JPEG,
// lowering quality only when the last picture was too large. No re-seek, and no change to the original frames.
async function compactSheet(page) {
  const until = performance.now() + 30_000;
  const png = await captureSheet(page, {}, until);
  if (png.length <= 128 * 1024) return { data: png, ext: 'png' };
  for (const quality of [84, 66, 44, 24, 12]) {
    const jpg = await captureSheet(page, { type: 'jpeg', quality }, until);
    if (jpg.length <= SHEET_BYTES) return jpg.length < png.length ? { data: jpg, ext: 'jpg' } : { data: png, ext: 'png' };
  }
  throw new UsageError('The contact sheet is too large. Try fewer frames with --count or look at a single time.');
}

async function sheet(browser, shots, { cols, cellW, cellH }, from, to, wave, marks, label = 'sound mix') {
  const W = cols * (cellW + 6) - 6;
  const x = (t) => ((t - from) / (to - from)) * W;
  /* without frames to number, the waveform gets a line every second (every fifth for long ones) to read beats against */
  const step = to - from > 60 ? 5 : 1;
  const seconds = shots.length ? [] : Array.from({ length: Math.floor((to - from) / step) }, (_, i) => from + (i + 1) * step);
  const ticks = shots.map((s, i) => `<div style="position:absolute;left:${x(s.t)}px;top:0;bottom:0;border-left:1px solid #fff4"><span style="position:absolute;left:3px;bottom:2px;color:#fff8">#${i + 1}</span></div>`).join('')
    + seconds.map((t) => `<div style="position:absolute;left:${x(t)}px;top:0;bottom:0;border-left:1px solid #fff3"><span style="position:absolute;left:3px;bottom:2px;color:#fff8">${Number(t.toFixed(2))}s</span></div>`).join('')
    + (() => {
      // one label per sound file (with a count when it repeats), one line per start
      const count = {}; for (const mk of marks) count[mk.name] = (count[mk.name] ?? 0) + 1;
      const seen = new Set(); let row = 0;
      return marks.map((mk) => {
        const first = !seen.has(mk.name); seen.add(mk.name);
        const label = first ? `<span style="position:absolute;left:4px;top:${2 + (row++ % 3) * 15}px;color:#5fd1ff;white-space:nowrap;background:#000a">${mk.name.replaceAll('&', '&amp;').replaceAll('<', '&lt;')} ${count[mk.name] > 1 ? `×${count[mk.name]}` : `${Number(mk.t.toFixed(2))}s`}</span>` : '';
        return `<div style="position:absolute;left:${x(mk.t)}px;top:0;bottom:0;border-left:${first ? 2 : 1}px solid #5fd1ff">${label}</div>`;
      }).join('');
    })();
  const html = `<body style="margin:0;background:#111;font:600 13px ui-monospace,monospace;color:#eee">
    <div style="padding:6px;width:${W}px;overflow:hidden">
      <div style="display:grid;grid-template-columns:repeat(${cols},${cellW}px);gap:6px">
        ${shots.map((s, i) => `<div style="position:relative;width:${cellW}px;height:${cellH}px;overflow:hidden"><img style="width:100%;height:100%;object-fit:contain;display:block;background:repeating-conic-gradient(#333 0 25%,#222 0 50%) 0 0/20px 20px" src="data:image/png;base64,${s.png.toString('base64')}"><span style="position:absolute;left:6px;top:4px;background:#000b;padding:1px 6px">${i + 1} · ${Number(s.t.toFixed(2))}s</span></div>`).join('')}
      </div>
      ${wave ? `<div style="position:relative;margin-top:6px;height:${shots.length ? 80 : 320}px;background:#000 url(data:image/png;base64,${wave.toString('base64')}) 0 0/100% 100%">${ticks}</div>
      <div style="display:flex;white-space:nowrap;justify-content:space-between;color:#888;margin-top:2px"><span>${Number(from.toFixed(2))}s</span><span>${label}${shots.length ? " · #n = frame n above" : ""}${marks.length ? ' · blue = where each sound starts' : ''}</span><span>${Number(to.toFixed(2))}s</span></div>` : ''}
    </div></body>`;
  const page = await browser.newPage({ viewport: { width: W + 12, height: 100 } });
  try {
    await page.setContent(html, { waitUntil: 'load' });
    return await compactSheet(page);
  } finally { await page.close(); }
}

/**
 * `look --full` of a project: its rendered film (what `render` wrote beside film.html, the newest when there are
 * several), looked at as a video file with every frame watched (lookMedia).
 */
async function lookRendered(target, at, range, opts) {
  const { dir, name, isFilm } = locate(target, opts.root);
  const made = ['.mp4', '.mov', '.webm'].map((ext) => join(dir, `${name}${ext}`)).filter((f) => existsSync(f))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (!made.length) throw new UsageError(`${name} has not been rendered yet: look --full watches every frame of the rendered film, so render it first (openfilm film render), or give look a video file with --full`);
  const result = await lookMedia(made[0], at, range, opts);
  const source = join(dir, isFilm ? 'film.html' : 'index.html');
  /* the rendered film is the film as it was then */
  if (existsSync(source) && statSync(source).mtimeMs > statSync(made[0]).mtimeMs) {
    result.lines.splice(1, 0, `! ${basename(source)} changed after ${basename(made[0])} was rendered: this is the film as it was then; render again to watch it as it is`);
  }
  return result;
}

/** How a finding is named in look's lines. */
const FAULT = { flash: 'white flash', jump: 'jumping frame', still: 'still picture', dark: 'black' };

/**
 * Every frame of a video watched (watch.mjs), in [from, to), as look's lines: one per finding, or one saying there is
 * none. A still picture may be meant (an end card, a held frame): it is said, the person judges it. `decode`, `alpha`:
 * a transparent video, read by `decode` and watched over gray, is not judged for black.
 * @param {string} file @param {number} fps @param {number} from @param {number} to
 * @param {{ decode?: string[], alpha?: boolean }} [how]
 */
export async function watchLines(file, fps, from, to, { decode = [], alpha = false } = {}) {
  if (!process.stderr.isTTY) process.stderr.write(`  watching every frame (${fmt(from)}–${fmt(to)})…\n`);
  const found = await watch(file, { fps, from, length: to - from, decode, alpha });
  if (!found.length) return [`✓ every frame watched at ${Number(fps.toFixed(3))} fps: no white flash, jumping frame, still picture${alpha ? ' (transparent: black not judged)' : ' or black'}`];
  const lines = found.slice(0, 40).map((f) => `! ${FAULT[f.kind]} at ${f.to - f.from > 0.15 ? `${fmt(f.from)}–${fmt(f.to)}` : fmt(f.from)}: ${f.detail}${f.kind === 'still' ? ' (fine if meant: an end card, a held frame)' : ''}`);
  if (found.length > 40) lines.push(`! … and ${found.length - 40} more`);
  return lines;
}

/**
 * A media file on its own, to choose what to use from it: frames across the file (or a range, or one frame, as
 * framePicture writes it) and its own sound, from ffmpeg. Output goes to the project's .openfilm/cache/look (see homeFor).
 * `full`: a video's every frame is watched too (watchLines), as a rendered film is checked.
 */
async function lookMedia(target, at, range, opts, moments = []) {
  const several = moments.length > 1;
  const file = resolve(target);
  if (!existsSync(file) || !statSync(file).isFile()) throw new UsageError(`${target}: no such file`);
  const dir = outDir(homeFor(dirname(file)), 'look');
  const revision = mediaRevision(file);
  const probe = spawnSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration:stream=codec_type,codec_name,pix_fmt,width,height,avg_frame_rate,r_frame_rate,duration,nb_frames:stream_disposition=attached_pic:stream_tags=alpha_mode', '-of', 'json', file], { encoding: 'utf8', windowsHide: true });
  let info;
  try { info = parseFfprobeJson(probe.stdout); } catch { return { ok: false, lines: [`✗ ${target}: ffprobe cannot read it`], files: [] }; }
  /* a song's cover is no picture (host.mjs mediaFacts) */
  const video = (info.streams ?? []).find((x) => x.codec_type === 'video' && !x.disposition?.attached_pic);
  const audio = (info.streams ?? []).some((x) => x.codec_type === 'audio');
  /* avg or r, whichever is a plausible rate: either can be a timebase (a WebM: avg 1000/1, r 30/1) */
  const rate = (v) => { const [a, b] = String(v ?? '').split('/').map(Number); const r = b ? a / b : a; return r > 0 && r <= 240 ? r : null; };
  /* a GIF of more than a frame moves: it is looked at by its times, as a video is */
  const moves = Number(info.format?.duration ?? 0) * (rate(video?.avg_frame_rate) ?? 0) > 1.5;
  const still = /\.(png|jpe?g|webp)$/i.test(file) || (/\.gif$/i.test(file) && !moves);
  const dur = still ? 0 : Number(info.format?.duration ?? 0);
  const [w, h] = video ? [video.width, video.height] : [0, 0];
  const fps = video ? rate(video.avg_frame_rate) ?? rate(video.r_frame_rate) : null;
  const name = basename(file, extname(file));
  const head = `${basename(file)}  ${video ? `${w}×${h}` : 'sound only'}${dur ? ` · ${fmt(dur)}` : ''}${fps && !still ? ` · ${Number(fps.toFixed(3))} fps` : ''}${audio ? ' · with sound' : ''}`;
  const libvpx = streamTag(video, 'alpha_mode') === '1' && LIBVPX[video.codec_name];
  const decode = libvpx && hasDecoder(libvpx) ? ['-c:v', libvpx] : [];
  const grab = (t, layout = null, work = dir) => {
    const out = join(work, `.${name}-${fmt(t)}.png`);
    // Resize before base64 embedding: full-size high-bit-depth PNGs can exceed Node's string limit together. 8 bits, alpha kept.
    const seek = (at) => spawnSync('ffmpeg', ['-v', 'error', '-y', ...(still ? [] : ['-ss', String(at)]), ...decode, '-i', file,
      ...(layout ? ['-vf', thumbnail(layout)] : []), '-frames:v', '1', out], { windowsHide: true });
    /* ffmpeg can exit 0 and write no file when the seek lands past its last decodable frame.
       A container's duration is often longer than its video track (an audio tail, an edit list,
       the last frame's own time), and `dur - 2/fps` does not always clear that gap: a real 24 fps
       file whose container said 21.177s had its last frame at 21.083s, so the sheet's own end
       time found nothing to draw. Step back a frame at a time before giving up; otherwise the
       readFileSync below throws a bare ENOENT naming a file the person cannot open. */
    let at = t, r = seek(at);
    for (let tries = 0; !still && r.status === 0 && !existsSync(out) && tries < 8; tries++) {
      at = Math.max(0, at - (fps ? 1 / fps : 0.04));
      r = seek(at);
    }
    if (r.status !== 0 || !existsSync(out)) throw new Error(`ffmpeg could not take a frame at ${fmt(t)}`);
    const png = readFileSync(out); rmSync(out, { force: true }); return png;
  };
  const files = [];
  /* the sheet's frame times, said under its path */
  let sheetFrames = null;
  const watched = [];
  if (opts.full && (!video || still)) watched.push(`! --full watches a video's frames; ${basename(file)} has none to watch`);
  if (video && ((at != null && !several) || still)) {
    if (opts.full && !still) watched.push('! --full watches a stretch of frames, not one: give a range (a-b) or none');
    const t = still ? 0 : Math.min(Math.max(0, at), Math.max(0, dur - 0.04));
    const frame = framePicture(grab(t), dir);
    const out = join(dir, still ? `${name}.${frame.ext}` : `${name}-${fmt(t)}.${frame.ext}`);
    writeFileSync(out, frame.data); files.push(out);
  } else {
    /* ffmpeg has no frame at the file's own end: the last one a sheet can draw is two frames before it */
    /* the sheet must stop inside the PICTURE, not inside the container: an audio tail or an edit
       list can make format duration longer than the video track, and then `dur - 2/fps` still
       lands past the last frame, where ffmpeg exits 0 having written nothing. */
    const vdur = Math.max(0, Number(video?.duration ?? 0)) || dur;
    const lastFrame = Math.max(0, Math.min(dur, vdur) - (fps ? 2 / fps : 0.04));
    /* several moments: each time once and each range MOMENT_FRAMES frames across it (--count frames), in their order */
    const picked = several ? momentTimes(moments, Math.max(1, Math.round(opts.count ?? MOMENT_FRAMES))).map((t) => Math.min(Math.max(0, t), lastFrame)) : [];
    const [from, to] = several ? [Math.min(...picked), Math.max(...picked, Math.min(...picked) + 0.04)]
      : range ? [Math.max(0, range[0]), Math.min(range[1], dur)] : [0, dur];
    const count = Math.max(1, Math.round(opts.count ?? 12));
    const last = Math.max(from, lastFrame);
    const times = !video ? [] : several ? picked : sheetTimes(from, Math.min(to, last), count);
    const stem = `${name}-${Number(from.toFixed(3))}-${fmt(to)}${several ? `-${times.length}-moments` : ''}`;
    const draw = async () => {
      const work = mkdtempSync(join(dir, '.sample-'));
      try {
        const layout = sheetLayout(times.length, { width: w || 1920, height: h || 1080 }, audio);
        let wave = null;
        if (audio) {
          const png = join(work, 'wave.png');
          /* a sound on its own: the waveform is the whole sheet, so it gets the height to read beats in */
          await ffmpeg(['-ss', String(from), '-t', String(to - from), '-i', file, '-filter_complex', `aformat=channel_layouts=mono,apad=whole_dur=${to - from},showwavespic=s=1920x${video ? 160 : 640}:colors=#ff8a4c:scale=sqrt`, '-frames:v', '1', png]).done;
          wave = readFileSync(png);
        }
        const browser = await launch(opts.launch);
        try {
          const shots = times.map((t) => ({ t, png: grab(t, layout, work) }));
          return await sheet(browser, shots, layout, from, to, wave, [], 'its sound');
        } finally { await browser.close(); }
      } finally { rmSync(work, { recursive: true, force: true }); }
    };
    if (video) {
      const result = await videoSheet(dir, stem, { revision, times, from, to, decoder: decode }, draw, () => mediaRevision(file));
      files.push(result.file);
      sheetFrames = [result.file, times];
      if (result.reused) watched.push('Reused the same source frames. If you already saw this sheet, use its timecodes without reading the image again.');
    } else {
      const picture = await draw();
      const out = join(dir, `${stem}.${picture.ext}`);
      writeFileSync(out, picture.data);
      files.push(out);
    }
    if (opts.full && video && !still) watched.push(...await watchLines(file, fps ?? 30, from, to, { decode, alpha: hasAlpha(video) }));
  }
  return { ok: true, lines: [head, ...watched, ...wordsLine(file, { video: Boolean(video), audio, dur }), ...files.flatMap((f) => [`→ ${shown(f)}`, ...(sheetFrames?.[0] === f ? [framesLine(sheetFrames[1])] : [])])], files };
}

/** Footage this long with sound, and no transcript beside it, is pointed at its words. */
export const WORDS_AFTER_S = 30;

/**
 * Footage with sound and no transcript beside it (`<name>.vtt`, as `get asr` writes one): the command that gives its
 * words, timed, in one run. What is said is read there, not guessed from frame after frame.
 * @param {string} file @param {{ video: boolean, audio: boolean, dur: number }} facts
 */
export function wordsLine(file, { video, audio, dur }) {
  if (!video || !audio || !(dur >= WORDS_AFTER_S)) return [];
  const vtt = join(dirname(file), `${basename(file, extname(file))}.vtt`);
  if (existsSync(vtt)) return [`♪ its words: ${shown(vtt)}`];
  const src = /\s/.test(shown(file)) ? `"${shown(file)}"` : shown(file);
  return [`♪ no transcript beside it yet: \`openfilm media get asr --src ${src}\` writes its words, each timed, in ${basename(vtt)}; read them to know what is said and where, rather than frames`];
}
