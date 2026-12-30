import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { registerBilibili } from './bilibili.mjs';
import { uploadUrl } from './bilibili-page.mjs';
import { managementUrl } from './bilibili-report.mjs';
import * as douyin from './douyin-page.mjs';
import * as xiaohongshu from './xiaohongshu-page.mjs';
import { wordsFor } from './i18n/bilibili.mjs';
import { socialStore } from './social-store.mjs';
import { profiles } from './social-profiles.mjs';

const postId = '7123456789123456789';
const douyinAccount = { platform: 'douyin', accountId: 'douyin' };
const noteId = '0123456789abcdef11223344';

async function fixture(t, submitted = false, platform = 'bilibili') {
  const dir = await mkdtemp(join(tmpdir(), 'post-'));
  const app = Object.assign(new EventEmitter(), { getPath: () => dir });
  t.after(async () => {
    app.emit('will-quit');
    await rm(dir, { recursive: true, force: true });
  });
  const store = socialStore(dir);
  const source = { path: join(dir, 'film.mp4'), modified: 88, bytes: 123 };
  const draftId = randomUUID();
  const bvid = 'BV1ab411c7XY';
  const link = {
    bilibili: 'https://www.bilibili.com/video/' + bvid,
    douyin: 'https://www.douyin.com/video/' + postId,
    xiaohongshu: 'https://www.xiaohongshu.com/explore/' + noteId,
  }[platform];
  const draft = { id: draftId, revision: 1, source, common: { title: 'Film', body: 'Description', tags: '#ride', cover: '' },
    targets: [{ account: { id: platform, platform, label: 'Travel' }, selected: true,
      status: submitted ? 'submitted' : 'draft', link: submitted ? link : '',
      overrides: { title: 'Ride' }, observations: [] }] };
  const save = (row, previous) => store.save({ owner: 'local', key: draftId, previous, json: JSON.stringify(row) });
  await save(draft, 0);
  const state = new EventEmitter();
  state.calls = [];
  state.listCalls = [];
  state.windows = [];
  state.posts = [{ title: 'Film', bvid }];
  state.file = source;
  let handle, browser;
  state.visit = address => { state.url = browser.url = address; browser.page.emit('did-navigate'); };
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const event = { sender };
  const otherStudio = { sender: Object.assign(new EventEmitter(), { isDestroyed: () => false }) };
  registerBilibili({
    confirm: async ({ rows, signal }) => {
      state.consent = rows;
      return !signal.aborted && !!state.accept;
    },
    shell: { openExternal: async url => {
      if (state.denied) throw new Error('Browser unavailable');
      state.external = url;
    } },
    app, store, ipcMain: { handle(_name, fn) { handle = fn; } },
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => false, getSize: () => ({ width: 16, height: 16 }) }) },
    media: { allowed: async path => path === source.path ? state.file : path === state.variant?.path ? state.variant : null },
    fromPage: input => input === event || input === otherStudio, language: () => 'en', windowOf: () => ({ focus() { state.parentFocused = true; } }),
    createBrowser({ owner, accountId, platform, onClose }) {
      let open = false;
      const page = Object.assign(new EventEmitter(), { getURL: () => view.url, isDestroyed: () => !open });
      if (platform === 'weixin') {
        page.getZoomFactor = () => 1;
        page.executeJavaScriptInIsolatedWorld = async () => ({ name: 'Channel' });
      }
      const view = {
        owner, accountId, platform, page,
        async open(url, options) {
          if (!open || url !== this.target || options?.force) this.url = state.redirect || url;
          this.target = url;
          state.url = this.url;
          state.force = options?.force;
          state.background = options?.background;
          open = true;
          return page;
        },
        protect(on) { state.protected = this.protected = on; },
        close() { if (open) { open = false; onClose(); } },
        async clear() { this.close(); state.cleared = true; },
        isOpen: () => open,
        address: () => open ? view.url : null,
        window: () => open ? { isMinimized: () => false, focus() { state.focused = view; } } : null,
        toolbar({ onAction, action, text }) {
          state.title = action;
          state.text = text;
          if (onAction) state.emit('action', onAction);
        },
      };
      state.windows.push(view);
      return browser = view;
    },
    async list({ page }) {
      state.listCalls.push(page.getURL());
      state.emit('listing');
      if (state.listHold) await state.listHold.promise;
      return { status: state.listStatus ?? 'listed', posts: state.posts, cards: state.cards };
    },
    async fill({ input, videoPath, coverPath, portraitPath, beforeVideo, beforeAttach, awaitVerification }) {
      if (!await beforeVideo()) return { status: 'changed' };
      await state.onReserved?.();
      if (!await beforeAttach()) return { status: 'partial' };
      state.calls.push({ input, videoPath });
      await state.onAttached?.();
      if (coverPath) state.cover = { path: coverPath, bytes: await readFile(coverPath) };
      if (portraitPath) state.portrait = { path: portraitPath, bytes: await readFile(portraitPath) };
      if (state.verify) state.resumed = await awaitVerification();
      if (state.hold) await state.hold.promise;
      return { status: 'partial', fields: { video: 'pending' } };
    },
    async read({ page, signal, ...selection }) {
      const { bvid, postId, cardKey } = selection;
      if (cardKey) {
        state.calls.push(selection);
        if (state.readHold) {
          state.emit('reading');
          await state.readHold.promise;
        }
        return { status: 'read', cardKey, values: { views: 0, likes: 2 }, observedAt: Date.now(), ...state.cardResult };
      }
      if (postId !== undefined) {
        state.calls.push({ postId, bvid });
        if (state.underReview) return { status: 'unverified', pending: true };
        return { status: 'read', postId: state.returnedId ?? postId, values: { views: 0, saves: 1 }, observedAt: Date.now() };
      }
      state.calls.push(bvid);
      if (state.calls.length === 1) return { status: 'unverified' };
      return { status: 'read', bvid, values: { views: 0 }, observedAt: Date.now() };
    },
  });
  const args = { owner: 'local', accountId: platform, requestId: randomUUID(), draftId, revision: 1,
    ...(platform === 'bilibili' ? {} : { platform }) };
  const run = (op, extra = {}, input = event) => handle(input, { ...args, op, ...extra });
  const start = async (extra = {}) => {
    const ready = once(state, 'action');
    const pending = run(submitted ? 'report' : 'prepare', { file: '/elsewhere.mp4', bvid: 'BV1ZZZZZZZZZ', postId: '7999999999999999999', ...extra });
    const [click] = await ready;
    return { pending, click };
  };
  return { run, start, state, draft, bvid, sender, otherStudio, get page() { return browser.page; }, save, close: () => browser.close(),
    accounts: (accounts, previous) => store.save({ owner: 'local', key: 'accounts', previous,
      json: JSON.stringify({ accounts, revision: previous + 1 }) }),
    add: row => store.save({ owner: 'local', key: row.id, previous: 0, json: JSON.stringify(row) }),
    record: () => store.read('local', draftId), update: () => save({ ...draft, revision: 2 }, 1) };
}

test('only supported sites and their own account IDs can open the fixed creator pages', async t => {
  const f = await fixture(t);
  for (const platform of ['unknown-platform', '__proto__', 'constructor', '', null, 1, ['douyin']]) {
    assert.equal((await f.run('login', { platform })).status, 'unavailable');
  }
  assert.equal((await f.run('login', { platform: 'douyin' })).status, 'unavailable');
  assert.equal((await f.run('login', { accountId: 'douyin' })).status, 'unavailable');
  assert.equal(f.state.windows.length, 0);
  assert.equal((await f.run('login', { ...douyinAccount, url: 'https://attacker.test/' })).status, 'opened');
  assert.equal(f.state.windows[0].platform, 'douyin');
  assert.equal(f.state.url, douyin.homeUrl);
  assert.equal((await f.run('login')).status, 'opened');
  assert.equal(f.state.windows[1].platform, 'bilibili');
  assert.equal(f.state.url, 'https://member.bilibili.com/');
  assert.equal((await f.run('leave', { platform: 'douyin' })).status, 'closed');
  assert.deepEqual(f.state.windows.map(w => w.isOpen()), [false, true]);
  await f.run('login', douyinAccount);
  await f.run('leave');
  assert.ok(f.state.windows.every(w => !w.isOpen()));
});

test('a shared UUID never shares windows, stop requests or clear actions across sites', async t => {
  const f = await fixture(t);
  const accountId = randomUUID();
  const owner = 'local';
  await f.accounts([{ id: accountId, platform: 'douyin', label: 'Second' }], 0);
  const bilibili = { owner, platform: 'bilibili', accountId };
  const dy = { owner, platform: 'douyin', accountId };
  const ready = once(f.state, 'action');
  const listing = f.run('list', dy);
  const [click] = await ready;
  const [manager] = f.state.windows;
  assert.equal(manager.url, douyin.managementUrl);
  assert.equal((await f.run('login', bilibili)).status, 'changed');
  const opened = once(f.state, 'action');
  const adding = f.run('connect', bilibili);
  await opened;
  const second = f.state.windows[1];
  assert.equal(second.platform, 'bilibili');
  assert.equal(manager.platform, 'douyin');
  await f.run('stop', bilibili);
  assert.equal((await adding).status, 'cancelled');
  await f.run('clear', bilibili);
  assert.equal(second.isOpen(), false);
  assert.equal(manager.isOpen(), true);
  assert.equal((await f.run('list', dy)).status, 'busy');
  f.state.posts = [{ title: 'My post', postId }];
  await click();
  assert.equal((await listing).status, 'listed');
  assert.equal((await f.run('list', bilibili)).status, 'changed');
  assert.equal((await f.run('clear', dy)).status, 'cleared');
  assert.equal(manager.isOpen(), false);
});

test('Douyin preserves an unfinished upload while listing works and reading one exact string ID', async t => {
  const f = await fixture(t, false, 'douyin');
  const { pending, click } = await f.start();
  assert.equal(f.state.url, douyin.uploadUrl);
  assert.match(f.state.text, /Douyin/);
  assert.equal(f.state.calls.length, 0);
  await click();
  await click();
  assert.equal((await pending).status, 'partial');
  assert.equal(f.state.calls.length, 1);
  assert.equal(f.state.calls[0].videoPath, f.draft.source.path);
  assert.deepEqual(f.state.calls[0].input, { title: 'Ride', body: 'Description', tags: '#ride', filename: 'film.mp4', cover: false });
  const saved = await f.record();
  assert.equal(saved.targets[0].status, 'checking');
  assert.equal(saved.targets[0].handoff.status, 'partial');
  const [uploader] = f.state.windows;
  assert.equal(uploader.protected, true);
  const first = once(f.state, 'action');
  const listing = f.run('list');
  const [approve] = await first;
  assert.equal(f.state.url, douyin.managementUrl);
  const secondId = '7123456789123456790';
  assert.equal(Number(secondId), Number(postId));
  f.state.posts = [
    { title: 'Film', postId, values: { likes: 3 } }, { title: 'Film', postId: secondId },
    { title: 'Wrong site', bvid: f.bvid }, { title: 'Lossy', postId: Number(postId) },
  ];
  assert.deepEqual(f.state.listCalls, []);
  await approve();
  assert.deepEqual(await listing, { status: 'listed', posts: [{ title: 'Film', postId }, { title: 'Film', postId: secondId }] });
  assert.equal(f.state.calls.length, 1);
  const selection = once(f.state, 'action');
  const reading = f.run('lookup', { postId, requestId: randomUUID() });
  const [read] = await selection;
  assert.equal(f.state.windows.length, 2);
  assert.ok(f.state.text.includes(postId));
  f.state.returnedId = secondId;
  const mismatch = once(f.state, 'action');
  await read();
  const [retry] = await mismatch;
  delete f.state.returnedId;
  await retry();
  const preview = await reading;
  assert.equal(preview.postId, postId);
  assert.equal('bvid' in preview, false);
  assert.deepEqual(preview.values, { views: 0, saves: 1 });
  assert.equal((await f.run('review')).status, 'opened');
  assert.equal(f.state.focused, uploader);
  assert.equal(uploader.url, douyin.uploadUrl);
  assert.deepEqual(await f.record(), saved);
  uploader.close();
  assert.equal((await f.run('review')).status, 'opened');
  assert.equal(f.state.url, douyin.managementUrl);
  assert.equal(f.state.calls.filter(call => call.videoPath).length, 1);
});

test('only a verified empty Douyin list can return to Studio without a selection', async t => {
  const f = await fixture(t, false, 'douyin');
  const initial = once(f.state, 'action');
  const listing = f.run('list');
  let [approve] = await initial;
  for (const [status, posts] of [['unverified', []], ['listed', [{ title: 'Unknown', postId: 'invalid' }]]]) {
    f.state.listStatus = status;
    f.state.posts = posts;
    const retry = once(f.state, 'action');
    await approve();
    [approve] = await retry;
    assert.equal(f.state.parentFocused, undefined);
  }
  f.state.posts = [];
  await approve();
  assert.deepEqual(await listing, { status: 'listed', posts: [] });
  assert.ok(f.state.parentFocused);
  assert.equal(f.state.text, wordsFor('en', 'douyin').emptyList);
  assert.equal(f.state.title, undefined);
  assert.deepEqual(f.state.calls, []);
  assert.deepEqual(await f.record(), f.draft);
});

function card(title = 'River film', pending = false) {
  return { key: randomUUID(), title, pending, publishedAt: '2026年12月24日 18:49' };
}

async function approveTask(f, op, args = {}) {
  const ready = once(f.state, 'action');
  const pending = f.run(op, { requestId: randomUUID(), ...args });
  const [approve] = await ready;
  await approve();
  return pending;
}

test('a Douyin card is chosen by handle and returns its verified string ID only after the second confirmation', async t => {
  const f = await fixture(t, false, 'douyin');
  const chosen = card(), reviewing = card('Another work', true);
  f.state.posts = [{ postId: '7123456789123456790', title: 'River film' }];
  f.state.cards = [{ ...chosen, postId, values: { views: 9 }, link: 'https://untrusted.test/' }, reviewing];
  assert.deepEqual(await approveTask(f, 'list'), { status: 'listed', posts: f.state.posts, cards: [chosen, reviewing] });
  assert.equal(f.state.text, wordsFor('en', 'douyin').choosePost);
  const args = { cardKey: chosen.key };
  for (const wrong of [{ postId }, { bvid: f.bvid }, { platform: 'bilibili', accountId: 'bilibili' },
    { cardKey: 0 }, { cardKey: 'unsafe string' }]) {
    assert.equal((await f.run('lookup', { ...args, ...wrong })).status, 'unavailable');
  }
  for (const wrong of [{ cardKey: reviewing.key }, { cardKey: randomUUID() }, { owner: 'other' }, { accountId: randomUUID() }]) {
    assert.equal((await f.run('lookup', { ...args, ...wrong })).status, 'changed');
  }
  assert.equal((await f.run('lookup', args, f.otherStudio)).status, 'changed');
  assert.equal(f.state.windows.length, 1);
  const ready = once(f.state, 'action');
  const pending = f.run('lookup', args);
  let [approve] = await ready;
  assert.ok(f.state.text.includes(chosen.title));
  assert.ok(!f.state.text.includes(chosen.key));
  assert.deepEqual(f.state.calls, []);
  for (const wrong of [{ postId: Number(postId) }, { postId: f.bvid }, { postId, cardKey: reviewing.key }, { postId, bvid: f.bvid }]) {
    f.state.cardResult = wrong;
    const retry = once(f.state, 'action');
    await approve();
    [approve] = await retry;
    assert.ok(f.state.text.includes(wordsFor('en', 'douyin').noMatch));
  }
  f.state.cardResult = { postId, observedAt: 123 };
  await approve();
  assert.deepEqual(await pending, { status: 'read', cardKey: chosen.key, postId, values: { views: 0, likes: 2 }, observedAt: 123 });
  for (const call of f.state.calls) assert.deepEqual(call, args);
  assert.deepEqual(await f.record(), f.draft);
});

test('invalid or repeated handles cannot become choices or a verified empty list, and pending work cannot be read', async t => {
  const f = await fixture(t, false, 'douyin');
  const ready = once(f.state, 'action');
  const pending = f.run('list');
  let [approve] = await ready;
  const work = card('Awaiting review', true);
  f.state.posts = [];
  for (const invalid of [null, [work, work], [{ ...work, key: postId }], [{ ...work, pending: 1 }],
    [{ ...work, title: ' ' }], [{ ...work, publishedAt: 'bad' }], Array.from({ length: 51 }, () => card())]) {
    f.state.cards = invalid;
    const retry = once(f.state, 'action');
    await approve();
    [approve] = await retry;
    assert.equal(f.state.parentFocused, undefined);
  }
  f.state.cards = [work];
  await approve();
  assert.deepEqual(await pending, { status: 'listed', cards: [work], posts: [] });
  assert.equal(f.state.text, wordsFor('en', 'douyin').pendingList);
  assert.equal((await f.run('lookup', { cardKey: work.key })).status, 'changed');
  assert.deepEqual(f.state.calls, []);
});

test('refresh, navigation, a new account, a changed Studio document and closing invalidate Douyin handles', async t => {
  const f = await fixture(t, false, 'douyin');
  f.state.posts = [];
  const accountId = randomUUID();
  await f.accounts([{ id: accountId, platform: 'douyin', label: 'Second' }], 0);
  for (const change of [
    async () => { f.state.cards = []; await approveTask(f, 'list'); },
    async () => { f.state.cards = []; await approveTask(f, 'list', { accountId }); },
    async () => { await approveTask(f, 'lookup', { accountId, postId }); },
    () => f.state.windows[0].page.emit('did-navigate'),
    () => f.state.windows[0].page.emit('did-navigate-in-page'),
    () => f.sender.emit('did-navigate'),
    () => f.state.windows[0].close(),
  ]) {
    const work = card();
    f.state.cards = [work];
    assert.deepEqual((await approveTask(f, 'list')).cards, [work]);
    await change();
    assert.equal((await f.run('lookup', { cardKey: work.key })).status, 'changed');
    assert.equal(f.sender.listenerCount('did-navigate'), 0);
  }
  assert.deepEqual(f.state.calls, [{ postId, bvid: undefined }]);
});

test('renaming an account, changing the selected card or leaving its document invalidates the read', async t => {
  const f = await fixture(t, false, 'douyin');
  const accountId = randomUUID();
  const account = { id: accountId, platform: 'douyin', label: 'Second' };
  await f.accounts([account], 0);
  f.state.posts = [];
  const choose = async () => {
    const work = card();
    f.state.cards = [work];
    await approveTask(f, 'list', { accountId });
    return { cardKey: work.key, accountId };
  };
  const stale = await choose();
  await f.accounts([{ ...account, label: 'Edited' }], 1);
  assert.equal((await f.run('lookup', stale)).status, 'changed');
  assert.deepEqual(f.state.calls, []);
  f.state.cardResult = { status: 'changed' };
  const moved = await choose();
  assert.equal((await approveTask(f, 'lookup', moved)).status, 'changed');
  assert.equal(f.state.text, wordsFor('en', 'douyin').refreshList);
  assert.equal((await f.run('lookup', moved)).status, 'changed');
  const selected = await choose();
  f.state.cardResult = { postId };
  f.state.readHold = Promise.withResolvers();
  const started = once(f.state, 'reading');
  const pending = approveTask(f, 'lookup', selected);
  await started;
  f.page.emit('did-navigate-in-page');
  f.state.readHold.resolve();
  assert.equal((await pending).status, 'changed');
  assert.equal((await f.run('lookup', selected)).status, 'changed');
});

test('Douyin lookup rejects numeric, malformed and BV IDs, and a linked reading uses the saved permalink', async t => {
  const f = await fixture(t, true, 'douyin');
  for (const invalid of [f.bvid, Number(postId), '12345678901234', '123456789012345678901', postId + '?x=1', undefined]) {
    assert.equal((await f.run('lookup', { postId: invalid, bvid: f.bvid })).status, 'unavailable');
  }
  assert.equal(f.state.windows.length, 0);
  assert.equal((await f.run('prepare', { platform: undefined, accountId: 'bilibili' })).status, 'changed');
  const { pending, click } = await f.start();
  assert.equal(f.state.url, douyin.managementUrl);
  await click();
  assert.equal((await pending).postId, postId);
  assert.deepEqual(f.state.calls, [{ postId, bvid: undefined }]);
  assert.deepEqual(await f.record(), f.draft);
});

test('a Douyin login return cannot grant an upload or release a file to another site', async t => {
  const f = await fixture(t, false, 'douyin');
  f.state.redirect = douyin.homeUrl;
  const { pending, click } = await f.start();
  assert.match(f.state.text, /Sign in to Douyin/);
  delete f.state.redirect;
  const dashboard = once(f.state, 'action');
  f.state.visit(douyin.homeUrl + 'creator-micro/home');
  const [goUpload] = await dashboard;
  await click();
  assert.equal(f.state.calls.length, 0);
  const returned = once(f.state, 'action');
  await goUpload();
  const [approve] = await returned;
  assert.equal(f.state.url, douyin.uploadUrl);
  assert.equal(f.state.calls.length, 0);
  f.state.visit(uploadUrl);
  await approve();
  assert.equal(f.state.calls.length, 0);
  f.close();
  assert.equal((await pending).status, 'cancelled');
  assert.deepEqual(await f.record(), f.draft);
});

test('only a reserved Douyin upload can continue into the new post editor after verification', async t => {
  const editor = douyin.homeUrl + 'creator-micro/content/publish';
  for (const [destination, allowed] of [[editor, true], [editor + '?draft_id=123', false], [uploadUrl, false]]) {
    const f = await fixture(t, false, 'douyin');
    f.state.redirect = editor;
    const { pending, click } = await f.start();
    delete f.state.redirect;
    const ready = once(f.state, 'action');
    await click();
    const [approve] = await ready;
    assert.equal(f.state.calls.length, 0);
    assert.equal(f.state.url, douyin.uploadUrl);
    f.state.verify = true;
    const challenge = once(f.state, 'action');
    const filling = approve();
    const [resume] = await challenge;
    f.state.windows[0].url = destination;
    f.page.emit('did-navigate-in-page');
    assert.equal(f.state.resumed, undefined);
    await resume();
    await filling;
    await pending;
    assert.equal(f.state.resumed, allowed);
    assert.equal(f.state.calls.length, 1);
  }
});

test('Douyin toolbar copy covers each supported language without referring to another site', () => {
  for (const language of ['en', 'zh-CN', 'ja', 'ko', 'es']) {
    const messages = wordsFor(language, 'douyin');
    assert.deepEqual(Object.keys(messages), Object.keys(wordsFor(language)));
    for (const text of Object.values(messages)) {
      assert.ok(text.trim());
      assert.doesNotMatch(text, /bilibili|\bBV\b|B 站|빌리빌리/i);
    }
  }
});

test('Xiaohongshu sign-in grants no upload and only the saved video, copy and cover can be handed off once', async t => {
  const f = await fixture(t, false, 'xiaohongshu');
  assert.equal((await f.run('login', { accountId: 'douyin' })).status, 'unavailable');
  assert.equal((await f.run('login', { url: douyin.homeUrl })).status, 'opened');
  assert.equal(f.state.url, xiaohongshu.homeUrl);
  // 16×16 JPEG header. The native decoder is stubbed by the fixture.
  const bytes = Buffer.from('ffd8ffc00011080010001003012200021101031101ffd9', 'hex');
  const common = { ...f.draft.common, cover: 'data:image/jpeg;base64,' + bytes.toString('base64') };
  assert.equal(await f.save({ ...f.draft, revision: 2, common }, 1), true);
  f.state.redirect = 'https://creator.xiaohongshu.com/login?redirect=upload';
  const login = once(f.state, 'action');
  const pending = f.run('prepare', { revision: 2, file: '/other.mp4', title: 'Other', coverPath: '/other.jpg' });
  const [returnToUpload] = await login;
  assert.match(f.state.text, /Sign in to RedNote/);
  delete f.state.redirect;
  const upload = once(f.state, 'action');
  await returnToUpload();
  const [approve] = await upload;
  assert.match(f.state.text, /RedNote/);
  assert.equal(f.state.url, xiaohongshu.uploadUrl);
  assert.equal(f.state.calls.length, 0);
  assert.equal(f.state.cover, undefined);
  await approve();
  await approve();
  assert.equal((await pending).status, 'partial');
  assert.deepEqual(f.state.calls, [{ videoPath: f.draft.source.path,
    input: { title: 'Ride', body: 'Description', tags: '#ride', filename: 'film.mp4', cover: true } }]);
  assert.deepEqual(f.state.cover.bytes, bytes);
  const saved = await f.record();
  assert.equal(saved.targets[0].status, 'checking');
  assert.equal((await f.run('publish')).status, 'unavailable');
  f.state.posts = [];
  assert.deepEqual(await approveTask(f, 'list'), { status: 'listed', posts: [] });
  const [uploader, manager] = f.state.windows;
  assert.equal(uploader.platform, 'xiaohongshu');
  assert.equal(uploader.protected, true);
  assert.equal(uploader.url, xiaohongshu.uploadUrl);
  assert.equal(manager.url, xiaohongshu.managementUrl);
  assert.equal(f.state.text, wordsFor('en', 'xiaohongshu').emptyList);
  assert.deepEqual(await f.record(), saved);
  uploader.close();
  await assert.rejects(readFile(f.state.cover.path), { code: 'ENOENT' });
  assert.equal((await f.run('review')).status, 'opened');
  assert.equal(f.state.url, xiaohongshu.managementUrl);
  assert.equal(f.state.calls.length, 1);
});

test('Xiaohongshu lists note choices without counts, then confirms the selected note ID before returning a reading', async t => {
  const f = await fixture(t, false, 'xiaohongshu');
  const ready = once(f.state, 'action');
  const listing = f.run('list', { url: douyin.managementUrl });
  const [list] = await ready;
  assert.equal(f.state.url, xiaohongshu.managementUrl);
  assert.deepEqual(f.state.listCalls, []);
  f.state.posts = [];
  f.state.listStatus = 'unverified';
  const retry = once(f.state, 'action');
  await list();
  const [again] = await retry;
  assert.equal(f.state.parentFocused, undefined);
  delete f.state.listStatus;
  const title = 'Sunset';
  const selected = card(title), reviewing = card(title, true);
  f.state.posts = [{ title, postId: noteId, values: { saves: 1 } }, { title, postId }, { title, bvid: f.bvid }];
  f.state.cards = [{ ...selected, values: { likes: 2 } }, reviewing];
  await again();
  assert.deepEqual(await listing, { status: 'listed', posts: [{ title, postId: noteId }], cards: [selected, reviewing] });
  assert.equal((await f.run('lookup', { cardKey: reviewing.key })).status, 'changed');
  assert.equal((await f.run('lookup', { cardKey: selected.key, ...douyinAccount })).status, 'changed');
  assert.equal((await f.run('lookup', { cardKey: selected.key, postId: noteId })).status, 'unavailable');
  const read = once(f.state, 'action');
  const pending = f.run('lookup', { cardKey: selected.key });
  const [approve] = await read;
  assert.ok(f.state.text.includes(title));
  assert.deepEqual(f.state.calls, []);
  f.state.cardResult = { postId };
  const mismatch = once(f.state, 'action');
  await approve();
  const [confirm] = await mismatch;
  assert.ok(f.state.text.includes(wordsFor('en', 'xiaohongshu').noMatch));
  f.state.cardResult = { postId: noteId, observedAt: 123 };
  await confirm();
  assert.deepEqual(await pending, { status: 'read', cardKey: selected.key, postId: noteId,
    values: { views: 0, likes: 2 }, observedAt: 123 });
  f.page.emit('did-navigate-in-page');
  assert.equal((await f.run('lookup', { cardKey: selected.key })).status, 'changed');
  assert.deepEqual(await f.record(), f.draft);
});

test('RedNote refreshes an old manager on an explicit list or ID request, preserving the chosen card for confirmation', async t => {
  const f = await fixture(t, true, 'xiaohongshu');
  f.state.posts = [];
  f.state.cards = [card('New note', true)];
  assert.equal((await approveTask(f, 'list')).cards[0].pending, true);
  assert.equal(f.state.force, undefined);
  const approved = card('New note');
  f.state.cards = [approved];
  assert.deepEqual((await approveTask(f, 'list')).cards, [approved]);
  assert.equal(f.state.force, true);
  f.state.cardResult = { postId: noteId };
  assert.equal((await approveTask(f, 'lookup', { cardKey: approved.key })).postId, noteId);
  assert.equal(f.state.force, undefined);
  await approveTask(f, 'lookup', { postId: noteId });
  assert.equal(f.state.force, true);
  await approveTask(f, 'report');
  assert.equal(f.state.force, undefined);
  await approveTask(f, 'report');
  assert.equal(f.state.force, true);
  assert.equal(f.state.windows.length, 2);
});

test('a linked note under review shows the reason and needs another explicit read after review', async t => {
  const f = await fixture(t, true, 'xiaohongshu');
  f.state.underReview = true;
  const { pending, click } = await f.start();
  const ask = once(f.state, 'action');
  await click();
  const [retry] = await ask;
  assert.ok(f.state.text.includes(wordsFor('en', 'xiaohongshu').pendingList));
  assert.deepEqual(await f.record(), f.draft);
  f.state.underReview = false;
  await retry();
  assert.equal((await pending).postId, noteId);
});

test('Xiaohongshu reads only complete note IDs, and a linked reading uses the saved link even when sent other IDs', async t => {
  const f = await fixture(t, true, 'xiaohongshu');
  for (const invalid of [postId, f.bvid, noteId.slice(1), noteId + '0', noteId + '?x=1', 123, [noteId], undefined]) {
    assert.equal((await f.run('lookup', { postId: invalid })).status, 'unavailable');
  }
  assert.equal((await f.run('lookup', { ...douyinAccount, postId: noteId })).status, 'unavailable');
  assert.equal(f.state.windows.length, 0);
  assert.equal((await approveTask(f, 'lookup', { postId: noteId })).postId, noteId);
  const preview = await approveTask(f, 'report', { postId: '0123456789abcdef11223345', bvid: f.bvid });
  assert.equal(f.state.url, xiaohongshu.managementUrl);
  assert.equal(preview.postId, noteId);
  assert.deepEqual(preview.values, { views: 0, saves: 1 });
  assert.deepEqual(f.state.calls, Array(2).fill({ postId: noteId, bvid: undefined }));
  assert.deepEqual(await f.record(), f.draft);
});

test('Xiaohongshu toolbar words identify the right site in every supported language', () => {
  for (const language of ['en', 'zh-CN', 'ja', 'ko', 'es']) {
    const messages = wordsFor(language, 'xiaohongshu');
    assert.deepEqual(Object.keys(messages), Object.keys(wordsFor(language)));
    assert.match(messages.prepare, /RedNote|小红书|샤오홍슈/);
    for (const text of Object.values(messages)) {
      assert.ok(text.trim());
      assert.doesNotMatch(text, /bilibili|\bBV\b|B 站|빌리빌리|douyin|抖音|더우인/i);
    }
  }
});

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

async function withVariant(f, change) {
  const { source, targets } = f.draft;
  f.state.variant = {
    ...source, path: join(source.path, '..', 'vertical.mp4'), stamp: 'a'.repeat(64), bytes: 321, modified: 99,
  };
  const video = change ? change(f.state.variant) : f.state.variant;
  await f.save({ ...f.draft, revision: 2, targets: [{ ...targets[0], video }] }, 1);
}

for (const platform of ['bilibili', 'douyin', 'xiaohongshu']) {
  test(platform + ' displays, attaches and reserves only the saved account video', async t => {
    const f = await fixture(t, false, platform);
    await withVariant(f);
    f.state.file = null; // The independent version still works if the original has moved.
    const { pending, click } = await f.start({ revision: 2, file: f.draft.source.path, video: f.draft.source });
    assert.match(f.state.text, /vertical\.mp4/);
    assert.doesNotMatch(f.state.text, /film\.mp4/);
    await click();
    await click();
    assert.equal((await pending).status, 'partial');
    assert.equal(f.state.calls.length, 1);
    assert.equal(f.state.calls[0].input.filename, 'vertical.mp4');
    assert.equal(f.state.calls[0].videoPath, f.state.variant.path);
    const row = await f.record();
    assert.deepEqual(row.source, f.draft.source);
    assert.deepEqual(row.targets[0].video, f.state.variant);
    assert.equal(row.targets[0].status, 'checking');
    assert.equal(row.targets[0].handoff.status, 'partial');
    assert.equal((await f.run('prepare', { revision: row.revision })).status, 'changed');
  });
}

test('a damaged, stale or ungranted override never falls back to the approved original', async t => {
  for (const change of [() => null, () => ({}), ...[
    { path: '/unapproved.mp4' }, { bytes: 0 }, { bytes: 222 }, { modified: 88 }, { stamp: null }, { stamp: 'b'.repeat(64) },
  ].map(patch => video => ({ ...video, ...patch }))]) {
    const f = await fixture(t);
    await withVariant(f, change);
    assert.equal((await f.run('prepare', { revision: 2 })).status, 'changed');
    assert.equal(f.state.url, undefined);
    assert.deepEqual(f.state.calls, []);
    assert.equal((await f.record()).targets[0].status, 'draft');
  }
});

for (const step of ['sign-in', 'reservation', 'attachment']) {
  test('replacing the independent file during ' + step + ' blocks a successful handoff', async t => {
    const f = await fixture(t);
    await withVariant(f);
    const { pending, click } = await f.start({ revision: 2 });
    const replace = () => { f.state.variant = { ...f.state.variant, stamp: 'b'.repeat(64) }; };
    if (step === 'sign-in') replace();
    if (step === 'reservation') f.state.onReserved = replace;
    if (step === 'attachment') f.state.onAttached = replace;
    await click();
    const reply = await pending;
    assert.equal(f.state.calls.length, step === 'attachment' ? 1 : 0);
    const target = (await f.record()).targets[0];
    if (step === 'sign-in') {
      assert.equal(reply.status, 'changed');
      assert.equal(target.status, 'draft');
    } else {
      assert.deepEqual(reply, { status: 'partial', fields: { video: 'conflict' } });
      assert.equal(target.status, 'checking');
      assert.deepEqual(target.handoff.fields, reply.fields);
    }
  });
}

for (const step of ['onReserved', 'onAttached']) {
  test('a delayed handoff never follows an edited target to another version at ' + step, async t => {
    const f = await fixture(t);
    await withVariant(f);
    f.state[step] = async () => {
      const row = await f.record();
      const targets = [{ ...row.targets[0], video: row.source }];
      await f.save({ ...row, targets, revision: row.revision + 1 }, row.revision);
    };
    const { pending, click } = await f.start({ revision: 2 });
    await click();
    assert.equal((await pending).status, 'partial');
    assert.deepEqual(f.state.calls.map(call => call.videoPath), step === 'onReserved' ? [] : [f.state.variant.path]);
    const target = (await f.record()).targets[0];
    assert.deepEqual(target.video, f.draft.source);
    assert.equal(target.handoff.status, 'checking');
  });
}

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

test('the picker lists only titles and IDs after approval and reuses its filtered page for the selected post', async t => {
  const f = await fixture(t);
  assert.equal((await f.run('list', { requestId: 'not a UUID' })).status, 'unavailable');
  assert.equal((await f.run('list', {}, {})).status, 'unavailable');
  const first = once(f.state, 'action');
  const listing = f.run('list', { draftId: undefined, revision: undefined, url: 'https://example.com/', bvid: 'fake' });
  const [start] = await first;
  assert.equal(f.state.title, 'Read video list');
  assert.equal(f.state.url, managementUrl);
  assert.doesNotMatch(f.state.text, /fake/);
  assert.deepEqual(f.state.listCalls, []);
  assert.equal((await f.run('lookup', { bvid: f.bvid })).status, 'busy');
  f.state.posts = [];
  const retry = once(f.state, 'action');
  await start();
  await retry;
  assert.match(f.state.text, /Scroll/);
  const second = once(f.state, 'action');
  const filtered = managementUrl + '?status=published&page=2';
  f.state.visit(filtered);
  const [approve] = await second;
  await start(); // The old action belongs to the previous URL.
  f.state.posts = [{ title: 'Another film', bvid: 'BV1ab411c7XZ', values: { views: 9 } }, { title: 'Film', bvid: f.bvid }];
  await approve();
  assert.deepEqual(await listing, { status: 'listed', posts: [
    { title: 'Another film', bvid: 'BV1ab411c7XZ' }, { title: 'Film', bvid: f.bvid },
  ] });
  assert.deepEqual(f.state.listCalls, [managementUrl, filtered]);
  assert.deepEqual(f.state.calls, []);
  assert.ok(f.state.parentFocused);
  const selection = once(f.state, 'action');
  const reading = f.run('lookup', { bvid: f.bvid, requestId: randomUUID() });
  const [read] = await selection;
  assert.equal(f.state.windows.length, 1);
  assert.equal(f.state.url, filtered);
  assert.equal(f.state.title, 'Read metrics');
  assert.deepEqual(f.state.calls, []);
  const verify = once(f.state, 'action');
  await read();
  const [again] = await verify;
  await again();
  assert.equal((await reading).bvid, f.bvid);
  assert.deepEqual(f.state.calls, [f.bvid, f.bvid]);
  assert.deepEqual(await f.record(), f.draft);
});

test('the picker refuses a dashboard until the user returns to submissions and confirms again', async t => {
  const f = await fixture(t);
  f.state.redirect = 'https://member.bilibili.com/platform/data-up/video';
  const ready = once(f.state, 'action');
  const pending = f.run('list');
  const [back] = await ready;
  assert.equal(f.state.title, 'Go to submissions');
  delete f.state.redirect;
  const returned = once(f.state, 'action');
  await back();
  const [approve] = await returned;
  assert.equal(f.state.url, managementUrl);
  assert.deepEqual(f.state.listCalls, []);
  assert.equal(f.state.title, 'Read video list');
  await approve();
  assert.equal((await pending).status, 'listed');
  assert.deepEqual(f.state.calls, []);
});

test('removing the selected account discards an in-flight list without exposing titles', async t => {
  const f = await fixture(t);
  const accountId = randomUUID();
  await f.accounts([{ id: accountId, platform: 'bilibili', label: 'Second' }], 0);
  assert.equal((await f.run('list', { accountId: randomUUID() })).status, 'changed');
  const ready = once(f.state, 'action');
  const pending = f.run('list', { accountId });
  const [approve] = await ready;
  assert.match(f.state.text, /Second/);
  f.state.listHold = Promise.withResolvers();
  const started = once(f.state, 'listing');
  const reading = approve();
  await started;
  await f.accounts([], 1);
  f.state.listHold.resolve();
  await reading;
  assert.deepEqual(await pending, { status: 'changed' });
  assert.deepEqual(f.state.listCalls, [managementUrl]);
  assert.equal(f.state.parentFocused, undefined);
});

test('changing filters while reading needs a new approval, even on another valid list URL', async t => {
  const f = await fixture(t);
  const ready = once(f.state, 'action');
  const listing = f.run('list');
  const [approve] = await ready;
  f.state.listHold = Promise.withResolvers();
  const started = once(f.state, 'listing');
  const reading = approve();
  await started;
  const filtered = managementUrl + '?page=3';
  const retry = once(f.state, 'action');
  f.state.visit(filtered);
  f.state.listHold.resolve();
  await reading;
  assert.equal(f.state.parentFocused, undefined);
  const [again] = await retry;
  f.state.posts = [{ title: 'Page three', bvid: 'BV1ab411c7XZ' }];
  await again();
  assert.deepEqual(await listing, { status: 'listed', posts: f.state.posts });
  assert.deepEqual(f.state.listCalls, [managementUrl, filtered]);
});

test('a picker and a metrics lookup cannot navigate a page with a pending handoff', async t => {
  const f = await fixture(t);
  const { pending, click } = await f.start();
  await click();
  await pending;
  const saved = await f.record();
  const [uploader] = f.state.windows;
  const first = once(f.state, 'action');
  const listing = f.run('list');
  const [approve] = await first;
  const [, manager] = f.state.windows;
  assert.equal(manager.owner, uploader.owner);
  assert.equal(manager.accountId, uploader.accountId);
  assert.equal(manager.url, managementUrl);
  assert.equal((await f.run('focus')).status, 'opened');
  assert.equal(f.state.focused, manager);
  assert.equal((await f.run('clear')).status, 'busy');
  await approve();
  assert.equal((await listing).status, 'listed');
  const selection = once(f.state, 'action');
  const reading = f.run('lookup', { bvid: f.bvid, requestId: randomUUID() });
  const [read] = await selection;
  await read();
  assert.equal((await reading).bvid, f.bvid);
  assert.equal((await f.run('review')).status, 'opened');
  assert.equal(f.state.focused, uploader);
  assert.equal(uploader.url, uploadUrl);
  assert.equal(uploader.protected, true);
  assert.deepEqual(await f.record(), saved);
  assert.equal((await f.run('clear')).status, 'cleared');
  assert.equal(manager.isOpen(), false);
  assert.equal(uploader.isOpen(), false);
});

test('cancelling the list stops only that task and leaving closes both windows', async t => {
  const f = await fixture(t);
  const { pending, click } = await f.start();
  await click();
  await pending;
  const ready = once(f.state, 'action');
  const listing = f.run('list');
  const [approve] = await ready;
  await f.run('stop', { requestId: randomUUID() });
  assert.equal((await f.run('list')).status, 'busy');
  await f.run('stop');
  assert.equal((await listing).status, 'cancelled');
  await approve();
  assert.deepEqual(f.state.listCalls, []);
  assert.ok(f.state.windows.every(win => win.isOpen()));
  assert.equal((await f.run('leave')).status, 'closed');
  assert.ok(f.state.windows.every(win => !win.isOpen()));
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

test('additional creator sites use their own management route and separate approvals for listing and reading', async t => {
  const ids = {
    weixin: 'AA67Zz909', kuaishou: '3xb23asxy91', youtube: 'tV_5yW2931a', tiktok: '7123456789123456789',
    instagram: 'C1_2-xx25Cx', facebook: '1073246271993211', threads: 'T100abc_de', x: '1234567890123456789',
    linkedin: '7234567890123456789', pinterest: '981882732056',
  };
  for (const [platform, site] of Object.entries(profiles)) {
    const f = await fixture(t, false, platform);
    const postId = ids[platform];
    if (platform === 'youtube') {
      for (const op of ['login', 'prepare', 'lookup', 'list', 'report', 'review']) {
        assert.equal((await f.run(op, { postId })).status, 'unavailable');
      }
      assert.equal(f.state.windows.length, 0);
      continue;
    }
    assert.equal((await f.run('lookup', { postId: [postId] })).status, 'unavailable');
    assert.equal((await f.run('lookup', { cardKey: randomUUID() })).status, 'unavailable');
    assert.equal((await f.run('publish')).status, 'unavailable');
    assert.equal(f.state.windows.length, 0);
    const ready = once(f.state, 'action');
    const listing = f.run('list', { url: 'https://example.com/', postId });
    const [approve] = await ready;
    assert.equal(f.state.url, site.managementUrl);
    assert.equal(f.state.windows[0].platform, platform);
    assert.deepEqual(f.state.listCalls, []);
    const retry = once(f.state, 'action');
    f.state.posts = [];
    await approve();
    const [again] = await retry;
    f.state.posts = [{ postId, title: 'One', values: { views: 123 } }];
    await again();
    assert.deepEqual(await listing, { status: 'listed', posts: [{ postId, title: 'One' }] });
    assert.deepEqual(f.state.calls, []);
    const result = await approveTask(f, 'lookup', { postId });
    assert.equal(result.postId, postId);
    assert.deepEqual(result.values, { views: 0, saves: 1 });
    assert.deepEqual(await f.record(), f.draft);
    assert.equal((await f.run('clear')).status, 'cleared');
  }
});

test('an assisted TikTok upload stays on its own site and cannot be replayed through the toolbar', async t => {
  const f = await fixture(t, false, 'tiktok');
  const { pending, click } = await f.start();
  assert.equal(f.state.url, profiles.tiktok.uploadUrl);
  assert.match(f.state.text, /TikTok/);
  f.state.visit(profiles.instagram.uploadUrl);
  await click();
  assert.deepEqual(f.state.calls, []);
  f.close();
  assert.equal((await pending).status, 'cancelled');
  const retry = await f.start();
  await retry.click();
  await retry.click();
  assert.equal((await retry.pending).status, 'partial');
  assert.equal(f.state.calls.length, 1);
  assert.equal(f.state.calls[0].videoPath, f.draft.source.path);
  assert.equal((await f.record()).targets[0].status, 'checking');
  assert.equal((await f.run('prepare', { revision: 3 })).status, 'changed');
});

const routeFor = platform => ({ accountId: platform, platform });
async function consent(f, platforms = ['bilibili'], revision = 1) {
  f.state.accept = true;
  const reply = await f.run('approveBatch', { revision, targets: platforms.map(routeFor) });
  assert.equal(reply.status, 'approved');
  return reply.batchId;
}

test('a single portrait crop reaches Douyin and Channels unpadded with its requested slot', async t => {
  for (const platform of ['douyin', 'weixin']) {
    const f = await fixture(t, false, platform);
    const vertical = Buffer.from('ffd8ffc00011080010000c03012200021101031101ffd9', 'hex');
    const jpeg = 'data:image/jpeg;base64,' + vertical.toString('base64');
    const common = { ...f.draft.common, cover: jpeg, coverRatio: '3:4' };
    assert.equal(await f.save({ ...f.draft, revision: 2, common }, 1), true);
    const batchId = await consent(f, [platform], 2);
    assert.equal(f.state.consent[0].coverRatio, '3:4');
    assert.equal(f.state.consent[0].dualCover, undefined);
    const result = await f.run('prepare', { batchId, revision: 2 });
    assert.equal(result.status, 'partial');
    assert.equal(f.state.calls[0].input.coverRatio, '3:4');
    assert.deepEqual(f.state.cover.bytes, vertical);
    assert.equal(f.state.portrait, undefined);
    f.close();
  }
});

test('Channels freezes both selected crops, verifies the packed reservation and cleans up both files', async t => {
  const f = await fixture(t, false, 'weixin');
  const horizontal = Buffer.from('ffd8ffc0001108000c001003012200021101031101ffd9', 'hex');
  const vertical = Buffer.from('ffd8ffc00011080010000c03012200021101031101ffd9', 'hex');
  const jpeg = bytes => 'data:image/jpeg;base64,' + bytes.toString('base64');
  const common = { ...f.draft.common, cover: jpeg(vertical), coverRatio: '3:4', covers: { '4:3': jpeg(horizontal) } };
  assert.equal(await f.save({ ...f.draft, revision: 2, common }, 1), true);
  const batchId = await consent(f, ['weixin'], 2);
  assert.equal(f.state.consent[0].dualCover, true);
  assert.doesNotMatch(JSON.stringify(f.state.consent), /data:image/);
  const result = await f.run('prepare', { batchId, revision: 2, portraitPath: '/other.jpg' });
  assert.equal(result.status, 'partial');
  assert.deepEqual(f.state.cover.bytes, horizontal);
  assert.deepEqual(f.state.portrait.bytes, vertical);
  const [target] = (await f.record()).targets;
  assert.equal(target.handoff.status, 'partial');
  assert.equal(target.overrides.coverRatio, '4:3');
  assert.equal(target.overrides.cover, jpeg(horizontal));
  assert.equal(target.overrides.covers['3:4'], jpeg(vertical));
  f.close();
  await assert.rejects(readFile(f.state.cover.path), { code: 'ENOENT' });
  await assert.rejects(readFile(f.state.portrait.path), { code: 'ENOENT' });
});

test('only one native confirmation authorizes the exact frozen uploads, never a reread or replay', async t => {
  const f = await fixture(t);
  const args = { targets: [routeFor('bilibili')] };
  assert.equal((await f.run('approveBatch', args)).status, 'cancelled');
  assert.equal(f.state.calls.length, 0);
  assert.equal(f.state.windows.length, 0);
  const batchId = await consent(f);
  assert.equal(f.state.consent[0].title, 'Ride');
  assert.equal(f.state.consent[0].file, 'film.mp4');
  assert.equal((await f.run('lookup', { batchId, bvid: f.bvid })).status, 'unavailable');
  assert.equal((await f.run('prepare', { batchId }, f.otherStudio)).status, 'unavailable');
  const result = await f.run('prepare', { batchId, path: '/different.mp4' });
  assert.equal(result.status, 'partial');
  assert.equal(f.state.calls.length, 1);
  assert.equal(f.state.calls[0].videoPath, f.draft.source.path);
  assert.equal(f.state.title, undefined);
  assert.equal(f.state.background, true);
  assert.equal((await f.record()).targets[0].handoff.status, 'partial');
  assert.notEqual((await f.run('prepare', { batchId, revision: 3 })).status, 'prepared');
  assert.equal(f.state.calls.length, 1);
});

test('batch skips login, does not upload on a later redirect, and lets the next approved site proceed', async t => {
  const f = await fixture(t);
  const second = { ...f.draft.targets[0], account: { platform: 'douyin', id: 'douyin', label: '' } };
  await f.save({ ...f.draft, revision: 2, targets: [f.draft.targets[0], second] }, 1);
  const batchId = await consent(f, ['bilibili', 'douyin'], 2);
  f.state.redirect = 'https://passport.bilibili.com/login';
  const entry = { revision: 2, batchId };
  assert.equal((await f.run('prepare', entry)).status, 'unverified');
  assert.equal(f.state.calls.length, 0);
  assert.equal((await f.record()).revision, 2);
  delete f.state.redirect;
  assert.equal((await f.run('prepare', entry)).status, 'unavailable');
  assert.equal((await f.run('prepare', { ...entry, ...douyinAccount, requestId: randomUUID() })).status, 'partial');
  assert.equal(f.state.calls.length, 1);
  assert.equal((await f.record()).targets[0].status, 'draft');
  assert.equal((await f.record()).targets[1].handoff.status, 'partial');
});

test('single-use batch consent for YouTube opens only the fixed external URL and never dispatches a file', async t => {
  const f = await fixture(t, false, 'youtube');
  const batchId = await consent(f, ['youtube']);
  const requestId = randomUUID();
  const reply = await f.run('prepare', { batchId, requestId, url: 'https://example.org' });
  assert.equal(reply.status, 'manual');
  assert.equal(f.state.external, profiles.youtube.uploadUrl);
  assert.equal(f.state.calls.length, 0);
  assert.equal(f.state.url, undefined);
  const draft = await f.record();
  assert.equal(draft.revision, 2);
  assert.equal(draft.targets[0].assisted, false);
  assert.equal(draft.targets[0].handoff.id, requestId);
  assert.equal(draft.targets[0].handoff.status, 'checking');
  assert.equal(draft.targets[0].overrides.title, 'Ride');
  assert.equal(draft.targets[0].overrides.body, 'Description');
});

test('when system Studio cannot open, YouTube stays editable and the approval cannot be replayed', async t => {
  const f = await fixture(t, false, 'youtube');
  const batchId = await consent(f, ['youtube']);
  f.state.denied = true;
  assert.equal((await f.run('prepare', { batchId })).status, 'unavailable');
  assert.deepEqual(await f.record(), f.draft);
  f.state.denied = false;
  assert.equal((await f.run('prepare', { batchId })).status, 'unavailable');
  assert.equal(f.state.external, undefined);
});

test('endBatch during reservation or a post-attachment challenge never authorizes another transfer', async t => {
  for (const revoke of [true, false]) {
    const f = await fixture(t);
    const batchId = await consent(f);
    f.state.verify = true;
    if (revoke) f.state.onReserved = async () => { await f.run('endBatch', { batchId }); };
    const reply = await f.run('prepare', { batchId });
    assert.equal(reply.status, revoke ? 'cancelled' : 'partial');
    if (!revoke) assert.equal(f.state.resumed, false);
    assert.equal(f.state.calls.length, revoke ? 0 : 1);
    assert.equal((await f.record()).targets[0].status, 'checking');
  }
});

test('a new batch never replaces an earlier editor until submission was recorded and the site left the composer', async t => {
  const f = await fixture(t, false, 'xiaohongshu');
  const prior = await consent(f, ['xiaohongshu']);
  assert.equal((await f.run('prepare', { batchId: prior })).status, 'partial');
  const draftId = randomUUID();
  f.state.variant = { ...f.draft.source, path: f.draft.source.path.replace('film.mp4', 'next.mp4') };
  assert.equal(await f.add({ ...f.draft, id: draftId, source: f.state.variant }), true);
  async function attempt() {
    const { batchId } = await f.run('approveBatch', { draftId, targets: [routeFor('xiaohongshu')] });
    assert.ok(batchId);
    return (await f.run('prepare', { batchId, draftId, requestId: randomUUID() })).status;
  }
  f.state.visit(xiaohongshu.homeUrl);
  assert.equal(await attempt(), 'busy');
  f.state.visit(xiaohongshu.uploadUrl);
  const old = await f.record();
  await f.save({ ...old, revision: 4, targets: old.targets.map(t => ({ ...t, status: 'submitted' })) }, 3);
  assert.equal(await attempt(), 'busy');
  assert.equal(f.state.calls.length, 1);
  f.state.visit(xiaohongshu.homeUrl);
  assert.equal(await attempt(), 'partial');
  assert.equal(f.state.force, true);
  assert.equal(f.state.calls.length, 2);
});

test('account setup waits for its own trusted confirmation, never infers profile data from an open window', async t => {
  const f = await fixture(t);
  const a = { accountId: randomUUID() };
  const ready = once(f.state, 'action');
  const pending = f.run('connect', a);
  const [finish] = await ready;
  assert.equal(f.state.title, 'Finish adding');
  assert.equal(f.state.url, 'https://member.bilibili.com/');
  assert.equal((await f.run('focus', a)).status, 'opened');
  assert.equal((await f.run('connect', a)).status, 'busy');
  assert.equal((await f.run('clear', a)).status, 'busy');
  assert.equal((await f.run('stop', a, f.otherStudio)).status, 'cancelled');
  assert.equal((await f.run('stop', { ...a, requestId: randomUUID() })).status, 'cancelled');
  await finish();
  assert.deepEqual(await pending, { status: 'connected' });
  assert.ok(f.state.windows.every(w => !w.isOpen()));
  assert.deepEqual(f.state.calls, []);
  assert.deepEqual(f.state.listCalls, []);
  assert.equal(f.sender.listenerCount('destroyed'), 0);
  assert.equal((await f.run('connect', { requestId: null })).status, 'unavailable');
  assert.equal((await f.run('connect', { platform: 'youtube', accountId: 'youtube' })).status, 'unavailable');
});

test('account setup cancels on close, scoped stop, Studio navigation, or owner change', async t => {
  const f = await fixture(t);
  for (const cancel of [() => f.close(), () => f.run('stop'), () => f.sender.emit('did-navigate'), () => f.run('leave')]) {
    const ready = once(f.state, 'action');
    const pending = f.run('connect');
    const [finish] = await ready;
    await cancel();
    await finish();
    assert.equal((await pending).status, 'cancelled');
    assert.equal(f.state.windows.at(-1).isOpen(), false);
    assert.equal(f.sender.listenerCount('did-navigate'), 0);
  }
});

test('account setup cannot confirm a login page or replace an existing window', async t => {
  const f = await fixture(t);
  await f.run('login');
  assert.equal((await f.run('connect')).status, 'busy');
  assert.equal(f.state.windows.length, 1);
  f.close();
  f.state.redirect = 'https://passport.bilibili.com/login?code=private';
  const ready = once(f.state, 'action');
  const pending = f.run('connect');
  const [finish] = await ready;
  const retry = once(f.state, 'action');
  await finish();
  const [stale] = await retry;
  assert.match(f.state.text, /Sign in/);
  const returned = once(f.state, 'action');
  f.state.visit('https://member.bilibili.com/platform/home');
  const [complete] = await returned;
  await stale();
  await complete();
  assert.deepEqual(await pending, { status: 'connected' });
});

test('account setup uses only the registered destination and a fresh account partition for every supported embedded platform', async t => {
  const f = await fixture(t);
  const sites = { bilibili: { homeUrl: 'https://member.bilibili.com/' }, douyin, xiaohongshu, ...profiles };
  for (const [platform, { homeUrl }] of Object.entries(sites)) {
    if (platform === 'youtube') continue;
    const accountId = randomUUID();
    const ready = once(f.state, 'action');
    const pending = f.run('connect', { platform, accountId, requestId: randomUUID(), url: 'https://example.org/' });
    let [finish] = await ready;
    const opened = f.state.windows.at(-1);
    assert.equal(opened.accountId, accountId);
    assert.equal(opened.platform, platform);
    assert.equal(f.state.url, homeUrl);
    if (platform === 'douyin') {
      const afterLogin = once(f.state, 'action');
      f.state.visit(homeUrl + 'creator-micro/home');
      [finish] = await afterLogin;
    }
    await finish();
    const profile = platform === 'weixin' ? { profile: { name: 'Channel' } } : {};
    assert.deepEqual(await pending, { status: 'connected', ...profile });
    assert.equal(opened.isOpen(), false);
  }
});

async function savedAlias(t, submitted = false) {
  const f = await fixture(t, submitted);
  const account = { id: randomUUID(), platform: 'bilibili', label: 'Studio One' };
  const route = { accountId: account.id, revision: 2 };
  assert.ok(await f.accounts([account], 0));
  assert.ok(await f.save({ ...f.draft, revision: 2, targets: [{ ...f.draft.targets[0], account }] }, 1));
  return { f, account, route };
}

test('old drafts and stale Studio tabs cannot reopen a removed partition or use a new account with the same label', async t => {
  for (const submitted of [false, true]) {
    const { f, account, route } = await savedAlias(t, submitted);
    assert.equal((await f.run('login', route)).status, 'opened');
    assert.equal((await f.run('clear', route)).status, 'cleared');
    assert.ok(await f.accounts([{ ...account, id: randomUUID() }], 1));
    assert.equal((await f.run('login', route)).status, 'changed');
    assert.equal((await f.run(submitted ? 'report' : 'prepare', route)).status, 'changed');
    assert.equal((await f.run('clear', route)).status, 'cleared');
    assert.ok(f.state.windows.every(w => !w.isOpen()));
    assert.deepEqual((await f.record()).targets[0].account, account);
    assert.deepEqual(f.state.calls, []);
  }
});

test('single prepare uses the current directory label and checks the account again before attaching', async t => {
  const { f, account, route } = await savedAlias(t);
  await f.accounts([{ ...account, label: 'Current' }], 1);
  const { pending, click } = await f.start(route);
  assert.match(f.state.text, /Current/);
  f.state.onReserved = () => f.accounts([], 2);
  await click();
  assert.equal((await pending).status, 'partial');
  assert.equal((await f.record()).targets[0].status, 'checking');
  assert.equal((await f.run('review', route)).status, 'changed');
  assert.deepEqual(f.state.calls, []);
});

test('removing a saved account while its confirmation is shown cancels file and report access', async t => {
  for (const submitted of [false, true]) {
    const { f, route } = await savedAlias(t, submitted);
    const { pending, click } = await f.start(route);
    await f.accounts([], 1);
    await click();
    assert.equal((await pending).status, 'changed');
    assert.equal((await f.record()).revision, 2);
    assert.deepEqual(f.state.calls, []);
  }
});

test('a saved local profile update requires a fresh explicit page selection before it can be confirmed', async t => {
  const { f, account, route } = await savedAlias(t);
  const args = { ...route, update: true };
  const ready = once(f.state, 'action');
  const pending = f.run('connect', args);
  const [choose] = await ready;
  assert.equal(f.state.title, 'Pick photo and name');
  f.page.getZoomFactor = () => 1;
  f.page.executeJavaScriptInIsolatedWorld = async () => ({ name: '小河' });
  await choose();
  assert.equal(f.state.title, 'Cancel selection');
  const picked = once(f.state, 'action');
  f.page.emit('before-mouse-event', { preventDefault() {} }, { button: 'left', type: 'mouseUp', x: 8, y: 10 });
  const [save] = await picked;
  assert.equal(f.state.title, 'Save profile');
  assert.equal(f.state.text, '小河');
  await save();
  assert.deepEqual(await pending, { status: 'connected', profile: { name: '小河' } });
  assert.equal(f.state.windows[0].accountId, account.id);
  assert.equal(f.state.windows[0].page.listenerCount('before-mouse-event'), 0);
  await f.accounts([{ ...account, profile: { subject: 'authorized' } }], 1);
  assert.equal((await f.run('connect', args)).status, 'changed');
  await f.accounts([], 2);
  assert.equal((await f.run('connect', args)).status, 'changed');
  assert.ok(f.state.windows.every(w => !w.isOpen()));
});
