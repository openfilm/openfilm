// @ts-check
/**
 * Templates: twelve of them, every task with a prompt and one to three acceptance lines, deps pointing back, the
 * footage-prep stage holding a shoot and a collect task both feeding the sort task, the internal review the one
 * review-and-milestone task, and `fromTemplate` resolving into a valid Plan through words.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEMPLATES, templateOf, fromTemplate } from './templates.mjs';

const IDS = ['talking-head', 'drama', 'vlog', 'product-ad', 'documentary', 'tutorial', 'music-video', 'live-clips', 'ai-short', 'event', 'highlights', 'commerce'];

/** Words that answer with the key's last segment, so a resolved value is never empty and is traceable. */
const words = (key) => key.split('.').pop();

test('there are exactly the twelve templates, under stable ids', () => {
  assert.equal(TEMPLATES.length, 12);
  assert.deepEqual(TEMPLATES.map((t) => t.id), IDS);
  for (const id of IDS) assert.equal(templateOf(id)?.id, id);
  assert.equal(templateOf('no-such-template'), undefined);
});

test('each template is ten to sixteen steps, every step with a prompt and 1–3 acceptance lines', () => {
  for (const tpl of TEMPLATES) {
    assert.ok(tpl.tasks.length >= 10 && tpl.tasks.length <= 16, `${tpl.id}: ${tpl.tasks.length} tasks`);
    assert.equal(tpl.steps, tpl.tasks.length, `${tpl.id}: steps matches the tasks`);
    assert.equal(tpl.hasPrompts, true);
    for (const [i, task] of tpl.tasks.entries()) {
      assert.ok(task.prompt, `${tpl.id} #${i}: a prompt`);
      assert.ok(task.acceptance.length >= 1 && task.acceptance.length <= 3, `${tpl.id} #${i}: 1–3 acceptance lines`);
    }
  }
});

test('deps are indices of earlier tasks only', () => {
  for (const tpl of TEMPLATES) {
    tpl.tasks.forEach((task, i) => {
      for (const d of task.deps) {
        assert.ok(Number.isInteger(d) && d >= 0 && d < i, `${tpl.id} #${i}: dep ${d} points back`);
      }
    });
  }
});

test('the footage-prep stage holds one shoot and one collect task, both into the sort task', () => {
  for (const tpl of TEMPLATES) {
    const foot = tpl.tasks.filter((t) => t.stage === 1);
    const shoot = foot.filter((t) => t.sub === 'shoot');
    const collect = foot.filter((t) => t.sub === 'collect');
    const sort = foot.filter((t) => t.sub === 'sort');
    assert.equal(shoot.length, 1, `${tpl.id}: one shoot task`);
    assert.equal(collect.length, 1, `${tpl.id}: one collect task`);
    assert.equal(sort.length, 1, `${tpl.id}: one sort task`);
    for (const src of [...shoot, ...collect]) {
      assert.ok(sort[0].deps.includes(tpl.tasks.indexOf(src)), `${tpl.id}: the sort task waits on ${src.sub}`);
    }
  }
});

test('the internal review is the one review-and-milestone task, in the delivery stage', () => {
  for (const tpl of TEMPLATES) {
    const reviews = tpl.tasks.filter((t) => t.review);
    assert.equal(reviews.length, 1, `${tpl.id}: one review task`);
    assert.equal(reviews[0].milestone, true, `${tpl.id}: it is a milestone`);
    assert.equal(reviews[0].sub, 'review', `${tpl.id}: it is the internal review`);
    assert.equal(reviews[0].stage, 3, `${tpl.id}: it sits in the delivery stage`);
    assert.equal(reviews[0].owner, 'me', `${tpl.id}: the person reviews`);
  }
});

test('timeline-editing tasks carry the timeline:main resource', () => {
  for (const tpl of TEMPLATES) {
    const withResource = tpl.tasks.filter((t) => t.resources?.includes('timeline:main'));
    assert.ok(withResource.length >= 2, `${tpl.id}: the cut and its kin are mutex`);
    for (const t of withResource) assert.ok(['rough', 'fine', 'mix', 'export', 'broll'].includes(t.sub), `${tpl.id}: ${t.sub} edits the timeline`);
  }
});

test('each template spans the four default stages in order, the brief filled with five keys', () => {
  for (const tpl of TEMPLATES) {
    assert.deepEqual(tpl.stages, ['stage.prep', 'stage.footage', 'stage.post', 'stage.deliver']);
    for (const key of ['style', 'pace', 'tech', 'plan', 'notes']) assert.ok(tpl.brief[key], `${tpl.id}.brief.${key}`);
    for (const task of tpl.tasks) assert.ok(task.stage >= 0 && task.stage <= 3, `${tpl.id}: stage index in range`);
  }
});

test('fromTemplate resolves a Plan: ids fresh, deps by id, words everywhere, brief filled', () => {
  const seen = new Set();
  const newId = () => {
    let id;
    do { id = 't-' + Array.from({ length: 6 }, () => 'abcdefghijklmnopqrstuvwxyz234567'[Math.floor(Math.random() * 32)]).join(''); } while (seen.has(id));
    seen.add(id);
    return id;
  };
  const plan = fromTemplate('talking-head', words, { newId, planId: 'p-demo01' });
  assert.equal(plan.id, 'p-demo01');
  assert.equal(plan.template, 'talking-head');
  assert.equal(plan.title, words('template.talking-head.name'));
  assert.deepEqual(plan.stages, ['prep', 'footage', 'post', 'deliver']);
  assert.equal(plan.tasks.length, 14);
  for (const task of plan.tasks) {
    assert.match(task.id, /^t-[a-z2-7]{6}$/);
    assert.ok(task.title && task.prompt, 'title and prompt resolved');
    assert.equal(task.status, 'todo');
    assert.equal(task.owner, task.owner === 'me' ? 'me' : 'agent');
    for (const a of task.acceptance) {
      assert.ok(a.text, 'acceptance text resolved');
      assert.equal(a.passed, null);
      assert.equal(a.by, 'person');
    }
    for (const d of task.deps) assert.ok(plan.tasks.some((x) => x.id === d), 'deps name tasks of the plan');
  }
  for (const key of Object.keys(plan.brief)) assert.ok(plan.brief[key], `brief.${key} resolved`);
  const tpl = templateOf('talking-head');
  const sortTask = plan.tasks[4];
  assert.deepEqual(sortTask.deps, [plan.tasks[2].id, plan.tasks[3].id], 'the sort task waits on shoot and collect by id');
  assert.equal(tpl.tasks[11].review, true);
});

test('fromTemplate throws on an unknown template', () => {
  assert.throws(() => fromTemplate('no-such-template', words), /unknown template/);
});

test('the default ids a template makes are valid: t- and six base32 characters, the plan p- and six', () => {
  const plan = fromTemplate('talking-head', words);
  assert.match(plan.id, /^p-[a-z2-7]{6}$/, plan.id);
  for (const task of plan.tasks) assert.match(task.id, /^t-[a-z2-7]{6}$/, task.id);
  assert.equal(new Set(plan.tasks.map((t) => t.id)).size, plan.tasks.length, 'the ids are all different');
  for (const id of ['talking-head', 'drama', 'vlog', 'product-ad', 'documentary', 'tutorial', 'music-video', 'live-clips', 'ai-short', 'event', 'highlights', 'commerce']) {
    const one = fromTemplate(id, words);
    assert.match(one.id, /^p-[a-z2-7]{6}$/, one.id);
    assert.ok(one.tasks.every((t) => /^t-[a-z2-7]{6}$/.test(t.id)));
  }
});
