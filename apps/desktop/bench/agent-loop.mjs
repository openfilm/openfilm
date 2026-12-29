#!/usr/bin/env node
/**
 * The agent loop's benchmark: OpenFilm's own agent (Pi, through the desktop app exactly as a person uses it) given the
 * same film tasks on the same project, with a real model, so two versions of the agent loop can be compared. What it
 * keeps per task: whether the result meets the task's checks (bench/agent-loop-tasks.mjs), and the turn's requests,
 * tokens (cached and not), cost, time to the first token and in all, the tools sent and the tools called.
 *
 *   node bench/agent-loop.mjs sign-in            once: the bench app opens for the person to sign in to OpenFilm
 *   node bench/agent-loop.mjs run [--label l] [--only a,b] [--agent openfilm|codex] [--model id] [--effort e] [--fast]
 *   node bench/agent-loop.mjs report <label> [<label>…]
 *   node bench/agent-loop.mjs recheck <label>      the checks again on a run's projects, the model not asked
 *   node bench/agent-loop.mjs stats <label>…       several runs side by side: passes, and the medians of the rest
 *
 * It runs the `bench` flavour of the app (src/flavor.mjs) in AGENT_BENCH_DIR (default: ~/.openfilm-agent-bench), outside
 * any repository (bench/app.mjs `prepare`) and away from OpenFilm's code, so a run never touches the person's Dev, an
 * agent there reads no AGENTS.md, and one looking around its project finds what a person's would, not OpenFilm's source. The app's folder is kept between runs: it holds the account the sign-in put there. Each
 * task gets a project of its own, `app/projects/<label>-<task>`, and its results go to `results/<label>/`.
 *
 * `--agent codex` gives the same tasks to Codex in the same chat (`--model gpt-6.1-sol --effort low --fast`), on the
 * account Codex is signed in to on this computer: its requests are read from its own record of the session (its
 * rollout in ~/.codex/sessions), as Pi's are from the turn's model log.
 */
import { createRequire } from 'node:module';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { _electron as electron } from 'playwright-core';
import { execFileSync } from 'node:child_process';
import { filmHtml, kindOf, readFilmFile } from '../../../plugins/film/lib/film-doc.mjs';
import { DESKTOP, inStudio, makeProject, prepare } from './app.mjs';
import { TASKS } from './agent-loop-tasks.mjs';
import { launcherEnvironment, loginShellEnvironment } from '../src/environment.mjs';

export const BENCH = process.env.AGENT_BENCH_DIR || join(homedir(), '.openfilm-agent-bench');
export const APP_DIR = join(BENCH, 'app');
export const DEFAULT_MODEL = 'deepseek/deepseek-v4.1-flash-1214';
/**
 * The chat's option ids for an agent's effort and fast mode (Pi: apps/desktop/src/pi-config.mjs; Codex: its ACP
 * adapter's `reasoning_effort` and `fast-mode`, a choice of on and off).
 */
const OPTION_IDS = { openfilm: { effort: 'effort' }, codex: { effort: 'reasoning_effort', fast: 'fast-mode' } };
/** The options the chat is to set for the agent picked: the model, and the effort and fast mode when asked for. */
export function prefsFor({ agent, model, effort, fast }) {
  const ids = OPTION_IDS[agent] ?? {};
  return {
    ...(model ? { model } : {}),
    ...(effort && ids.effort ? { [ids.effort]: effort } : {}),
    ...(fast && ids.fast ? { [ids.fast]: 'on' } : {}),
  };
}
/**
 * Each model's list price in US$ a million tokens (cloud's billing/agent-prices.json, at peak): what a turn costs is
 * worked out from its tokens, as Pi's own figure for a model it has no price for is 0.
 */
const PRICES = {
  'deepseek/deepseek-v4.1-flash-1214': { input: 0.3, cacheRead: 0.006, output: 1.2 },
};
/** the longest a turn may take before the bench gives up on it */
const TURN_MAX = 10 * 60_000;

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** The bench app, started; `studio` is its Studio's origin and key, read from its run.json once it is up. */
export async function startApp({ log = () => {}, args = [] } = {}) {
  if (!existsSync(join(APP_DIR, 'data'))) prepare(APP_DIR);
  const runFile = join(APP_DIR, 'home', 'run.json');
  const before = existsSync(runFile) ? readFileSync(runFile, 'utf8') : '';
  const { PATH } = await loginShellEnvironment();
  const app = await electron.launch({
    executablePath: createRequire(import.meta.url)('electron'), args: [DESKTOP, ...args], cwd: DESKTOP,
    env: { ...launcherEnvironment(process.env, PATH), OPENFILM_DESKTOP_FLAVOR: 'bench', OPENFILM_BENCH_DIR: APP_DIR },
  });
  app.process().stderr?.on('data', (d) => log(String(d)));
  let studio = null;
  for (let i = 0; i < 600 && !studio; i += 1) {
    await sleep(100);
    if (!existsSync(runFile)) continue;
    const text = readFileSync(runFile, 'utf8');
    if (text === before && i < 100) continue;
    try {
      const run = JSON.parse(text);
      if (run.origin && (await fetch(`${run.origin}/api/providers`, { headers: { 'x-studio-key': run.key } })).ok) studio = run;
    } catch { /* not yet */ }
  }
  if (!studio) { await app.close(); throw new Error('the bench app\'s Studio did not start'); }
  await inStudio(app.context(), studio.origin);
  const api = async (path, { method = 'GET', body } = {}) => {
    const res = await fetch(`${studio.origin}${path}`, { method,
      headers: { 'x-studio-key': studio.key, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text };
  };
  return { app, studio, api };
}

/** The OpenFilm account the bench app has, if any: `{ account }` with the person's email, never the key. */
async function accountOf(api) {
  const state = (await api('/api/providers')).json;
  const openfilm = state?.providers?.find((p) => p.id === 'openfilm');
  return openfilm?.account ?? null;
}

/**
 * Signing in is the person's own (Studio refuses it to an agent's key): the bench app is opened and left for them to
 * sign in to their OpenFilm account in its Settings, and this waits until it has the account, then quits the app.
 */
async function signIn() {
  const { app, api } = await startApp();
  try {
    const had = await accountOf(api);
    if (had) { console.log(`already signed in: ${had}`); return; }
    console.log('OpenFilm Bench is open: sign in to OpenFilm in its Settings. Waiting up to 30 minutes…');
    for (let i = 0; i < 1800; i += 1) {
      await sleep(1000);
      const account = await accountOf(api);
      if (account) { console.log(`signed in: ${account}`); await sleep(3000); return; }
    }
    throw new Error('no sign-in within 30 minutes');
  } finally {
    await app.close().catch(() => {});
  }
}

/* ── the projects ───────────────────────────────────────────────────────── */

/**
 * The footage every project gets, made once: bench/app.mjs's trip.mp4 (14.5 s) and broll.mp4 (6 s), and its bed.m4a
 * (30 s, a 220 Hz tone over noise) as tone-220hz.m4a; and, for a film that has music, bgm.m4a (30 s, a soft A major
 * chord that swells slowly, at -24 LUFS: the film's music, quiet).
 */
function footage() {
  const dir = join(BENCH, 'footage');
  if (!existsSync(join(dir, 'assets', 'bed.m4a'))) { rmSync(dir, { recursive: true, force: true }); makeProject(dir); }
  if (!existsSync(join(dir, 'assets', 'bgm.m4a'))) {
    const chord = '(0.079*sin(2*PI*220*t)+0.063*sin(2*PI*277.18*t)+0.063*sin(2*PI*329.63*t))*(0.8+0.2*sin(2*PI*0.25*t))';
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='${chord}':s=48000:d=30`, '-ac', '2', '-c:a', 'aac', '-b:a', '128k', join(dir, 'assets', 'bgm.m4a')]);
  }
  return join(dir, 'assets');
}

const shot = (id, file, from, to, at) => ({ id, src: `assets/${file}`, time: [from, to], at });
const CUT = [shot('shot1', 'trip.mp4', 0, 6, 0), shot('shot2', 'broll.mp4', 0, 6, 6), shot('shot3', 'trip.mp4', 6, 12, 12)];
const FILMS = {
  empty: [],
  cut: [CUT],
  gap: [[shot('shot1', 'trip.mp4', 0, 6, 0), shot('shot2', 'broll.mp4', 0, 6, 6), shot('shot3', 'trip.mp4', 6, 12, 13)]],
  /* as cut, with music under all of it on a track of its own */
  scored: [CUT, [{ id: 'music', src: 'assets/bgm.m4a', time: [0, 18], at: 0 }]],
};

/** A task's project, made anew: the footage in assets/ and the film it starts from (with the music, for one that has it). */
export function makeTaskProject(dir, film) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'assets'), { recursive: true });
  const media = footage();
  const music = FILMS[film].flat().some((clip) => clip.src === 'assets/bgm.m4a') ? [['bgm.m4a', 'bgm.m4a']] : [];
  for (const [from, to] of [['trip.mp4', 'trip.mp4'], ['broll.mp4', 'broll.mp4'], ['bed.m4a', 'tone-220hz.m4a'], ...music]) cpSync(join(media, from), join(dir, 'assets', to));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: FILMS[film].map((clips) => ({ clips })) }));
}

const fileSeconds = (file) => {
  try { return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { encoding: 'utf8' }).trim()) || 0; } catch { return 0; }
};

/**
 * How long a page says it plays, from its text: `window.film = { duration: 3, … }`, or a name for it
 * (`duration: DURATION`, `{ duration, … }`) given a number where it is declared. Null when it says none.
 */
export function pageSeconds(text) {
  const at = text.search(/window\.film\s*=\s*\{/);
  if (at < 0) return null;
  const rest = text.slice(at);
  const said = /\bduration\s*:\s*([\d.]+|[A-Za-z_$][\w$]*)/.exec(rest)?.[1] ?? (/^window\.film\s*=\s*\{[^}]*?\bduration\s*[,}]/.test(rest) ? 'duration' : null);
  if (!said) return null;
  const value = /^[\d.]+$/.test(said) ? Number(said) : Number(new RegExp(`\\b(?:const|let|var)\\s+${said.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}\\s*=\\s*([\\d.]+)`).exec(text)?.[1]);
  return value > 0 ? value : null;
}

/**
 * film.html as Studio reads it, with what a clip leaves to the film written out: its `at` (none: 0), and a picture's or
 * a sound's `time` (none: the whole file).
 */
export function readFilm(dir) {
  const { value } = readFilmFile(readFileSync(join(dir, 'film.html'), 'utf8'));
  for (const track of value?.tracks ?? []) for (const clip of track.clips ?? []) {
    clip.at ??= 0;
    const file = join(dir, decodeURIComponent(String(clip.src).split(/[?#]/, 1)[0]));
    if (!clip.time && ['video', 'sound'].includes(kindOf(clip))) clip.time = [0, fileSeconds(file)];
    /* a page without one plays as long as it says (`window.film = { duration, … }`), read here from its text */
    if (!clip.time && kindOf(clip) === 'page' && existsSync(file)) {
      const said = pageSeconds(readFileSync(file, 'utf8'));
      if (said) clip.time = [0, said];
    }
  }
  return value;
}

/** The files written under `dirs` since `since` (ms), a level or a few down, the project's .openfilm/ left out. */
function writtenSince(dirs, since, depth = 3) {
  const out = [];
  const walk = (at, left) => {
    let names = [];
    try { names = readdirSync(at); } catch { return; }
    for (const name of names) {
      if (name === '.openfilm' || name === 'node_modules') continue;
      const path = join(at, name);
      let s; try { s = statSync(path); } catch { continue; }
      if (s.isDirectory()) { if (left > 0) walk(path, left - 1); } else if (s.mtimeMs >= since) out.push(path);
    }
  };
  for (const dir of dirs) walk(dir, depth);
  return out;
}

/* ── one turn, through the window ───────────────────────────────────────── */

export const logsOf = (dir) => join(dir, '.openfilm', 'logs');
export const turnLogs = (dir) => (existsSync(logsOf(dir)) ? readdirSync(logsOf(dir)).filter((n) => n.endsWith('.jsonl') && !n.endsWith('.model.jsonl')) : []);
export const lines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } }) : []);

/** The project's page in the app, with `pick.agent` on its model (and effort, fast mode) picked in its chat. */
export async function openProject({ app, studio }, dir, pick) {
  const selection = { agent: pick.agent, prefs: prefsFor(pick), origin: studio.origin };
  await app.context().addInitScript(({ agent, prefs, origin }) => {
    if (location.origin !== origin) return;
    localStorage.setItem('openfilm.local-agents.v2', JSON.stringify({ picked: agent, prefs: { [agent]: prefs }, options: {} }));
  }, selection);
  const res = await fetch(`${studio.origin}/api/open`, { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-studio-key': studio.key }, body: JSON.stringify({ path: dir, fallback: 0 }) });
  if (!res.ok) throw new Error(`could not open ${dir}: ${res.status} ${await res.text()}`);
  /* the app opens the project it had last when it starts: this project's page is the one at its own address */
  const { project } = await res.json();
  const to = `/projects/${encodeURIComponent(project.id)}`;
  const here = (p) => p.url().split(/[?#]/)[0] === studio.origin + to;
  let page = null;
  for (let i = 0; i < 300 && !page; i += 1) {
    page = app.context().pages().find(here) ?? null;
    if (!page) await sleep(100);
  }
  if (!page) {
    /* not taken there in 30 s: the window's page sent there */
    const shown = app.context().pages().find((p) => p.url().startsWith(studio.origin));
    if (!shown) throw new Error('the app shows no Studio page');
    await shown.goto(`${studio.origin}${to}`);
    page = shown;
  }
  await page.waitForSelector('[data-prompt-editor]', { timeout: 60_000 });
  // A newly opened project has already read the selection from the init script.
  // Reloading during the shell's page handoff destroys the receiving WebFrame.
  const selected = await page.evaluate(({ agent, prefs }) => {
    const saved = JSON.parse(localStorage.getItem('openfilm.local-agents.v2') || '{}');
    return saved.picked === agent && Object.entries(prefs).every(([key, value]) => saved.prefs?.[agent]?.[key] === value);
  }, selection);
  if (!selected) {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-prompt-editor]', { timeout: 60_000 });
  }
  if (!here(page)) throw new Error(`the page is at ${page.url()}, not ${to}`);
  return { page, id: project.id };
}

/**
 * One message sent in the chat and its turn waited for: the turn's log file's name once it is done (its `done` line
 * written), or with `asked` when the agent put a question to the person (the bench answers none: a mark against it).
 */
export async function send(page, dir, text, timeout = TURN_MAX) {
  const had = new Set(turnLogs(dir));
  const editor = page.locator('[data-prompt-editor]');
  await editor.click();
  await editor.fill(text);
  await editor.press('Enter');
  const started = Date.now();
  while (Date.now() - started < timeout) {
    await sleep(500);
    const name = turnLogs(dir).find((n) => !had.has(n));
    /* a turn's log is there as it starts: none in this project's after a while, the message went elsewhere or nowhere */
    if (!name && Date.now() - started > 90_000) throw new Error(`"${text}" started no turn in ${dir}`);
    if (!name) continue;
    const events = lines(join(logsOf(dir), name));
    const asked = events.find((e) => e.kind === 'question');
    if (asked) return { name, asked: asked.questions ?? asked.message ?? true };
    if (events.some((e) => e.kind === 'done' || e.kind === 'exit' || e.kind === 'start')) return { name };
  }
  throw new Error(`no answer to "${text}" within ${timeout / 60_000} minutes`);
}

/* ── what a turn cost ───────────────────────────────────────────────────── */

const textOf = (content) => (Array.isArray(content) ? content : []).filter((c) => c?.type === 'text').map((c) => c.text).join('');

/**
 * How long a turn's tools ran, from its ACP events: each call from its `tool_call` to its last update that ended it,
 * calls that ran at once counted once. The same for every agent, so the rest of the turn is its model's.
 */
function toolTime(events) {
  const spans = new Map();
  for (const e of events) {
    const u = e.kind === 'update' ? e.update : null;
    if (!u?.toolCallId) continue;
    const span = spans.get(u.toolCallId) ?? { from: e.t, to: null };
    if (u.sessionUpdate === 'tool_call') span.from = Math.min(span.from, e.t);
    if (u.status === 'completed' || u.status === 'failed') {
      span.to = e.t;
      span.failed = u.status === 'failed';
    }
    spans.set(u.toolCallId, span);
  }
  return { toolMs: elapsed(spans), toolCalls: spans.size, failedToolCalls: [...spans.values()].filter((s) => s.failed).length };
}

function elapsed(spans) {
  const done = [...spans.values()].filter((s) => s.to != null).sort((a, b) => a.from - b.from);
  let ms = 0, end = -Infinity;
  for (const s of done) {
    if (s.to <= end) continue;
    ms += s.to - Math.max(s.from, end);
    end = s.to;
  }
  return ms;
}

// Count cards shown to the person, once per request even when the page reconnects.
// The time to answer is already part of wall time and can overlap a running tool.
function interactions(events, end) {
  const cards = new Map();
  let confirmations = 0, questions = 0;
  for (const { kind, requestId, t } of events) {
    if (!requestId) continue;
    if ((kind === 'access' || kind === 'question') && !cards.has(requestId)) {
      cards.set(requestId, { from: t, to: end });
      if (kind === 'access') confirmations++;
      else questions++;
    } else if (kind === 'access-answer' || kind === 'question-answer') {
      const card = cards.get(requestId);
      if (card) card.to = Math.min(card.to ?? t, t);
    }
  }
  return { confirmations, questions, waitingMs: elapsed(cards) };
}

const CODEX_SESSIONS = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions');
/** Codex's own record of a session (its thread, the ACP session's id): sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl */
function codexRollout(sessionId) {
  if (!sessionId || !existsSync(CODEX_SESSIONS)) return null;
  const name = readdirSync(CODEX_SESSIONS, { recursive: true }).map(String).find((n) => n.endsWith(`-${sessionId}.jsonl`));
  return name ? join(CODEX_SESSIONS, name) : null;
}

/**
 * A Codex turn's requests, from its rollout between `from` and `to` (ms): a `token_usage_record` for each answer of
 * the model, or, from a Codex that writes none, each `token_count` event whose totals moved. Codex's `input_tokens`
 * counts the cached ones too; here, as in Pi's figures, `input` is the part not read from the cache.
 */
function codexFigures(sessionId, from, to) {
  const file = codexRollout(sessionId);
  if (!file) return { rollout: null, requests: 0 };
  const records = lines(file);
  const within = (e) => { const t = Date.parse(e.timestamp); return t >= from - 1000 && t <= to + 5000; };
  let answers = records.filter((e) => e.type === 'token_usage_record' && within(e)).map((e) => ({ t: Date.parse(e.timestamp), usage: e.payload.usage ?? {} }));
  if (!answers.length) {
    let last = null;
    answers = records.filter((e) => e.type === 'event_msg' && e.payload?.type === 'token_count' && e.payload.info && within(e)).flatMap((e) => {
      const total = e.payload.info.total_token_usage?.total_tokens;
      if (total === last) return [];
      last = total;
      return [{ t: Date.parse(e.timestamp), usage: e.payload.info.last_token_usage ?? {} }];
    });
  }
  const sum = (key) => answers.reduce((s, a) => s + (Number(a.usage[key]) || 0), 0);
  const context = (records.filter((e) => e.type === 'turn_context' && within(e)).at(-1) ?? records.filter((e) => e.type === 'turn_context').at(-1))?.payload ?? {};
  const meta = records.find((e) => e.type === 'session_meta')?.payload ?? {};
  /* the settings the thread ran with: `service_tier` 'priority' is fast mode */
  const settings = records.filter((e) => e.payload?.type === 'thread_settings_applied').at(-1)?.payload?.thread_settings ?? {};
  return {
    rollout: file, model: context.model ?? null, thinking: context.effort ?? null, tier: settings.service_tier ?? null,
    requests: answers.length,
    input: sum('input_tokens') - sum('cached_input_tokens'), cached: sum('cached_input_tokens'), cacheWrite: sum('cache_write_input_tokens'),
    output: sum('output_tokens'), reasoning: sum('reasoning_output_tokens'),
    firstRequestInput: Number(answers[0]?.usage.input_tokens) || 0,
    systemBytes: String(meta.base_instructions?.text ?? meta.base_instructions ?? '').length,
    requestAt: answers.map((a) => a.t),
    errors: records.filter((e) => e.type === 'event_msg' && /error/i.test(e.payload?.type ?? '') && within(e)).map((e) => e.payload.message ?? e.payload.type),
  };
}

/** A turn's figures, from its two logs (src/chat-store.mjs): the turn as it happened, and its requests to the model. */
export function turnFigures(dir, name) {
  const events = lines(join(logsOf(dir), name));
  const calls = lines(join(logsOf(dir), name.replace(/\.jsonl$/, '.model.jsonl'))).filter((c) => c.kind === 'call');
  const at = (kind) => events.find((e) => e.kind === kind)?.t ?? null;
  const sent = at('sent') ?? at('prompt');
  const first = events.find((e) => e.kind === 'update' && /chunk$|^tool_call$/.test(e.update?.sessionUpdate ?? ''))?.t ?? null;
  const done = events.find((e) => ['done', 'exit', 'start'].includes(e.kind));
  const reply = events.filter((e) => e.kind === 'update' && e.update?.sessionUpdate === 'agent_message_chunk')
    .map((e) => e.update.content?.text ?? '').join('');
  const prompt = events.find((e) => e.kind === 'prompt');
  const common = {
    agent: prompt?.agent ?? null,
    // A successful ACP response can still be a cancellation, a length limit or a refusal.
    // Some older logs omit the reason altogether.
    ok: done?.kind === 'done' && Boolean(done.ok) && (done.stopReason == null || done.stopReason === 'end_turn'),
    stopReason: done?.stopReason ?? done?.error ?? done?.kind ?? null,
    firstTokenMs: sent && first ? first - sent : null,
    ms: sent && done ? done.t - sent : null,
    ...toolTime(events),
    ...interactions(events, done?.t),
  };
  if (!calls.length && prompt?.agent === 'codex') {
    /* the tools an agent other than Pi called: its ACP tool calls, each by its title (a command, a file read) */
    const tools = events.filter((e) => e.kind === 'update' && e.update?.sessionUpdate === 'tool_call')
      .map((e) => ({ name: e.update.kind ?? 'tool', title: e.update.title ?? '', input: e.update.rawInput }));
    return { ...common, ...codexFigures(prompt.session?.sessionId, sent ?? 0, done?.t ?? Date.now()), cost: null, tools, reply };
  }
  const tools = [];
  let repeatedInputs = 0, imagesToModel = 0;
  // Pi logs a shared prefix of the previous request and only the messages after it.
  // Keep cumulative image counts by message position, without reconstructing the transcript.
  const imageTotals = [0];
  for (const call of calls) {
    imageTotals.splice((call.prefix ?? 0) + 1);
    for (const m of call.messages ?? []) {
      const images = m.role === 'toolResult' && Array.isArray(m.content) ? m.content.filter(p => p.type === 'image').length : 0;
      imageTotals.push(imageTotals.at(-1) + images);
    }
    imagesToModel += imageTotals.at(-1);
    const steps = (call.answer?.content ?? []).filter(p => p?.type === 'toolCall')
      .map(p => ({ name: p.name, title: p.name, input: p.arguments }));
    // Count repeats across model requests. A recheck after an edit can be necessary.
    repeatedInputs += steps.filter(s => tools.some(t => t.name === s.name && isDeepStrictEqual(t.input, s.input))).length;
    tools.push(...steps);
  }
  const usage = calls.map((c) => c.answer?.usage ?? {});
  const sum = (key) => usage.reduce((s, u) => s + (Number(u[key]) || 0), 0);
  const firstCall = calls[0];
  const model = calls[0]?.answer?.model ?? null;
  const price = PRICES[model] ?? null;
  return {
    /* `agent`: the one the chat gave the message to, another than the one picked when that one was not ready as it
       was sent (chat local-agent-store currentAgent), which makes the task no measure of it */
    ...common,
    model, thinking: calls[0]?.answer?.thinkingLevel ?? null,
    requests: calls.length,
    lengthHits: calls.filter(c => c.answer?.stopReason === 'length').length,
    repeatedInputs, imagesToModel,
    maxContext: usage.reduce((n, u) => Math.max(n, (u.input || 0) + (u.cacheRead || 0) + (u.cacheWrite || 0)), 0),
    // A failed request can lack usage. Keep it in latency and request counts without claiming it was free.
    unmeteredRequests: usage.filter((u) => !(u.input || u.cacheRead || u.cacheWrite || u.output)).length,
    modelMs: calls.reduce((ms, c) => ms + (Number(c.ms) || 0), 0),
    input: sum('input'), cached: sum('cacheRead'), cacheWrite: sum('cacheWrite'), output: sum('output'), reasoning: sum('reasoning'),
    cost: price ? Number(((sum('input') * price.input + sum('cacheRead') * price.cacheRead + sum('output') * price.output) / 1e6).toFixed(6)) : null,
    firstRequestInput: firstCall ? (Number(firstCall.answer?.usage?.input) || 0) + (Number(firstCall.answer?.usage?.cacheRead) || 0) : 0,
    toolsSent: (firstCall?.tools ?? []).length,
    toolsBytes: JSON.stringify(firstCall?.tools ?? []).length,
    systemBytes: (firstCall?.systemPrompt ?? '').length,
    requestMs: calls.map((c) => c.ms),
    tools, reply: reply || textOf(calls.at(-1)?.answer?.content),
    errors: calls.filter((c) => c.answer?.stopReason === 'error').map((c) => c.answer?.errorMessage),
  };
}

/* ── a run ──────────────────────────────────────────────────────────────── */

/** Whether a task was done, from the project its turns left (`filmBefore`: film.html as the task began). */
function judge(task, { dir, turns, startedAt, filmBefore, agent = 'openfilm', model, effort }) {
  const last = turns.at(-1) ?? {};
  if (turns.some(t => t.stopReason === 'cancelled')) return { pass: false, notes: ['任务中途停止'] };
  if (turns.some(t => t.stopReason === 'max_tokens')) return { pass: false, notes: ['达到输出上限，任务中断'] };
  if (last.error) return { pass: false, notes: [`跑测出错：${String(last.error).split('\n')[0]}`] };
  const elsewhere = turns.find((t) => t.agent && t.agent !== agent);
  if (elsewhere) return { pass: false, invalid: true, notes: [`无效：消息给了 ${elsewhere.agent}，不是选的 ${agent}`] };
  if (last.asked && !task.mayAsk) return { pass: false, notes: [`反问了用户：${JSON.stringify(last.asked).slice(0, 200)}`] };
  let verdict;
  try {
    const film = readFilm(dir);
    const made = [...writtenSince([dir], startedAt), ...writtenSince([join(APP_DIR, 'home', 'exports'), join(homedir(), 'Desktop')], startedAt, 0)];
    const reply = `${last.reply ?? ''}${last.asked ? `\n${JSON.stringify(last.asked)}` : ''}`;
    verdict = task.check({ film, dir, made, reply, tools: turns.flatMap((t) => t.tools ?? []),
      calls: Array.from({ length: last.requests ?? 0 }), filmChanged: filmBefore != null && readFileSync(join(dir, 'film.html'), 'utf8') !== filmBefore });
  } catch (e) { verdict = { pass: false, notes: [`检查出错：${e.message}`] }; }
  const wrongModel = model && turns.find((t) => t.model && t.model !== model);
  if (wrongModel) verdict = { pass: false, notes: [`用错了模型：${wrongModel.model}`, ...verdict.notes] };
  const wrongEffort = effort && turns.find((t) => t.thinking && t.thinking !== effort);
  if (wrongEffort) verdict = { pass: false, notes: [`用错了思考档：${wrongEffort.thinking}`, ...verdict.notes] };
  return verdict;
}

/**
 * A task's `person`: the person's edit in Studio while the agent works, sent as the timeline sends it (the film's edit
 * route, which records it as the person's). `when`: `read`, once the agent has read film.html (its first tool call
 * naming the file, done), so the copy it then writes from is older than the film; `written`, a moment after the agent
 * first changed film.html, as a person sees that land and works on it. `ops`: the edit, or what it is made from the
 * film as it is then (the timeline sends a clip's fades and points as they are, the agent's among them). Said in the
 * turn: how long after the turn's start, after what, and Studio's answer. Nothing is sent once the turn is over.
 */
async function personMeanwhile(person, { api, id, dir, had, over, before }) {
  const started = Date.now();
  while (!over()) {
    await sleep(200);
    let after = null;
    if (person.when === 'written') {
      if (readFileSync(join(dir, 'film.html'), 'utf8') === before) continue;
      after = 'film.html written';
      await sleep(1500);
    } else {
      const name = turnLogs(dir).find((n) => !had.has(n));
      if (!name) continue;
      const inputs = new Map();
      for (const e of lines(join(logsOf(dir), name))) {
        const u = e.kind === 'update' ? e.update : null;
        if (!u?.toolCallId) continue;
        if (u.rawInput) inputs.set(u.toolCallId, `${u.title ?? ''} ${JSON.stringify(u.rawInput)}`);
        if (u.status === 'completed' && /film\.html/.test(inputs.get(u.toolCallId) ?? '')) { after = inputs.get(u.toolCallId); break; }
      }
      if (!after) continue;
    }
    let ops;
    try { ops = typeof person.ops === 'function' ? person.ops(readFilm(dir)) : person.ops; } catch { continue; }
    const res = await api(`/api/plugins/film/projects/${encodeURIComponent(id)}/edit`, { method: 'POST', body: { base: null, ops } });
    return { afterMs: Date.now() - started, after: after.slice(0, 160), ops, status: res.status, ...(res.status >= 300 ? { error: res.text.slice(0, 300) } : {}) };
  }
  return { afterMs: null, status: null };
}

async function runTask(task, { label, pick, out }) {
  const dir = join(APP_DIR, 'projects', `${label}-${task.id}`);
  makeTaskProject(dir, task.film);
  const startedAt = Date.now();
  const filmBefore = readFileSync(join(dir, 'film.html'), 'utf8');
  const prompts = Array.isArray(task.prompt) ? task.prompt : [task.prompt];
  const turns = [];
  let running = null;
  let page = null;
  let id = null;
  const appLog = [];
  try {
    for (const [i, text] of prompts.entries()) {
      if (i > 0 && task.restartBetween) { await running.app.close(); running = null; }
      if (!running) {
        running = await startApp({ log: (l) => appLog.push(l) });
        ({ page, id } = await openProject(running, dir, pick));
      }
      /* the person's edit while the first turn runs, for a task that has one */
      let over = false;
      const person = task.person && i === 0 ? personMeanwhile(task.person, { api: running.api, id, dir, had: new Set(turnLogs(dir)), over: () => over, before: readFileSync(join(dir, 'film.html'), 'utf8') }) : null;
      const sent = await send(page, dir, text).finally(() => { over = true; });
      const { name, asked } = sent;
      turns.push({ prompt: text, ...turnFigures(dir, name), ...(asked ? { asked } : {}), ...(person ? { person: await person } : {}) });
      if (asked) break;
    }
  } catch (e) {
    turns.push({ prompt: '', error: String(e?.stack ?? e) });
  } finally {
    await running?.app.close().catch(() => {});
  }
  const verdict = judge(task, { dir, turns, startedAt, filmBefore, ...pick });
  const result = { id: task.id, name: task.name, film: task.film, agent: pick.agent, model: pick.model, startedAt, ...verdict, turns };
  writeFileSync(join(out, `${task.id}.json`), JSON.stringify(result, null, 2));
  if (appLog.length) writeFileSync(join(out, `${task.id}.app.log`), appLog.join(''));
  return result;
}

const total = (r, key) => r.turns.reduce((s, t) => s + (Number(t[key]) || 0), 0);

function table(results) {
  const rows = results.map((r) => ({
    task: `${r.id} ${r.name}`, pass: r.invalid ? '–' : r.pass ? '✓' : '✗',
    req: total(r, 'requests'), in: total(r, 'input'), cached: total(r, 'cached'), out: total(r, 'output'),
    cost: `$${total(r, 'cost').toFixed(4)}`,
    first: r.turns.map((t) => (t.firstTokenMs == null ? '—' : `${(t.firstTokenMs / 1000).toFixed(1)}s`)).join('/'),
    time: `${(total(r, 'ms') / 1000).toFixed(1)}s`,
    toolTime: `${(total(r, 'toolMs') / 1000).toFixed(1)}s`,
    confirmations: total(r, 'confirmations'), questions: total(r, 'questions'),
    waiting: `${(total(r, 'waitingMs') / 1000).toFixed(1)}s`,
    tools: r.turns.flatMap((t) => t.tools ?? []).map((t) => t.name).join(' ') || '—',
    notes: r.notes.join('；'),
  }));
  console.table(rows);
  const all = (key) => results.reduce((s, r) => s + total(r, key), 0);
  const invalid = results.filter((r) => r.invalid).length;
  console.log(`passed ${results.filter((r) => r.pass).length}/${results.length - invalid}${invalid ? ` (${invalid} no measure: another agent)` : ''} · requests ${all('requests')} · input ${all('input')} (+${all('cached')} cached) · output ${all('output')} · $${all('cost').toFixed(4)} · ${(all('ms') / 1000).toFixed(0)} s`);
}

async function run({ label, only, agent, model, effort, fast }) {
  /* OpenFilm's own on DeepSeek unless said: another agent on its own default model unless one is named */
  const pick = { agent, model: model ?? (agent === 'openfilm' ? DEFAULT_MODEL : undefined), effort, fast };
  const out = join(BENCH, 'results', label);
  mkdirSync(out, { recursive: true });
  const { app, api } = await startApp();
  const account = await accountOf(api).finally(() => app.close());
  if (!account) throw new Error('the bench app is not signed in: run `node bench/agent-loop.mjs sign-in` first');
  const picked = only ? TASKS.filter((t) => only.split(',').includes(t.id)) : TASKS;
  const results = [];
  for (const task of picked) {
    process.stdout.write(`${task.id}… `);
    const result = await runTask(task, { label, pick, out });
    console.log(`${result.pass ? 'pass' : 'FAIL'} ${result.notes.join('；')}`);
    results.push(result);
  }
  /* a run of some tasks takes their places in the label's results, the others kept */
  const file = join(out, 'summary.json');
  const had = only && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).results : [];
  const merged = TASKS.map((t) => results.find((r) => r.id === t.id) ?? had.find((r) => r.id === t.id)).filter(Boolean);
  writeFileSync(file, JSON.stringify({ label, ...pick, at: new Date().toISOString(), results: merged }, null, 2));
  table(merged);
}

/**
 * The checks run again on a label's projects as its run left them, the model not asked again: for a check that was
 * wrong. A task's film before it began is made again as the task makes it.
 */
function recheck(label) {
  const file = join(BENCH, 'results', label, 'summary.json');
  const summary = JSON.parse(readFileSync(file, 'utf8'));
  for (const result of summary.results) {
    const task = TASKS.find((t) => t.id === result.id);
    const dir = join(APP_DIR, 'projects', `${label}-${task.id}`);
    const start = join(BENCH, 'recheck-start');
    makeTaskProject(start, task.film);
    const filmBefore = readFileSync(join(start, 'film.html'), 'utf8');
    rmSync(start, { recursive: true, force: true });
    const startedAt = result.startedAt ?? statSync(join(dir, 'assets', 'trip.mp4')).birthtimeMs;
    /* the agent each turn went to, for a result kept before it was noted: its turns' logs in their order */
    const went = turnLogs(dir).map((n) => lines(join(logsOf(dir), n))).filter((e) => e.length)
      .sort((a, b) => a[0].t - b[0].t).map((e) => e.find((x) => x.kind === 'prompt')?.agent ?? null);
    result.turns.forEach((t, i) => { if (t.agent === undefined && went[i] !== undefined) t.agent = went[i]; });
    delete result.invalid;
    const verdict = judge(task, { dir, turns: result.turns, startedAt, filmBefore, agent: summary.agent ?? 'openfilm', model: summary.model, effort: summary.effort });
    if (verdict.pass !== result.pass || verdict.notes.join() !== result.notes.join()) console.log(`${task.id}: ${result.pass ? 'pass' : 'FAIL'} → ${verdict.pass ? 'pass' : 'FAIL'} ${verdict.notes.join('；')}`);
    Object.assign(result, verdict);
  }
  writeFileSync(file, JSON.stringify(summary, null, 2));
  table(summary.results);
}

function report(labels) {
  for (const label of labels) {
    const file = join(BENCH, 'results', label, 'summary.json');
    if (!existsSync(file)) { console.log(`${label}: no results`); continue; }
    const summary = JSON.parse(readFileSync(file, 'utf8'));
    console.log(`\n${label} · ${summary.agent ?? 'openfilm'} · ${summary.model}${summary.effort ? ` ${summary.effort}` : ''}${summary.fast ? ' fast' : ''} · ${summary.at}`);
    table(summary.results);
  }
}

const median = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor((v.length - 1) / 2)] : null; };

/** Several runs of the same tasks, side by side: each task's passes out of its runs, and the medians of what it took. */
function stats(labels) {
  const runs = labels.map((label) => JSON.parse(readFileSync(join(BENCH, 'results', label, 'summary.json'), 'utf8')));
  const rows = TASKS.map((task) => {
    /* a task whose message went to another agent is no measure of OpenFilm's: left out */
    const got = runs.map((r) => r.results.find((x) => x.id === task.id)).filter((x) => x && !x.invalid);
    return {
      task: `${task.id} ${task.name}`, pass: `${got.filter((r) => r.pass).length}/${got.length}`,
      req: median(got.map((r) => total(r, 'requests'))), in: median(got.map((r) => total(r, 'input'))), cached: median(got.map((r) => total(r, 'cached'))),
      out: median(got.map((r) => total(r, 'output'))), cost: `$${(median(got.map((r) => total(r, 'cost'))) ?? 0).toFixed(4)}`,
      time: `${((median(got.map((r) => total(r, 'ms'))) ?? 0) / 1000).toFixed(1)}s`,
      fails: [...new Set(got.flatMap((r) => r.notes))].join('；').slice(0, 120),
    };
  });
  console.table(rows);
  const sum = (key) => median(runs.map((r) => r.results.reduce((s, x) => s + total(x, key), 0)));
  const passed = runs.map((r) => `${r.results.filter((x) => x.pass).length}/${r.results.filter((x) => !x.invalid).length}`);
  /* each task's median, added up: what a run of all of them takes, the tasks no measure left out of only their own */
  const medians = (key) => TASKS.reduce((s, task) => {
    const got = runs.map((r) => r.results.find((x) => x.id === task.id)).filter((x) => x && !x.invalid);
    return s + (median(got.map((r) => total(r, key))) ?? 0);
  }, 0);
  console.log(`tasks' medians added up: requests ${medians('requests')} · input ${medians('input')} (+${medians('cached')} cached) · output ${medians('output')} · $${medians('cost').toFixed(4)} · ${(medians('ms') / 1000).toFixed(0)} s`);
  console.log(`${labels.length} runs · passed ${passed.join(', ')} · per run (median): requests ${sum('requests')} · input ${sum('input')} (+${sum('cached')} cached) · output ${sum('output')} · $${(sum('cost') ?? 0).toFixed(4)} · ${((sum('ms') ?? 0) / 1000).toFixed(0)} s`);
}

/* run as a command; imported (bench/agent-together.mjs), its app, projects and figures only */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const command = process.argv[2];
  const { values, positionals } = parseArgs({ args: process.argv.slice(3), allowPositionals: true, options: {
    label: { type: 'string', default: 'baseline' }, only: { type: 'string' }, agent: { type: 'string', default: 'openfilm' },
    model: { type: 'string' }, effort: { type: 'string' }, fast: { type: 'boolean' },
  } });
  if (command === 'sign-in') await signIn();
  else if (command === 'run') await run(values);
  else if (command === 'report') report(positionals.length ? positionals : [values.label]);
  else if (command === 'recheck') recheck(positionals[0] ?? values.label);
  else if (command === 'stats') stats(positionals);
  else console.log('node bench/agent-loop.mjs sign-in | run [--label l] [--only a,b] [--agent openfilm|codex] [--model id] [--effort e] [--fast] | report <label>… | recheck <label> | stats <label>…');
}
