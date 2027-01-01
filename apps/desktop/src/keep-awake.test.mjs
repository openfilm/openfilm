import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportDockProgress, keepAwake, watchExportActivity } from './keep-awake.mjs';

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


test('overlapping jobs and agent turns share one system-only assertion through queue transitions', () => {
  const calls = [], active = new Set();
  const blocker = {
    start(type) { calls.push(type); active.add(1); return 1; },
    stop(id) { calls.push('stop'); active.delete(id); },
    isStarted(id) { return active.has(id); },
  };
  const awake = keepAwake(blocker);
  const changed = [];
  const observe = watchExportActivity((on) => { changed.push(on); awake.set(on, 'export'); });
  const job = (id, status) => observe({ type: 'plugin', plugin: 'film', data: { type: 'export', job: { id, status } } });
  observe({ type: 'plugin', plugin: 'other', data: { type: 'export', job: { id: 'unrelated', status: 'running' } } });
  job('one', 'waiting'); job('two', 'waiting'); job('one', 'running');
  awake.set(true); job('one', 'done'); job('two', 'running'); job('two', 'failed');
  assert.deepEqual(changed, [true, false]);
  assert.deepEqual(calls, ['prevent-app-suspension']);
  job('three', 'running'); awake.set(false); job('three', 'cancelled');
  assert.deepEqual(calls, ['prevent-app-suspension', 'stop']);
});

test('Dock follows actual queue activity, independent of the foreground project', () => {
  const seen = [{ exporting: 0.25 }, { exporting: 0.75 }, { exporting: null }];
  assert.equal(exportDockProgress(true, seen), 0.5);
  assert.equal(exportDockProgress(false, seen), -1, 'terminal and service exit clear stale tab progress');
  assert.equal(exportDockProgress(true, []), 2, 'job still active but its project tab was closed');
  assert.equal(exportDockProgress(true, [{ exporting: 0, exportStage: 'Preparing' }]), 2);
  assert.equal(exportDockProgress(true, [{ exporting: 0 }]), 0);
  assert.equal(exportDockProgress(true, [{ exporting: 3 }]), 1);
  assert.equal(exportDockProgress(true, [{ exporting: NaN }, { exporting: .3 }]), .3);
});

test('notify only live successful exports, including concurrent jobs, independently of terminal updates and restored history', () => {
  const activity = [], finished = [];
  const watch = watchExportActivity(value => activity.push(value), project => finished.push(project));
  const job = (id, status, project = 'film') => watch({ type: 'plugin', plugin: 'film', data: { type: 'export', job: { id, status, project } } });
  job('history', 'done'); job('one', 'waiting'); job('one', 'running'); job('two', 'running');
  job('one', 'done'); job('one', 'done'); job('two', 'failed'); job('two', 'done');
  job('three', 'waiting'); job('three', 'cancelled'); job('three', 'done');
  job('four', 'running', 'other'); job('four', 'done', 'other');
  assert.deepEqual(finished, ['film', 'other']);
  assert.deepEqual(activity, [true, false, true, false, true, false]);
});

test('a film made and sent for a private screening keeps the computer awake, and its end is announced to nobody', () => {
  const activity = [], finished = [];
  const watch = watchExportActivity(value => activity.push(value), project => finished.push(project));
  const say = (data) => watch({ type: 'plugin', plugin: 'film', data });
  say({ type: 'private-film', id: '4', active: true });
  say({ type: 'export', job: { id: 'one', status: 'running', project: 'film' } });
  say({ type: 'private-film', id: '4', active: false });
  assert.deepEqual(activity, [true]);
  say({ type: 'export', job: { id: 'one', status: 'done', project: 'film' } });
  say({ type: 'private-film', id: '5', active: true }); say({ type: 'private-film', id: '5', active: false });
  assert.deepEqual(activity, [true, false, true, false]);
  assert.deepEqual(finished, ['film']);
});
