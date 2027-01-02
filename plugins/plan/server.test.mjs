// @ts-check
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import server, { notes } from './server.mjs';
import { parseFile, stringify } from './plan-core.mjs';

/** The routes against a studio that only remembers what it was told. */
const studio = /** @type {any} */ ({
  emit(/** @type {string} */ root, /** @type {unknown} */ what) { (studio.told[root] ??= []).push(JSON.stringify(what)); },
  told: /** @type {Record<string, string[]>} */ ({}),
});

const routes = server(studio);
const reqOf = (/** @type {unknown} */ body) => /** @type {any} */ ({
  async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body ?? {}), 'utf8'); },
});
const call = async (/** @type {string} */ route, /** @type {string} */ root, /** @type {unknown} */ body) =>
  routes[route]({ req: reqOf(body), url: new URL(`http://plugin${route.startsWith('GET') ? '/doc' : '/do'}?project=${encodeURIComponent(root)}`) });

const SEED = () => ({
  version: 1, rev: 5, mode: 'quick', autonomy: 'step', current: 'p-aaaaaa',
  plans: [{
    id: 'p-aaaaaa', title: 'Main', stages: ['prep', 'post'], brief: { style: '', pace: '', tech: '', plan: '', notes: '' },
    tasks: [
      { id: 't-aaaaaa', title: 'A', cat: 'edit', sub: 'rough', stage: 0, status: 'todo', deps: [] },
      { id: 't-bbbbbb', title: 'B', cat: 'edit', sub: 'fine', stage: 1, status: 'todo', deps: ['t-aaaaaa'] },
    ],
  }],
  runs: [],
});

const seedFolder = () => {
  const root = mkdtempSync(join(tmpdir(), 'plan-server-'));
  mkdirSync(join(root, '.openfilm'), { recursive: true });
  writeFileSync(join(root, '.openfilm', 'plan.json'), stringify(SEED()));
  return root;
};

test('the routes answer a small plan: doc, apply, plan make, show, rename, delete, view', async () => {
  const root = seedFolder();
  studio.told[root] = [];
  try {
    /* the doc is the file and the view */
    const doc = await call('GET /doc', root, {});
    assert.equal(doc.ok, true);
    assert.equal(doc.file.rev, 5);
    assert.ok(doc.view, 'the view comes with the doc');

    /* steps are taken, the file written, the pages told */
    const applied = await call('POST /apply', root, { ops: [{ op: 'set', id: 't-aaaaaa', field: 'status', from: 'todo', to: 'doing' }], base: 5, by: 'zoe' });
    assert.equal(applied.ok, true, JSON.stringify(applied.reasons));
    assert.equal(applied.rev, 6);
    assert.equal(parseFile(readFileSync(join(root, '.openfilm', 'plan.json'), 'utf8')).plans[0].tasks[0].status, 'doing');
    assert.equal(studio.told[root].length, 1, 'the open pages were told once');

    /* a plan made from a body lands and is shown */
    await call('POST /plan', root, { plan: { id: 'p-bbbbbb', title: 'Other', stages: ['prep'], tasks: [{ title: 'C', cat: 'plan' }] } });
    const shown = await call('POST /show', root, { id: 'p-bbbbbb' });
    assert.equal(shown.ok, true, JSON.stringify(shown.reasons));
    assert.equal((await call('GET /doc', root, {})).file.current, 'p-bbbbbb');

    /* a plan is renamed, then taken out */
    const renamed = await call('POST /plan/rename', root, { id: 'p-bbbbbb', title: 'Other name' });
    assert.equal(renamed.ok, true);
    assert.equal((await call('GET /doc', root, {})).file.plans.find((/** @type {{ id: string }} */ p) => p.id === 'p-bbbbbb').title, 'Other name');
    const deleted = await call('POST /plan/delete', root, { id: 'p-bbbbbb' });
    assert.equal(deleted.ok, true);
    assert.equal((await call('GET /doc', root, {})).file.plans.length, 1);

    /* how the board is looked at is kept out of rev */
    const viewed = await call('POST /view', root, { view: { zoom: 2 } });
    assert.equal(viewed.ok, true);
    const doc2 = await call('GET /doc', root, {});
    assert.equal(doc2.view.zoom, 2);
    assert.equal(doc2.file.rev, 9, 'the view is not in rev (show was a noop: the plan made was current already)');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a bad ask is a 400, not a server fault: a body that names no plan, no view', async () => {
  const root = seedFolder();
  try {
    await assert.rejects(call('POST /plan', root, { plan: { id: 'nope' } }), (/** @type {{ status?: number }} */ e) => e.status === 400);
    await assert.rejects(call('POST /plan', root, {}), (/** @type {{ status?: number }} */ e) => e.status === 400);
    await assert.rejects(call('POST /view', root, {}), (/** @type {{ status?: number }} */ e) => e.status === 400);
    const steps = await call('POST /apply', root, {});
    assert.equal(steps.ok, false, 'no steps is a plain refusal, the caller\u0027s to read');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the notes hook tells the line once per revision, again after it was said', () => {
  const root = mkdtempSync(join(tmpdir(), 'plan-server-'));
  mkdirSync(join(root, '.openfilm'), { recursive: true });
  const goal = SEED();
  goal.mode = 'goal';
  writeFileSync(join(root, '.openfilm', 'plan.json'), stringify(goal));
  try {
    const first = notes.for(root, 'agent-x');
    assert.ok(first, 'a line for the goal-mode agent');
    assert.match(first.line, /Plan 0\/2 done/);
    assert.equal(notes.for(root, 'agent-x')?.id, first.id, 'the same note until it is said (the kernel passes it on)');
    assert.equal(notes.said(first.id), true, 'the note said is known');
    assert.equal(notes.said(first.id), false, 'and only once');
    assert.equal(notes.for(root, 'agent-x'), null, 'once said, the same revision is not told again');
    /* a move of the plan is a new note */
    const moved = parseFile(readFileSync(join(root, '.openfilm', 'plan.json'), 'utf8'));
    moved.rev += 1;
    writeFileSync(join(root, '.openfilm', 'plan.json'), stringify(moved));
    const next = notes.for(root, 'agent-x');
    assert.ok(next, 'a new revision is a new note');
    assert.notEqual(next.id, first.id);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
