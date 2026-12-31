import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewPriority } from './preview-priority.ts';

function player() {
  const events: string[] = [];
  const priority = previewPriority(() => {
    events.push('hold');
    return () => { events.push('release'); };
  }, (reason) => events.push(reason ?? 'urgent'));
  const hide = priority.activate();
  return { ...priority, hide, events };
}

test('a burst of seeks shares one lease and ends shortly after the last position', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { events, seek } = player();
  for (let i = 0; i < 30; i++) { seek(); t.mock.timers.tick(40); }
  assert.deepEqual(events, ['hold']);
  t.mock.timers.tick(500);
  assert.deepEqual(events, ['hold', 'release']);
});

test('continuous skimming gives queued media regular turns, without reloading mid-gesture', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { events, seek, proxyReady } = player();
  proxyReady(false);
  for (let i = 0; i < 80; i++) { seek(); t.mock.timers.tick(100); }
  assert.deepEqual(events, ['hold', 'release', 'hold', 'release', 'hold']);
  t.mock.timers.tick(500);
  assert.deepEqual(events.slice(-2).sort(), ['proxy', 'release']);
});

test('proxy completions reload in batches, with urgent compatibility repairs bypassing the wait', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { events, proxyReady } = player();
  for (let i = 0; i < 20; i++) { proxyReady(false); t.mock.timers.tick(200); }
  assert.deepEqual(events, ['proxy']);
  t.mock.timers.tick(2000);
  assert.deepEqual(events, ['proxy', 'proxy']);
  proxyReady(false);
  proxyReady(true);
  assert.deepEqual(events, ['proxy', 'proxy', 'urgent']);
  t.mock.timers.tick(10000);
  assert.equal(events.length, 3, 'the repair already picked up the queued copies');
});

test('hiding a project releases its hold and never reloads another project', (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const { events, seek, proxyReady, activate, hide } = player();
  seek();
  proxyReady(false);
  hide();
  seek();
  t.mock.timers.tick(10000);
  assert.deepEqual(events, ['hold', 'release']);
  activate();
  t.mock.timers.tick(1000);
  assert.deepEqual(events, ['hold', 'release', 'proxy']);
});
