// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkPlan } from './check.mjs';

/** A plan of tasks: [id, deps, status]. */
const plan = (/** @type {Record<string, { deps?: string[], status?: string }>} */ tasks) => ({
  title: 'Main',
  stages: ['prep', 'post'],
  brief: { style: '', pace: '', tech: '', plan: '', notes: '' },
  tasks: Object.entries(tasks).map(([id, t]) => ({ id, title: id, cat: 'edit', stage: 0, status: t.status ?? 'todo', deps: t.deps ?? [] })),
});

test('a plan in good shape has no problems', () => {
  const { problems } = checkPlan(plan({ a: {}, b: { deps: ['a'] }, c: { deps: ['b'] } }));
  assert.deepEqual(problems, []);
});

test('a loop is named, around the loop', () => {
  const { problems } = checkPlan(plan({ a: { deps: ['c'] }, b: { deps: ['a'] }, c: { deps: ['b'] } }));
  assert.equal(problems.length, 1);
  assert.equal(problems[0].kind, 'cycle');
  assert.equal(problems[0].ids.length, 3);
  assert.match(problems[0].text, /wait on each other/);
});

test('a wire to a task that is not there is dangling', () => {
  const { problems } = checkPlan(plan({ a: {}, b: { deps: ['a', 't-ghost0'] } }));
  assert.equal(problems.length, 1);
  assert.equal(problems[0].kind, 'dangling');
  assert.deepEqual(problems[0].ids, ['b', 't-ghost0']);
});

test('a task behind a stuck one can never start', () => {
  const { problems } = checkPlan(plan({ a: { status: 'stuck' }, b: { deps: ['a'] }, c: { deps: ['b'] } }));
  const stuck = problems.find((p) => p.kind === 'unreachable');
  assert.ok(stuck);
  assert.deepEqual(stuck.ids, ['b', 'c']);
  assert.match(stuck.text, /never start/);
});

test('a task behind a loop can never start either, but the loop members are the cycle\'s', () => {
  const { problems } = checkPlan(plan({ a: { deps: ['b'] }, b: { deps: ['a'] }, c: { deps: ['a'] } }));
  const loop = problems.find((p) => p.kind === 'cycle');
  const behind = problems.find((p) => p.kind === 'unreachable');
  assert.ok(loop);
  assert.ok(behind);
  assert.deepEqual(behind.ids, ['c'], 'only the task behind the loop, not the loop\'s own');
});

test('the same id on two tasks is a dup', () => {
  const { problems } = checkPlan({
    title: 'Main',
    stages: ['prep'],
    brief: { style: '', pace: '', tech: '', plan: '', notes: '' },
    tasks: [
      { id: 't-aaaaaa', title: 'one', cat: 'edit', stage: 0, status: 'todo', deps: [] },
      { id: 't-aaaaaa', title: 'two', cat: 'edit', stage: 0, status: 'todo', deps: [] },
    ],
  });
  assert.equal(problems.length, 1);
  assert.equal(problems[0].kind, 'dup');
  assert.deepEqual(problems[0].ids, ['t-aaaaaa']);
});

test('everything wrong at once is said, each kind once', () => {
  const { problems } = checkPlan({
    title: 'Main',
    stages: ['prep'],
    brief: { style: '', pace: '', tech: '', plan: '', notes: '' },
    tasks: [
      { id: 't-aaaaaa', title: 'loop1', cat: 'edit', stage: 0, status: 'todo', deps: ['t-bbbbbb'] },
      { id: 't-bbbbbb', title: 'loop2', cat: 'edit', stage: 0, status: 'todo', deps: ['t-aaaaaa'] },
      { id: 't-cccccc', title: 'dangling', cat: 'edit', stage: 0, status: 'todo', deps: ['t-ghost0'] },
      { id: 't-dddddd', title: 'behind stuck', cat: 'edit', stage: 0, status: 'todo', deps: ['t-stuck0'] },
      { id: 't-stuck0', title: 'stuck', cat: 'edit', stage: 0, status: 'stuck', deps: [] },
    ],
  });
  const kinds = problems.map((p) => p.kind).sort();
  assert.deepEqual(kinds, ['cycle', 'dangling', 'unreachable']);
});
