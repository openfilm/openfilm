#!/usr/bin/env node
/**
 * Real footage through the same desktop chat as agent-loop.mjs. Sign in to that bench first.
 *   node bench/film-trials.mjs path/to/brief.json --rounds 2 --minutes 30 --model id --effort high
 * Beside brief.json, put a flat assets/ folder. The prompt should request master.mp4.
 *   { "prompt": "…", "width": 1280, "height": 720, "fps": 24, "duration": 120 }
 * Each trial keeps its own project. No grading feedback, tool responses or extra turns are supplied.
 */
import { copyFileSync, constants, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { APP_DIR, DEFAULT_MODEL, openProject, send, startApp, turnFigures, turnLogs } from './agent-loop.mjs';
import { filmHtml } from '../../../plugins/film/lib/film-doc.mjs';
import { inspectFilm } from './film-evidence.mjs';

const option = { type: 'string' };
const { positionals, values } = parseArgs({ allowPositionals: true, options: { rounds: option, minutes: option, model: option, effort: option } });
if (positionals.length !== 1) throw new Error('Supply a film brief (JSON) beside its assets/ folder');
const { prompt, width, height, fps, duration } = JSON.parse(readFileSync(resolve(positionals[0]), 'utf8'));
const source = resolve(dirname(positionals[0]), 'assets');
const rounds = Number(values.rounds ?? 1), minutes = Number(values.minutes ?? 30);
if (typeof prompt !== 'string' || !prompt.trim() || ![width, height, rounds].every(Number.isSafeInteger) ||
  ![width, height, rounds, minutes, fps, duration].every(n => Number.isFinite(n) && n > 0)) throw new Error('Invalid brief, rounds or minutes');
const files = readdirSync(source, { withFileTypes: true }).filter(f => !f.name.startsWith('.'));
if (!files.length || files.some(f => !f.isFile())) throw new Error('Expected a flat directory of source files');
const pick = { agent: 'openfilm', model: values.model ?? DEFAULT_MODEL, effort: values.effort ?? 'high' };
const root = join(APP_DIR, 'projects');
mkdirSync(root, { recursive: true });
for (let round = 1; round <= rounds; round++) {
  const project = mkdtempSync(join(root, 'film-'));
  mkdirSync(join(project, 'assets'));
  for (const f of files) copyFileSync(join(source, f.name), join(project, 'assets', f.name), constants.COPYFILE_FICLONE);
  const film = join(project, 'film.html');
  writeFileSync(film, filmHtml({ stage: { w: width, h: height }, tracks: [] }));
  const bench = await startApp();
  let error, log;
  try {
    const { page } = await openProject(bench, project, pick);
    const sent = await send(page, project, prompt, minutes * 60_000);
    log = sent.name;
    if (sent.asked) error = 'Asked for input';
  } catch (e) { error = e.message.startsWith('no answer to ') ? 'Timed out' : 'Could not complete the desktop turn'; }
  finally { await bench.app.close(); }
  log ??= turnLogs(project).at(-1);
  const turn = log && turnFigures(project, log);
  if (!turn?.ok) error ??= 'Incomplete turn';
  if (turn && (turn.agent !== pick.agent || turn.model !== pick.model || turn.thinking !== pick.effort)) error ??= 'Model or effort mismatch';
  const evidence = await inspectFilm(film, join(project, 'master.mp4'), { width, height, fps, duration }, { loadPages: true });
  // Never include raw shell arguments, generated files or the model's prose in metrics.
  const { tools, reply, errors, ...usage } = turn ?? {};
  const technicalPass = !error && !evidence.errors.length;
  console.log(JSON.stringify({ round, project, pick, error, technicalPass, usage, evidence }));
}
