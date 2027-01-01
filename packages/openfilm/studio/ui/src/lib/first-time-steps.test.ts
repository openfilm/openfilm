import { test } from 'node:test';
import assert from 'node:assert/strict';
import { atStart, BEGUN, GUIDE, NEVER, parseFirstTime, STEPS, withDeed } from './first-time-steps.ts';

test('what is kept is read again as it was, and what is no such thing as nothing', () => {
  const now = { step: 'agent', done: ['put'], shut: true, told: ['try'], point: { what: 'send', at: 5 } } as const;
  assert.deepEqual(parseFirstTime(JSON.stringify(now)), now);
  assert.deepEqual(parseFirstTime(JSON.stringify(BEGUN)), BEGUN);
  for (const raw of [null, '', 'null', '7', '{"step"', '[]']) assert.deepEqual(parseFirstTime(raw), NEVER);
  /* of another version: what this one does not know is left out */
  assert.deepEqual(parseFirstTime('{"step":"phone","done":["save","fly","put"],"told":4,"point":{"what":"moon","at":1}}'), { ...NEVER, done: ['put', 'save'] });
});

test('welcome, assistant and workspace resume in order without starting a checklist', () => {
  assert.deepEqual(STEPS, ['welcome', 'agent', 'way']);
  assert.equal(BEGUN.done, null);
  assert.equal(parseFirstTime('{"step":"demo"}').step, 'agent');
  assert.equal(parseFirstTime('{"step":"media"}').step, 'way');
  for (const step of STEPS) assert.equal(parseFirstTime(JSON.stringify({ ...BEGUN, step })).step, step);
  const finished = { ...BEGUN, step: null, point: { what: 'make', at: 3 } };
  assert.deepEqual(parseFirstTime(JSON.stringify(finished)), finished);
});

test('one version of the welcome is gone through once, whatever the page still has of it', () => {
  const half = { ...NEVER, step: 'agent', done: ['put'] } as const;
  /* the app says it was gone through: not begun where the storage is empty, and what was left there is over */
  assert.equal(atStart(NEVER, true, GUIDE), NEVER);
  assert.deepEqual(atStart(half, false, GUIDE), { ...half, step: null });
  assert.equal(atStart(NEVER, true, GUIDE + 1), NEVER, 'an older app opened again asks nothing either');
  /* not yet: begun for someone new, gone on with, and never for who used the app before */
  assert.equal(atStart(NEVER, true, 0), BEGUN);
  assert.equal(atStart(half, false, 0), half);
  assert.equal(atStart(NEVER, false, 0), NEVER);
  /* an app that keeps none */
  assert.equal(atStart(NEVER, true, undefined), BEGUN);
  assert.equal(atStart(NEVER, false, undefined), NEVER);
});

test('a line of the list is ticked once, in the list’s order, and none when it was put away', () => {
  const one = withDeed({ ...BEGUN, done: [] }, 'ring');
  assert.deepEqual(one.done, ['ring']);
  assert.deepEqual(withDeed(one, 'put').done, ['put', 'ring']);
  assert.equal(withDeed(one, 'ring'), one);
  assert.equal(withDeed(NEVER, 'put'), NEVER);
});
