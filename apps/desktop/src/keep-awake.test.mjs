import { test } from 'node:test';
import assert from 'node:assert/strict';
import { keepAwake } from './keep-awake.mjs';

/** Electron's powerSaveBlocker as a record of what was asked of it. */
function fakeBlocker() {
  let next = 1;
  const started = new Map();
  return {
    started,
    start(type) { const id = next++; started.set(id, type); return id; },
    stop(id) { started.delete(id); },
    isStarted(id) { return started.has(id); },
  };
}

test('the computer is kept awake while any agent works, the system only, and let sleep once none does', () => {
  const blocker = fakeBlocker();
  const told = [];
  const awake = keepAwake(blocker, (on) => told.push(on));
  assert.equal(awake.set(false), false, 'nothing working: nothing held');
  assert.equal(blocker.started.size, 0);
  assert.equal(awake.set(true), true);
  assert.deepEqual([...blocker.started.values()], ['prevent-app-suspension'], 'the screen may still sleep and lock');
  assert.equal(awake.set(true), true, 'another turn starting holds nothing more');
  assert.equal(blocker.started.size, 1);
  assert.equal(awake.set(false), false);
  assert.equal(blocker.started.size, 0, 'the last turn over: the computer sleeps as it would');
  assert.deepEqual(told, [true, false]);
});

test('a hold the system let go of is taken again by the next turn', () => {
  const blocker = fakeBlocker();
  const awake = keepAwake(blocker);
  awake.set(true);
  blocker.started.clear();
  assert.equal(awake.set(true), true);
  assert.equal(blocker.started.size, 1);
});
