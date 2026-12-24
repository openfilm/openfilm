import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAutoVersions } from './auto-versions.mjs';

const wait = (ms) => new Promise((done) => setTimeout(done, ms));
/** Until it is so, ten seconds at most. */
const until = async (/** @type {() => unknown} */ so) => { for (let i = 0; !so(); i++) { assert.ok(i < 1000, String(so)); await wait(10); } };

/** Auto versions over fake projects: what was saved, when, of which kind. */
function setup({ on = true, idleMs = 40, maxMs = 120 } = {}) {
  const state = { on, working: new Set(), open: new Set(['/film']) };
  const saved = [];
  const auto = createAutoVersions({
    on: () => state.on,
    working: (root) => state.working.has(root),
    roots: () => [...state.open],
    save: async (root, kind) => { saved.push([root, kind]); },
    idleMs, maxMs, pollMs: 1000,
  });
  return { state, saved, auto };
}

test('off by default for the person: nothing is saved on its own while it is off', async () => {
  const { saved, auto } = setup({ on: false });
  auto.changed('/film');
  await wait(80);
  auto.poll();
  assert.deepEqual(saved, []);
  auto.stop();
});

test('on: a version once the folder rests, one for a burst of changes', async () => {
  /* a rest far longer than the waits here, however busy the computer is */
  const { saved, auto } = setup({ idleMs: 1000, maxMs: 10_000 });
  auto.changed('/film');
  await wait(20);
  auto.changed('/film');
  await wait(20);
  assert.deepEqual(saved, [], 'not while it is still changing');
  await until(() => saved.length);
  await wait(50);
  assert.deepEqual(saved, [['/film', 'auto']]);
  auto.stop();
});

test('turning automatic saves off cancels a pending version', async () => {
  const { state, saved, auto } = setup();
  auto.changed('/film');
  state.on = false;
  await wait(80);
  assert.deepEqual(saved, []);
  auto.stop();
});

test('a stretch of work that never rests is saved at most MAX_MS after it began', async () => {
  const { saved, auto } = setup({ idleMs: 50, maxMs: 100 });
  for (let i = 0; i < 8; i++) { auto.changed('/film'); await wait(20); }
  assert.ok(saved.length >= 1, 'saved without a rest');
  auto.stop();
});

test('an app\'s agent: what was there before its turn, and what it did once the turn ends; its writes wait for that', async () => {
  const { state, saved, auto } = setup();
  auto.poll();
  state.working.add('/film');
  auto.poll();
  assert.deepEqual(saved, [['/film', 'agent']]);
  auto.changed('/film');
  await wait(60);
  assert.equal(saved.length, 1, 'no version mid-turn');
  state.working.delete('/film');
  auto.poll();
  assert.deepEqual(saved, [['/film', 'agent'], ['/film', 'auto']]);
  auto.stop();
});

test('a project closed with changes still awaiting a rest is saved then', async () => {
  const { state, saved, auto } = setup({ idleMs: 10_000 });
  auto.changed('/film');
  state.open.delete('/film');
  auto.poll();
  assert.deepEqual(saved, [['/film', 'auto']]);
  auto.stop();
});

test('one that cannot be saved is said once, tried again on its own, and says why until one is saved', async () => {
  const said = [];
  let full = true, tries = 0;
  const auto = createAutoVersions({
    on: () => true, working: () => false, roots: () => ['/film'],
    save: async () => { tries += 1; if (full) throw Object.assign(new Error('no room'), { code: 'room' }); },
    failed: (root, error) => said.push([root, error?.message ?? null]),
    idleMs: 10, maxMs: 40, pollMs: 1000, retryMs: 20,
  });
  assert.equal(auto.failing('/film'), null);
  auto.changed('/film');
  await until(() => tries >= 3);
  assert.deepEqual(said, [['/film', 'no room']], 'once, however often it is tried');
  assert.equal(auto.failing('/film').code, 'room');
  assert.equal(auto.failing('/other'), null);
  full = false;
  await until(() => said.length === 2);
  assert.deepEqual([said[1], auto.failing('/film')], [['/film', null], null]);
  auto.stop();
});

test('closing saves what still awaits a rest, and does not wait for ever for one that is stuck', async () => {
  const { saved, auto } = setup({ idleMs: 10_000 });
  auto.changed('/film');
  await auto.close();
  assert.deepEqual(saved, [['/film', 'auto']]);
  const stuck = createAutoVersions({ on: () => true, working: () => false, roots: () => ['/film'], save: () => new Promise(() => {}), idleMs: 10_000 });
  stuck.changed('/film');
  const at = Date.now();
  await stuck.close(50);
  assert.ok(Date.now() - at < 3000);
});
