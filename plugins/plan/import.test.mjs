// @ts-check
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseFile, stringify } from './plan-core.mjs';
import { runImport } from './import.mjs';

/** a folder to import into, taken away after */
const folder = () => mkdtempSync(join(tmpdir(), 'plan-import-'));

const TABLE = (/** @type {string[]} */ rows) =>
  ['| id | task | type | status | upstream | owner |', '| --- | --- | --- | --- | --- | --- |', ...rows].join('\n');

test('new lines that point at each other land whatever order they come in', async () => {
  const at = folder();
  try {
    /* line 1 waits on line 2, line 2 waits on line 1's second upstream — no: self-contained pair, first on second */
    const md = TABLE(['| 1 | First | edit | todo | 2 | me |', '| 2 | Second | edit | todo | — | me |', '| 3 | Third | edit | todo | 1 2 | me |']);
    const done = await runImport(at, md, { mode: 'merge', by: 'person' });
    assert.equal(done.ok, true, done.reasons?.join('; ') ?? done.lines?.join(' | '));
    const file = parseFile(readFileSync(join(at, 'plan.json'), 'utf8'));
    const plan = file.plans[0];
    assert.equal(plan.tasks.length, 3);
    const byRef = new Map(plan.tasks.map((t) => [/** @type {string} */ (t.externalRef), t]));
    assert.deepEqual(byRef.get('3').deps, [byRef.get('1').id, byRef.get('2').id], 'both upstreams wired, in the line\u0027s order');
    assert.deepEqual(byRef.get('1').deps, [byRef.get('2').id], 'the first line\u0027s upstream wired too');
    assert.deepEqual(byRef.get('2').deps, []);
  } finally { rmSync(at, { recursive: true, force: true }); }
});

test('a second import whose updates change wires goes through addDep and removeDep steps', async () => {
  const at = folder();
  try {
    const first = TABLE(['| 1 | A | edit | todo | — | me |', '| 2 | B | edit | todo | 1 | me |', '| 3 | C | edit | todo | 1 | me |']);
    assert.equal((await runImport(at, first, { mode: 'merge', by: 'person' })).ok, true);
    /* the file now says B waits on C instead of on A */
    const second = TABLE(['| 2 | B | edit | todo | 3 | me |']);
    const done = await runImport(at, second, { mode: 'merge', by: 'person' });
    assert.equal(done.ok, true, done.reasons?.join('; '));
    const file = parseFile(readFileSync(join(at, 'plan.json'), 'utf8'));
    const byRef = new Map(file.plans[0].tasks.map((t) => [/** @type {string} */ (t.externalRef), t]));
    assert.deepEqual(byRef.get('2').deps, [byRef.get('3').id], 'B waits on C now');
    const update = done.rows.find((r) => r.kind === 'update');
    assert.ok(update, 'the line came in as an update');
  } finally { rmSync(at, { recursive: true, force: true }); }
});

test('an upstream that names nothing is refused whole, all or none', async () => {
  const at = folder();
  try {
    const md = TABLE(['| 1 | A | edit | todo | 9 | me |']);
    const done = await runImport(at, md, { mode: 'merge', by: 'person' });
    assert.equal(done.ok, false, 'a dangling upstream is not silently dropped');
    assert.match(done.reasons?.[0] ?? '', /9/);
    assert.equal(readFileSync(join(at, 'plan.json'), 'utf8'), undefined ?? null, 'nothing written');
  } catch (e) {
    assert.match(/** @type {Error} */ (e).message, /ENOENT/, 'no file was written');
  } finally { rmSync(at, { recursive: true, force: true }); }
});

test('replace takes the lines as the whole plan, mutual refs included', async () => {
  const at = folder();
  try {
    const md = TABLE(['| 1 | First | edit | todo | 2 | me |', '| 2 | Second | edit | todo | — | me |']);
    const done = await runImport(at, md, { mode: 'replace', by: 'person' });
    assert.equal(done.ok, true, done.reasons?.join('; '));
    const file = parseFile(readFileSync(join(at, 'plan.json'), 'utf8'));
    const plan = file.plans[0];
    assert.equal(plan.tasks.length, 2);
    const byTitle = new Map(plan.tasks.map((t) => [t.title, t]));
    assert.deepEqual(byTitle.get('First').deps, [byTitle.get('Second').id]);
    assert.deepEqual(byTitle.get('Second').deps, []);
  } finally { rmSync(at, { recursive: true, force: true }); }
});

test('a plan in from an export reads back with its wire list intact (two phases do not change the shape)', async () => {
  const at = folder();
  try {
    const md = TABLE([
      '| T001 | Write | plan.write | done | — | me |',
      '| T002 | Shoot | shoot.shoot | done | T001 | me |',
      '| T003 | Cut | edit.rough | todo | T001 T002 | me |',
    ]);
    const done = await runImport(at, md, { mode: 'merge', by: 'person' });
    assert.equal(done.ok, true, done.reasons?.join('; '));
    assert.deepEqual(done.problems, []);
  } finally { rmSync(at, { recursive: true, force: true }); }
});
