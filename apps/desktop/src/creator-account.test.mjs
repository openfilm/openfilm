import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { connectCreator } from './creator-account.mjs';
import { profileRoute } from './creator-profile.mjs';

const red = 'https://creator.xiaohongshu.com/';
const douyin = 'https://creator.douyin.com/';
const member = 'https://member.bilibili.com/';
const space = 'https://space.bilibili.com/';
const rect = { x: 8, y: 20, width: 64, height: 64 };

test('automatic recognition has dedicated routes and excludes login, delegated and publishing pages', () => {
  assert.equal(profileRoute(red + 'new/home?source=login'), 'xiaohongshu');
  assert.equal(profileRoute(douyin + 'creator-micro/home/'), 'douyin');
  assert.equal(profileRoute(member + 'platform/home'), 'bilibili');
  assert.equal(profileRoute(space + '123'), 'space');
  for (const path of ['login', 'new/home?token=sensitive', 'new/home#/verify', 'new/home?from=login&callback=1']) {
    assert.equal(profileRoute(red + path), 'blocked');
  }
  for (const address of [red + 'newmcn/home', red + 'guild/home', red + 'new/note-manager',
    douyin + 'creator-micro/content/upload', member + 'platform/home/another', space, space + '123/video',
    'https://space.bilibili.com.evil.org/123', 'http://creator.xiaohongshu.com/new/home']) {
    assert.equal(profileRoute(address), undefined);
  }
});

async function setup(t, { homeUrl = red, address = red + 'new/home', update = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const task = Promise.withResolvers();
  const state = { address, captures: 0, reads: 0, spaces: 0, opens: 0, loading: false };
  const page = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, getURL: () => state.address, getZoomFactor: () => 1,
    isLoadingMainFrame: () => state.loading,
    async executeJavaScriptInIsolatedWorld(id) {
      assert.equal(id, 1249);
      state.reads++;
      return state.badge;
    },
    async capturePage() {
      state.captures++;
      return { isEmpty: () => false, resize: () => ({ toPNG: () => Buffer.from('frame' + state.captures) }) };
    },
  });
  const browser = {
    async open(url) { if (state.opens++) state.visit(url); return page; },
    async openOwnSpace() {
      state.spaces++;
      state.address = space + '123';
      state.loading = true;
      page.emit('did-navigate');
    },
    toolbar: bar => { state.bar = bar; },
  };
  const pending = connectCreator({ site: { homeUrl, login: url => url === homeUrl + 'login' },
    browser, task, language: 'en', live: () => true, update });
  state.visit = url => {
    state.address = url;
    state.loading = false;
    page.emit('did-navigate');
    page.emit('did-finish-load');
  };
  const tick = async ms => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };
  await tick(0);
  t.after(async () => {
    task.resolve({ status: 'cancelled' });
    await pending;
    assert.deepEqual(page.eventNames(), []);
  });
  return { page, state, pending, tick };
}

test('a late homepage render upgrades fallback to a preview until the user makes a choice', async t => {
  const { state, tick, pending } = await setup(t, { address: red + 'login' });
  await tick(10_000);
  assert.equal(state.reads, 0);
  assert.equal(state.bar.action, undefined);
  state.visit(red + 'new/home');
  await tick(4001);
  assert.equal(state.bar.pick, 'Pick manually');
  state.badge = { name: 'River', rect };
  await tick(2000);
  assert.equal(state.bar.text, 'River');
  assert.ok(state.bar.photo);
  state.bar.onPick();
  const reads = state.reads;
  await tick(30_000);
  assert.equal(state.reads, reads);
  assert.equal(state.bar.pick, 'Pick manually');
  await state.bar.onAction();
  assert.deepEqual(await pending, { status: 'connected' });
});

test('a late detection cannot replace the manual picker, even if the capture is in flight', async t => {
  const { state, tick, page, pending } = await setup(t);
  const delayed = Promise.withResolvers();
  state.badge = delayed.promise;
  await tick(250);
  await tick(4000);
  state.bar.onPick();
  delayed.resolve({ name: 'Stale', rect });
  await tick(1);
  assert.equal(state.bar.action, 'Cancel selection');
  assert.equal(state.captures, 0);
  state.badge = { name: 'Taken' };
  page.emit('before-mouse-event', { preventDefault() {} }, { type: 'mouseUp', button: 'left', x: 12, y: 34 });
  await tick(1);
  await state.bar.onAction();
  assert.deepEqual(await pending, { status: 'connected', profile: { name: 'Taken' } });
});

test('an account switch requires a new confirmation, animated pixels do not require repeated captures', async t => {
  const { state, tick, pending } = await setup(t, { update: true });
  state.badge = { name: 'First', rect };
  await tick(250);
  const first = state.bar;
  assert.equal(first.action, 'Save profile');
  state.badge = { name: 'Second', rect };
  await first.onAction();
  assert.equal(state.bar.text, 'Second');
  assert.notEqual(state.bar.photo, first.photo);
  await first.onAction();
  const original = state.bar.photo;
  state.badge = { name: 'Second', rect, sameImage: true };
  await state.bar.onAction();
  assert.deepEqual(await pending, { status: 'connected', profile: { name: 'Second', avatar: original } });
  assert.equal(state.captures, 2);
});

test('a same-document switch to another image during the crop discards the preview', async t => {
  const { state, tick } = await setup(t);
  state.badge = { name: 'Same nickname', rect, sameImage: false };
  await tick(250);
  assert.equal(state.captures, 1);
  assert.equal(state.bar.photo, undefined);
  state.badge = { name: 'Same nickname', rect, sameImage: true };
  await tick(450);
  assert.equal(state.bar.text, 'Same nickname');
  assert.ok(state.bar.photo);
});

test('navigating away during profile confirmation cancels the stale result and hides personal details', async t => {
  const { state, tick } = await setup(t);
  state.badge = { name: 'First', rect };
  await tick(250);
  const delayed = Promise.withResolvers();
  state.badge = delayed.promise;
  const action = state.bar.onAction();
  state.visit(red + 'login');
  delayed.resolve({ name: 'First', rect });
  await action;
  assert.equal(state.bar.photo, undefined);
  assert.equal(state.bar.action, undefined);
  assert.equal(state.captures, 1);
});

for (const reason of ['timeout', 'failure']) {
  test('a self-space ' + reason + ' after navigation commit returns to the original dashboard once', async t => {
    const { state, tick, page } = await setup(t, { homeUrl: member, address: member + 'platform/home' });
    state.badge = { ownSpace: true };
    await tick(250);
    assert.equal(state.spaces, 1);
    if (reason === 'failure') page.emit('did-fail-load', {}, -2, 'failed', space, true);
    await tick(12001);
    assert.equal(state.address, member);
    assert.equal(state.spaces, 1);
    assert.equal(state.opens, 2);
    assert.equal(state.bar.pick, 'Pick manually');
  });
}

test('a login overlay on the same home URL never unlocks confirmation until dismissed', async t => {
  const { state, tick, pending } = await setup(t, { homeUrl: 'https://cp.kuaishou.com/', address: 'https://cp.kuaishou.com/profile' });
  state.badge = { waiting: true };
  await tick(250);
  await tick(6000);
  assert.equal(state.bar.action, undefined);
  assert.equal(state.bar.photo, undefined);
  state.badge = { name: 'Demo', rect };
  await tick(1500);
  await tick(250);
  assert.equal(state.bar.text, 'Demo');
  state.badge = { name: 'Demo', rect, sameImage: true };
  await state.bar.onAction();
  assert.equal((await pending).profile.name, 'Demo');
});

test('automatic readers never run on another platform sign-in, editor or content detail', async t => {
  const { state, tick } = await setup(t, { homeUrl: 'https://www.threads.com/', address: 'https://www.instagram.com/' });
  state.badge = { name: 'Not this account', rect };
  await tick(6000);
  assert.equal(state.reads, 0);
  for (const path of ['login', 'accounts/login', '@name/post/1234', 'compose']) {
    state.visit('https://www.threads.com/' + path);
    await tick(6000);
  }
  assert.equal(state.reads, 0);
  assert.equal(state.captures, 0);
});
