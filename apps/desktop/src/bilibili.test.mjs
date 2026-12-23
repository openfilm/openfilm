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
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const event = { sender };
  registerBilibili({
    app, store, ipcMain: { handle(_name, fn) { handle = fn; } },
    media: { allowed: async path => path === source.path ? state.file : null },
    fromPage: input => input === event, language: () => 'en', windowOf: () => ({ focus() {} }),
    createBrowser({ onClose }) {
      let open = false;
      browser = {
        async open(url) { state.url = url; open = true; return {}; },
        close() { if (open) { open = false; onClose(); } },
        async clear() { this.close(); state.cleared = true; },
        isOpen: () => open, window: () => null,
        toolbar({ onAction }) { if (onAction) state.emit('action', onAction); },
      };
      return browser;
    },
    async fill({ input, videoPath, beforeVideo }) {
      if (!await beforeVideo()) return { status: 'changed' };
      state.calls.push({ input, videoPath });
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
  return { run, start, state, draft, bvid, sender, close: () => browser.close(),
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
  assert.equal(saved.revision, 2);
  assert.equal(saved.targets[0].status, 'checking');
  assert.equal(saved.targets[0].assisted, true);
  assert.deepEqual(saved.targets[0].beforeCheck, { title: 'Ride' });
  assert.equal(saved.targets[0].overrides.body, 'Description');
  assert.equal(f.state.calls[0].input.title, 'Ride');
  assert.equal(f.state.calls[0].input.filename, 'film.mp4');
  assert.equal(f.state.calls[0].videoPath, f.draft.source.path);
  assert.equal((await f.run('prepare', { revision: 2 })).status, 'changed');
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
