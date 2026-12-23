import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { watchRenderer } from './renderer-recovery.mjs';

function fixture(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let now = 0;
  const page = Object.assign(new EventEmitter(), {
    reloads: 0, pauses: [], exits: [], destroyed: false, quitting: false,
    isDestroyed() { return this.destroyed; },
    reload() { this.reloads++; },
    exit(reason = 'crashed') { this.emit('render-process-gone', {}, { reason }); },
    tick(ms) { now += ms; t.mock.timers.tick(ms); },
  });
  page.recovery = watchRenderer(page, {
    now: () => now,
    quitting: () => page.quitting,
    onExit: ({ reason }) => page.exits.push(reason),
    onPause: oom => page.pauses.push(oom),
  });
  return page;
}

test('an OOM never restarts automatically, even with duplicate events or a previous retry pending', t => {
  const page = fixture(t);
  page.exit('oom');
  assert.equal(page.recovery.blocked(), true);
  page.exit('oom');
  page.tick(200_000);
  assert.deepEqual(page.pauses, [true]);
  assert.equal(page.reloads, 0);
  page.recovery.retry();
  assert.equal(page.recovery.blocked(), false);
  assert.equal(page.reloads, 1);
  page.exit();
  page.exit('oom');
  page.tick(1000);
  assert.equal(page.reloads, 1);
  assert.deepEqual(page.pauses, [true, true]);
});

test('the second crash in a minute pauses the page, even after a renderer replacement', t => {
  const page = fixture(t);
  page.exit();
  assert.equal(page.recovery.blocked(), true);
  page.tick(500);
  assert.equal(page.recovery.blocked(), false);
  assert.equal(page.reloads, 1);
  page.tick(4100);
  page.exit();
  page.tick(4000);
  assert.equal(page.reloads, 1);
  assert.deepEqual(page.pauses, [false]);
  page.recovery.retry();
  page.tick(60_000);
  page.exit();
  page.tick(500);
  assert.equal(page.reloads, 3);
});

test('intentional hang recovery does not use up the crash retry, manual reload cancels a pending timer', t => {
  const page = fixture(t);
  page.recovery.expectRestart();
  page.exit('killed');
  page.tick(500);
  page.exit();
  page.recovery.retry();
  page.tick(500);
  assert.deepEqual(page.pauses, []);
  assert.deepEqual(page.exits, ['killed', 'crashed']);
  assert.equal(page.reloads, 2);
});

test('no automatic work after clean exit, window destruction or quit', t => {
  const page = fixture(t);
  page.exit('clean-exit');
  page.tick(500);
  assert.deepEqual(page.exits, []);
  page.exit();
  page.quitting = true;
  page.tick(500);
  page.exit('oom');
  page.quitting = false;
  page.tick(60_000);
  page.exit();
  page.destroyed = true;
  page.emit('destroyed');
  page.tick(500);
  assert.equal(page.reloads, 0);
  assert.deepEqual(page.pauses, []);
});

test('a restarted Studio cannot reopen a paused page and the next retry uses only its latest address', t => {
  const page = fixture(t);
  const loads = [];
  page.loadURL = async url => { loads.push(url); };
  page.recovery.studioMoved('initial');
  page.exit('oom');
  page.recovery.studioMoved('old');
  page.recovery.studioMoved('current');
  page.tick(2500);
  assert.deepEqual(loads, ['initial']);
  page.recovery.retry();
  assert.deepEqual(loads, ['initial', 'current']);
  assert.equal(page.reloads, 0);
  page.exit();
  page.recovery.studioMoved('next');
  page.tick(500);
  assert.deepEqual(loads, ['initial', 'current', 'next']);
  assert.equal(page.reloads, 0);
});
