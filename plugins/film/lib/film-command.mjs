// @ts-check
/**
 * Film look and render commands work in the current project or the one containing the target.
 * A format check reads film.html and its visible caption tracks without playing media.
 * Otherwise, a terminal opens a new project in Studio and reports edits once at the end. --no-studio skips both.
 * ffmpeg is needed; the browser films are drawn in is fetched on the first run on a machine; a render runs below the
 * person's own apps. The answer is `{ ok, lines, usage? }`, as an action's is.
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { setPriority } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { nodeProgram } from 'openfilm/node-program';
import { outerProject } from 'openfilm/kernel/project-folder';
import { checkCaptions } from './caption-check.mjs';
import { clipEnd, clipFade, clipSpan, FILM_FILE, kindOf, readFilmUtf8 } from './film-doc.mjs';
import { overlapWarning, UsageError } from './shared.mjs';

/**
 * An incoming shot may be split over the previous shot's tail. Flag a likely flash or
 * replay at that join. A deliberate overlay is legal, so this is advice, never an edit.
 * @param {import('./film-doc.mjs').FilmDoc} doc
 */
function checkDissolves(doc) {
  const starts = new Map();
  const notes = [];
  for (let ti = doc.tracks.length - 1; ti >= 0; ti--) {
    const row = doc.tracks[ti];
    if (row.hidden) continue;
    for (const c of row.clips) {
      const fade = clipFade(c);
      if (c.disabled || !fade || kindOf(c) === 'sound' || c.time?.length !== 2 || c.reverse || c.speedCurve) continue;
      const { length } = clipSpan(c, undefined);
      if (Math.abs(Math.max(...fade) - length) > 0.001) continue;
      const cut = Math.round(clipEnd(c, length) * 1000);
      const rest = starts.get(c.src)?.get(cut);
      if (!rest || rest.reverse || rest.speedCurve) continue;
      const issues = [];
      if (!fade[0] && fade[1]) issues.push('the incoming picture fades out instead of in');
      if (kindOf(c) !== 'still' && (rest.time?.[0] ?? 0) < c.time[1] - 0.001) issues.push('the next piece replays part of the source');
      if ((!c.attrs?.['data-link'] || c.attrs['data-link'] !== rest.attrs?.['data-link'])
        && c.style?.includes('animation') && c.style === rest.style) issues.push('the unlinked animation starts over');
      if (!issues.length) continue;
      notes.push(`Check the cut at ${cut / 1000}s (${c.id} → ${rest.id}). If this is a dissolve, ${issues.join(' and ')}. Use a linked fade-in and continue the shot from its source out point.`);
      if (notes.length === 4) return notes;
    }
    for (const c of row.clips) {
      if (c.disabled || kindOf(c) === 'sound') continue;
      const at = Math.round((c.at ?? 0) * 1000);
      const times = starts.get(c.src) ?? new Map();
      times.set(at, c);
      starts.set(c.src, times);
    }
  }
  return notes;
}

const FFMPEG_HELP = 'macOS: brew install ffmpeg · Debian/Ubuntu: sudo apt install ffmpeg · Windows: winget install ffmpeg';
const noFfmpeg = () => ['ffmpeg', 'ffprobe'].some((bin) => spawnSync(bin, ['-version'], { stdio: 'ignore', windowsHide: true }).error);

/** The first run on a machine has no browser yet: Playwright's Chromium fetched once. @param {(line: string) => void} say @param {string} run */
async function installChromium(say, run) {
  const cli = join(dirname(createRequire(import.meta.url).resolve('playwright-core/package.json')), 'cli.js');
  say(`${run}: first run on this machine, downloading the browser films are drawn in (about 100 MB, once)`);
  /* on OpenFilm's Node (openfilm/node-program): in the desktop app Studio runs on Electron, which never runs as Node there */
  const node = nodeProgram();
  /* what it prints goes to standard error: standard output is the answer's, or a protocol's (openfilm mcp) */
  const child = spawn(node.command, [node.file(cli), 'install', 'chromium-headless-shell'], { stdio: ['ignore', 2, 2], windowsHide: true, env: node.env });
  const status = await new Promise((done) => { child.on('error', () => done(1)); child.on('close', done); });
  if (status !== 0) throw new Error('could not download the browser; run `npx playwright-core install chromium-headless-shell` and try again');
}

/**
 * Run the film's `look` or `render` with a command's words and options, as `openfilm film look` and `openfilm film render` do.
 * @param {'look' | 'render'} cmd @param {string[]} args its words (what, times, a range)
 * @param {Record<string, unknown>} opts its options (check, count, frames, full, loudness, apply, noStudio; out, fps, 4k, scale, blur, samples, shutter, alpha, workers, subtitles, review, noStudio)
 * @param {{ run?: string, say?: (line: string) => void, cwd?: string, signal?: AbortSignal }} [o] `signal`: a render stops when it is aborted
 * @returns {Promise<{ ok?: boolean, lines: string[], usage?: boolean }>} (no `ok`: done, as an action's answer reads)
 */
export async function runFilmCommand(cmd, args, opts, { run = 'openfilm', say = (line) => console.error(line), cwd = process.cwd(), signal } = {}) {
  /* a project is made by `open`: look and render work in one (the one around here, or around what they look at) */
  const { lookProject } = await import('./plugin-look.mjs');
  const project = lookProject(args, cwd);
  if (!project) return { ok: false, usage: true, lines: [`${run} film ${cmd}: ${resolve(cwd)} is not in a project; \`${run} open\` makes one and shows it in Studio`] };
  if (cmd === 'look' && opts.check) {
    if (args.length || opts.count != null || opts.frames || opts.full || opts.loudness != null || opts.apply) {
      return { ok: false, usage: true, lines: [`Run ${run} film look --check on its own, without a target or rendering options.`] };
    }
    const { doc, problems, text, utf8 } = readFilmUtf8(await readFile(join(project, FILM_FILE)));
    // Match Studio's text-write guard even for a NUL inside a quoted attribute.
    if (utf8 && text.includes('\u0000')) return { ok: false, lines: [`${FILM_FILE} has NUL bytes (often UTF-16 written as UTF-8)`] };
    if (doc) {
      try {
        const spans = doc.tracks.flatMap((lane, track) => lane.hidden ? [] : lane.clips.filter(c => !c.disabled).map(c => ({
          track, id: c.id, kind: kindOf(c), at: c.at ?? 0,
          end: c.time?.length === 2 ? clipEnd(c, clipSpan(c, undefined, c.id).length) : undefined,
        })));
        const conflict = overlapWarning(spans);
        if (conflict) return { ok: false, lines: [conflict] };
        // Reuse the parser's clocks. Never guess a duration for a page or an untrimmed file.
        const end = spans.reduce((n, s) => Math.max(n, s.end ?? 0), 0);
        const timed = spans.every(s => s.end != null);
        const timing = timed ? `explicit cut ends at ${Number(end.toFixed(6))}s` : 'end depends on source durations';
        const captions = await checkCaptions(project, doc, text, timed ? end : Infinity);
        if (captions.problems.length) return { ok: false, lines: [...captions.problems, ...captions.notes] };
        const counts = ['video', 'still', 'page', 'sound'].flatMap(kind => {
          const n = spans.filter(s => s.kind === kind).length;
          return n ? [`${kind} × ${n}`] : [];
        });
        // A recurring motif and a mechanical loop can share a source. Give the editor the counts, not a verdict.
        const cues = new Map();
        for (const lane of doc.tracks) {
          if (lane.hidden || lane.muted) continue;
          for (const c of lane.clips) {
            if (!c.disabled && c.volume !== 0 && kindOf(c) === 'sound') cues.set(c.src, (cues.get(c.src) ?? 0) + 1);
          }
        }
        const reused = [...cues].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, 4);
        return { ok: true, lines: [`${FILM_FILE} passed the format check. Media and playback were not checked.`,
          spans.length ? `Enabled clips: ${counts.join(', ')} · ${timing}` : 'No enabled clips.',
          ...captions.notes,
          ...checkDissolves(doc),
          ...(reused.length ? ['Recurring sound sources (including different trims): ' +
            reused.map(([src, n]) => `${JSON.stringify(src)} × ${n}`).join(', ')] : [])] };
      } catch (error) { return { ok: false, lines: [/** @type {Error} */ (error).message] }; }
    }
    const lines = problems.slice(0, 8);
    if (problems.length > lines.length) lines.push(`${problems.length - lines.length} more problems.`);
    return { ok: false, lines };
  }
  /* A desktop conversation already has its project open. Its agent may preview or render temporary films.
     Opening them here would switch the user's view and leave a missing project after cleanup. A terminal
     still shows a new film with the project it is part of, including timelines/<name>/. */
  const whole = outerProject(project);
  if (!opts.noStudio && !process.env.OPENFILM_AGENT?.startsWith('app:') && !existsSync(join(whole, '.openfilm', 'opened'))) {
    try {
      const { openInStudio } = await import('openfilm/plugin-command');
      const fallback = process.env.OPENFILM_NO_BROWSER ? 0 : 15;
      const shown = await openInStudio(whole, { fallback, now: false, say });
      if (shown.project) { mkdirSync(join(shown.project.path, '.openfilm'), { recursive: true }); writeFileSync(join(shown.project.path, '.openfilm', 'opened'), ''); }
      say(`Studio   ${shown.url}`);
    } catch (e) { say(`${run} film ${cmd}: carrying on without Studio (${/** @type {Error} */ (e).message})`); }
  }
  const answer = await answerOf(cmd, args, opts, { run, say, signal });
  if (opts.noStudio) return answer;
  /* what the person changed in Studio while the agent worked (and what Studio wrote by itself), said once as the
     answer's last line: an agent that cuts a command's output to its end (tail) still has it. The desktop app's own
     agent has it in the result of its step instead (studio/client.mjs keptNote: none here) */
  const note = await (await import('openfilm/plugin-command')).keptNote(project).catch(() => null);
  if (!note) return answer;
  await note.said();
  return { ...answer, lines: [...answer.lines, note.line] };
}

/**
 * The answer of `look` or `render` in a project (runFilmCommand).
 * @param {'look' | 'render'} cmd @param {string[]} args @param {Record<string, unknown>} opts
 * @param {{ run: string, say: (line: string) => void, signal?: AbortSignal }} o @returns {Promise<{ ok?: boolean, lines: string[], usage?: boolean }>}
 */
async function answerOf(cmd, args, opts, { run, say, signal }) {
  if (noFfmpeg()) return { ok: false, usage: true, lines: [`${run} film ${cmd}: needs ffmpeg and ffprobe on the PATH (${FFMPEG_HELP})`] };
  const once = async () => {
    if (cmd === 'look') return (await import('./look.mjs')).look(args, { ...opts, say, signal });
    /* below the person's own apps, with every browser and encoder it starts: a render takes the computer whole only
       while nothing else wants it */
    try { setPriority(10); } catch { /* not allowed here: as it is */ }
    const { memoryBack, render } = await import('./render.mjs');
    const { keepRendering } = await import('./render-retry.mjs');
    const result = await keepRendering((start, onKept, onWorkerLimit) => render(args, { ...opts, ...start, say, signal, onKept, onWorkerLimit }), { signal, room: memoryBack,
      onRetry: ({ memory, kept, error }) => say(`${run}: ${error.message.split('\n')[0]}: ${memory ? 'waiting for memory, then ' : ''}${kept ? `going on from the ${kept} frames finished` : 'drawn again'}`) });
    // Review the exact output only after the renderer has released its resources. A failed
    // inspection must never re-enter render retries or discard the person's new file.
    if (!opts.review) return result;
    const { review, ...made } = result;
    try {
      signal?.throwIfAborted();
      say('Checking the delivered frames and audio…');
      const checked = await (await import('./look.mjs')).look([made.out], { full: true, review, signal });
      return { ...made, ok: checked.ok, lines: [...made.lines, ...checked.lines], pictures: checked.files };
    } catch (error) {
      return { ...made, ok: false, lines: [...made.lines, `! File rendered but review failed: ${/** @type {Error} */ (error).message}`] };
    }
  };
  try {
    try { return await once(); } catch (e) {
      if (!/Executable doesn't exist/.test(/** @type {Error} */ (e).message)) throw e;
      await installChromium(say, run);
      return await once();
    }
  } catch (e) {
    return { ok: false, usage: e instanceof UsageError, lines: [`${run} film ${cmd}: ${/** @type {Error} */ (e).message}`] };
  }
}
