// @ts-check
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  emptyFile, newId, newPlanId, parseFile, readFile, readFileNow, writeFile, readView, writeView, taskOf, planOf,
  filePathOf, PLAN_PATH,
} from './plan-core.mjs';

/** A folder to work in, taken away after. */
const folder = (/** @type {string} */ name) => {
  const at = mkdtempSync(join(tmpdir(), `plan-${name}-`));
  return at;
};

const TEXT = JSON.stringify({
  version: 1,
  rev: 2,
  mode: 'goal',
  autonomy: 'human',
  current: 'p-aaaaaa',
  plans: [{
    id: 'p-aaaaaa',
    title: 'Main',
    stages: ['prep', 'post'],
    brief: { style: 'noir' },
    tasks: [
      { id: 't-aaaaaa', title: 'A', cat: 'edit' },
      { id: 't-bbbbbb', title: 'B', cat: 'sound', sub: 'no-such-sub', stage: 9, status: 'doing' },
    ],
    proposals: [{ kind: 'prompt', taskId: 't-aaaaaa', by: 'zoe', text: 'x' }],
  }],
});

test('a new id is t- or p- and six base32 characters, and never repeats soon', () => {
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const id = newId();
    assert.match(id, /^t-[a-z2-7]{6}$/);
    assert.ok(!seen.has(id));
    seen.add(id);
  }
  assert.match(newPlanId(), /^p-[a-z2-7]{6}$/);
});

test('the empty file stands', () => {
  assert.deepEqual(emptyFile(), { version: 1, rev: 0, mode: 'quick', autonomy: 'step', plans: [], current: '', runs: [] });
});

test('parseFile fills defaults and keeps what is said', () => {
  const file = parseFile(TEXT);
  assert.equal(file.version, 1);
  assert.equal(file.rev, 2);
  assert.equal(file.mode, 'goal');
  assert.equal(file.autonomy, 'human');
  assert.equal(file.runs.length, 0);
  const [taskA, taskB] = file.plans[0].tasks;
  assert.equal(taskA.sub, 'rough', 'a missing sub takes the type\'s first');
  assert.equal(taskA.stage, 0);
  assert.equal(taskA.status, 'todo');
  assert.deepEqual(taskA.deps, []);
  assert.equal(taskB.sub, 'voice', 'an unknown sub falls back to the type\'s first');
  assert.equal(taskB.stage, 9, 'a stage the plan has no band for is kept');
  assert.equal(file.plans[0].brief.style, 'noir');
  assert.equal(file.plans[0].brief.pace, '', 'an unsaid brief field is empty');
  assert.equal(file.plans[0].proposals[0].id.length > 0, true, 'a proposal without an id gets one');
  assert.equal(file.current, 'p-aaaaaa');
});

test('parseFile gives current the first plan when nothing is named', () => {
  const file = parseFile(JSON.stringify({ version: 1, plans: [{ id: 'p-aaaaaa', tasks: [] }] }));
  assert.equal(file.current, 'p-aaaaaa');
  assert.deepEqual(file.plans[0].stages, ['prep', 'footage', 'post', 'deliver'], 'the default stage bands');
  assert.equal(file.plans[0].title, 'Untitled plan');
});

test('parseFile throws with the first line saying what is wrong', () => {
  assert.throws(() => parseFile('not json'), /not JSON/);
  assert.throws(() => parseFile('{}'), /plans is a list/);
  assert.throws(() => parseFile(JSON.stringify({ version: 7, plans: [] })), /version 1/);
  assert.throws(() => parseFile(TEXT.replace('"edit"', '"cutting"')), /task 1: cat is one of/);
  assert.throws(() => parseFile(TEXT.replace('"t-aaaaaa"', '"7"')), /task 1: id is t-/);
  assert.throws(() => parseFile(TEXT.replace('"doing"', '"closed"')), /task 2: status is one of/);
});

test('a plain folder keeps its plan at its root, a project\'s under .openfilm', async () => {
  const plain = folder('plain');
  assert.equal(await readFile(plain), null);
  assert.equal(filePathOf(plain), join(plain, 'plan.json'));
  const file = parseFile(TEXT);
  await writeFile(plain, file);
  const back = await readFile(plain);
  assert.equal(back.rev, 2);
  assert.equal(back.plans[0].tasks.length, 2);
  assert.equal(filePathOf(plain), join(plain, 'plan.json'), 'still at the root after the first write');
  rmSync(plain, { recursive: true, force: true });
});

test('a project folder (its .openfilm) takes the file in', async () => {
  const project = folder('project');
  mkdirSync(join(project, '.openfilm'));
  writeFileSync(join(project, '.openfilm', 'id'), 'test-id\n');
  assert.equal(filePathOf(project), join(project, PLAN_PATH));
  const file = parseFile(TEXT);
  await writeFile(project, file);
  assert.ok(readFileSync(join(project, '.openfilm', 'plan.json'), 'utf8').includes('"rev": 2'));
  assert.equal(await readFileNow(project)?.rev, 2);
  rmSync(project, { recursive: true, force: true });
});

test('an existing .openfilm/plan.json is read wherever it is', async () => {
  const at = folder('either');
  mkdirSync(join(at, '.openfilm'));
  writeFileSync(join(at, '.openfilm', 'plan.json'), TEXT);
  const file = await readFile(at);
  assert.equal(file.rev, 2);
  assert.equal(filePathOf(at), join(at, PLAN_PATH));
  rmSync(at, { recursive: true, force: true });
});

test('a broken plan file throws with its path first, so nothing writes over it', async () => {
  const at = folder('broken');
  writeFileSync(join(at, 'plan.json'), '{ nope');
  await assert.rejects(() => readFile(at), /plan\.json.*not JSON/);
  rmSync(at, { recursive: true, force: true });
});

test('the view is kept out of the plan file, and falls back field by field', async () => {
  const at = folder('view');
  assert.deepEqual(await readView(at), {
    collapsed: false, zoom: 1, pan: { x: 0, y: 0 }, yBias: {}, outline: false, minimap: true,
    critical: false, hand: false, filter: 'all', catFilter: [],
  });
  await writeView(at, { ...(await readView(at)), collapsed: true, zoom: 1.5, yBias: { 't-aaaaaa': 24, gone: 'x' } });
  const view = await readView(at);
  assert.equal(view.collapsed, true);
  assert.equal(view.zoom, 1.5);
  assert.deepEqual(view.yBias, { 't-aaaaaa': 24 }, 'a bias that is not a number is dropped');
  writeFileSync(join(at, 'plan-view.json'), '{ broken');
  assert.deepEqual(await readView(at), {
    collapsed: false, zoom: 1, pan: { x: 0, y: 0 }, yBias: {}, outline: false, minimap: true,
    critical: false, hand: false, filter: 'all', catFilter: [],
  }, 'a broken view falls back to the defaults');
  rmSync(at, { recursive: true, force: true });
});

test('a plan is found by id, by title, or is the current one; a task with its plan', () => {
  const file = parseFile(TEXT);
  assert.equal(planOf(file, 'p-aaaaaa').title, 'Main');
  assert.equal(planOf(file, 'Main').id, 'p-aaaaaa');
  assert.equal(planOf(file, 'main').id, 'p-aaaaaa');
  assert.equal(planOf(file, undefined).id, 'p-aaaaaa');
  assert.equal(planOf(file, 'nope'), null);
  const found = taskOf(file, 't-bbbbbb');
  assert.equal(found.plan.id, 'p-aaaaaa');
  assert.equal(found.task.title, 'B');
  assert.equal(taskOf(file, 't-ghost0'), null);
  assert.equal(taskOf(file, 't-cccccc', 'p-bbbbbb'), null);
});
