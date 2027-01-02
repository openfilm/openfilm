// @ts-check
/**
 * The plan runner's own tests (node --test src/plan-runner.test.mjs): claims in the board's order, parallel and
 * resources, the heartbeat stall taken back, the machine's verify, a person's node under 'human' answered by
 * `answer`, full auto's independent review, the limits pausing the run, the emergency stop, and the dry run that
 * publishes the order and starts nothing. Every side effect is a fake: the board is an object in memory, sessions are
 * promises the test resolves, the clock is in the test's hands.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { PlanRunner } from './plan-runner.mjs';

/* the task package's words by language (plugins/plan/words.mjs, the plugin's own): the language test runs when the
   plugin ships it, and says so plainly while it does not */
const wordsThere = await import('../../../plugins/plan/words.mjs').then(() => true, () => false);

/** A task as the board keeps it, with the test's shorthand. A plain task is verified by a command (the fakes pass
    it); one a person must judge says so; `verify: []` is a task nothing verifies. */
const task = (id, extra = {}) => ({
  id: `t-${id}`,
  title: `Task ${id}`,
  cat: 'edit',
  sub: 'edit',
  stage: 0,
  status: 'todo',
  deps: [],
  ...(extra.resources ? { resources: extra.resources } : {}),
  ...(extra.deps ? { deps: extra.deps } : {}),
  ...(extra.review ? { review: true } : {}),
  ...(extra.verify !== undefined ? { verify: extra.verify } : (extra.review ? {} : { verify: [{ kind: 'command', command: 'the test passes it' }] })),
  ...(extra.priority !== undefined ? { priority: extra.priority } : {}),
  ...(extra.maxTries ? { maxTries : extra.maxTries } : {}),
  ...(extra.outputs ? { outputs: extra.outputs } : {}),
  ...(extra.acceptance ? { acceptance: extra.acceptance } : {}),
});

/** A board with the tasks given, one plan, rev 1. */
const fileOf = (tasks, extraFile = {}) => ({
  version: 1,
  rev: 1,
  mode: 'goal',
  autonomy: 'human',
  plans: [{ id: 'p-1', title: 'The plan', stages: ['prep'], brief: { style: '', pace: '', tech: '', plan: '', notes: '' }, tasks }],
  current: 'p-1',
  ...extraFile,
});

/** The board's apply, as plugins/plan/apply.mjs has it for the ops the runner uses: all or none, rev up on ok. */
const applyOpsFake = (file, ops, { now = new Date() } = {}) => {
  const next = structuredClone(file);
  const plan = next.plans.find((p) => p.id === next.current);
  const find = (id) => plan.tasks.find((t) => t.id === id);
  const reasons = [];
  for (const op of ops) {
    if (op.op === 'claim') {
      const found = find(op.id);
      if (!found) { reasons.push(`${op.id}: no such task`); continue; }
      if (found.status !== 'todo') { reasons.push(`${op.id} is ${found.status}, not todo`); continue; }
      found.status = 'doing';
      found.by = op.by;
      found.claimAt = now.toISOString();
    } else if (op.op === 'release') {
      const found = find(op.id);
      if (!found) { reasons.push(`${op.id}: no such task`); continue; }
      if (found.status !== 'doing') { reasons.push(`${op.id} is ${found.status}, not doing`); continue; }
      found.status = 'todo';
      delete found.by;
      delete found.claimAt;
    } else if (op.op === 'heartbeat') {
      const found = find(op.id);
      if (!found) { reasons.push(`${op.id}: no such task`); continue; }
      found.heartbeatAt = now.toISOString();
    } else if (op.op === 'evidence') {
      const found = find(op.id);
      if (!found) { reasons.push(`${op.id}: no such task`); continue; }
      found.evidence = [...(found.evidence ?? []), op.evidence];
    } else if (op.op === 'set') {
      const found = find(op.id);
      if (!found) { reasons.push(`${op.id}: no such task`); continue; }
      if (op.from !== undefined && found[op.field] !== op.from) { reasons.push(`${op.id}.${op.field} is not ${String(op.from)}`); continue; }
      found[op.field] = op.to;
    } else {
      reasons.push(`${op.op}: not one of this fake's ops`);
    }
  }
  if (reasons.length) return { ok: false, rev: file.rev, reasons };
  next.rev = file.rev + 1;
  return { ok: true, rev: next.rev, file: next };
};

/** readyOf as ready.mjs has it for these tests: deps done, best first (priority, then id), greedy groups by resource. */
const readyOfFake = (plan) => {
  const done = new Set(plan.tasks.filter((t) => t.status === 'done').map((t) => t.id));
  const ready = plan.tasks
    .filter((t) => t.status === 'todo' && t.deps.every((d) => done.has(d)))
    .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || (a.id < b.id ? -1 : 1))
    .map((t) => t.id);
  const groups = [];
  const taken = [];
  for (const id of ready) {
    const res = plan.tasks.find((t) => t.id === id).resources ?? [];
    let placed = false;
    for (let i = 0; i < groups.length; i += 1) {
      if (!res.some((r) => taken[i].has(r))) { groups[i].push(id); for (const r of res) taken[i].add(r); placed = true; break; }
    }
    if (!placed) { groups.push([id]); taken.push(new Set(res)); }
  }
  const counts = { todo: 0, doing: 0, done: 0, stuck: 0, review: 0, retro: 0, proposed: 0 };
  for (const t of plan.tasks) counts[t.status] += 1;
  return {
    ready,
    parallel: groups,
    blockedBy: {},
    next: ready[0] ?? null,
    critical: [],
    progress: { done: counts.done, total: plan.tasks.length },
    counts,
    warning: null,
  };
};

/** Sessions as promises the test resolves; each call keeps its task, its text and its way back. */
const spawnFake = () => {
  const calls = [];
  const spawn = ({ taskId, by, text, signal, onUpdate }) => {
    let resolve;
    let reject;
    const done = new Promise((res, rej) => { resolve = res; reject = rej; });
    const call = { taskId, by, text, signal, onUpdate, resolve: (r) => resolve(r), reject: (e) => reject(e) };
    calls.push(call);
    return done;
  };
  return { spawn, calls };
};

/** The runner with its fakes, and the board held in a box the tests read. */
const make = (tasks, { parallel = 2, limits, mode = 'human', stallMs = 120_000, beatMs = 3_600_000, runCommand, fileExists, review, spawn } = {}) => {
  const clock = { t: 1_800_000_000_000 };
  const box = { file: fileOf(tasks) };
  const sessions = spawn ?? spawnFake();
  const states = [];
  const runner = new PlanRunner({
    readFile: async () => structuredClone(box.file),
    writeFile: async (root, file) => { box.file = file; },
    applyOps: applyOpsFake,
    readyOf: readyOfFake,
    taskPackage: (file, planId, taskId) => ({ text: `package of ${taskId}`, refs: [] }),
    resourcesOf: (t) => t.resources ?? [],
    now: () => new Date(clock.t),
    runCommand: runCommand ?? (async () => ({ code: 0 })),
    ...(fileExists ? { fileExists } : {}),
    ...(review ? { review } : {}),
    spawn: sessions.spawn,
    stallMs,
    beatMs,
    emit: (state) => states.push(state),
  });
  return {
    runner,
    sessions,
    box,
    states,
    clock,
    /** let the runner's chains settle */
    settle: async () => { for (let i = 0; i < 12; i += 1) await new Promise((done) => setTimeout(done, 0)); },
    start: (over = {}) => runner.start({ project: 'proj-1', folder: '/proj', mode, parallel, ...(limits ? { limits } : {}), ...over }),
    find: (id) => box.file.plans[0].tasks.find((t) => t.id === `t-${id}`),
    eventOf: (kind) => runner.state().run?.events?.find((e) => e.kind === kind) ?? null,
  };
};

test('claims the ready tasks in the board\'s order, up to parallel', async () => {
  const f = make([task('a', { priority: 1 }), task('b', { priority: 5 })], { parallel: 2 });
  await f.start();
  await f.settle();
  assert.equal(f.sessions.calls.length, 2);
  assert.equal(f.sessions.calls[0].taskId, 't-b', 'the higher priority first');
  assert.equal(f.sessions.calls[1].taskId, 't-a');
  assert.equal(f.find('a').status, 'doing');
  assert.equal(f.find('b').status, 'doing');
  assert.match(f.find('b').by, /^openfilm:openfilm:plan-t-b/);
});

test('respects parallel: no more sessions than it says', async () => {
  const f = make([task('a'), task('b'), task('c')], { parallel: 2 });
  await f.start();
  await f.settle();
  assert.equal(f.sessions.calls.length, 2);
  assert.equal(f.runner.state().phase, 'running');
  /* one ends: the third starts */
  f.sessions.calls[0].resolve({ ok: true, text: 'done' });
  await f.settle();
  assert.equal(f.sessions.calls.length, 3);
});

test('respects resources: two tasks on one timeline do not run together', async () => {
  const f = make([task('a', { resources: ['timeline:main'] }), task('b', { resources: ['timeline:main'] }), task('c', { resources: ['timeline:Part1'] })], { parallel: 3 });
  await f.start();
  await f.settle();
  assert.equal(f.sessions.calls.length, 2, 'a and c together, b held');
  assert.deepEqual(f.sessions.calls.map((c) => c.taskId).sort(), ['t-a', 't-c']);
  f.sessions.calls[0].resolve({ ok: true, text: 'done' });
  await f.settle();
  assert.equal(f.sessions.calls.length, 3, 'b starts when the timeline is free');
});

test('a done task\'s downstream starts only when it is done', async () => {
  const f = make([task('a'), task('b', { deps: ['t-a'] })], { parallel: 2 });
  await f.start();
  await f.settle();
  assert.equal(f.sessions.calls.length, 1);
  assert.equal(f.sessions.calls[0].taskId, 't-a');
  f.sessions.calls[0].resolve({ ok: true, text: 'done' });
  await f.settle();
  assert.equal(f.find('a').status, 'done');
  assert.equal(f.sessions.calls.length, 2);
  assert.equal(f.sessions.calls[1].taskId, 't-b');
  f.sessions.calls[1].resolve({ ok: true, text: 'done' });
  await f.settle();
  assert.equal(f.runner.state().phase, 'done');
  assert.ok(f.box.file.runs?.length === 1, 'the run is in the file');
});

test('verify by command: exit 0 is done, a failed command retries with the reason and then goes stuck', async () => {
  const codes = [1, 1];
  const f = make([task('a', { verify: [{ kind: 'command', command: 'openfilm film look 0:01' }], maxTries: 2 })],
    { runCommand: async () => ({ code: codes.shift() }),
      limits: { preset: 'standard', videos: 0, dubs: 0, tasks: 0, minutes: 0, fails: 0, askBeforePublish: true } });
  await f.start();
  await f.settle();
  f.sessions.calls[0].resolve({ ok: true, text: 'I did it' });
  await f.settle();
  assert.equal(f.find('a').tries, 1, 'a try gone');
  assert.ok(f.find('a').why.includes('did not pass'), 'the reason is on the board');
  /* the second attempt carries the reason in its prompt */
  assert.equal(f.sessions.calls.length, 2);
  assert.ok(f.sessions.calls[1].text.includes('The last attempt at this task did not pass'));
  f.sessions.calls[1].resolve({ ok: true, text: 'again' });
  await f.settle();
  assert.equal(f.find('a').status, 'stuck');
  assert.equal(f.runner.state().phase, 'done', 'nothing left to start: the run ends, the stuck task is on the board');
});

test('verify by artifact: there is done, not there is not', async () => {
  const there = [false, true];
  const f = make([task('a', { verify: [{ kind: 'artifact', artifact: 'out/result.mp4' }], maxTries: 5 })],
    { fileExists: async () => there.shift() });
  await f.start();
  await f.settle();
  f.sessions.calls[0].resolve({ ok: true, text: 'done' });
  await f.settle();
  assert.equal(f.sessions.calls.length, 2, 'tried again');
  f.sessions.calls[1].resolve({ ok: true, text: 'done' });
  await f.settle();
  assert.equal(f.find('a').status, 'done');
  const evidence = f.find('a').evidence.at(-1);
  assert.equal(evidence.state, 'passed');
});

test('a task with nothing verifying it never counts done by itself: it waits for a person', async () => {
  const f = make([task('a', { verify: [] })]);
  await f.start();
  await f.settle();
  f.sessions.calls[0].resolve({ ok: true, text: 'all done, trust me' });
  await f.settle();
  assert.equal(f.find('a').status, 'review');
  assert.equal(f.runner.state().phase, 'paused');
  assert.equal(f.runner.state().run.stopReason, 'human');
});

test('under human a review task stops the run and asks; answer(true) finishes it and the run goes on', async () => {
  const f = make([task('a', { review: true }), task('b')], { parallel: 1 });
  await f.start();
  await f.settle();
  assert.equal(f.sessions.calls.length, 1);
  f.sessions.calls[0].resolve({ ok: true, text: 'done' });
  await f.settle();
  assert.equal(f.find('a').status, 'review');
  assert.equal(f.runner.state().phase, 'paused');
  assert.equal(f.runner.state().run.stopReason, 'human');
  assert.deepEqual(f.runner.state().run.asks, ['t-a']);
  assert.equal(f.sessions.calls.length, 1, 'b is not claimed while the run waits');
  await f.runner.answer('t-a', true);
  await f.settle();
  assert.equal(f.find('a').status, 'done');
  assert.ok(f.find('a').evidence.at(-1).state === 'passed');
  assert.equal(f.sessions.calls.length, 2, 'the run went on');
  assert.equal(f.sessions.calls[1].taskId, 't-b');
});

test('answer(false) sends the task back with the reason and the run goes on', async () => {
  const f = make([task('a', { review: true })]);
  await f.start();
  await f.settle();
  f.sessions.calls[0].resolve({ ok: true, text: 'done' });
  await f.settle();
  await f.runner.answer('t-a', false, 'the cut is too fast');
  await f.settle();
  assert.equal(f.find('a').why, 'the cut is too fast');
  assert.equal(f.sessions.calls.length, 2, 'tried again with the reason');
  assert.ok(f.sessions.calls[1].text.includes('the cut is too fast'));
});

test('under auto a review task is judged by an independent reviewer; a pass marks it autoAccepted', async () => {
  const f = make([task('a', { review: true, acceptance: [{ id: '1', text: 'the cut plays to the end', by: 'person', passed: null }], outputs: ['out/a.mp4'] })], { mode: 'auto' });
  await f.start();
  await f.settle();
  assert.equal(f.sessions.calls.length, 1);
  f.sessions.calls[0].resolve({ ok: true, text: 'done' });
  await f.settle();
  assert.equal(f.find('a').status, 'review');
  assert.equal(f.sessions.calls.length, 2, 'a fresh session reviews it');
  assert.equal(f.sessions.calls[1].by, 'openfilm:review');
  assert.ok(f.sessions.calls[1].text.includes('the cut plays to the end'), 'the reviewer sees the acceptance lines');
  assert.ok(f.sessions.calls[1].text.includes('out/a.mp4'), 'the reviewer sees the output paths');
  assert.ok(!f.sessions.calls[1].text.includes('package of'), 'the reviewer sees nothing of the making');
  f.sessions.calls[1].resolve({ ok: true, text: 'PASS' });
  await f.settle();
  assert.equal(f.find('a').status, 'done');
  assert.equal(f.find('a').autoAccepted, true);
  const done = f.runner.state().run.done[0];
  assert.equal(done.auto, true);
  assert.equal(done.reviewed, true);
});

test('under auto a reviewer\'s no sends the task back with the reason', async () => {
  const f = make([task('a', { review: true, maxTries: 5 })], { mode: 'auto', review: async () => ({ pass: false, reason: 'the last second is black' }) });
  await f.start();
  await f.settle();
  f.sessions.calls[0].resolve({ ok: true, text: 'done' });
  await f.settle();
  assert.ok(f.find('a').why.includes('the last second is black'), 'the reason is on the board');
  assert.equal(f.sessions.calls.length, 2, 'tried again with the reason');
});

test('a stalled worker\'s task is taken back: released, a try gone, started again', async () => {
  const f = make([task('a'), task('b')], { parallel: 1, stallMs: 1000, beatMs: 3_600_000 });
  await f.start();
  await f.settle();
  assert.equal(f.sessions.calls.length, 1);
  const first = f.sessions.calls[0];
  const before = f.runner.state().run.workers.length;
  assert.equal(before, 1);
  f.clock.t += 1001;
  f.runner.beat();
  await f.settle();
  assert.equal(f.find('a').tries, 1, 'a try gone');
  assert.ok(f.find('a').why.includes('stalled'), 'the reason is on the board');
  assert.ok(f.eventOf('reclaim')?.text.includes('stalled'), 'said in the run');
  assert.ok(first.signal.aborted, 'the stalled session was cancelled');
  assert.equal(f.sessions.calls.length, 2, 'started again');
  assert.equal(f.find('a').status, 'doing', 'and is in hand again');
  /* the old session ends late: it is not judged twice */
  first.resolve({ ok: true, text: 'late' });
  await f.settle();
  assert.equal(f.find('a').status, 'doing');
  assert.equal(f.sessions.calls.length, 2);
});

test('the heartbeat reaches the board while a worker works', async () => {
  const f = make([task('a')], { beatMs: 3_600_000 });
  await f.start();
  await f.settle();
  const worker = f.sessions.calls[0];
  f.clock.t += 15_000;
  worker.onUpdate();
  f.runner.beat();
  await f.settle();
  assert.ok(f.find('a').heartbeatAt, 'the board has the worker\'s heartbeat');
});

test('limits: the run pauses with limit when it has taken its tasks', async () => {
  const f = make([task('a', { verify: [{ kind: 'artifact', artifact: 'out/a.mp4' }] }), task('b')],
    { parallel: 1, limits: { preset: 'conservative', videos: 1, dubs: 2, tasks: 1, minutes: 15, fails: 1, askBeforePublish: true }, fileExists: async () => true });
  await f.start();
  await f.settle();
  f.sessions.calls[0].resolve({ ok: true, text: 'done' });
  await f.settle();
  assert.equal(f.find('a').status, 'done');
  assert.equal(f.runner.state().phase, 'paused');
  assert.equal(f.runner.state().run.stopReason, 'limit');
  assert.equal(f.sessions.calls.length, 1, 'b is not claimed');
  /* the person buys a fresh window by resuming: one more task runs */
  await f.runner.resume();
  await f.settle();
  assert.equal(f.sessions.calls.length, 2);
});

test('limits: the minutes pause the run', async () => {
  const f = make([task('a'), task('b')], { parallel: 1, limits: { preset: 'conservative', videos: 1, dubs: 2, tasks: 10, minutes: 5, fails: 1, askBeforePublish: true }, beatMs: 3_600_000 });
  await f.start();
  await f.settle();
  f.clock.t += 6 * 60_000;
  f.runner.beat();
  await f.settle();
  assert.equal(f.runner.state().phase, 'paused');
  assert.equal(f.runner.state().run.stopReason, 'limit');
});

test('limits: consecutive failures pause the run', async () => {
  const f = make([task('a', { verify: [{ kind: 'command', command: 'x' }], maxTries: 9 }), task('b', { verify: [{ kind: 'command', command: 'x' }], maxTries: 9 })],
    { parallel: 1, limits: { preset: 'conservative', videos: 1, dubs: 2, tasks: 10, minutes: 40, fails: 2, askBeforePublish: true }, runCommand: async () => ({ code: 1 }) });
  await f.start();
  await f.settle();
  f.sessions.calls[0].resolve({ ok: true, text: 'no' });
  await f.settle();
  assert.equal(f.runner.state().phase, 'running', 'one failure is not the limit yet');
  f.sessions.calls[1].resolve({ ok: true, text: 'no' });
  await f.settle();
  assert.equal(f.runner.state().phase, 'paused');
  assert.equal(f.runner.state().run.stopReason, 'limit');
});

test('limits: a spend ask is answered yes within the limit and no past it', async () => {
  const said = [];
  const sessions = spawnFake();
  const clock = { t: 1_800_000_000_000 };
  const box = { file: fileOf([task('a', { verify: [{ kind: 'artifact', artifact: 'out/a.mp4' }] })]) };
  const runner = new PlanRunner({
    readFile: async () => structuredClone(box.file),
    writeFile: async (root, file) => { box.file = file; },
    applyOps: applyOpsFake,
    readyOf: readyOfFake,
    taskPackage: (file, planId, taskId) => ({ text: `package of ${taskId}` }),
    resourcesOf: (t) => t.resources ?? [],
    now: () => new Date(clock.t),
    spawn: sessions.spawn,
    ask: async (id, allow) => { said.push([id, allow]); },
    fileExists: async () => true,
    beatMs: 3_600_000,
  });
  await runner.start({ project: 'proj-1', folder: '/proj', mode: 'auto', parallel: 2, limits: { preset: 'conservative', videos: 1, dubs: 2, tasks: 10, minutes: 40, fails: 1, askBeforePublish: true } });
  for (let i = 0; i < 12; i += 1) await new Promise((done) => setTimeout(done, 0));
  const yes = await runner.onSpendAsk({ id: 'ask-1', kind: 'video', projectId: 'proj-1' });
  assert.equal(yes, true, 'within the limit: the runner answers');
  assert.deepEqual(said[0], ['ask-1', true]);
  const no = await runner.onSpendAsk({ id: 'ask-2', kind: 'video', projectId: 'proj-1' });
  assert.equal(no, true, 'the runner answers past the limit too (a no)');
  assert.deepEqual(said[1], ['ask-2', false]);
  assert.equal(runner.state().phase, 'paused', 'and the run pauses at its limit');
  await runner.resume();
  for (let i = 0; i < 12; i += 1) await new Promise((done) => setTimeout(done, 0));
  const other = await runner.onSpendAsk({ id: 'ask-3', kind: 'publish', projectId: 'proj-1' });
  assert.equal(other, false, 'a kind the limits do not name is the person\'s');
  const away = await runner.onSpendAsk({ id: 'ask-4', kind: 'video', projectId: 'proj-2' });
  assert.equal(away, false, 'another project\'s ask is not ours');
});

test('emergency stop: every session cancelled, every claim released, in hand back to todo', async () => {
  const f = make([task('a'), task('b')], { parallel: 2 });
  await f.start();
  await f.settle();
  assert.equal(f.sessions.calls.length, 2);
  await f.runner.stop();
  await f.settle();
  const state = f.runner.state();
  assert.equal(state.phase, 'stopped');
  assert.equal(state.run.stopReason, 'emergency');
  assert.equal(f.find('a').status, 'todo');
  assert.equal(f.find('b').status, 'todo');
  assert.ok(f.sessions.calls[0].signal.aborted);
  assert.ok(f.sessions.calls[1].signal.aborted);
  assert.ok(f.box.file.runs?.some((r) => r.stopReason === 'emergency'), 'the run is recorded');
  /* the sessions end late: nothing is judged */
  f.sessions.calls[0].resolve({ ok: true, text: 'late' });
  await f.settle();
  assert.equal(f.find('a').status, 'todo');
});

test('dry run: the order is published, nothing starts, nothing claims', async () => {
  const f = make([
    task('a', { resources: ['timeline:main'] }),
    task('c', { review: true, resources: ['timeline:Part1'] }),
    task('d', { resources: ['timeline:main'] }),
  ], { mode: 'human' });
  await f.start({ dryRun: true });
  await f.settle();
  const state = f.runner.state();
  assert.equal(state.phase, 'done');
  assert.equal(state.dryRunOnly, true);
  assert.deepEqual(state.run.dryRun, [['t-a', 't-c']], 'stops at the person\'s node');
  assert.equal(f.sessions.calls.length, 0);
  assert.equal(f.find('a').status, 'todo');
  assert.ok(f.box.file.runs?.[0].dryRun, 'the dry run is in the file too');
});

test('dry run under auto shows what follows the person\'s node too', async () => {
  const f = make([
    task('a', { resources: ['timeline:main'] }),
    task('c', { review: true }),
    task('d', { resources: ['timeline:main'] }),
  ], { mode: 'auto' });
  await f.start({ dryRun: true });
  await f.settle();
  assert.deepEqual(f.runner.state().run.dryRun, [['t-a', 't-c'], ['t-d']]);
});

test('pause and resume while sessions work: the session is judged, no new claims until resume', async () => {
  const f = make([task('a', { verify: [{ kind: 'artifact', artifact: 'out/a.mp4' }] }), task('b')], { parallel: 2, fileExists: async () => true });
  await f.start();
  await f.settle();
  await f.runner.pause();
  assert.equal(f.runner.state().phase, 'paused');
  f.sessions.calls[0].resolve({ ok: true, text: 'done' });
  await f.settle();
  assert.equal(f.find('a').status, 'done', 'judged while paused');
  assert.equal(f.sessions.calls.length, 2, 'b was claimed before the pause and works on');
  await f.runner.resume();
  await f.settle();
  assert.equal(f.runner.state().phase, 'running');
});

test('reclaim by hand takes a working task back', async () => {
  const f = make([task('a'), task('b')], { parallel: 1 });
  await f.start();
  await f.settle();
  assert.equal(f.sessions.calls.length, 1);
  await f.runner.reclaim('t-a');
  await f.settle();
  assert.equal(f.find('a').tries, 1);
  assert.ok(f.find('a').why.includes('taken back'));
  assert.ok(f.sessions.calls[0].signal.aborted);
  assert.equal(f.sessions.calls.length, 2, 'started again');
  assert.equal(f.find('a').status, 'doing');
});

test('a proposal an agent made while the run is on is told of in the run', async () => {
  const f = make([task('a', { verify: [{ kind: 'artifact', artifact: 'out/a.mp4' }] }), task('b')],
    { parallel: 1, fileExists: async () => true });
  await f.start();
  await f.settle();
  /* the agent adds a proposal to the board while its session works */
  f.box.file.plans[0].proposals = [{ id: 'pr-1', by: 'some agent', at: new Date().toISOString(), kind: 'task', taskId: 't-a' }];
  f.sessions.calls[0].resolve({ ok: true, text: 'done' });
  await f.settle();
  const state = f.runner.state();
  assert.ok(state.run.events.some((e) => e.kind === 'log' && String(e.text).startsWith('a proposal arrived')), 'said in the run\'s events');
  assert.equal(f.sessions.calls.length, 2, 'and the run went on to b');
});

test('the file being gone pauses the run with failed', async () => {
  const f = make([task('a')]);
  f.box.file = null;
  await assert.rejects(() => f.start(), /no plan file/);
  /* and mid-run: the next claim finds nothing */
  const g = make([task('a')]);
  await g.start();
  await g.settle();
  g.box.file = null;
  g.sessions.calls[0].resolve({ ok: true, text: 'done' });
  await g.settle();
  /* the judge cannot read the task: it fails, the release finds no file, the run stops claiming */
  assert.equal(g.sessions.calls.length, 1);
});

test('after an emergency stop nothing claims again, a late session is not judged, and a new run takes the task up', async () => {
  const f = make([task('a'), task('b')], { parallel: 1 });
  await f.start();
  await f.settle();
  assert.equal(f.sessions.calls.length, 1);
  await f.runner.stop();
  await f.settle();
  assert.equal(f.find('a').status, 'todo', 'back to todo');
  /* the session ends late, cancelled: it is not judged, and neither the beat nor its end starts anything */
  f.sessions.calls[0].resolve({ ok: false, stopReason: 'cancelled' });
  await f.settle();
  assert.equal(f.find('a').status, 'todo');
  assert.equal(f.sessions.calls.length, 1);
  f.runner.beat();
  await f.settle();
  assert.equal(f.sessions.calls.length, 1, 'a stopped run claims nothing');
  assert.equal(f.runner.state().phase, 'stopped');
  /* a fresh run picks the same task up (the claim is free again, the work goes on where it was left) */
  await f.start();
  await f.settle();
  assert.equal(f.sessions.calls.length, 2);
  assert.equal(f.sessions.calls[1].taskId, 't-a');
});

test('a run starts on a board with a claim the last app run left behind: it is taken back and worked on', async () => {
  const f = make([task('a'), task('c')], { parallel: 2 });
  const staleAt = new Date(f.clock.t - 121_000).toISOString();
  const t = f.box.file.plans[0].tasks;
  t.find((x) => x.id === 't-a').status = 'doing';
  t.find((x) => x.id === 't-a').by = 'openfilm:openfilm:plan-t-a-old';
  t.find((x) => x.id === 't-a').claimAt = staleAt;
  t.find((x) => x.id === 't-c').status = 'doing';
  t.find((x) => x.id === 't-c').by = 'another-agent:some-session';
  t.find((x) => x.id === 't-c').claimAt = staleAt;
  await f.start();
  await f.settle();
  assert.ok(f.eventOf('reclaim')?.text.includes('left behind'), 'the sweep is said in the run');
  assert.equal(f.find('c').status, 'doing', 'another agent\'s claim is not ours to drop');
  assert.equal(f.sessions.calls.length, 1);
  assert.equal(f.sessions.calls[0].taskId, 't-a', 'the freed task is claimed again');
  assert.ok(f.sessions.calls[0].text.includes('the app was closed while it worked on this'), 'the new attempt knows why');
  assert.notEqual(f.find('a').by, 'openfilm:openfilm:plan-t-a-old', 'a fresh claim, not the old one');
});

test('limits that are not whole numbers from zero up are clamped (a negative must not read as no limit)', async () => {
  const f = make([task('a')], { limits: { preset: 'standard', videos: -5, dubs: -1, tasks: -3, minutes: -2.9, fails: -7, askBeforePublish: true } });
  await f.start();
  await f.settle();
  const limits = f.runner.state().run.limits;
  assert.equal(limits.videos, 0);
  assert.equal(limits.dubs, 0);
  assert.equal(limits.tasks, 0);
  assert.equal(limits.minutes, 0, 'a fraction is floored too');
  assert.equal(limits.fails, 0);
  await f.runner.setLimits({ tasks: -9, minutes: 5.5 });
  const now = f.runner.state().run.limits;
  assert.equal(now.tasks, 0);
  assert.equal(now.minutes, 5);
});

test('a claim the board cannot be written with starts no session: the task is given back and the failure is said', async () => {
  const clock = { t: 1_800_000_000_000 };
  const box = { file: fileOf([task('a')]) };
  const sessions = spawnFake();
  let failNextWrite = true;
  const runner = new PlanRunner({
    readFile: async () => structuredClone(box.file),
    writeFile: async (root, file) => {
      if (failNextWrite) { failNextWrite = false; throw new Error('the disk is full'); }
      box.file = file;
    },
    applyOps: applyOpsFake,
    readyOf: readyOfFake,
    taskPackage: (file, planId, taskId) => ({ text: `package of ${taskId}` }),
    resourcesOf: (t) => t.resources ?? [],
    now: () => new Date(clock.t),
    runCommand: async () => ({ code: 0 }),
    spawn: sessions.spawn,
    beatMs: 3_600_000,
    emit: () => {},
  });
  await runner.start({ project: 'proj-1', folder: '/proj', mode: 'human', parallel: 1 });
  for (let i = 0; i < 12; i += 1) await new Promise((done) => setTimeout(done, 0));
  assert.equal(sessions.calls.length, 0, 'no session for a claim the board does not have');
  assert.equal(runner.state().run.usage.tasks, 0, 'the claim is not counted');
  assert.ok(runner.state().run.events.some((e) => e.kind === 'log' && String(e.text).includes('could not be written')), 'the failure is said, not swallowed');
  assert.equal(box.file.plans[0].tasks[0].status, 'todo', 'the task is back on the board as it was');
  /* the run is not wedged: the next beat writes and takes the task */
  runner.beat();
  for (let i = 0; i < 12; i += 1) await new Promise((done) => setTimeout(done, 0));
  assert.equal(sessions.calls.length, 1);
  assert.equal(box.file.plans[0].tasks[0].status, 'doing');
});

(wordsThere ? test : test.skip)('the task package is written in the app\'s language (a start\'s language beats the runner\'s)', { skip: wordsThere ? undefined : 'plugins/plan/words.mjs is not shipped yet' }, async () => {
  const clock = { t: 1_800_000_000_000 };
  const box = { file: fileOf([task('a')]) };
  const sessions = spawnFake();
  const packages = [];
  const runner = new PlanRunner({
    readFile: async () => structuredClone(box.file),
    writeFile: async (root, file) => { box.file = file; },
    applyOps: applyOpsFake,
    readyOf: readyOfFake,
    taskPackage: (file, planId, taskId, words) => { packages.push({ taskId, words }); return { text: `package of ${taskId}` }; },
    resourcesOf: (t) => t.resources ?? [],
    now: () => new Date(clock.t),
    runCommand: async () => ({ code: 0 }),
    spawn: sessions.spawn,
    language: () => 'en',
    beatMs: 3_600_000,
    emit: () => {},
  });
  await runner.start({ project: 'proj-1', folder: '/proj', mode: 'human', parallel: 1 });
  for (let i = 0; i < 12; i += 1) await new Promise((done) => setTimeout(done, 0));
  assert.deepEqual(packages[0], { taskId: 't-a', words: undefined }, 'English is the package\'s own words: nothing handed over');
  /* the page's own language for this run beats the runner's */
  await runner.stop();
  await runner.start({ project: 'proj-1', folder: '/proj', mode: 'human', parallel: 1, language: 'zh-CN' });
  for (let i = 0; i < 12; i += 1) await new Promise((done) => setTimeout(done, 0));
  assert.equal(packages[1].taskId, 't-a');
  assert.notEqual(packages[1].words, undefined, 'zh-CN hands the words over (the plugin\'s own table)');
});
