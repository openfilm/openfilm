import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { connectCreator } from './creator-account.mjs';
import { chromium } from 'playwright-core';
import { biliProfile } from '../bench/fixtures/creator-profiles.mjs';
import { domesticCases } from '../bench/fixtures/creator-profiles-cn.mjs';
import { adapters } from './social-adapters.mjs';
import { profileBadge, profileRoute } from './creator-profile.mjs';

const red = 'https://creator.xiaohongshu.com/';
const douyin = 'https://creator.douyin.com/';
const member = 'https://member.bilibili.com/';
const space = 'https://space.bilibili.com/';
const passport = 'https://passport.bilibili.com/login';
const weixin = adapters.get('weixin');
const rect = { x: 8, y: 20, width: 64, height: 64 };

test('automatic recognition has dedicated routes and excludes login, delegated and publishing pages', () => {
  assert.equal(profileRoute(red + 'new/home?source=login'), 'xiaohongshu');
  assert.equal(profileRoute(douyin + 'creator-micro/home/'), 'douyin');
  assert.equal(profileRoute(member + 'platform/home'), 'bilibili');
  assert.equal(profileRoute(member), 'bilibili');
  assert.equal(profileRoute(weixin.homeUrl), 'weixin');
  assert.equal(profileRoute(weixin.homeUrl + 'platform/home?from=login'), 'weixin');
  assert.equal(profileRoute(weixin.homeUrl + 'login.html'), 'blocked');
  assert.equal(profileRoute(weixin.homeUrl + '?callback=secret'), 'blocked');
  assert.equal(profileRoute(weixin.managementUrl), undefined);
  assert.equal(profileRoute(weixin.uploadUrl), undefined);
  assert.equal(profileRoute(member + '?token=secret'), 'blocked');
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

async function setup(t, { site, homeUrl = red, address = site?.homeUrl ?? red + 'new/home', update = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const task = Promise.withResolvers();
  const state = { address, captures: 0, reads: 0, spaces: 0, opens: 0, loading: false };
  const page = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, getURL: () => state.address, getZoomFactor: () => 1,
    isLoadingMainFrame: () => state.loading,
    async executeJavaScriptInIsolatedWorld(id, [{ code }]) {
      assert.equal(id, 1249);
      state.reads++;
      if (state.evaluate) return state.evaluate(code);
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
    async recheckBilibili() { return state.recheck(); },
    async recheckWeixin() { return state.recheck(); },
    toolbar: bar => { state.bar = bar; },
  };
  const pending = connectCreator({ site: site ?? { homeUrl, login: url => url === homeUrl + 'login' || url === passport },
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

test('Channels waits at the homepage, resumes after account choice and rechecks before saving', async t => {
  const { state, tick, pending } = await setup(t, { site: weixin });
  state.badge = { waiting: true };
  await tick(250);
  assert.equal(state.reads, 1);
  await tick(4500);
  assert.equal(state.bar.action, 'Check again');
  assert.equal(state.bar.pick, undefined);
  state.badge = { waiting: true, choosing: true };
  await tick(1500);
  assert.match(state.bar.text, /Choose/);
  state.badge = { name: 'First' };
  await tick(1500);
  assert.equal(state.bar.text, 'First');
  state.badge = { name: 'Second' };
  await state.bar.onAction();
  assert.equal(state.bar.text, 'Second');
  state.badge = { waiting: true, choosing: true };
  await state.bar.onAction();
  await tick(250);
  assert.equal(state.bar.action, 'Check again');
  state.badge = { name: 'Third' };
  await state.bar.onAction();
  await tick(250);
  assert.equal(state.bar.text, 'Third');
  assert.equal(state.bar.action, 'Finish adding');
  await state.bar.onAction();
  assert.deepEqual(await pending, { status: 'connected', profile: { name: 'Third' } });
  assert.equal(state.opens, 1);
});

test('Channels never completes an unknown profile, including when a preview disappears', async t => {
  const { state, tick, pending } = await setup(t, { site: weixin, update: true });
  await tick(4500);
  assert.equal(state.bar.action, 'Check again');
  assert.equal(state.bar.pick, undefined);
  state.badge = { name: 'Channel' };
  await state.bar.onAction();
  await tick(250);
  assert.equal(state.bar.action, 'Save profile');
  state.badge = undefined;
  await state.bar.onAction();
  await tick(4500);
  assert.equal(state.bar.action, 'Check again');
  state.visit(weixin.managementUrl);
  state.badge = { name: 'Other' };
  await tick(4500);
  assert.notEqual(state.bar.action, 'Save profile');
  state.visit(weixin.homeUrl + 'platform');
  await tick(250);
  await state.bar.onAction();
  assert.deepEqual(await pending, { status: 'connected', profile: { name: 'Other' } });
});

test('Channels login recheck is explicit and does not read the login page', async t => {
  const { state, tick } = await setup(t, { site: weixin, address: weixin.homeUrl + 'login.html' });
  let attempts = 0;
  state.recheck = async () => { attempts++; return false; };
  await tick(9000);
  assert.equal(attempts, 0);
  assert.equal(state.bar.action, 'Check again');
  await state.bar.onAction();
  assert.equal(attempts, 1);
  assert.equal(state.reads, 0);
  assert.equal(state.bar.action, 'Check again');
  assert.equal(state.opens, 1);
});

test('Channels isolated reader ignores the underlying account during sign-in and account selection', async t => {
  const browser = await chromium.launch({ headless: true, args: ['--host-resolver-rules=MAP * ~NOTFOUND'] });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  const html = domesticCases.find(s => s.platform === 'weixin').pages['/'].replace(/<script>.*?<\/script>/, '');
  await page.route('**/*', route => route.request().url() === weixin.homeUrl ?
    route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }) : route.abort());
  await page.goto(weixin.homeUrl);
  const { state, tick } = await setup(t, { site: weixin });
  state.evaluate = code => { state.code = code; };
  await tick(250);
  const read = () => page.evaluate(state.code);
  assert.equal((await read()).name, '远山');
  for (const [section, choosing] of [
    ['<div class="login-panel">Sign in</div>', false],
    ['<iframe src="https://open.weixin.qq.com/connect/qrconnect"></iframe>', false],
    ['<div class="choose-finder-wrap">Choose</div>', true],
    ['<div class="changeAccount-dialog"><div class="finder-list-wrap">Choose</div></div>', true],
  ]) {
    await page.evaluate(markup => document.body.insertAdjacentHTML('beforeend', markup), section);
    const result = await read();
    assert.equal(result.waiting, true);
    assert.equal(Boolean(result.choosing), choosing);
    assert.equal(result.name, undefined);
    await page.evaluate(() => { document.body.lastElementChild.hidden = true; });
    assert.equal((await read()).name, '远山');
  }
  await page.locator('#side-bar .name').evaluate(el => { el.innerText = 'Other'; });
  assert.equal(await read(), null);
});

test('Bilibili recognizes a numeric self-space hint, never follows that URL and ignores login overlays and unrelated links', async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  const html = biliProfile().pages['/'];
  await page.route('**/*', route => route.request().url() === member ?
    route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
  await page.goto(member);
  const detect = () => page.evaluate('(' + profileBadge + ')(null, "bilibili", (' + profileRoute + ')(location.href))');
  const link = page.locator('.cc-header-v2__avatar');
  assert.deepEqual(await detect(), { ownSpace: true });
  await link.evaluate((a, url) => { a.href = url; }, space + '123?spm_id_from=abc.456');
  assert.deepEqual(await detect(), { ownSpace: true });
  await page.evaluate(() => { document.body.insertAdjacentHTML('beforeend', '<div class="bili-mini-login">登录</div>'); });
  assert.deepEqual(await detect(), { waiting: true });
  await page.evaluate(() => { document.querySelector('.bili-mini-login').remove(); });
  for (const invalid of [space + '123/video', space + '123?callback=login', 'https://space.bilibili.com.test/123']) {
    await link.evaluate((a, url) => { a.href = url; }, invalid);
    assert.equal(await detect(), null);
  }
  assert.equal(page.url(), member + 'platform/home');
});

test('a Bilibili verification dialog that appears just before manual completion blocks the stale action', async t => {
  const { state, tick } = await setup(t, { homeUrl: member, address: member + 'platform/home' });
  await tick(4001);
  assert.equal(state.bar.action, 'Finish adding');
  state.badge = { waiting: true };
  await state.bar.onAction();
  await tick(250);
  assert.equal(state.bar.action, undefined);
  assert.equal(state.captures, 0);
});

test('Bilibili SMS and QR recheck stays on login until the dashboard returns, then waits for a separate confirmation', async t => {
  const { state, tick, pending } = await setup(t, { homeUrl: member, address: passport });
  assert.equal(state.bar.action, 'Check sign-in');
  const first = state.bar;
  const result = Promise.withResolvers();
  let calls = 0;
  state.recheck = () => { calls++; return result.promise; };
  const waiting = first.onAction();
  assert.equal(state.bar.action, undefined);
  await first.onAction();
  assert.equal(calls, 1);
  result.resolve(false);
  await waiting;
  assert.equal(state.address, passport);
  assert.equal(state.reads, 0);
  assert.match(state.bar.text, /not confirmed/);
  assert.equal(state.bar.action, 'Check sign-in');
  state.recheck = () => { state.visit(member + 'platform/home'); return true; };
  await state.bar.onAction();
  state.badge = { ownSpace: true };
  await tick(250);
  assert.equal(state.spaces, 1);
  state.visit(space + '123');
  state.badge = { name: 'Maker', rect, sameImage: true };
  await tick(250);
  assert.equal(state.bar.text, 'Maker');
  assert.equal(state.bar.action, 'Finish adding');
  await state.bar.onAction();
  assert.equal((await pending).profile.name, 'Maker');
});

test('Bilibili login navigation supersedes an in-flight recheck, including a late failure', async t => {
  const { state, tick } = await setup(t, { homeUrl: member, address: passport });
  const result = Promise.withResolvers();
  state.recheck = () => result.promise;
  const action = state.bar.onAction();
  state.visit(member);
  state.badge = { waiting: true };
  await tick(250);
  result.reject(new Error('navigation replaced'));
  await action;
  await tick(4500);
  assert.equal(state.bar.action, undefined);
  assert.equal(state.captures, 0);
  assert.equal(state.spaces, 0);
});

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
