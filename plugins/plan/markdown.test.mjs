// @ts-check
/**
 * Markdown round trip: what toMarkdown writes, parseMarkdown reads back — ids (as refs), titles, types, statuses,
 * upstreams, owners, prompts, acceptance lines; an unknown status is an error, never guessed; the diff marks new /
 * update / same / conflict. Fixtures live here as test data (plain objects, no disk). Every expected word is read
 * from the plugin's zh-CN dictionary (this file holds no prose of its own), so the test runs against the real words.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toMarkdown, parseMarkdown, diffImport, acceptanceOf, resolveDeps } from './markdown.mjs';
import { demoFile } from './demo.mjs';
import baseZh from './i18n/zh-CN.json' with { type: 'json' };
import contentZh from './i18n/zh-CN.json' with { type: 'json' };

/** The plugin's words, zh-CN: what the workbench's words() answers (the prefix already applied). */
const words = (key, vars) => {
  const inTree = (root) => key.split('.').reduce((a, x) => (a == null ? a : a[x]), root);
  let s = inTree(baseZh) ?? inTree(contentZh) ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = String(s).replaceAll(`{${k}}`, String(v));
  return s;
};

/** The demo board's prose, straight from the dictionary (`demo.tasks.<key>`). */
const D = contentZh.demo;
const file = demoFile(words);
const board = file.plans[0];

/** A table row as the export writes it. */
const row = (ref, title, type, status, upstream, owner) =>
  `| ${ref} | ${title} | ${type} | ${status} | ${upstream} | ${owner} |`;

test('the demo board has its shape: 18 tasks, 23 wires, the statuses and refs it is known by', () => {
  assert.equal(board.tasks.length, 18);
  assert.equal(board.tasks.reduce((n, t) => n + t.deps.length, 0), 23);
  const count = (s) => board.tasks.filter((t) => t.status === s).length;
  assert.deepEqual(
    { done: count('done'), doing: count('doing'), stuck: count('stuck'), review: count('review'), todo: count('todo') },
    { done: 7, doing: 1, stuck: 1, review: 1, todo: 8 },
  );
  assert.equal(board.title, D.planTitle);
  assert.deepEqual(board.stages, [baseZh.stage.prep, baseZh.stage.footage, baseZh.stage.post, baseZh.stage.deliver]);
  const refs = board.tasks.filter((t) => t.externalRef).map((t) => t.externalRef);
  assert.equal(refs[0], 'T001');
  assert.equal(refs[refs.length - 1], 'T017');
  assert.ok(refs.every((r) => /^T\d{3}$/.test(r)), 'every ref is a table number');
  // every piece of prose names its key: nothing hardcoded in the module
  assert.equal(board.tasks.find((t) => t.id === 't-script').title, D.tasks.script.title);
  assert.equal(board.tasks.find((t) => t.id === 't-intros').why, D.tasks.intros.why);
  assert.ok(board.tasks.every((t) => t.prompt && t.prompt.length > 0), 'every task carries its prompt');
});

test('round trip: export the demo board and read it back, ids and words intact', () => {
  const { md, mermaid } = toMarkdown(file, board, { words });
  const agent = contentZh.md.owner.agent;
  // the header names the columns in the person's words, the fine cut's row reads as the board has it
  assert.ok(md.includes(row(words('md.header.id'), words('md.header.task'), words('md.header.type'), words('md.header.status'), words('md.header.upstream'), words('md.header.owner'))));
  assert.ok(md.includes(row('T001', D.tasks.script.title, baseZh.sub.plan.write, baseZh.status.done, '—', '')));
  assert.ok(md.includes(row('T006', D.tasks.finals.title, baseZh.sub.edit.fine, baseZh.status.doing, 'T005', agent)));
  assert.ok(md.includes(`## T006 ${D.tasks.finals.title}`));
  assert.ok(md.includes(`- [x] ${D.tasks.finals.a1}`));
  assert.ok(md.includes(`- [ ] ${D.tasks.finals.a3}`));
  assert.ok(md.includes('```prompt\n' + D.tasks.finals.prompt));
  assert.match(md, /```mermaid\nflowchart LR\n( {2}T\d+ --> T\d+\n)+/);
  assert.ok(md.includes('  T005 --> T006\n'));

  // the flowchart on its own carries the same ids
  assert.match(mermaid, /^flowchart LR/);
  assert.ok(mermaid.includes('T001 --> T002'));
  assert.ok(mermaid.includes('T016 --> T017'));

  const parsed = parseMarkdown(md);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.plan.tasks.length, board.tasks.length);
  for (const [i, task] of parsed.plan.tasks.entries()) {
    const was = board.tasks[i];
    assert.equal(task.ref, was.externalRef ?? was.id, 'the ref is the number on the board');
    assert.equal(task.title, was.title);
    assert.equal(task.cat, was.cat);
    assert.equal(task.sub, was.sub);
    assert.equal(task.status, was.status);
    assert.equal(task.owner, was.owner ?? undefined);
    const wantDeps = was.deps.map((d) => board.tasks.find((t) => t.id === d)?.externalRef ?? d);
    assert.deepEqual(task.deps, wantDeps);
    if (was.prompt) assert.equal(task.prompt, was.prompt);
    if (was.acceptance?.length) assert.deepEqual(task.acceptance, was.acceptance.map((a) => a.text));
  }
});

test('round trip re-imports as `same` across the board', () => {
  const { md } = toMarkdown(file, board, { words });
  const parsed = parseMarkdown(md);
  const rows = diffImport(parsed, board);
  assert.ok(rows.every((r) => r.kind === 'same'), rows.filter((r) => r.kind !== 'same').map((r) => r.ref).join(','));
  assert.equal(rows.length, board.tasks.length);
});

test('prompts can be left out of the export, and a prompt-less import keeps the board prompt', () => {
  const { md } = toMarkdown(file, board, { words, prompts: false });
  assert.doesNotMatch(md, /```prompt/);
  const parsed = parseMarkdown(md);
  const fine = parsed.plan.tasks.find((t) => t.ref === 'T006');
  assert.equal(fine.prompt, undefined);
  const rows = diffImport(parsed, board);
  assert.ok(rows.every((r) => r.kind === 'same'), 'nothing to update when the file says nothing');
});

test('an unknown status is an error, never guessed', () => {
  const md = [
    row(words('md.header.id'), words('md.header.task'), words('md.header.type'), words('md.header.status'), words('md.header.upstream'), words('md.header.owner')),
    '|---|---|---|---|---|---|',
    row('T008', D.tasks.intros.title, baseZh.sub.fx.motion, 'wrapped', '—', contentZh.md.owner.agent),
    row('T009', D.tasks.sticks.title, baseZh.sub.fx.sticker, 'todo', 'T008', contentZh.md.owner.agent),
  ].join('\n');
  const parsed = parseMarkdown(md);
  assert.equal(parsed.errors.length, 1);
  assert.match(parsed.errors[0], /wrapped/);
  assert.equal(parsed.plan.tasks[0].status, 'wrapped', 'the raw word survives');
  assert.equal(parsed.plan.tasks[1].status, 'todo', 'a bare key is a status');
  const rows = diffImport(parsed, board);
  const conflict = rows.find((r) => r.ref === 'T008');
  assert.equal(conflict.kind, 'conflict');
  assert.match(conflict.reasons[0], /unknown status/);
});

test('the zh-CN status and type words map to their keys, as read from the dictionary', () => {
  const md = [
    row('h1', 'h2', 'h3', 'h4', 'h5', 'h6'),
    '|---|---|---|---|---|---|',
    row('T006', D.tasks.finals.title, baseZh.sub.edit.fine, baseZh.status.doing, 'T005', contentZh.md.owner.agent),
  ].join('\n');
  const parsed = parseMarkdown(md);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.plan.tasks[0].status, 'doing');
  assert.deepEqual({ cat: parsed.plan.tasks[0].cat, sub: parsed.plan.tasks[0].sub }, { cat: 'edit', sub: 'fine' });
});

test('the diff marks a new task, an update, and a conflict the person must decide', () => {
  const md = [
    row(words('md.header.id'), words('md.header.task'), words('md.header.type'), words('md.header.status'), words('md.header.upstream'), words('md.header.owner')),
    '|---|---|---|---|---|---|',
    row('T001', D.tasks.script.title + ' rev', baseZh.sub.plan.write, baseZh.status.done, '—', baseZh.common.me),
    row('T006', D.tasks.finals.title, baseZh.sub.edit.fine, baseZh.status.done, 'T005', contentZh.md.owner.agent),
    row('T090', D.tasks.script.title + ' 2', baseZh.sub.edit.rough, baseZh.status.todo, 'T006', contentZh.md.owner.agent),
  ].join('\n');
  const parsed = parseMarkdown(md);
  const rows = diffImport(parsed, board);
  const byRef = new Map(rows.map((r) => [r.ref, r]));
  assert.equal(byRef.get('T001').kind, 'update', 'a new title, the Markdown owns it');
  assert.equal(byRef.get('T001').task.title, D.tasks.script.title + ' rev');
  assert.equal(byRef.get('T006').kind, 'conflict', 'done here, doing there — the person decides');
  assert.equal(byRef.get('T090').kind, 'new');
  assert.equal(byRef.get('T090').task.deps.length, 1, 'its upstream resolved to a board id');
  assert.equal(byRef.get('T090').task.externalRef, 'T090');
});

test('a row matches by title when its number is new to the board', () => {
  const md = [
    row('h1', 'h2', 'h3', 'h4', 'h5', 'h6'),
    '|---|---|---|---|---|---|',
    row('X999', D.tasks.finals.title, baseZh.sub.edit.fine, baseZh.status.doing, '—', contentZh.md.owner.agent),
  ].join('\n');
  const rows = diffImport(parseMarkdown(md), board);
  assert.equal(rows[0].kind, 'same', 'matched by title, nothing differs');
});

test('prompts and acceptance in the file update the board copy', () => {
  const md = [
    row(words('md.header.id'), words('md.header.task'), words('md.header.type'), words('md.header.status'), words('md.header.upstream'), words('md.header.owner')),
    '|---|---|---|---|---|---|',
    row('T010', D.tasks.voices.title, baseZh.sub.sound.voice, baseZh.status.done, 'T004', contentZh.md.owner.agent),
    '',
    `## T010 ${D.tasks.voices.title}`,
    `${words('md.acceptance')}:`,
    '- [x] a fresh acceptance line',
    '```prompt',
    'a fresh prompt.',
    '```',
  ].join('\n');
  const rows = diffImport(parseMarkdown(md), board);
  const found = rows.find((r) => r.ref === 'T010');
  assert.equal(found.kind, 'update');
  assert.equal(found.task.prompt, 'a fresh prompt.');
  assert.deepEqual(found.task.acceptance.map((a) => a.text), ['a fresh acceptance line']);
  assert.equal(found.task.status, board.tasks.find((t) => t.externalRef === 'T010').status, 'status untouched by an update');
});

test('resolveDeps answers ids by ref, by id and by title, and says what nothing answered', () => {
  const got = resolveDeps(['T005', 't-roughs', D.tasks.finals.title, 'nothing-at-all'], board);
  assert.deepEqual(got.ids, ['t-roughs', 't-finals'], 'T005 and t-roughs are one task, the fine cut is another');
  assert.deepEqual(got.unresolved, ['nothing-at-all']);
});

test('acceptanceOf makes unchecked person items', () => {
  const items = acceptanceOf(['a', 'b']);
  assert.deepEqual(items, [
    { id: 'a1', text: 'a', by: 'person', passed: null },
    { id: 'a2', text: 'b', by: 'person', passed: null },
  ]);
});

test('a bare type key (edit) imports like its dotted and worded forms', () => {
  const md = [
    row('h1', 'h2', 'h3', 'h4', 'h5', 'h6'),
    '|---|---|---|---|---|---|',
    row('T091', 'A bare one', 'edit', baseZh.status.todo, '—', contentZh.md.owner.agent),
    row('T092', 'A dotted one', 'edit.fine', baseZh.status.todo, '—', contentZh.md.owner.agent),
  ].join('\n');
  const parsed = parseMarkdown(md);
  assert.deepEqual(parsed.errors, [], parsed.errors.join('; '));
  assert.deepEqual({ cat: parsed.plan.tasks[0].cat, sub: parsed.plan.tasks[0].sub }, { cat: 'edit', sub: undefined });
  assert.deepEqual({ cat: parsed.plan.tasks[1].cat, sub: parsed.plan.tasks[1].sub }, { cat: 'edit', sub: 'fine' });
});

test('a prompt that holds a fence of its own survives the round trip in a longer one', () => {
  const tricky = 'line1\n```\nline3\n```';
  const plan = {
    id: 'p-zz0001', title: 'P', stages: ['a'], brief: { style: '', pace: '', tech: '', plan: '', notes: '' },
    tasks: [{ id: 't-caaaaa', title: 'A', cat: 'edit', sub: 'rough', stage: 0, status: 'todo', deps: [], prompt: tricky }],
  };
  const f = { version: 1, rev: 1, mode: 'quick', autonomy: 'step', plans: [plan], current: 'p-zz0001', runs: [] };
  const made = toMarkdown(f, plan, { words, prompts: true });
  assert.match(made.md, /````prompt/, 'the longer fence is what goes out');
  const parsed = parseMarkdown(made.md);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.plan.tasks[0].prompt, tricky);
  const plain = 'just words, no fence';
  const plan2 = { ...plan, tasks: [{ ...plan.tasks[0], prompt: plain }] };
  const made2 = toMarkdown(f, plan2, { words, prompts: true });
  assert.match(made2.md, /```prompt/, 'a plain prompt keeps the three-backtick fence');
  assert.equal(parseMarkdown(made2.md).plan.tasks[0].prompt, plain);
});
