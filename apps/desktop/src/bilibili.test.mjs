import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { registerBilibili } from './bilibili.mjs';
import { uploadUrl } from './bilibili-page.mjs';
import { socialStore } from './social-store.mjs';

async function fixture(t, submitted = false) {
  const dir = await mkdtemp(join(tmpdir(), 'post-'));
  const app = new EventEmitter();
  t.after(async () => {
    app.emit('will-quit');
    await rm(dir, { recursive: true, force: true });
  });
  const store = socialStore(dir);
  const source = { path: join(dir, 'film.mp4'), modified: 88, bytes: 123 };
  const draftId = randomUUID();
  const bvid = 'BV1ab411c7XY';
  const draft = { id: draftId, revision: 1, source, common: { title: 'Film', body: 'Description', tags: '#ride', cover: '' },
    targets: [{ account: { id: 'bilibili', platform: 'bilibili', label: 'Travel' }, selected: true,
      status: submitted ? 'submitted' : 'draft', link: submitted ? 'https://www.bilibili.com/video/' + bvid : '',
      overrides: { title: 'Ride' }, observations: [] }] };
  const save = (row, previous) => store.save({ owner: 'local', key: draftId, previous, json: JSON.stringify(row) });
  await save(draft, 0);
  const state = new EventEmitter();
  state.calls = [];
  state.file = source;
  let handle, browser;
  const page = Object.assign(new EventEmitter(), { getURL: () => state.url, isDestroyed: () => false });
  state.visit = address => { state.url = address; page.emit('did-navigate'); };
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const event = { sender };
  registerBilibili({
    app, store, ipcMain: { handle(_name, fn) { handle = fn; } },
    media: { allowed: async path => path === source.path ? state.file : null },
    fromPage: input => input === event, language: () => 'en', windowOf: () => ({ focus() {} }),
    createBrowser({ onClose }) {
      let open = false;
      browser = {
        async open(url, options) {
          state.url = state.redirect || url;
          state.force = options?.force;
          open = true;
          return page;
        },
        protect(on) { state.protected = on; },
        close() { if (open) { open = false; onClose(); } },
        async clear() { this.close(); state.cleared = true; },
        isOpen: () => open, window: () => null,
        toolbar({ onAction, action, text }) {
          state.title = action;
          state.text = text;
          if (onAction) state.emit('action', onAction);
        },
      };
      return browser;
    },
    async fill({ input, videoPath, beforeVideo, awaitVerification }) {
      if (!await beforeVideo()) return { status: 'changed' };
      state.calls.push({ input, videoPath });
      if (state.verify) state.resumed = await awaitVerification();
      if (state.hold) await state.hold.promise;
      return { status: 'partial', fields: { video: 'pending' } };
    },
    async read({ bvid }) {
      state.calls.push(bvid);
      if (state.calls.length === 1) return { status: 'unverified' };
      return { status: 'read', bvid, values: { views: 0 }, observedAt: Date.now() };
    },
  });
  const args = { owner: 'local', accountId: 'bilibili', requestId: randomUUID(), draftId, revision: 1 };
  const run = (op, extra = {}, input = event) => handle(input, { ...args, op, ...extra });
  const start = async () => {
    const ready = once(state, 'action');
    const pending = run(submitted ? 'report' : 'prepare', { file: '/elsewhere.mp4', bvid: 'BV1ZZZZZZZZZ' });
    const [click] = await ready;
    return { pending, click };
  };
  return { run, start, state, draft, bvid, sender, page, save, close: () => browser.close(),
    record: () => store.read('local', draftId), update: () => save({ ...draft, revision: 2 }, 1) };
}

test('an explicit toolbar action reserves the saved revision and only its granted file', async t => {
  const f = await fixture(t);
  assert.equal((await f.run('prepare', {}, {})).status, 'unavailable');
  assert.equal((await f.run('prepare', { draftId: '../x' })).status, 'unavailable');
  const { pending, click } = await f.start();
  assert.equal(f.state.url, uploadUrl);
  assert.equal((await f.run('prepare')).status, 'busy');
  assert.equal((await f.run('clear')).status, 'busy');
  assert.equal((await f.record()).revision, 1);
  assert.deepEqual(f.state.calls, []);
  await click();
  assert.equal((await pending).status, 'partial');
  const saved = await f.record();
  assert.equal(saved.revision, 3);
  assert.equal(f.state.protected, true);
  assert.equal(saved.targets[0].handoff.status, 'partial');
  assert.deepEqual(saved.targets[0].handoff.fields, { video: 'pending' });
  assert.equal(saved.targets[0].status, 'checking');
  assert.equal(saved.targets[0].assisted, true);
  assert.deepEqual(saved.targets[0].beforeCheck, { title: 'Ride' });
  assert.equal(saved.targets[0].overrides.body, 'Description');
  assert.equal(f.state.calls[0].input.title, 'Ride');
  assert.equal(f.state.calls[0].input.filename, 'film.mp4');
  assert.equal(f.state.calls[0].videoPath, f.draft.source.path);
  assert.equal((await f.run('prepare', { revision: 3 })).status, 'changed');
  await click(); // Even a stale action cannot be replayed after handoff.
  assert.equal(f.state.calls.length, 1);
  assert.equal((await f.run('clear')).status, 'cleared');
  assert.equal(f.state.cleared, true);
});

for (const reason of ['file', 'draft', 'close', 'stop', 'leave', 'navigation']) {
  test(reason + ' during sign-in invalidates a pending upload', async t => {
    const f = await fixture(t);
    const { pending, click } = await f.start();
    if (reason === 'file') f.state.file = null;
    if (reason === 'draft') await f.update();
    if (reason === 'close') f.close();
    if (reason === 'navigation') f.sender.emit('did-navigate');
    if (reason === 'stop' || reason === 'leave') await f.run(reason);
    await click();
    assert.equal((await pending).status, ['draft', 'file'].includes(reason) ? 'changed' : 'cancelled');
    assert.equal((await f.record()).targets[0].status, 'draft');
    assert.deepEqual(f.state.calls, []);
    assert.equal(f.sender.listenerCount('destroyed'), 0);
  });
}

test('read requires the recorded BV, a distinct click after a mismatch, and leaves saving to Studio', async t => {
  const f = await fixture(t, true);
  const { pending, click } = await f.start();
  assert.equal(f.state.url, 'https://member.bilibili.com/platform/upload-manager/article');
  const retry = once(f.state, 'action');
  await click();
  assert.deepEqual(f.state.calls, [f.bvid]);
  const [again] = await retry;
  await again();
  const preview = await pending;
  assert.equal(preview.bvid, f.bvid);
  assert.deepEqual(preview.values, { views: 0 });
  assert.deepEqual(await f.record(), f.draft);
});

test('a login redirect returns to the upload location without granting file access', async t => {
  const f = await fixture(t);
  f.state.redirect = 'https://passport.bilibili.com/login';
  const { pending, click } = await f.start();
  assert.equal(f.state.title, 'Go to video upload');
  assert.match(f.state.text, /Sign in/);
  const moved = once(f.state, 'action');
  f.state.visit('https://member.bilibili.com/platform/home');
  const [back] = await moved;
  delete f.state.redirect;
  await click();
  assert.equal(f.state.force, undefined);
  const ready = once(f.state, 'action');
  await back();
  assert.equal(f.state.force, true);
  assert.equal(f.state.url, uploadUrl);
  assert.equal(f.state.title, 'Upload & fill');
  assert.deepEqual(f.state.calls, []);
  assert.equal((await f.record()).revision, 1);
  const [approve] = await ready;
  await approve();
  assert.equal((await pending).status, 'partial');
  assert.equal(f.state.calls.length, 1);
  assert.equal(f.page.listenerCount('did-navigate'), 0);
});

test('login expires between opening the form and clicking upload', async t => {
  const f = await fixture(t);
  const { pending, click } = await f.start();
  f.state.visit('https://passport.bilibili.com/login');
  await click();
  assert.deepEqual(f.state.calls, []);
  f.close();
  assert.equal((await pending).status, 'cancelled');
  assert.equal((await f.record()).revision, 1);
});

test('looking up an existing BV never creates or mutates a local film', async t => {
  const f = await fixture(t);
  const invalid = ['BV', 'av123', 'BV1ab411c7XY?x=1', 'https://other.test'];
  for (const bvid of invalid) assert.equal((await f.run('lookup', { bvid })).status, 'unavailable');
  const ready = once(f.state, 'action');
  const pending = f.run('lookup', { draftId: undefined, revision: undefined, bvid: f.bvid });
  const [click] = await ready;
  assert.equal(f.state.title, 'Read metrics');
  assert.match(f.state.text, /BV1ab411c7XY/);
  const retry = once(f.state, 'action');
  await click();
  const [again] = await retry;
  await again();
  const preview = await pending;
  assert.equal(preview.status, 'read');
  assert.deepEqual(f.state.calls, [f.bvid, f.bvid]);
  assert.deepEqual(await f.record(), f.draft);
});

test('a different task cannot navigate a page with a pending handoff', async t => {
  const f = await fixture(t);
  const { pending, click } = await f.start();
  await click();
  await pending;
  assert.equal((await f.run('lookup', { bvid: f.bvid, requestId: randomUUID() })).status, 'busy');
  assert.equal(f.state.url, uploadUrl);
  assert.equal(f.state.protected, true);
  assert.equal(f.state.calls.length, 1);
});

test('late verification cannot overwrite a manual submission while preparing', async t => {
  const f = await fixture(t);
  const { pending, click } = await f.start();
  f.state.hold = Promise.withResolvers();
  const inFlight = click();
  const row = await (async () => {
    for (let i = 0; i < 30; i++) {
      const row = await f.record();
      if (row.revision === 2) return row;
    }
    throw new Error('No handoff');
  })();
  row.revision = 3;
  row.targets[0].status = 'submitted';
  assert.equal(await f.save(row, 2), true);
  f.state.hold.resolve();
  await inFlight;
  await pending;
  assert.deepEqual(await f.record(), row);
});

test('reopening an interrupted handoff opens management without starting an upload', async t => {
  const f = await fixture(t);
  assert.equal((await f.run('review')).status, 'changed');
  const { pending, click } = await f.start();
  await click();
  await pending;
  f.close();
  assert.equal((await f.run('review')).status, 'opened');
  assert.equal(f.state.url, 'https://member.bilibili.com/platform/upload-manager/article');
  assert.equal(f.state.title, undefined);
  assert.equal(f.state.calls.length, 1);
  assert.equal((await f.record()).targets[0].status, 'checking');
});

for (const behavior of ['continue', 'close', 'navigate']) {
  test('only an explicit continuation resumes the reserved video after verification: ' + behavior, async t => {
    const f = await fixture(t);
    f.state.verify = true;
    const { pending, click } = await f.start();
    const ready = once(f.state, 'action');
    const inFlight = click();
    const [resume] = await ready;
    assert.equal(f.state.title, 'Continue filling');
    assert.equal(f.state.resumed, undefined);
    assert.equal(f.state.calls.length, 1);
    assert.equal((await f.record()).targets[0].status, 'checking');
    await click();
    assert.equal(f.state.calls.length, 1);
    if (behavior === 'close') f.close();
    if (behavior === 'navigate') f.state.visit('https://passport.bilibili.com/login');
    await resume();
    await inFlight;
    await pending;
    assert.equal(f.state.resumed, behavior === 'continue');
    assert.equal(f.state.calls.length, 1);
    assert.equal(f.page.listenerCount('did-navigate'), 0);
  });
}
