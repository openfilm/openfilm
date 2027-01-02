// @ts-check
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { taskPackage } from './package.mjs';
import { wordsFor } from './words.mjs';

/** A file of one plan: two done upstream tasks, one task to hand out. */
const file = () => ({
  version: 1,
  rev: 1,
  mode: 'quick',
  autonomy: 'step',
  current: 'p-aaaaaa',
  plans: [{
    id: 'p-aaaaaa',
    title: 'Opening titles',
    stages: ['prep', 'footage', 'post', 'deliver'],
    brief: {
      style: 'hand-drawn, chalk on slate',
      pace: 'under 90 seconds, one idea per shot',
      tech: '1080p, H.264, SRT subtitles',
      plan: 'three acts: setup, turn, payoff',
      notes: 'no faces, licence-free music only',
    },
    tasks: [
      {
        id: 't-ssssss', title: 'Board', cat: 'plan', sub: 'write', stage: 0, status: 'done', deps: [],
        outputs: ['assets/board.md', 'assets/story.png'],
      },
      {
        id: 't-tttttt', title: 'Collect', cat: 'shoot', sub: 'collect', stage: 1, status: 'done', deps: ['t-ssssss'],
        outputs: ['assets/refs'],
      },
      {
        id: 't-uuuuuu', title: 'Cut the intro', cat: 'edit', sub: 'rough', stage: 2, status: 'todo', deps: ['t-tttttt'],
        inputs: ['assets/board.md'],
        prompt: 'Cut the intro to the board; keep each shot under four seconds.',
        acceptance: [
          { id: 'a1', text: 'film.html opens and plays to the end', by: 'machine', passed: null },
          { id: 'a2', text: 'the person likes the rhythm', by: 'person', passed: null },
        ],
        verify: [{ kind: 'command', command: 'openfilm film look 0:04' }],
        timeline: 'timelines/Intro/film.html',
        outputs: ['timelines/Intro/film.html'],
      },
    ],
  }],
  runs: [],
});

test('the brief comes first, in full, before the task', () => {
  const pack = taskPackage(file(), 'p-aaaaaa', 't-uuuuuu');
  assert.ok(pack);
  const at = (/** @type {string} */ part) => pack.text.indexOf(part);
  assert.ok(at('The brief') >= 0);
  assert.ok(at('Style: hand-drawn') > 0);
  assert.ok(at('Notes: no faces') > 0);
  assert.ok(at('The task:') > at('Notes: no faces'), 'the task comes after the brief');
  assert.match(pack.text, /Cut the intro \(t-uuuuuu\)/);
  assert.match(pack.text, /Type: edit \/ rough/);
  assert.match(pack.text, /Stage: post/);
});

test('what counts as done, each line with who checks it', () => {
  const pack = taskPackage(file(), 'p-aaaaaa', 't-uuuuuu');
  assert.match(pack.text, /\[checked by a command\] film\.html opens and plays to the end/);
  assert.match(pack.text, /\[the person decides\] the person likes the rhythm/);
  assert.match(pack.text, /check: run `openfilm film look 0:04`/);
});

test('the inputs are what the task names plus what the tasks before it made, once', () => {
  const pack = taskPackage(file(), 'p-aaaaaa', 't-uuuuuu');
  const inputs = pack.refs.filter((r) => r.label === 'input').map((r) => r.path);
  assert.deepEqual(inputs, ['assets/board.md', 'assets/refs', 'assets/story.png']);
});

test('the timeline it edits is said, and named in the refs', () => {
  const pack = taskPackage(file(), 'p-aaaaaa', 't-uuuuuu');
  assert.match(pack.text, /Timeline: edit timelines\/Intro\/film\.html only/);
  assert.ok(pack.refs.some((r) => r.path === 'timelines/Intro/film.html' && r.label === 'timeline'));
  assert.ok(pack.refs.some((r) => r.path === 'timelines/Intro/film.html' && r.label === 'output'));
});

test('the skill is named, never inlined', () => {
  const pack = taskPackage(file(), 'p-aaaaaa', 't-uuuuuu');
  assert.match(pack.text, /read skills\/plan\/SKILL\.md/);
  assert.equal(pack.text.includes('UTF-8 without BOM'), false, 'the skill body stays out of the package');
  assert.equal(pack.text.includes('Second claim'), false, 'no slice of the skill body leaks in');
});

test('nothing of the board\'s looks is in the package', () => {
  const pack = taskPackage(file(), 'p-aaaaaa', 't-uuuuuu');
  for (const word of ['zoom', 'pan', 'collapsed', 'colour', 'color', 'pixel', 'px', 'x:']) {
    assert.ok(!new RegExp(word, 'i').test(pack.text), `${word} is view state, not a task's`);
  }
});

test('a task without anything written still gets a package worth reading', () => {
  const f = file();
  f.plans[0].tasks[2] = { id: 't-uuuuuu', title: 'Cut the intro', cat: 'edit', stage: 2, status: 'todo', deps: ['t-ssssss'] };
  const pack = taskPackage(f, 'p-aaaaaa', 't-uuuuuu');
  assert.match(pack.text, /\(none written — ask the person, or propose one/);
  assert.match(pack.text, /\(nothing written — agree with the person what done means before you start\)/);
  assert.match(pack.text, /- assets\/board\.md/, 'the upstream output is still an input');
});

test('an unknown plan or task gives nothing', () => {
  assert.equal(taskPackage(file(), 'p-ghost0', 't-uuuuuu'), null);
  assert.equal(taskPackage(file(), 'p-aaaaaa', 't-ghost0'), null);
});

test('with words the labels follow the language; without one they are the English they always were', () => {
  const dict = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'i18n', 'zh-CN.json'), 'utf8'));
  if (!dict.package || !dict.package.task) {
    console.log('skip: the merged zh-CN dictionary has no package keys yet (the 80-package fragment is not merged); unskip after the merge');
    return;
  }
  const zh = wordsFor('zh-CN');
  /** the label stands in the package, named by its key so the test holds no prose of its own */
  const has = (/** @type {string} */ key, /** @type {string} */ what) =>
    assert.ok(pack.text.includes(zh(key)), what + ': ' + key + ' (' + zh(key) + ')');
  const pack = taskPackage(file(), 'p-aaaaaa', 't-uuuuuu', zh);
  assert.ok(pack);
  has('package.brief.heading', 'the brief heading');
  assert.ok(pack.text.includes(zh('package.brief.style') + ': hand-drawn'), 'a brief line in the person’s words');
  assert.ok(pack.text.includes(zh('package.task', { title: 'Cut the intro', id: 't-uuuuuu' })), 'the task line');
  const typeLine = zh('package.typeLine', {
    type: zh('cat.edit'), sub: zh('subName.edit.rough'), stage: 'post', status: zh('status.todo'),
  });
  assert.ok(pack.text.includes(typeLine), 'the type line in the person’s words: ' + typeLine);
  has('package.prompt', 'the prompt heading');
  has('package.done', 'what counts as done');
  has('package.doneCommand', 'a machine-checked line');
  has('package.donePerson', 'a person-decided line');
  assert.ok(pack.text.includes(zh('package.checkCommand', { command: 'openfilm film look 0:04' })), 'a command check');
  assert.ok(pack.text.includes(zh('package.timeline', { timeline: 'timelines/Intro/film.html' })), 'the timeline line');
  assert.ok(pack.text.includes(zh('package.skill').slice(0, 20)), 'the skill named');
  /* the owner of a doing task would be named too; this task has none, the line stays short */
  assert.equal(pack.text.includes(zh('package.ownerLine')), false, 'no owner named where there is none');

  const plain = taskPackage(file(), 'p-aaaaaa', 't-uuuuuu');
  assert.ok(plain);
  assert.match(plain.text, /^Opening titles — task t-uuuuuu\n\nThe brief \(the plan's ground rules/);
  assert.match(plain.text, /The task: Cut the intro \(t-uuuuuu\)/);
  assert.match(plain.text, /Type: edit \/ rough · Stage: post · Status: todo/);
  assert.match(plain.text, /Its prompt:/);
  assert.match(plain.text, /What counts as done:/);
  assert.equal(/[\u4e00-\u9fff]/.test(plain.text), false, 'no Chinese in the default package');
});
