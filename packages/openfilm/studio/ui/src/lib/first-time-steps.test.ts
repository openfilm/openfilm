import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEGUN, NEVER, parseFirstTime, stepBy, stepsFor, withDeed } from './first-time-steps.ts';

test('what is kept is read again as it was, and what is no such thing as nothing', () => {
  const now = { step: 'agent', done: ['put'], shut: true, told: ['try'], point: { what: 'send', at: 5 } } as const;
  assert.deepEqual(parseFirstTime(JSON.stringify(now)), now);
  assert.deepEqual(parseFirstTime(JSON.stringify(BEGUN)), BEGUN);
  for (const raw of [null, '', 'null', '7', '{"step"', '[]']) assert.deepEqual(parseFirstTime(raw), NEVER);
  /* of another version: what this one does not know is left out */
  assert.deepEqual(parseFirstTime('{"step":"phone","done":["save","fly","put"],"told":4,"point":{"what":"moon","at":1}}'), { ...NEVER, done: ['put', 'save'] });
});

test('one step after another, those left out that this app has nothing to ask at', () => {
  const all = stepsFor({ both: true, agents: true });
  assert.deepEqual(all, ['welcome', 'way', 'agent', 'media']);
  assert.equal(stepBy(all, 'welcome', 1), 'way');
  assert.equal(stepBy(all, 'media', 1), null);
  assert.equal(stepBy(all, 'media', -1), 'agent');
  assert.equal(stepBy(all, 'welcome', -1), 'welcome');
  const few = stepsFor({ both: false, agents: false });
  assert.deepEqual(few, ['welcome', 'media']);
  assert.equal(stepBy(few, 'way', 1), 'media');
});

test('a line of the list is ticked once, in the list’s order, and none when it was put away', () => {
  const one = withDeed(BEGUN, 'ring');
  assert.deepEqual(one.done, ['ring']);
  assert.deepEqual(withDeed(one, 'put').done, ['put', 'ring']);
  assert.equal(withDeed(one, 'ring'), one);
  assert.equal(withDeed(NEVER, 'put'), NEVER);
});
