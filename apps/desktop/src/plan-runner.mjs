// @ts-check
/**
 * The plan's runner: the desktop's orchestrator (forms of run: one task, a few in parallel, or the whole plan, as the
 * person chose). It claims
 * ready tasks on the board, starts one background agent session per claimed task (`forget: true`, first message = the
 * task's package), refreshes the task's heartbeat while it works, takes a stalled worker's task back, verifies what
 * the session made (a command's exit code, an artifact's existence — never the agent's own say-so), and stops or pauses
 * within the limits the person set. A task a person must judge goes to `review`; under 'human' / 'parallel' that stops
 * the run and asks; under 'auto' an independent reviewer (a session that has seen nothing of the making, only the
 * acceptance lines and the output paths) judges it, and a pass marks it `autoAccepted`.
 *
 * Reads no Electron module, so `node --test src/plan-runner.test.mjs` runs it. Everything with side effects is
 * injected: the plan file's functions come from plugins/plan (`plan-core.mjs` readFile/writeFile, `apply.mjs` applyOps,
 * `ready.mjs` readyOf, `package.mjs` taskPackage, `graph.mjs` resourcesOf), sessions come from `spawn`, the person's
 * yes to what costs money from `ask`, and time from `now`. The test passes fakes for all of them.
 *
 * The board's file is the only state kept: claims, heartbeats, evidence, statuses and the finished run (`runs`) all go
 * through applyOps, so an outside agent, the command and the page see the same board while the run is on.
 */
import { spawn as spawnProcess } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { resolve } from 'node:path';

/* The task package's words in the person's language (plugins/plan/words.mjs wordsFor). There when the plugin ships
   it; without it (or for 'en', its own words) the package goes as it is. */
let planWordsFor = null;
try { ({ wordsFor: planWordsFor } = await import('../../../plugins/plan/words.mjs')); } catch { /* not shipped yet: English */ }

/* How long a worker may go without an update before its task is taken back (the stall watchdog; the session has one
   of its own too — this is the orchestrator's belt and braces). Every session event feeds the heartbeat (the spawner
   forwards all of them), but a long quiet command — a render of minutes with no word while it works — holds its
   tool_call open without an update, so the bar is generous: five minutes of true silence counts as stalled. */
const DEFAULT_STALL_MS = 300_000;
/* How often the heartbeat is written to the board and the watchdog looks (ms). */
const DEFAULT_BEAT_MS = 10_000;
/* How many events a run keeps (the oldest `log` lines go first). */
const EVENT_MAX = 200;
/* How many finished runs the file keeps. */
const RUNS_KEPT = 20;
/* How many may work at once, at most (the run bar's stepper goes further by stopping the run first). */
const PARALLEL_MAX = 8;
/* How many times one task is tried before it is stuck (the task's own `maxTries` says otherwise). */
const DEFAULT_MAX_TRIES = 3;

/**
 * The runner's dependencies. `spawn` starts one background session and resolves when its turn ends:
 *   ({ taskId, by, sessionKey, folder, text, signal, onUpdate }) => Promise<{ ok, code?, stopReason?, text?, error? }>
 * `ok` is true only when the turn ended well (`end_turn`); `text` is the agent's last words. `signal` is aborted on an
 * emergency stop or a reclaim; `onUpdate` is called on every session update (the heartbeat's source). The runner tells
 * a session that re-took a task's old one from the new one by its `sessionKey`.
 * `ask` answers a Studio spend ask for the person: (id, allow, feedback?) => Promise<void> — the runner says yes only
 * within the run's limits, and never to what publishing asks (those are not answered here at all).
 * @typedef {{ spawn?: (o: { taskId: string, by: string, sessionKey?: string, folder: string, text: string, signal?: AbortSignal, onUpdate?: () => void }) => Promise<{ ok: boolean, code?: number | null, stopReason?: string, text?: string, error?: string }>,
 *   readFile: (root: string) => Promise<any> | any,
 *   writeFile: (root: string, file: any) => Promise<void> | void,
 *   applyOps: (file: any, ops: any[], opts?: { base?: number, by?: string, now?: Date }) => { ok: boolean, rev: number, file?: any, reasons?: string[], stale?: boolean },
 *   readyOf: (plan: any, now?: Date) => { ready: string[], parallel: string[][], progress: { done: number, total: number }, warning: string | null },
 *   taskPackage: (file: any, planId: string, taskId: string) => { text: string, refs?: any[] },
 *   resourcesOf?: (task: any, plan: any) => string[],
 *   now?: () => Date,
 *   ask?: (id: string, allow: boolean, feedback?: string) => Promise<void>,
 *   runCommand?: (folder: string, command: string) => Promise<{ code: number | null }>,
 *   fileExists?: (folder: string, path: string) => Promise<boolean>,
 *   review?: (o: { task: any, folder: string, signal?: AbortSignal }) => Promise<{ pass: boolean | null, reason?: string }>,
 *   language?: () => string,
 *   agent?: string,
 *   stallMs?: number,
 *   beatMs?: number,
 *   maxTries?: number,
 *   emit?: (state: any) => void,
 *   newId?: () => string,
 * }} PlanRunnerDeps
 */

const zeroUsage = () => ({ videos: 0, dubs: 0, tasks: 0, minutes: 0, fails: 0, spent: 0 });
/** The limits a run starts with when the person named none (plugins/plan palette.ts DEFAULT_LIMITS, kept in step by hand). */
const defaultLimits = () => ({ preset: 'standard', videos: 3, dubs: 5, tasks: 12, minutes: 40, fails: 2, askBeforePublish: true });
/** A limit as a whole number, 0 or more (0 = that kind is not limited): a negative or a broken value must not read
    as "no limit" — the counting checks (`limit > 0`) would let the run spend without bounds. */
const clampLimit = (v) => Math.max(0, Math.floor(Number(v) || 0));
const cleanLimits = (limits) => {
  const out = { ...limits };
  for (const key of ['videos', 'dubs', 'tasks', 'minutes', 'fails']) {
    if (out[key] !== undefined) out[key] = clampLimit(out[key]);
  }
  return out;
};

export class PlanRunner {
  /** @param {PlanRunnerDeps} deps */
  constructor(deps) {
    this.#deps = deps;
    this.#stallMs = deps.stallMs ?? DEFAULT_STALL_MS;
    this.#beatMs = deps.beatMs ?? DEFAULT_BEAT_MS;
    this.#agent = deps.agent ?? 'openfilm';
    this.#maxTries = deps.maxTries ?? DEFAULT_MAX_TRIES;
    this.#language = deps.language?.() ?? 'en';
    /** @type {any} RunState as the page mirrors it */
    this.#state = { phase: 'idle', run: null, parallel: 2, maxTasks: 10, dryRunOnly: false };
    /** @type {Set<(state: any) => void>} */
    this.#listeners = new Set();
    /** @type {Map<string, { id: string, runner: any, startedAt: string, heartbeatAt: number, lastSeen: number, controller: AbortController, told: boolean, state: string }>} in-hand workers, by task id */
    this.#workers = new Map();
    /** @type {Map<string, string>} a task's last failure, said again in its next attempt's prompt */
    this.#lastFailure = new Map();
    /** @type {Set<string>} proposals already seen (a new one is told of) */
    this.#seenProposals = new Set();
    this.#consecutiveFails = 0;
    /* the budget the limits buy: what the run may spend. `resume` buys a fresh window (the person said so); what
       publishing or a kind of spending asks is never bought here. */
    this.#budget = { tasks: 0, minutes: 0 };
    this.#workedMs = 0;
    this.#lastBeatAt = 0;
    this.#folder = null;
    this.#project = null;
    this.#planId = null;
    /** @type {any} */
    this.#run = null;
    this.#claiming = false;
    /** @type {Promise<void>} every file mutation goes through this chain, one at a time */
    this.#tail = Promise.resolve();
    /** @type {ReturnType<typeof setInterval> | null} */
    this.#timer = null;
  }

  #deps;
  #stallMs;
  #beatMs;
  #agent;
  #maxTries;
  #language;
  #state;
  #listeners;
  #workers;
  #lastFailure;
  #seenProposals;
  #consecutiveFails;
  #budget;
  #workedMs;
  #lastBeatAt;
  #folder;
  #project;
  #planId;
  #run;
  #claiming;
  #tail;
  #timer;

  /* ── what the page and main read ────────────────────────────────────────── */

  /** The state as the page mirrors it (a fresh copy each time: what goes over IPC must not change under the reader). */
  state() {
    return JSON.parse(JSON.stringify(this.#state));
  }

  /** The folder of the run on (null when idle): main keeps it in its working-folder guards. */
  folderOf() {
    return this.#folder;
  }

  /** The project id of the run on (null when idle). */
  projectOf() {
    return this.#project;
  }

  /** Hear the state after every change. Returns how to stop listening. @param {(state: any) => void} listener */
  onState(listener) {
    this.#listeners.add(listener);
    listener(this.state());
    return () => { this.#listeners.delete(listener); };
  }

  /* ── starting, pausing, stopping ────────────────────────────────────────── */

  /**
   * Start a run of one plan. `mode` 'human' | 'parallel' | 'auto' ('step' is not a runner: handing one task over is
   * `chat.ask` from the board). `dryRun` works the order out and publishes it without starting anything.
   * `language` (the page's own beats the runner's) is what the task packages are written in.
   * @param {{ project?: string, folder: string, planId?: string | null, mode: 'human' | 'parallel' | 'auto', parallel?: number, maxTasks?: number, dryRun?: boolean, limits?: any, language?: string }} o
   */
  async start(o) {
    if (this.#state.phase === 'running' || this.#state.phase === 'paused' || this.#state.phase === 'stopping') {
      throw new Error('A run is already active. Stop it or wait for it to end.');
    }
    if (!['human', 'parallel', 'auto'].includes(o.mode)) throw new Error(`A run cannot be ${String(o.mode)}.`);
    if (!o.folder) throw new Error('The project folder is missing.');
    const mode = o.mode;
    this.#language = typeof o.language === 'string' && o.language.trim() ? o.language : (this.#deps.language?.() ?? 'en');
    const dryRun = o.dryRun === true;
    if (!dryRun && !this.#deps.spawn) throw new Error('No way to start a session (spawn missing).');
    const file = await this.#deps.readFile(o.folder);
    if (!file) throw new Error('This project has no plan file.');
    const plan = planOf(file, o.planId ?? null);
    if (!plan) throw new Error('This project has no plan to run.');
    const now = nowOf(this.#deps);
    const limits = o.limits && typeof o.limits === 'object' ? cleanLimits({ ...defaultLimits(), ...o.limits }) : defaultLimits();
    const ready = this.#deps.readyOf(plan, now);
    /* the order: readyOf's parallel groups (tasks with no shared resource run together); under 'human' and
       'parallel' the order stops at the first task a person must judge (the run stops there to ask) */
    let order = (ready.parallel ?? []).map((group) => [...group]);
    if (mode !== 'auto') {
      const cut = [];
      for (const group of order) {
        cut.push(group);
        if (group.some((id) => plan.tasks.find((t) => t.id === id)?.review === true)) break;
      }
      order = cut;
    }
    this.#project = o.project ?? null;
    this.#folder = o.folder;
    this.#planId = plan.id;
    this.#run = {
      id: `r-${idOf(this.#deps)}`,
      plan: plan.id,
      mode,
      startedAt: now.toISOString(),
      limits,
      usage: zeroUsage(),
      workers: [],
      queue: order.flat(),
      done: [],
      pendingReview: [],
      asks: [],
      events: [],
      ...(dryRun ? { dryRun: order } : {}),
    };
    this.#state = {
      phase: dryRun ? 'done' : 'running',
      run: JSON.parse(JSON.stringify(this.#run)),
      parallel: clampParallel(o.parallel),
      maxTasks: Number.isFinite(Number(o.maxTasks)) ? Math.max(1, Math.floor(Number(o.maxTasks))) : 10,
      dryRunOnly: dryRun,
    };
    this.#seenProposals = new Set((plan.proposals ?? []).map((p) => p.id));
    this.#consecutiveFails = 0;
    this.#workers.clear();
    this.#lastFailure.clear();
    this.#budget = { tasks: limits.tasks, minutes: limits.minutes };
    this.#workedMs = 0;
    this.#lastBeatAt = now.getTime();
    if (dryRun) {
      this.#event('log', { text: `dry run: ${order.reduce((n, g) => n + g.length, 0)} task(s) would run` });
      await this.#recordRun();
      this.#state.run = JSON.parse(JSON.stringify(this.#run));
      this.#emit();
      return;
    }
    /* a claim a previous app run left behind (it was closed mid-task) would hold the plan forever (`ready` only
       lets a todo task start): taken back here, so this run can pick the work up where it was left */
    await this.#sweepLeftoverClaims();
    this.#event('log', { text: `run started: ${ready.ready.length} ready of ${ready.progress.total}` });
    this.#emit();
    this.#startTimer();
    await this.#claim();
  }

  /** Pause: no more claims; the sessions already working go on and are judged as they end. */
  async pause() {
    if (this.#state.phase !== 'running') return;
    this.#setPhase('paused', 'paused');
    this.#stopTimer();
    this.#event('stop', { text: 'paused' });
    this.#emit();
  }

  /** Go on after a pause. The limits buy a fresh window: the person said so. */
  async resume() {
    if (this.#state.phase !== 'paused' || !this.#run) return;
    this.#run.stopReason = undefined;
    this.#budget = {
      tasks: this.#budget.tasks + Math.max(this.#run.limits.tasks, 1),
      minutes: this.#budget.minutes + Math.max(this.#run.limits.minutes, 1),
    };
    this.#state.phase = 'running';
    this.#run.workers = this.#workersSnapshot();
    this.#event('log', { text: 'resumed' });
    this.#emit();
    this.#startTimer();
    await this.#claim();
  }

  /**
   * Emergency stop: every session is cancelled, every claim released, the tasks in hand go back to todo.
   */
  async stop() {
    if (this.#state.phase === 'idle' || this.#state.phase === 'stopped' || this.#state.phase === 'done') return;
    this.#setPhase('stopping', 'emergency');
    this.#stopTimer();
    this.#event('stop', { text: 'emergency stop' });
    this.#emit();
    const inHand = [...this.#workers.keys()];
    for (const worker of this.#workers.values()) {
      try { worker.controller.abort(); } catch { /* gone already */ }
    }
    for (const id of inHand) this.#lastFailure.delete(id);
    await this.#chain(async () => {
      for (const id of inHand) await this.#releaseTask(id, 'emergency stop');
      this.#workers.clear();
    });
    if (this.#run) {
      this.#run.workers = [];
      await this.#recordRun();
    }
    this.#state.phase = 'stopped';
    this.#state.run = this.#run ? JSON.parse(JSON.stringify(this.#run)) : null;
    this.#emit();
  }

  /** How many may work at once, while the run is on. @param {number} n */
  async setParallel(n) {
    this.#state.parallel = clampParallel(n);
    this.#emit();
    if (this.#state.phase === 'running') await this.#claim();
  }

  /** A limit the person changed while running (or before a run: kept for the next start). @param {any} limits */
  async setLimits(limits) {
    if (!limits || typeof limits !== 'object') return;
    const clean = cleanLimits(limits);
    if (this.#run) {
      this.#run.limits = { ...this.#run.limits, ...clean };
      /* a fresh window from what is spent now, so raising a number lets the run go on */
      this.#budget = {
        tasks: this.#run.usage.tasks + Math.max(Number(this.#run.limits.tasks) || 0, 0),
        minutes: this.#run.usage.minutes + Math.max(Number(this.#run.limits.minutes) || 0, 0),
      };
      this.#event('log', { text: 'the limits changed' });
    }
    this.#emit();
  }

  /**
   * The person's answer to a task the run asked about (a review under 'human' / 'parallel'). `ok`: it passed and is
   * done; otherwise it goes back to todo with the reason, and the run goes on.
   * @param {string} task @param {boolean} ok @param {string} [reason]
   */
  async answer(task, ok, reason) {
    if (!this.#run || !this.#run.asks?.includes(task)) return;
    this.#run.asks = this.#run.asks.filter((id) => id !== task);
    this.#run.pendingReview = (this.#run.pendingReview ?? []).filter((id) => id !== task);
    this.#event('answer', { task, by: 'person', text: ok ? 'passed' : (reason ?? 'sent back') });
    if (ok) {
      const written = await this.#chain(() => this.#mutate((file, plan) => {
        const found = plan.tasks.find((t) => t.id === task);
        if (!found || found.status !== 'review') return null;
        return [
          { op: 'evidence', id: task, evidence: { at: this.#iso(), what: reason ?? 'the person passed it', state: 'passed', by: 'person' } },
          { op: 'set', id: task, field: 'status', from: 'review', to: 'done' },
        ];
      }));
      /* the board took it only if `written`: elsewhere it changed under us (no longer review) and it is not done */
      if (written) {
        this.#run.done.push({ task, at: this.#iso(), auto: false, reviewed: true });
        this.#consecutiveFails = 0;
      }
    } else {
      const said = reason ?? 'sent back by the person';
      this.#lastFailure.set(task, said);
      this.#consecutiveFails += 1;
      this.#run.usage.fails += 1;
      await this.#chain(() => this.#mutate((file, plan) => {
        const found = plan.tasks.find((t) => t.id === task);
        if (!found || found.status !== 'review') return null;
        return [
          { op: 'set', id: task, field: 'status', from: 'review', to: 'todo' },
          { op: 'set', id: task, field: 'tries', to: (found.tries ?? 0) + 1 },
          { op: 'set', id: task, field: 'why', to: said },
        ];
      }));
      this.#event('retry', { task, text: said });
    }
    /* answered: the run goes on (it had paused at the person's node) */
    if (this.#state.phase === 'paused' && this.#run.stopReason === 'human') {
      this.#run.stopReason = undefined;
      this.#state.phase = 'running';
      this.#startTimer();
    }
    this.#state.run = JSON.parse(JSON.stringify(this.#run));
    this.#emit();
    if (this.#state.phase === 'running') await this.#claim();
  }

  /** Take a stalled worker's task back by hand. @param {string} task */
  async reclaim(task) {
    const worker = this.#workers.get(task);
    if (!worker || !this.#run) return;
    try { worker.controller.abort(); } catch { /* gone already */ }
    this.#workers.delete(task);
    this.#event('reclaim', { task, by: 'person' });
    await this.#chain(async () => {
      await this.#releaseTask(task, 'taken back by the person');
      await this.#bumpTries(task);
      this.#noteFailure(task, 'taken back by the person');
      this.#run.workers = this.#workersSnapshot();
    });
    this.#state.run = JSON.parse(JSON.stringify(this.#run));
    this.#emit();
    if (this.#state.phase === 'running') await this.#claim();
  }

  /* ── the person's money, asked by Studio while the run is on ────────────── */

  /**
   * A spend ask of Studio (`{ type: 'ask', ask }` on the page's stream, forwarded by the shell): answered yes while
   * the counter for its kind is under its limit, no past it (then the run pauses with `limit`). A kind the limits do
   * not name (publishing, anything new) is left for the person: false is returned and the page shows it as always.
   * @param {{ projectId?: string, id: string, kind?: string }} ask
   * @returns {Promise<boolean>} whether this run answered it
   */
  async onSpendAsk(ask) {
    if (!ask || typeof ask.id !== 'string') return false;
    if (this.#state.phase !== 'running' || !this.#run) return false;
    if (ask.projectId && this.#project && ask.projectId !== this.#project) return false;
    const kind = ask.kind === 'video' ? 'videos' : ask.kind === 'dub' ? 'dubs' : null;
    if (!kind) {
      /* a kind the limits do not name (a notice, publishing): the person answers, in the page, as always */
      this.#event('ask', { text: 'an ask that is not a counted spend: left for the person' });
      this.#emit();
      return false;
    }
    const limit = Number(this.#run.limits[kind] ?? 0);
    if (limit > 0 && this.#run.usage[kind] >= limit) {
      this.#event('limit', { text: `${kind}: the limit is reached; said no` });
      if (this.#deps.ask) await this.#deps.ask(ask.id, false).catch(() => {});
      await this.#pauseWith('limit', `the ${kind} limit is reached`);
      return true;
    }
    this.#run.usage[kind] += 1;
    this.#event('ask', { text: `${kind} ${this.#run.usage[kind]}${limit > 0 ? ` of ${limit}` : ''}: allowed` });
    if (this.#deps.ask) await this.#deps.ask(ask.id, true).catch(() => {});
    this.#state.run = JSON.parse(JSON.stringify(this.#run));
    this.#emit();
    return true;
  }

  /* ── the beat: heartbeats, the watchdog, the minutes ────────────────────── */

  /** Called every `beatMs` while running (and by tests by hand): write the heartbeat, watch for stalls, count minutes. */
  beat() {
    if (this.#state.phase !== 'running' || !this.#run) return;
    const now = nowOf(this.#deps);
    const t = now.getTime();
    if (this.#lastBeatAt > 0) this.#workedMs += Math.max(0, t - this.#lastBeatAt);
    this.#lastBeatAt = t;
    this.#run.usage.minutes = Math.floor(this.#workedMs / 60_000);
    if (this.#run.limits.minutes > 0 && this.#run.usage.minutes >= this.#budget.minutes) {
      void this.#pauseWith('limit', 'the minutes limit is reached');
      this.#emit();
      return;
    }
    /* the watchdog: a worker whose updates stopped is stalled — its task is taken back */
    for (const [id, worker] of [...this.#workers]) {
      if (t - worker.lastSeen < this.#stallMs) continue;
      worker.state = 'stalled';
      try { worker.controller.abort(); } catch { /* gone already */ }
      this.#workers.delete(id);
      this.#event('reclaim', { task: id, text: 'the worker stalled' });
      void this.#chain(async () => {
        await this.#releaseTask(id, 'the worker stalled');
        await this.#bumpTries(id);
        this.#noteFailure(id, 'the worker stalled');
        this.#run.workers = this.#workersSnapshot();
        this.#emit();
        if (this.#state.phase === 'running') await this.#claim();
      });
    }
    /* the heartbeat: the runner's own hand, every worker's last update, on the board */
    const telling = [...this.#workers.values()].filter((worker) => worker.told);
    if (telling.length) {
      for (const worker of telling) worker.told = false;
      void this.#chain(async () => {
        await this.#mutate(() => telling.map((worker) => ({ op: 'heartbeat', id: worker.id })));
      });
    }
    this.#run.workers = this.#workersSnapshot();
    this.#state.run = JSON.parse(JSON.stringify(this.#run));
    this.#emit();
    if (this.#workers.size < this.#state.parallel) void this.#claim();
  }

  /* ── claiming ───────────────────────────────────────────────────────────── */

  /**
   * A claim this app left on the board and no session of ours is working (`by` names this app's runner, older than a
   * stall's worth of time — a crash or a quit mid-task): released to todo, with a word of why beside it. An outside
   * agent's claim, or one fresh enough to be ours still ending, is not ours to drop.
   */
  async #sweepLeftoverClaims() {
    if (!this.#run || !this.#folder) return;
    const file = await this.#deps.readFile(this.#folder);
    const plan = planOf(file, this.#planId);
    if (!plan) return;
    const now = nowOf(this.#deps);
    const ours = `openfilm:${this.#agent}:`;
    const stale = plan.tasks.filter((t) => t.status === 'doing'
      && String(t.by ?? '').startsWith(ours)
      && typeof t.claimAt === 'string'
      && now.getTime() - new Date(t.claimAt).getTime() > this.#stallMs);
    for (const task of stale) {
      const why = 'the app was closed while it worked on this; taken back';
      await this.#chain(() => this.#mutate((f, p) => {
        const found = p.tasks.find((t) => t.id === task.id);
        if (!found || found.status !== 'doing' || !String(found.by ?? '').startsWith(ours)) return null;
        return [{ op: 'release', id: task.id }, { op: 'set', id: task.id, field: 'why', to: why }];
      }));
      this.#lastFailure.set(task.id, why);
      this.#event('reclaim', { task: task.id, text: 'a claim the last app run left behind was taken back' });
    }
  }

  /**
   * Claim ready tasks up to `parallel`, none sharing a resource with one in hand or with each other, and start a
   * session per claim. One at a time (`#claiming`), and every file change through `#chain`.
   */
  async #claim() {
    if (this.#claiming || this.#state.phase !== 'running') return;
    this.#claiming = true;
    try {
      for (;;) {
        if (this.#state.phase !== 'running' || !this.#run) break;
        if (this.#run.limits.tasks > 0 && this.#run.usage.tasks >= this.#budget.tasks) {
          await this.#pauseWith('limit', `the task limit is reached (${this.#run.limits.tasks})`);
          break;
        }
        if (this.#state.parallel - this.#workers.size <= 0) break;
        const taken = await this.#chain(() => this.#claimOne());
        if (!taken) break;
      }
    } finally {
      this.#claiming = false;
    }
    await this.#maybeDone();
  }

  /** One claim: read the board, take the best ready task whose resources are free. False: nothing taken now. */
  async #claimOne() {
    if (!this.#run) return false;
    const file = await this.#deps.readFile(this.#folder);
    if (!file) {
      await this.#pauseWith('failed', 'the plan file is gone');
      return false;
    }
    const plan = planOf(file, this.#planId);
    if (!plan) return false;
    /* a proposal an agent made while the run is on is told of */
    for (const proposal of plan.proposals ?? []) {
      if (this.#seenProposals.has(proposal.id)) continue;
      this.#seenProposals.add(proposal.id);
      this.#event('log', { ...(proposal.taskId ? { task: proposal.taskId } : {}), text: `a proposal arrived: ${proposal.reason ?? proposal.kind}` });
    }
    const now = nowOf(this.#deps);
    const ready = this.#deps.readyOf(plan, now);
    this.#run.queue = ready.ready.filter((id) => !this.#workers.has(id));
    const busy = new Set();
    for (const id of this.#workers.keys()) {
      for (const r of this.#resourcesOf(plan.tasks.find((t) => t.id === id), plan)) busy.add(r);
    }
    for (const id of ready.ready) {
      if (this.#state.parallel - this.#workers.size <= 0) break;
      if (this.#workers.has(id)) continue;
      const task = plan.tasks.find((t) => t.id === id);
      if (!task) continue;
      const res = this.#resourcesOf(task, plan);
      if (res.some((r) => busy.has(r))) continue;
      const sessionKey = `plan-${id}-${idOf(this.#deps).slice(0, 8)}`;
      const by = `openfilm:${this.#agent}:${sessionKey}`;
      /* `base` says what we read: without it the claim lands even if the board moved under us, and the whole-file
         write back would lose what another agent wrote in between (the board is shared) */
      const result = this.#deps.applyOps(file, [{ op: 'claim', id, by }], { base: file.rev, by, now });
      if (result.stale) return false; /* the board moved: this pass gives up, the loop reads fresh and tries again */
      if (!result.ok || !result.file) {
        this.#event('log', { task: id, text: `not claimed: ${(result.reasons ?? ['?'])[0]}` });
        continue;
      }
      try {
        await this.#deps.writeFile(this.#folder, result.file);
      } catch (e) {
        /* the claim holds in memory only; the board does not have it: no session is started, the task is given back
           (best effort — a write that failed once may fail again), and the failure is said, not swallowed */
        this.#event('log', { task: id, text: `the claim could not be written: ${String(e?.message ?? e)}` });
        void this.#chain(() => this.#releaseTask(id, 'the claim could not be written'));
        this.#emit();
        return false;
      }
      this.#run.usage.tasks += 1;
      this.#run.queue = this.#run.queue.filter((q) => q !== id);
      const controller = new AbortController();
      this.#workers.set(id, {
        id,
        runner: { kind: 'internal', agent: this.#agent, sessionKey },
        startedAt: now.toISOString(),
        heartbeatAt: now.getTime(),
        lastSeen: now.getTime(),
        controller,
        told: false,
        state: 'working',
      });
      this.#event('claim', { task: id, by, text: `${this.#run.usage.tasks}${this.#run.limits.tasks > 0 ? ` of ${this.#run.limits.tasks}` : ''} taken` });
      /* the task's package in the person's language ('en' is the package's own words: nothing handed over) */
      const lang = this.#language ?? this.#deps.language?.() ?? 'en';
      const words = lang !== 'en' && planWordsFor ? planWordsFor(lang) : undefined;
      const pack = this.#deps.taskPackage(result.file, plan.id, id, words);
      const lastSaid = this.#lastFailure.get(id);
      this.#lastFailure.delete(id);
      const text = lastSaid
        ? `${pack.text}\n\nThe last attempt at this task did not pass: ${lastSaid}. Fix that before you finish.`
        : pack.text;
      const worker = this.#workers.get(id);
      const onUpdate = () => {
        if (!worker) return;
        const at = nowOf(this.#deps);
        worker.lastSeen = at.getTime();
        worker.heartbeatAt = at.getTime();
        worker.told = true;
      };
      void this.#deps.spawn({ taskId: id, by, sessionKey, folder: this.#folder, text, signal: controller.signal, onUpdate })
        .then((r) => this.#workerEnded(id, sessionKey, r ?? { ok: false, error: 'the session said nothing' }))
        .catch((e) => this.#workerEnded(id, sessionKey, { ok: false, error: String(e?.message ?? e) }));
      for (const r of res) busy.add(r);
      this.#run.workers = this.#workersSnapshot();
      this.#state.run = JSON.parse(JSON.stringify(this.#run));
      this.#emit();
      return true;
    }
    return false;
  }

  /* ── a session ended ────────────────────────────────────────────────────── */

  async #workerEnded(taskId, sessionKey, result) {
    const worker = this.#workers.get(taskId);
    /* not in hand any more (a stall, a reclaim, the run stopped), or it is another session's turn for the same task
       (the task was taken back and started again): nothing to judge */
    if (!worker || worker.runner.sessionKey !== sessionKey) return;
    this.#workers.delete(taskId);
    if (this.#run) this.#run.workers = this.#workersSnapshot();
    if (this.#state.phase === 'stopping' || this.#state.phase === 'stopped') {
      this.#emit();
      return;
    }
    if (!result.ok) {
      /* we cancelled it ourselves (a stall, a reclaim): already judged there */
      if (worker.state === 'stalled') return;
      await this.#failed(taskId, result.error ?? 'the session ended badly');
      return;
    }
    await this.#judge(taskId);
    if (this.#state.phase === 'running') await this.#claim();
  }

  /** Verify what the session made and record it: done, review, retry or stuck. */
  async #judge(taskId) {
    const verdict = await this.#verifyTask(taskId);
    if (verdict.ok && verdict.person) await this.#toReview(taskId, verdict.what);
    else if (verdict.ok) await this.#succeeded(taskId, verdict.what);
    else await this.#failed(taskId, verdict.what);
  }

  /** The machine's verdict: every `command` exits 0, every `artifact` exists. `person` or `review` on the task: a person judges. */
  async #verifyTask(taskId) {
    const file = await this.#deps.readFile(this.#folder);
    const plan = planOf(file, this.#planId);
    const task = plan?.tasks.find((t) => t.id === taskId);
    if (!task) return { ok: false, what: 'the task is gone from the board' };
    const items = Array.isArray(task.verify) ? task.verify : [];
    for (const item of items) {
      if (item.kind === 'command' && item.command) {
        const run = this.#deps.runCommand
          ? await this.#deps.runCommand(this.#folder, item.command)
          : await runCommandDefault(this.#folder, item.command);
        if (run.code !== 0) return { ok: false, what: `the command did not pass (${item.command})` };
      } else if (item.kind === 'artifact' && item.artifact) {
        const there = this.#deps.fileExists
          ? await this.#deps.fileExists(this.#folder, item.artifact)
          : await fileExistsDefault(this.#folder, item.artifact);
        if (!there) return { ok: false, what: `what it should have made is not there (${item.artifact})` };
      }
    }
    const person = task.review === true || items.some((item) => item.kind === 'person');
    /* nothing verifies it and nobody is named to judge: a self-reported done never counts by itself */
    const what = person
      ? 'a person must judge it'
      : items.length
        ? `${items.filter((i) => i.kind !== 'person').length} check(s) passed`
        : 'nothing verifies it: a person must judge';
    return { ok: true, person: person || items.length === 0, what };
  }

  /** Machine-verified done: the evidence on the board, the status done. */
  async #succeeded(taskId, what) {
    await this.#chain(() => this.#mutate((file, plan) => {
      const task = plan.tasks.find((t) => t.id === taskId);
      if (!task || task.status !== 'doing') return null;
      return [
        { op: 'evidence', id: taskId, evidence: { at: this.#iso(), what, state: 'passed', by: `openfilm:${this.#agent}` } },
        { op: 'set', id: taskId, field: 'status', from: 'doing', to: 'done' },
      ];
    }));
    if (!this.#run) return;
    this.#run.done.push({ task: taskId, at: this.#iso(), auto: false, reviewed: false });
    this.#consecutiveFails = 0;
    this.#event('done', { task: taskId, text: what });
    this.#state.run = JSON.parse(JSON.stringify(this.#run));
    this.#emit();
  }

  /** A person must judge it: to review; under 'human' / 'parallel' the run stops here and asks. */
  async #toReview(taskId, what) {
    await this.#chain(() => this.#mutate((file, plan) => {
      const task = plan.tasks.find((t) => t.id === taskId);
      if (!task || task.status !== 'doing') return null;
      return [
        { op: 'evidence', id: taskId, evidence: { at: this.#iso(), what, state: 'review', by: `openfilm:${this.#agent}` } },
        { op: 'set', id: taskId, field: 'status', from: 'doing', to: 'review' },
      ];
    }));
    if (!this.#run) return;
    this.#run.pendingReview = [...new Set([...(this.#run.pendingReview ?? []), taskId])];
    this.#event('review', { task: taskId, text: what });
    this.#state.run = JSON.parse(JSON.stringify(this.#run));
    this.#emit();
    if (this.#run.mode === 'auto' && (this.#deps.review || this.#deps.spawn)) {
      await this.#independentReview(taskId);
      return;
    }
    this.#run.asks = [...new Set([...(this.#run.asks ?? []), taskId])];
    await this.#pauseWith('human', `a task waits for you: ${taskId}`);
  }

  /**
   * Full auto: a fresh session that has seen nothing of the making judges it by the acceptance lines and the output
   * paths only. A pass marks it done with `autoAccepted`; a no sends it back with the reason (the tries' limit
   * holds); when there is no reviewer, it stays in review for the person.
   */
  async #independentReview(taskId) {
    const file = await this.#deps.readFile(this.#folder);
    const plan = planOf(file, this.#planId);
    const task = plan?.tasks.find((t) => t.id === taskId);
    if (!task || !this.#run) return;
    const said = this.#deps.review
      ? await this.#deps.review({ task, folder: this.#folder }).catch((e) => ({ pass: null, reason: String(e?.message ?? e) }))
      : await reviewBySpawn(this.#deps, task, this.#folder).catch((e) => ({ pass: null, reason: String(e?.message ?? e) }));
    if (said.pass === true) {
      await this.#chain(() => this.#mutate((file2, plan2) => {
        const found = plan2.tasks.find((t) => t.id === taskId);
        if (!found || found.status !== 'review') return null;
        return [
          { op: 'evidence', id: taskId, evidence: { at: this.#iso(), what: said.reason ?? 'an independent reviewer passed it', state: 'passed', by: 'openfilm:review' } },
          { op: 'set', id: taskId, field: 'status', from: 'review', to: 'done' },
          { op: 'set', id: taskId, field: 'autoAccepted', to: true },
        ];
      }));
      this.#run.pendingReview = (this.#run.pendingReview ?? []).filter((id) => id !== taskId);
      this.#run.done.push({ task: taskId, at: this.#iso(), auto: true, reviewed: true });
      this.#consecutiveFails = 0;
      this.#event('done', { task: taskId, by: 'openfilm:review', text: 'an independent reviewer passed it' });
      this.#state.run = JSON.parse(JSON.stringify(this.#run));
      this.#emit();
      return;
    }
    if (said.pass === false) {
      this.#run.pendingReview = (this.#run.pendingReview ?? []).filter((id) => id !== taskId);
      this.#event('fail', { task: taskId, by: 'openfilm:review', text: said.reason ?? 'the reviewer said no' });
      await this.#failed(taskId, `the independent reviewer said no: ${said.reason ?? 'it does not hold'}`);
      return;
    }
    /* no reviewer to be had: the person judges, as outside full auto */
    this.#run.asks = [...new Set([...(this.#run.asks ?? []), taskId])];
    await this.#pauseWith('human', 'no reviewer was to be had: a task waits for you');
  }

  /** Not done: retry with the reason in the prompt (up to the tries' limit), then stuck. */
  async #failed(taskId, why) {
    if (!this.#run) return;
    this.#consecutiveFails += 1;
    this.#run.usage.fails += 1;
    const file = await this.#deps.readFile(this.#folder);
    const plan = planOf(file, this.#planId);
    const task = plan?.tasks.find((t) => t.id === taskId);
    const tries = (task?.tries ?? 0) + 1;
    const maxTries = task?.maxTries ?? this.#maxTries;
    if (tries >= maxTries) {
      await this.#chain(() => this.#mutate((file2, plan2) => {
        const found = plan2.tasks.find((t) => t.id === taskId);
        if (!found || found.status !== 'doing') return null;
        return [
          { op: 'set', id: taskId, field: 'status', from: 'doing', to: 'stuck' },
          { op: 'set', id: taskId, field: 'why', to: why },
        ];
      }));
      this.#event('fail', { task: taskId, text: `stuck: ${why}` });
      this.#state.run = JSON.parse(JSON.stringify(this.#run));
      this.#emit();
    } else {
      this.#lastFailure.set(taskId, why);
      await this.#chain(async () => {
        await this.#releaseTask(taskId, why);
        await this.#mutate((file2, plan2) => {
          const found = plan2.tasks.find((t) => t.id === taskId);
          if (!found) return null;
          return [{ op: 'set', id: taskId, field: 'tries', to: tries }, { op: 'set', id: taskId, field: 'why', to: why }];
        });
      });
      this.#event('retry', { task: taskId, text: `${tries} of ${maxTries}: ${why}` });
      this.#state.run = JSON.parse(JSON.stringify(this.#run));
      this.#emit();
    }
    const fails = Number(this.#run.limits.fails ?? 0);
    if (fails > 0 && this.#consecutiveFails >= fails) {
      await this.#pauseWith('limit', `${this.#consecutiveFails} failures in a row`);
    }
  }

  /* ── the file, one change at a time ─────────────────────────────────────── */

  /** Every file mutation goes through here, one at a time, so two ends racing cannot lose a claim. A step that
      throws (the disk, the file) is said in the run's events, never swallowed: a lost write must be findable. */
  #chain(fn) {
    const next = this.#tail.then(fn).catch((e) => {
      try { this.#event('log', { text: `a change to the board failed: ${String(e?.message ?? e)}` }); } catch { /* nothing left to say it with */ }
    });
    this.#tail = next;
    return next;
  }

  /**
   * Read the board fresh, have `makeOps` name the steps (null: nothing to do), apply them on what was read (`base`),
   * and write. When the board moved and the steps were only fitted onto the old read (`rebased`), nothing is written:
   * the board is read again and the steps named again on it, so nothing of another agent's is written over (a few
   * rounds at most). Returns whether it was written.
   * @param {(file: any, plan: any) => any[] | null} makeOps
   */
  async #mutate(makeOps) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const file = await this.#deps.readFile(this.#folder);
      if (!file) return false;
      const plan = planOf(file, this.#planId);
      if (!plan) return false;
      const ops = makeOps(file, plan);
      if (!ops || !ops.length) return false;
      const result = this.#deps.applyOps(file, ops, { base: file.rev, by: `openfilm:${this.#agent}`, now: nowOf(this.#deps) });
      if (result.ok && result.file) {
        if (result.rebased === true) continue; /* fitted on a stale read: say the steps again on the fresh one */
        try {
          await this.#deps.writeFile(this.#folder, result.file);
        } catch (e) {
          this.#event('log', { text: `the board could not be written: ${String(e?.message ?? e)}` });
          return false;
        }
        return true;
      }
      if (!result.stale) {
        this.#event('log', { text: `the board said no: ${(result.reasons ?? ['?']).join('; ')}` });
        return false;
      }
      /* the board moved under us: read again and redo */
    }
    return false;
  }

  /** A claim given back: doing → todo (or review → todo, a reviewer's no), with the reason beside it. */
  async #releaseTask(taskId, why) {
    await this.#mutate((file, plan) => {
      const task = plan.tasks.find((t) => t.id === taskId);
      if (!task) return null;
      if (task.status === 'doing') return [{ op: 'release', id: taskId }];
      if (task.status === 'review') return [{ op: 'set', id: taskId, field: 'status', from: 'review', to: 'todo' }];
      return null;
    });
    if (why) {
      await this.#mutate((file, plan) => {
        const task = plan.tasks.find((t) => t.id === taskId);
        if (!task) return null;
        return [{ op: 'set', id: taskId, field: 'why', to: why }];
      });
    }
  }

  /** One more try gone: the task's `tries` up by one. */
  async #bumpTries(taskId) {
    await this.#mutate((file, plan) => {
      const task = plan.tasks.find((t) => t.id === taskId);
      if (!task) return null;
      return [{ op: 'set', id: taskId, field: 'tries', to: (task.tries ?? 0) + 1 }];
    });
  }

  #noteFailure(taskId, why) {
    if (!this.#run) return;
    this.#consecutiveFails += 1;
    this.#run.usage.fails += 1;
    this.#lastFailure.set(taskId, why);
    const fails = Number(this.#run.limits.fails ?? 0);
    if (fails > 0 && this.#consecutiveFails >= fails) void this.#pauseWith('limit', `${this.#consecutiveFails} failures in a row`);
  }

  /** Nothing left to start and nobody working: the run is done and put in the file's `runs`. */
  async #maybeDone() {
    if (this.#state.phase !== 'running' || !this.#run || this.#workers.size > 0) return;
    const file = await this.#deps.readFile(this.#folder);
    const plan = planOf(file, this.#planId);
    if (!plan) return;
    const ready = this.#deps.readyOf(plan, nowOf(this.#deps));
    if (ready.ready.length > 0) return; /* something can still start: the beat claims it */
    this.#run.endedAt = this.#iso();
    if (ready.warning) this.#event('log', { text: ready.warning });
    if (ready.progress.total > 0 && ready.progress.done >= ready.progress.total) this.#event('log', { text: 'all tasks are done' });
    this.#event('log', { text: `run done: ${this.#run.done.length} task(s) done` });
    await this.#recordRun();
    this.#setPhase('done', undefined);
    this.#stopTimer();
    this.#emit();
  }

  /* ── the small pieces ───────────────────────────────────────────────────── */

  #resourcesOf(task, plan) {
    if (!task) return [];
    if (this.#deps.resourcesOf) return this.#deps.resourcesOf(task, plan);
    return Array.isArray(task.resources) ? task.resources.map(String) : [];
  }

  async #pauseWith(stopReason, text) {
    if (this.#state.phase !== 'running') return;
    this.#setPhase('paused', stopReason);
    this.#stopTimer();
    this.#event(stopReason === 'limit' ? 'limit' : 'stop', { text });
    this.#state.run = JSON.parse(JSON.stringify(this.#run));
    this.#emit();
  }

  #setPhase(phase, stopReason) {
    this.#state.phase = phase;
    if (this.#run) this.#run.stopReason = stopReason;
  }

  #workersSnapshot() {
    return [...this.#workers.values()].map((worker) => ({
      task: worker.id,
      runner: { ...worker.runner },
      startedAt: worker.startedAt,
      heartbeatAt: new Date(worker.heartbeatAt).toISOString(),
      state: worker.state ?? 'working',
    }));
  }

  #event(kind, { task, by, text } = {}) {
    if (!this.#run) return;
    const line = { at: this.#iso(), kind, ...(task ? { task } : {}), ...(by ? { by } : {}), ...(text ? { text } : {}) };
    this.#run.events.push(line);
    if (this.#run.events.length > EVENT_MAX) {
      const firstLog = this.#run.events.findIndex((e) => e.kind === 'log');
      if (firstLog >= 0) this.#run.events.splice(firstLog, 1);
      else this.#run.events.shift();
    }
  }

  #iso() {
    return nowOf(this.#deps).toISOString();
  }

  #emit() {
    if (this.#run) this.#state.run = JSON.parse(JSON.stringify(this.#run));
    const snapshot = this.state();
    if (this.#deps.emit) {
      try { this.#deps.emit(snapshot); } catch { /* a listener said no */ }
    }
    for (const listener of [...this.#listeners]) {
      try { listener(snapshot); } catch { /* a listener said no */ }
    }
  }

  #startTimer() {
    if (this.#timer) return;
    this.#lastBeatAt = nowOf(this.#deps).getTime();
    const timer = setInterval(() => this.beat(), this.#beatMs);
    timer.unref?.();
    this.#timer = timer;
  }

  #stopTimer() {
    if (!this.#timer) return;
    clearInterval(this.#timer);
    this.#timer = null;
  }

  /** The run's record onto the board (`runs`): applyOps has no op for it, so the file is written with rev+1 by hand. */
  async #recordRun() {
    await this.#chain(async () => {
      const file = await this.#deps.readFile(this.#folder);
      if (!file) return;
      file.rev = (file.rev ?? 0) + 1;
      file.runs = [...(file.runs ?? []), JSON.parse(JSON.stringify(this.#run))].slice(-RUNS_KEPT);
      await this.#deps.writeFile(this.#folder, file);
    });
  }
}

/* ── helpers that need no state ─────────────────────────────────────────── */

const nowOf = (deps) => (deps.now ? deps.now() : new Date());
const idOf = (deps) => (deps.newId ? deps.newId() : Math.random().toString(36).slice(2, 12));
const clampParallel = (n) => Math.max(1, Math.min(PARALLEL_MAX, Number.isFinite(Number(n)) ? Math.floor(Number(n)) : 2));
const planOf = (file, planId) => {
  if (!file || !Array.isArray(file.plans) || !file.plans.length) return null;
  return file.plans.find((p) => p.id === planId)
    ?? file.plans.find((p) => p.id === file.current)
    ?? file.plans[0];
};

/** A verify command run where the project is; its exit code is the whole verdict. */
const runCommandDefault = (folder, command) => new Promise((done) => {
  let child;
  try {
    child = spawnProcess(command, { shell: true, cwd: folder, stdio: 'ignore', windowsHide: true });
  } catch {
    done({ code: -1 });
    return;
  }
  child.once('error', () => done({ code: -1 }));
  child.once('exit', (code) => done({ code: code ?? -1 }));
});

const fileExistsDefault = async (folder, path) => {
  try {
    await stat(resolve(folder, path));
    return true;
  } catch {
    return false;
  }
};

/**
 * The independent reviewer by way of the same session spawner: only the acceptance lines and the output paths, and a
 * PASS / FAIL line for an answer.
 * @param {PlanRunnerDeps} deps
 */
const reviewBySpawn = async (deps, task, folder) => {
  if (!deps.spawn) return { pass: null, reason: 'no reviewer was to be had' };
  const lines = (task.acceptance ?? []).map((item) => `- ${item.text}`).join('\n') || '- (none written)';
  const outputs = (task.outputs ?? []).map((p) => `- ${p}`).join('\n') || '- (none named)';
  const text = [
    'You are checking another agent\'s finished task. Judge only by what is written here; look at the files it should have made (read them, change nothing).',
    `Task: ${task.title}`,
    'What counts as done:',
    lines,
    'Files it should have made:',
    outputs,
    'Answer with one line that starts with PASS if everything above holds, or FAIL followed by what does not.',
  ].join('\n');
  const r = await deps.spawn({ taskId: task.id, by: 'openfilm:review', folder, text, onUpdate: undefined });
  const said = String(r?.text ?? '');
  if (!r?.ok && !said) return { pass: null, reason: 'the reviewer said nothing' };
  /* a no first: a reply that names both counts as a no */
  const fail = /\bFAIL\b/.test(said) ? (said.match(/FAIL\b[:\s]*(.*)/) ?? [])[1] : null;
  if (fail !== undefined && fail !== null) return { pass: false, reason: String(fail).trim().slice(0, 300) || 'the reviewer said no' };
  if (/\bPASS\b/.test(said)) return { pass: true, reason: 'an independent reviewer passed it' };
  return { pass: false, reason: said.trim().slice(0, 300) || 'the reviewer said no' };
};
