// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { applyOps, applyToFile, isStructural, isStatusOp, mergeFile } from './apply.mjs';
import { parseFile, stringify, readFile } from './plan-core.mjs';

/** A folder to work in, taken away after. */
const mkdtemp = async (/** @type {string} */ name) => mkdtempSync(join(tmpdir(), name));

/** A small file: two plans of two tasks each. */
const file = () => ({
  version: 1,
  rev: 3,
  mode: 'quick',
  autonomy: 'step',
  current: 'p-aaaaaa',
  plans: [
    {
      id: 'p-aaaaaa',
      title: 'Main',
      stages: ['prep', 'post'],
      brief: { style: '', pace: '', tech: '', plan: '', notes: '' },
      tasks: [
        { id: 't-aaaaaa', title: 'A', cat: 'edit', sub: 'rough', stage: 0, status: 'todo', deps: [] },
        { id: 't-bbbbbb', title: 'B', cat: 'edit', sub: 'fine', stage: 1, status: 'todo', deps: ['t-aaaaaa'] },
      ],
    },
    {
      id: 'p-bbbbbb',
      title: 'Other',
      stages: ['prep'],
      brief: { style: '', pace: '', tech: '', plan: '', notes: '' },
      tasks: [{ id: 't-cccccc', title: 'C', cat: 'plan', sub: 'write', stage: 0, status: 'todo', deps: [] }],
    },
  ],
  runs: [],
});

/** Ids handed out in order, so a test can name what an addTask gets. */
const ids = (.../** @type {string[]} */ list) => {
  const at = [...list];
  return () => at.shift() ?? 't-zzzzz9';
};
const NOW = '2027-01-02T10:00:00.000Z';

test('a batch is all or none: a bad step leaves the file as it was', () => {
  const f = file();
  const out = applyOps(f, [
    { op: 'set', id: 't-aaaaaa', field: 'status', from: 'todo', to: 'doing' },
    { op: 'set', id: 't-ghost0', field: 'status', from: 'todo', to: 'doing' },
  ], { by: 'zoe', now: NOW });
  assert.equal(out.ok, false);
  assert.match(out.reasons?.[0] ?? '', /no task "t-ghost0"/);
  assert.equal(f.rev, 3);
  assert.equal(f.plans[0].tasks[0].status, 'todo');
});

test('a step whose from no longer holds fails and says what it found', () => {
  const f = file();
  f.plans[0].tasks[0].status = 'doing';
  const out = applyOps(f, [{ op: 'set', id: 't-aaaaaa', field: 'status', from: 'todo', to: 'done' }], { by: 'zoe', now: NOW });
  assert.equal(out.ok, false);
  assert.match(out.reasons?.[0] ?? '', /status is "doing", not "todo"/);
});

test('a step whose to already holds is a done step; all of them, nothing is written (noop)', () => {
  const f = file();
  f.plans[0].tasks[0].status = 'doing';
  f.plans[0].tasks[0].by = 'zoe';
  const out = applyOps(f, [
    { op: 'set', id: 't-aaaaaa', field: 'status', from: 'todo', to: 'doing' },
    { op: 'claim', id: 't-aaaaaa', by: 'zoe' },
  ], { by: 'zoe', now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.noop, true);
  assert.equal(out.rev, 3);
});

test('status steps on an older base are taken on the current file and say rebased', () => {
  const f = file();
  const out = applyOps(f, [
    { op: 'claim', id: 't-aaaaaa', by: 'zoe' },
    { op: 'set', id: 't-aaaaaa', field: 'status', from: 'doing', to: 'done' },
  ], { base: 1, by: 'zoe', now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.rebased, true);
  assert.equal(out.rev, 4);
  assert.equal(f.rev, 3, 'the file given is not touched');
  assert.equal(out.file.plans[0].tasks[0].status, 'done');
  assert.equal(out.file.plans[0].tasks[0].by, 'zoe');
});

test('a structural step on an older base is stale: nothing written, the file as it stands returned', () => {
  const f = file();
  const out = applyOps(f, [{ op: 'addTask', task: { title: 'New', cat: 'edit' } }], { base: 2, by: 'zoe', now: NOW });
  assert.equal(out.ok, false);
  assert.equal(out.stale, true);
  assert.equal(out.rev, 3);
  assert.deepEqual(out.file, f);
  assert.match(out.reasons?.[0] ?? '', /changed since rev 2/);
});

test('a structural step without a base is refused', () => {
  const out = applyOps(file(), [{ op: 'addTask', task: { title: 'New', cat: 'edit' } }], { by: 'zoe', now: NOW });
  assert.equal(out.ok, false);
  assert.match(out.reasons?.[0] ?? '', /base/);
  assert.equal(out.stale, undefined);
});

test('a claim takes a todo task; a second claim by another agent is refused', () => {
  const f = file();
  const first = applyOps(f, [{ op: 'claim', id: 't-aaaaaa', by: 'zoe' }], { now: NOW });
  assert.equal(first.ok, true);
  const again = applyOps(first.file, [{ op: 'claim', id: 't-aaaaaa', by: 'milo' }], { now: NOW });
  assert.equal(again.ok, false);
  assert.match(again.reasons?.[0] ?? '', /claimed by zoe/);
  const own = applyOps(first.file, [{ op: 'claim', id: 't-aaaaaa', by: 'zoe' }], { now: NOW });
  assert.equal(own.ok, true);
  assert.equal(own.noop, true);
});

test('release puts a task back and clears who had it', () => {
  const f = file();
  const first = applyOps(f, [{ op: 'claim', id: 't-aaaaaa', by: 'zoe' }], { now: NOW });
  const out = applyOps(first.file, [{ op: 'release', id: 't-aaaaaa' }], { now: NOW });
  assert.equal(out.ok, true);
  const task = out.file.plans[0].tasks[0];
  assert.equal(task.status, 'todo');
  assert.equal(task.by, undefined);
  assert.equal(task.claimAt, undefined);
});

test('an agent that adds a task proposes it; the person puts it on the board', () => {
  const f = file();
  const out = applyOps(f, [{ op: 'addTask', task: { title: 'Found work', cat: 'fx', deps: ['t-aaaaaa'] } }], { base: 3, by: 'zoe', now: NOW, newId: ids('t-nnnnnn') });
  assert.equal(out.ok, true);
  const added = out.file.plans[0].tasks[2];
  assert.equal(added.proposed, true);
  assert.equal(added.addedBy, 'zoe');
  assert.equal(added.status, 'todo');
  assert.equal(added.id, 't-nnnnnn');
  assert.equal(added.sub, 'motion', 'a missing sub takes the type\'s first');
  const person = applyOps(f, [{ op: 'addTask', task: { title: 'Mine', cat: 'edit' } }], { base: 3, now: NOW, newId: ids('t-mmmmmm') });
  assert.equal(person.ok, true);
  assert.equal(person.file.plans[0].tasks[2].proposed, undefined);
});

test('an agent does not delete a task or rewire one: it is told to propose', () => {
  const f = file();
  for (const op of [
    { op: 'removeTask', id: 't-aaaaaa' },
    { op: 'addDep', from: 't-bbbbbb', to: 't-aaaaaa' },
    { op: 'removeDep', from: 't-bbbbbb', to: 't-aaaaaa' },
  ]) {
    const out = applyOps(f, [op], { base: 3, by: 'zoe', now: NOW });
    assert.equal(out.ok, false, `${op.op} is not an agent's`);
    assert.match(out.reasons?.[0] ?? '', /propose/);
  }
  /* the person does all three, on one plan in one batch (`to` is the task that gains or loses the dep) */
  const out = applyOps(f, [
    { op: 'removeDep', from: 't-aaaaaa', to: 't-bbbbbb' },
    { op: 'addDep', from: 't-bbbbbb', to: 't-aaaaaa' },
    { op: 'removeTask', id: 't-bbbbbb' },
  ], { base: 3, now: NOW });
  assert.equal(out.ok, true);
});

test('a wire that makes a loop is refused, with the loop named', () => {
  const f = file();
  /* B waits on A already; making A wait on B closes the loop */
  const out = applyOps(f, [{ op: 'addDep', from: 't-bbbbbb', to: 't-aaaaaa' }], { base: 3, now: NOW });
  assert.equal(out.ok, false);
  assert.match(out.reasons?.[0] ?? '', /loop/);
  assert.match(out.reasons?.[0] ?? '', /t-aaaaaa/);
});

test('a wire that is there already is a done step', () => {
  const out = applyOps(file(), [{ op: 'addDep', from: 't-aaaaaa', to: 't-bbbbbb' }], { base: 3, now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.noop, true);
});

test('setBrief changes the plan\'s ground rules; setMode changes the file\'s mode', () => {
  const f = file();
  const out = applyOps(f, [
    { op: 'setBrief', brief: { style: 'noir', pace: 'slow' } },
    { op: 'setMode', mode: 'goal', autonomy: 'human' },
  ], { base: 3, now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.file.plans[0].brief.style, 'noir');
  assert.equal(out.file.mode, 'goal');
  assert.equal(out.file.autonomy, 'human');
  const again = applyOps(out.file, [
    { op: 'setBrief', brief: { style: 'noir', pace: 'slow' } },
    { op: 'setMode', mode: 'goal' },
  ], { base: out.rev, now: NOW });
  assert.equal(again.ok, true);
  assert.equal(again.noop, true);
});

test('show puts another of the file\'s plans on the board; an unknown id is refused', () => {
  const f = file();
  const out = applyOps(f, [{ op: 'show', plan: 'p-bbbbbb' }], { now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.rev, 4);
  assert.equal(out.file.current, 'p-bbbbbb');
  assert.deepEqual(out.file.plans, f.plans, 'show moves no plan');
  const again = applyOps(out.file, [{ op: 'show', plan: 'p-bbbbbb' }], { now: NOW });
  assert.equal(again.ok, true);
  assert.equal(again.noop, true);
  const ghost = applyOps(f, [{ op: 'show', plan: 'p-none00' }], { now: NOW });
  assert.equal(ghost.ok, false);
  assert.match(ghost.reasons?.[0] ?? '', /no plan "p-none00" here/);
  const agent = applyOps(f, [{ op: 'show', plan: 'p-bbbbbb' }], { by: 'zoe', now: NOW });
  assert.equal(agent.ok, false);
  assert.match(agent.reasons?.[0] ?? '', /an agent does not switch/);
});

test('show is a status step: taken on an older base, never stale', () => {
  const f = file();
  const out = applyOps(f, [{ op: 'show', plan: 'p-bbbbbb' }], { base: 1, now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.stale, undefined);
  assert.equal(out.rebased, true);
  assert.equal(out.rev, 4);
  assert.equal(out.file.current, 'p-bbbbbb');
  assert.equal(isStatusOp({ op: 'show', plan: 'p-aaaaaa' }), true);
  assert.equal(isStructural({ op: 'show', plan: 'p-aaaaaa' }), false);
});

test('setLimitsMemory remembers the person\'s full-auto limits; an agent may not set them', () => {
  const f = file();
  const limits = { preset: 'standard', videos: 2, dubs: 1, tasks: 6, minutes: 60, fails: 2, askBeforePublish: true };
  const out = applyOps(f, [{ op: 'setLimitsMemory', limits }], { now: NOW });
  assert.equal(out.ok, true);
  assert.equal(out.rev, 4);
  assert.deepEqual(out.file.limitsMemory, limits);
  const again = applyOps(out.file, [{ op: 'setLimitsMemory', limits }], { now: NOW });
  assert.equal(again.ok, true);
  assert.equal(again.noop, true);
  const bad = applyOps(f, [{ op: 'setLimitsMemory', limits: 'standard' }], { now: NOW });
  assert.equal(bad.ok, false);
  assert.match(bad.reasons?.[0] ?? '', /limits is the limits object/);
  const agent = applyOps(f, [{ op: 'setLimitsMemory', limits }], { by: 'zoe', now: NOW });
  assert.equal(agent.ok, false);
  assert.match(agent.reasons?.[0] ?? '', /an agent does not set/);
  assert.equal(isStatusOp({ op: 'setLimitsMemory', limits }), true);
  assert.equal(isStructural({ op: 'setLimitsMemory', limits }), false);
});

test('a proposal is open until the person decides it; an agent cannot decide', () => {
  const f = file();
  const ask = applyOps(f, [{ op: 'propose', proposal: { kind: 'prompt', taskId: 't-aaaaaa', text: 'better prompt', reason: 'the old one missed the ratio' } }], { by: 'zoe', base: 3, now: NOW });
  assert.equal(ask.ok, true);
  const proposal = ask.file.plans[0].proposals[0];
  assert.equal(proposal.by, 'zoe');
  const same = applyOps(ask.file, [{ op: 'propose', proposal: { kind: 'prompt', taskId: 't-aaaaaa', text: 'better prompt' } }], { by: 'zoe', base: ask.rev, now: NOW });
  assert.equal(same.ok, true);
  assert.equal(same.noop, true, 'the same ask twice is nothing new');
  const agent = applyOps(ask.file, [{ op: 'decide', proposal: proposal.id, accept: true }], { by: 'zoe', base: ask.rev, now: NOW });
  assert.equal(agent.ok, false);
  const person = applyOps(ask.file, [{ op: 'decide', proposal: proposal.id, accept: true }], { base: ask.rev, now: NOW });
  assert.equal(person.ok, true);
  assert.equal(person.file.plans[0].tasks[0].prompt, 'better prompt');
  assert.equal(person.file.plans[0].proposals.length, 0);
});

test('a decided edge proposal rewires; deciding what is not there is refused', () => {
  const f = file();
  const added = applyOps(f, [{ op: 'addTask', task: { title: 'Found', cat: 'sound', id: 't-nnnnn3' } }], { base: 3, by: 'zoe', now: NOW });
  const yes = applyOps(added.file, [{ op: 'decide', proposal: 'pr-none00', accept: true }], { base: added.rev, now: NOW });
  assert.equal(yes.ok, false);
  const edge = applyOps(added.file, [{ op: 'propose', proposal: { kind: 'edge', taskId: 't-bbbbbb', addDeps: ['t-nnnnn3'] } }], { by: 'zoe', base: added.rev, now: NOW });
  assert.equal(edge.ok, true);
  const decided = applyOps(edge.file, [{ op: 'decide', proposal: edge.file.plans[0].proposals[0].id, accept: true }], { base: edge.rev, now: NOW });
  assert.equal(decided.ok, true, decided.reasons?.[0]);
  assert.deepEqual(decided.file.plans[0].tasks[1].deps, ['t-aaaaaa', 't-nnnnn3']);
});

test('evidence is kept once; a heartbeat only while working', () => {
  const f = file();
  const claim = applyOps(f, [{ op: 'claim', id: 't-aaaaaa', by: 'zoe' }], { now: NOW });
  const out = applyOps(claim.file, [
    { op: 'evidence', id: 't-aaaaaa', evidence: { at: NOW, what: 'cut exported', state: 'saved' } },
    { op: 'heartbeat', id: 't-aaaaaa' },
    { op: 'heartbeat', id: 't-bbbbbb' },
  ], { by: 'zoe', now: NOW });
  assert.equal(out.ok, true);
  const task = out.file.plans[0].tasks[0];
  assert.equal(task.evidence.length, 1);
  assert.equal(task.evidence[0].by, 'zoe');
  assert.equal(task.heartbeatAt, NOW);
  assert.equal(out.file.plans[0].tasks[1].heartbeatAt, undefined, 'nothing to beat on a todo task');
  const twice = applyOps(out.file, [{ op: 'evidence', id: 't-aaaaaa', evidence: { at: NOW, what: 'cut exported', state: 'saved' } }], { by: 'zoe', now: NOW });
  assert.equal(twice.ok, true);
  assert.equal(twice.noop, true);
});

test('the steps say which plan they are on', () => {
  const f = file();
  const out = applyOps(f, [{ op: 'set', id: 't-cccccc', field: 'status', from: 'todo', to: 'doing' }], { by: 'zoe', now: NOW, plan: 'p-bbbbbb' });
  assert.equal(out.ok, true);
  assert.equal(out.planId, 'p-bbbbbb');
});

test('isStructural and isStatusOp sort the batches', () => {
  assert.equal(isStructural({ op: 'set', id: 'x', field: 'title', to: 'y' }), true);
  assert.equal(isStructural({ op: 'set', id: 'x', field: 'status', to: 'done' }), false);
  assert.equal(isStatusOp({ op: 'claim', id: 'x', by: 'zoe' }), true);
  assert.equal(isStatusOp({ op: 'propose', proposal: {} }), false);
  assert.equal(isStructural({ op: 'nope' }), false);
  assert.equal(isStatusOp(null), false);
});

test('mergeFile takes an undone turn\'s changes out of what is there now', () => {
  const base = file();
  /** the person marked a task done and renamed another while the agent worked */
  const found = structuredClone(base);
  found.plans[0].tasks[0].status = 'done';
  found.plans[0].tasks[1].title = 'B (moved)';
  /** the agent's turn: claimed and started the other task */
  const ours = structuredClone(base);
  ours.plans[0].tasks[1].status = 'doing';
  ours.rev = 4;
  const merged = mergeFile(JSON.stringify(base), JSON.stringify(ours), JSON.stringify(found));
  assert.ok(merged);
  const out = JSON.parse(merged.text);
  assert.equal(out.plans[0].tasks[0].status, 'done', 'the person\'s word stands');
  assert.equal(out.plans[0].tasks[1].status, 'doing', 'the undone turn\'s write goes out');
  assert.equal(out.plans[0].tasks[1].title, 'B (moved)', 'what only the person changed stays');
  assert.equal(out.rev, 4, 'what only the turn changed is taken back out');
  assert.equal(merged.clash, false);
});

test('mergeFile says clash when both changed the same field, and keeps ours', () => {
  const base = file();
  const ours = structuredClone(base);
  const found = structuredClone(base);
  ours.plans[0].brief.style = 'ours';
  found.plans[0].brief.style = 'theirs';
  const merged = mergeFile(JSON.stringify(base, null, 2), JSON.stringify(ours, null, 2), JSON.stringify(found, null, 2));
  assert.ok(merged);
  assert.equal(merged.clash, true);
  assert.equal(JSON.parse(merged.text).plans[0].brief.style, 'ours');
  assert.match(merged.text, /\n {2}/, 'written as the file it merges into is');
});

/* ── a set may only touch whitelisted fields, each by its own type (all or none) ── */

test('a set of a field that is not a task field is refused whole: cat, id, deps, unknown', () => {
  const f = file();
  for (const [field, to] of [['cat', 'bogus'], ['id', 't-bbbbbb'], ['deps', ['t-bbbbbb']], ['addedBy', 'me'], ['nope', 1]]) {
    const out = applyOps(f, [{ op: 'set', id: 't-aaaaaa', field, to }], { base: 3, by: 'zoe', now: NOW });
    assert.equal(out.ok, false, `${field} is not a set's to change`);
    assert.match(out.reasons?.[0] ?? '', new RegExp(field));
    assert.equal(out.rev, 3);
    assert.deepEqual(out.file, undefined, 'nothing is handed back to write');
    assert.equal(f.plans[0].tasks[0].cat, 'edit', 'the file given is untouched');
  }
});

test('a set values its field by type: bad cat, sub, stage, status, owner, list are refused', () => {
  const f = file();
  for (const step of [
    { op: 'set', id: 't-aaaaaa', field: 'cat', to: 'cooking' },
    { op: 'set', id: 't-aaaaaa', field: 'sub', to: 'flying' },
    { op: 'set', id: 't-aaaaaa', field: 'stage', to: -1 },
    { op: 'set', id: 't-aaaaaa', field: 'status', to: 'finished' },
    { op: 'set', id: 't-aaaaaa', field: 'owner', to: 'nobody' },
    { op: 'set', id: 't-aaaaaa', field: 'checklist', to: 'three items' },
    { op: 'set', id: 't-aaaaaa', field: 'title', to: 12 },
    { op: 'set', id: 't-aaaaaa', field: 'tries', to: 1.5 },
    { op: 'set', id: 't-aaaaaa', field: 'review', to: 'yes' },
  ]) {
    const out = applyOps(f, [step], { base: 3, by: 'zoe', now: NOW });
    assert.equal(out.ok, false, `${step.field} of ${JSON.stringify(step.to)} is refused`);
  }
  /* the earlier refusals ran on a fresh copy of the file each: nothing above landed on f */
  const good = applyOps(f, [
    { op: 'set', id: 't-aaaaaa', field: 'cat', from: 'edit', to: 'sound' },
    { op: 'set', id: 't-aaaaaa', field: 'sub', to: 'mix' },
  ], { base: 3, now: NOW });
  assert.equal(good.ok, true, good.reasons?.[0] ?? 'a type with a sub of its own is taken');
  assert.equal(good.file.plans[0].tasks[0].cat, 'sound');
});

test('a mixed batch of a good step and a poisoning one leaves everything as it was', () => {
  const f = file();
  const out = applyOps(f, [
    { op: 'set', id: 't-aaaaaa', field: 'status', from: 'todo', to: 'doing' },
    { op: 'set', id: 't-bbbbbb', field: 'cat', to: 42 },
  ], { base: 3, by: 'zoe', now: NOW });
  assert.equal(out.ok, false);
  assert.equal(f.rev, 3);
  assert.equal(f.plans[0].tasks[0].status, 'todo');
});

test('an agent does not change a task\'s shape with a set: it proposes', () => {
  const f = file();
  for (const step of [
    { op: 'set', id: 't-aaaaaa', field: 'deps', to: ['t-bbbbbb'] },
    { op: 'set', id: 't-aaaaaa', field: 'prompt', to: 'my own prompt' },
    { op: 'set', id: 't-aaaaaa', field: 'title', to: 'renamed by the agent' },
    { op: 'set', id: 't-aaaaaa', field: 'cat', to: 'sound' },
  ]) {
    const out = applyOps(f, [step], { base: 3, by: 'agent-openfilm', now: NOW });
    assert.equal(out.ok, false, `${step.field} is not an agent's to set`);
    assert.match(out.reasons?.[0] ?? '', /propose/);
  }
  /* the same sets are the person's to make */
  const person = applyOps(f, [{ op: 'set', id: 't-aaaaaa', field: 'title', from: 'A', to: 'A (better)' }], { base: 3, now: NOW });
  assert.equal(person.ok, true);
  assert.equal(person.file.plans[0].tasks[0].title, 'A (better)');
  /* and the agent's progress fields stay open: why is one */
  const why = applyOps(f, [{ op: 'set', id: 't-aaaaaa', field: 'why', to: 'the render failed twice' }], { base: 3, by: 'agent-openfilm', now: NOW });
  assert.equal(why.ok, true);
  assert.equal(why.file.plans[0].tasks[0].why, 'the render failed twice');
});

test('the file a batch leaves reads back whole, or the batch is refused', () => {
  const f = file();
  f.plans[0].tasks[0].cat = 'edit';
  const out = applyOps(f, [{ op: 'set', id: 't-aaaaaa', field: 'status', from: 'todo', to: 'done' }], { base: 3, now: NOW });
  assert.equal(out.ok, true);
  const read = parseFile(stringify(out.file));
  assert.equal(read.plans[0].tasks[0].status, 'done');
  assert.equal(read.rev, 4);
});

test('an accepted edge proposal that would close a loop is refused, all or none', () => {
  const f = file();
  /* B waits on A; an ask to make A wait on B closes the loop the moment it is accepted */
  const ask = applyOps(f, [{ op: 'propose', proposal: { kind: 'edge', taskId: 't-aaaaaa', addDeps: ['t-bbbbbb'], by: 'zoe' } }], { base: 3, by: 'zoe', now: NOW });
  assert.equal(ask.ok, true);
  const id = ask.file.plans[0].proposals[0].id;
  const yes = applyOps(ask.file, [{ op: 'decide', proposal: id, accept: true }], { base: ask.rev, now: NOW });
  assert.equal(yes.ok, false);
  assert.match(yes.reasons?.[0] ?? '', /loop/);
  assert.equal(ask.file.plans[0].proposals.length, 1, 'the ask itself is untouched');
  const no = applyOps(ask.file, [{ op: 'decide', proposal: id, accept: false }], { base: ask.rev, now: NOW });
  assert.equal(no.ok, true, 'refusing it is always open to the person');
  assert.equal(no.file.plans[0].proposals.length, 0);
});

test('applyToFile takes the steps and writes the file; a stale structural batch writes nothing', async () => {
  const at = await mkdtemp('plan-applytofile-');
  try {
    mkdirSync(join(at, '.openfilm'), { recursive: true });
    writeFileSync(join(at, '.openfilm', 'plan.json'), stringify(file()));
    const ok = await applyToFile(at, [{ op: 'set', id: 't-aaaaaa', field: 'status', from: 'todo', to: 'doing' }], { by: 'zoe', now: NOW });
    assert.equal(ok.ok, true);
    assert.equal(ok.rev, 4);
    const read = await readFile(at);
    assert.equal(read?.rev, 4);
    assert.equal(read?.plans[0].tasks[0].status, 'doing');
    const stale = await applyToFile(at, [{ op: 'addTask', task: { title: 'New', cat: 'edit' } }], { base: 2, by: 'zoe', now: NOW });
    assert.equal(stale.ok, false);
    assert.equal(stale.stale, true);
    assert.equal((await readFile(at))?.rev, 4, 'a stale batch writes nothing');
    mkdirSync(join(at, 'empty-folder'), { recursive: true });
    const none = await applyToFile(join(at, 'empty-folder'), [{ op: 'set', id: 't-aaaaaa', field: 'status', to: 'done' }], {});
    assert.equal(none.ok, false);
    assert.match(none.reasons?.[0] ?? '', /no plan here yet/);
  } finally { rmSync(at, { recursive: true, force: true }); }
});

test('two processes that apply at once both land: the lock holds the read, the apply and the write', async () => {
  const at = await mkdtemp('plan-race-');
  try {
    mkdirSync(join(at, '.openfilm'), { recursive: true });
    writeFileSync(join(at, '.openfilm', 'plan.json'), stringify(file()));
    const apply = new URL('./apply.mjs', import.meta.url).href;
    const child = (/** @type {string} */ id, /** @type {string} */ title) => new Promise((done) => {
      const code = `
        const { applyToFile } = await import(process.argv[1]);
        const { readFile } = await import(process.argv[1].replace('apply.mjs', 'plan-core.mjs'));
        let said = '';
        for (let tries = 0; tries < 50 && !said; tries++) {
          const file = await readFile(process.argv[2]);
          const r = await applyToFile(process.argv[2],
            [{ op: 'addTask', task: { id: process.argv[3], title: process.argv[4], cat: 'edit' } }],
            { base: file ? file.rev : 0, by: 'agent-' + process.argv[3] });
          if (r.stale) { await new Promise((d) => setTimeout(d, 10)); continue; }
          said = JSON.stringify(r.ok ? { ok: true, rev: r.rev } : { ok: false, reasons: r.reasons });
        }
        console.log(said || '{"ok":false,"reasons":["gave up"]}');
      `;
      const kid = spawn(process.execPath, ['-e', code, apply, at, id, title], { stdio: ['ignore', 'pipe', 'inherit'] });
      let said = '';
      kid.stdout.on('data', (d) => { said += d; });
      kid.on('close', () => done(said.trim()));
    });
    const [a, b] = await Promise.all([child('t-nnnnnn', 'From A'), child('t-mmmmmm', 'From B')]);
    assert.match(a, /"ok":true/);
    assert.match(b, /"ok":true/);
    const after = await readFile(at);
    const ids = after?.plans[0].tasks.map((t) => t.id) ?? [];
    assert.ok(ids.includes('t-nnnnnn'), 'A\u0027s task is on the disk');
    assert.ok(ids.includes('t-mmmmmm'), 'B\u0027s task is on the disk too — nobody\u0027s write was lost');
        assert.equal(after?.rev, 5, 'the rev turned once per batch, both in');
  } finally { rmSync(at, { recursive: true, force: true }); }
});
