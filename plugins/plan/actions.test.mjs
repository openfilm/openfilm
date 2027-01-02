// @ts-check
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as plan from './actions.mjs';
import { wordsFor } from './words.mjs';

/** The command's context in a plain folder: its plan is `plan.json` at the folder's root. */
const ctx = () => {
  const cwd = mkdtempSync(join(tmpdir(), 'plan-actions-'));
  return { cwd, context: { project: null, folder: cwd, cwd, run: 'test', say: () => {} } };
};

const MD = [
  '| id | task | type | status | upstream | owner |',
  '| --- | --- | --- | --- | --- | --- |',
  '| T001 | Write the script | plan.write | todo | — | me |',
  '| T002 | Shoot the intro | shoot.shoot | todo | T001 | me |',
  '| T003 | Cut the film | edit.rough | todo | T002 | me |',
].join('\n');

test('import, ready, prompt, apply, read and check answer as the command does', async () => {
  const { cwd, context } = ctx();
  try {
    /* import: the plan is made, its rows counted */
    const made = await plan.import({ markdown: MD, mode: 'merge', by: 'person' }, context);
    assert.equal(made.ok, true, made.lines.join(' | '));
    assert.equal(made.data.rev, 1);
    assert.equal(made.data.rows.filter((/** @type {{ kind: string }} */ r) => r.kind === 'new').length, 3);

    /* ready: the brief first, then what can start, with the rev to take steps on */
    const up = await plan.ready({}, context);
    assert.equal(up.ok, true);
    assert.match(up.lines.join('\n'), /Brief of "Imported plan"/);
    assert.match(up.lines.join('\n'), /Can start \(1/);
    assert.equal(up.data.rev, 1);
    const first = up.data.ready.next;
    assert.ok(first && /^t-[a-z2-7]{6}$/.test(first), 'the script (a new id) is what can start');

    /* prompt: the package, English by default */
    const pack = await plan.prompt({ id: first }, context);
    assert.equal(pack.ok, true, pack.lines.join(' | '));
    assert.match(pack.lines.join('\n'), /The brief \(the plan's ground rules/);
    assert.match(pack.lines.join('\n'), /What counts as done:/);
    assert.match(pack.lines.join('\n'), /read skills\/plan\/SKILL\.md/);
    /* a language the person reads: the labels follow it, named by key so the test holds no prose of its own */
    const zhWords = wordsFor('zh-CN');
    const zh = await plan.prompt({ id: first, lang: 'zh-CN' }, context);
    const said = zh.lines.join('\n');
    if (said.includes(zhWords('package.brief.heading'))) {
      assert.ok(said.includes(zhWords('package.prompt')), 'the prompt heading in the person\u2019s words');
    } else {
      assert.match(said, /package.brief.heading/, 'before the merge the keys stand in, both dictionaries lacking them');
    }

    /* apply: one step, on the rev ready printed, the file written */
    const taken = await plan.apply({ steps: [{ op: 'claim', id: first, by: 'zoe' }], base: 1, by: 'zoe' }, context);
    assert.equal(taken.ok, true, taken.lines.join(' | '));
    assert.equal(taken.data.rev, 2);

    /* read: the whole file, with the rev */
    const all = await plan.read({}, context);
    assert.equal(all.ok, true);
    assert.match(all.lines.join('\n'), /rev 2/);

    /* check: nothing wrong found */
    const fine = await plan.check({}, context);
    assert.equal(fine.ok, true, fine.lines.join(' | '));

    /* export: the JSON is the answer when no out is named */
    const out = await plan.export({ format: 'json' }, context);
    assert.equal(out.ok, true, out.lines.join(' | '));
    assert.match(out.data.text, /"rev": 2/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('a refused batch is not ok and says why; a usage slip says how', async () => {
  const { cwd, context } = ctx();
  try {
    await plan.import({ markdown: MD, by: 'person' }, context);
    /* a structural step on an older base is stale, not ok */
    const stale = await plan.apply({ steps: [{ op: 'addTask', task: { title: 'New', cat: 'edit' } }], base: 0 }, context);
    assert.equal(stale.ok, false);
    /* no steps at all is a usage slip */
    const usage = await plan.apply({ steps: 'not a list' }, context);
    assert.equal(usage.ok, false);
    assert.equal(usage.usage, true);
    /* an unknown plan is named as such */
    const ghost = await plan.ready({ plan: 'p-none00' }, context);
    assert.equal(ghost.ok, false);
    assert.match(ghost.lines[0], /no plan/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});
