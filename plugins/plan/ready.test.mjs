// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readyOf } from './ready.mjs';

/** A plan of tasks; each row: [id, status, deps, extras]. The brief is a plan field, never a task. */
const plan = (/** @type {Record<string, { status?: string, deps?: string[], priority?: number, startsAt?: string, review?: boolean, blocksDownstream?: boolean, resources?: string[], outputs?: string[], proposed?: boolean, autoAccepted?: boolean, why?: string }>} */ tasks, /** @type {Record<string, unknown>} */ brief) => ({
  title: 'Main',
  stages: ['prep', 'post'],
  brief: { style: 'hand-drawn', pace: 'slow', tech: '', plan: '', notes: '', ...brief },
  tasks: Object.entries(tasks).map(([id, t]) => ({ id, title: id, cat: 'edit', stage: 0, status: 'todo', deps: [], ...t })),
});

const LATER = '3000-01-01T00:00:00.000Z';
const PAST = '2000-01-01T00:00:00.000Z';

test('a task is ready when its deps are done, todo itself, and its time has come', () => {
  const p = plan({
    a: { status: 'done' },
    b: { deps: ['a'] },
    c: { deps: ['b'] },
    d: { startsAt: LATER },
    e: { startsAt: PAST },
  });
  const ready = readyOf(p);
  assert.deepEqual(ready.ready, ['b', 'e']);
  assert.equal(ready.next, 'b');
  assert.equal(ready.progress.done, 1);
  assert.equal(ready.progress.total, 5);
});

test('a review holds its downstream until the person says yes, unless the task does not block', () => {
  const p = plan({
    a: { status: 'review' },
    b: { deps: ['a'] },
    c: { status: 'review', blocksDownstream: false },
    d: { deps: ['c'] },
  });
  const ready = readyOf(p);
  assert.deepEqual(ready.ready, ['d']);
  assert.ok(!ready.ready.includes('b'));
});

test('a task blocked by a stuck dep says what blocks it', () => {
  const p = plan({
    a: { status: 'stuck', why: 'the footage is missing' },
    b: { deps: ['a'] },
    c: { deps: ['b'] },
  });
  const ready = readyOf(p);
  assert.deepEqual(ready.blockedBy, { b: ['a'], c: ['a'] });
  assert.equal(ready.warning !== null, true);
  assert.equal(ready.ready.length, 0);
});

test('parallel groups keep tasks that share a timeline apart', () => {
  const p = plan({
    main1: { outputs: ['film.html'] },
    main2: { outputs: ['film.html'] },
    part1: { outputs: ['timelines/Part1/film.html'] },
    part2: { outputs: ['timelines/Part2/film.html'] },
  });
  const ready = readyOf(p);
  assert.equal(ready.ready.length, 4);
  /* the invariant: no group names the same resource twice — the two main-timeline tasks never share one */
  const withMain1 = ready.parallel.find((g) => g.includes('main1'));
  const withMain2 = ready.parallel.find((g) => g.includes('main2'));
  assert.ok(withMain1 && withMain2);
  assert.ok(!withMain1.includes('main2'), 'two tasks on the main timeline never share a group');
  assert.ok(!withMain2.includes('main1'));
  /* two tasks on different timelines can share a group (greedy), and always share nothing with their groupmates */
  const withPart1 = ready.parallel.find((g) => g.includes('part1'));
  assert.ok(withPart1, 'part1 is grouped');
  assert.deepEqual(withPart1.filter((id) => id === 'main2'), [], 'part1 never groups with the main timeline');
});

test('next takes the critical path first, then priority, then the shallowest layer, then the id', () => {
  /* every ready task's deps are done, so the chains tie on weight; the plan's order picks the chain's end (k),
     and being on it beats a higher priority */
  const p = plan({
    s: { status: 'done' },
    k: { deps: ['s'] },
    z: { deps: ['s'], priority: 9 },
  });
  const ready = readyOf(p);
  assert.equal(ready.next, 'k');
  assert.deepEqual(ready.ready, ['k', 'z']);
});

test('priority breaks what the critical path leaves, then the layer, then the id', () => {
  const p = plan({
    s: { status: 'done' },
    d2: { status: 'done', deps: ['s'] },
    k: { deps: ['s'] },
    q: { deps: ['d2'] },
    p: { deps: ['d2'], priority: 5 },
  });
  const ready = readyOf(p);
  /* k ends the critical chain; p outranks q; both are deeper than k but priority only splits the rest */
  assert.deepEqual(ready.ready, ['k', 'p', 'q']);
});

test('the id breaks a full tie, whichever way the plan lists them', () => {
  const p = plan({
    c: {},
    a: {},
    b: {},
  });
  const ready = readyOf(p);
  assert.deepEqual(ready.ready, ['c', 'a', 'b']);
});

test('the brief is not a task: never counted, never ready', () => {
  const p = plan({ a: {} }, { style: 'noir' });
  const ready = readyOf(p);
  assert.equal(ready.progress.total, 1);
  assert.equal(ready.counts.todo, 1);
});

test('a proposed task is counted but cannot start and is out of the progress', () => {
  const p = plan({
    a: {},
    gone: { title: 'a new one', proposed: true },
  });
  const ready = readyOf(p);
  assert.equal(ready.counts.proposed, 1);
  assert.equal(ready.progress.total, 1);
  assert.deepEqual(ready.ready, ['a']);
});

test('a done task someone accepted for the agent is to look back over', () => {
  const p = plan({ a: { status: 'done', autoAccepted: true } });
  const ready = readyOf(p);
  assert.equal(ready.counts.retro, 1);
  assert.equal(ready.counts.done, 1);
});

test('work left but nothing ready warns', () => {
  const p = plan({ a: { status: 'stuck' }, b: { deps: ['a'] } });
  const ready = readyOf(p);
  assert.equal(ready.ready.length, 0);
  assert.equal(typeof ready.warning, 'string');
});

test('everything done says so and warns about nothing', () => {
  const p = plan({ a: { status: 'done' } });
  const ready = readyOf(p);
  assert.equal(ready.next, null);
  assert.equal(ready.warning, null);
  assert.equal(ready.progress.done, 1);
});
