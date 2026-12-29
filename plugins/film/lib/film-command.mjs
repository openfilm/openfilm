// @ts-check
/**
 * Film look and render commands work in the current project or the one containing the target.
 * A format-only check stops after reading film.html.
 * Otherwise, in a terminal, a new project opens in Studio first. The command reports the person's edits once at the end.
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
import { FILM_FILE, readFilmUtf8 } from './film-doc.mjs';
import { UsageError } from './shared.mjs';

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
 * @param {Record<string, unknown>} opts its options (check, count, full, loudness; out, fps, 4k, scale, blur, samples, shutter, alpha, workers, subtitles)
 * @param {{ run?: string, say?: (line: string) => void, cwd?: string, signal?: AbortSignal }} [o] `signal`: a render stops when it is aborted
 * @returns {Promise<{ ok?: boolean, lines: string[], usage?: boolean }>} (no `ok`: done, as an action's answer reads)
 */
export async function runFilmCommand(cmd, args, opts, { run = 'openfilm', say = (line) => console.error(line), cwd = process.cwd(), signal } = {}) {
  /* a project is made by `open`: look and render work in one (the one around here, or around what they look at) */
  const { lookProject } = await import('./plugin-look.mjs');
  const project = lookProject(args, cwd);
  if (!project) return { ok: false, usage: true, lines: [`${run} film ${cmd}: ${resolve(cwd)} is not in a project; \`${run} open\` makes one and shows it in Studio`] };
  if (cmd === 'look' && opts.check) {
    if (args.length || opts.count != null || opts.full || opts.loudness != null || opts.apply) {
      return { ok: false, usage: true, lines: [`Run ${run} film look --check on its own, without a target or rendering options.`] };
    }
    const { doc, problems, text, utf8 } = readFilmUtf8(await readFile(join(project, FILM_FILE)));
    // Match Studio's text-write guard even for a NUL inside a quoted attribute.
    if (utf8 && text.includes('\u0000')) return { ok: false, lines: [`${FILM_FILE} has NUL bytes (often UTF-16 written as UTF-8)`] };
    if (doc) return { ok: true, lines: [`${FILM_FILE} passed the format check. Media and playback were not checked.`] };
    const lines = problems.slice(0, 8);
    if (problems.length > lines.length) lines.push(`${problems.length - lines.length} more problems.`);
    return { ok: false, lines };
  }
  /* A desktop conversation already has its project open. Its agent may preview or render temporary films.
     Opening them here would switch the user's view and leave a missing project after cleanup. A terminal
     still shows a new film with the project it is part of, including timelines/<name>/. */
  const whole = outerProject(project);
  if (!process.env.OPENFILM_AGENT?.startsWith('app:') && !existsSync(join(whole, '.openfilm', 'opened'))) {
    try {
      const { openInStudio } = await import('openfilm/plugin-command');
      const fallback = process.env.OPENFILM_NO_BROWSER ? 0 : 15;
      const shown = await openInStudio(whole, { fallback, now: false, say });
      if (shown.project) { mkdirSync(join(shown.project.path, '.openfilm'), { recursive: true }); writeFileSync(join(shown.project.path, '.openfilm', 'opened'), ''); }
      say(`Studio   ${shown.url}`);
    } catch (e) { say(`${run} film ${cmd}: carrying on without Studio (${/** @type {Error} */ (e).message})`); }
  }
  const answer = await answerOf(cmd, args, opts, { run, say, signal });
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
    if (cmd === 'look') return (await import('./look.mjs')).look(args, { ...opts, say });
    /* below the person's own apps, with every browser and encoder it starts: a render takes the computer whole only
       while nothing else wants it */
    try { setPriority(10); } catch { /* not allowed here: as it is */ }
    const { memoryBack, render } = await import('./render.mjs');
    const { keepRendering } = await import('./render-retry.mjs');
    return keepRendering((start, onKept, onWorkerLimit) => render(args, { ...opts, ...start, say, signal, onKept, onWorkerLimit }), { signal, room: memoryBack,
      onRetry: ({ memory, kept, error }) => say(`${run}: ${error.message.split('\n')[0]}: ${memory ? 'waiting for memory, then ' : ''}${kept ? `going on from the ${kept} frames finished` : 'drawn again'}`) });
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
