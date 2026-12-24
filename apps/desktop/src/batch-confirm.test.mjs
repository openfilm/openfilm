import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { chromium } from 'playwright-core';
import { confirmBatch } from './batch-confirm.mjs';

const incoming = '</summary><script>alert(document.cookie)</script><img onerror="alert()" src="https://bad.invalid/">';
const rows = Object.freeze([
  { platform: 'douyin', accountId: 'douyin', label: 'Main', file: 'clip.mp4', bytes: 123456, cover: true,
    destination: 'creator.douyin.com', title: 'A title', body: 'A caption', tags: '#sunset', time: '2027-09-09T20:12' },
  { platform: 'youtube', accountId: 'youtube', label: incoming, placement: 'shorts', file: 'short.mp4', bytes: 5242880,
    cover: false, destination: 'studio.youtube.com', body: incoming, title: 'A short' },
]);

function fixture(input = rows, language = 'en', load) {
  const root = Object.assign(new EventEmitter(), { isDestroyed: () => false, getBounds: () => ({}) });
  const session = Object.assign(new EventEmitter(), {
    setPermissionCheckHandler(handler) { this.check = handler; },
    setPermissionRequestHandler(handler) { this.ask = handler; },
    setDevicePermissionHandler(handler) { this.device = handler; },
    webRequest: { onBeforeRequest(handler) { session.filter = handler; } },
  });
  const page = Object.assign(new EventEmitter(), {
    getURL() { return this.url; },
    isDestroyed() { return !!win?.closed; },
    setWindowOpenHandler(fn) { this.popup = fn; },
    async loadURL(url) {
      this.url = url;
      await load?.();
    },
    async executeJavaScriptInIsolatedWorld(_id, [{ code }]) {
      this.code = code;
      this.payload = JSON.parse(Buffer.from(code.split('"').at(-2), 'base64').toString());
      return true;
    },
  });
  const opened = Promise.withResolvers();
  let win;
  class BrowserWindow extends EventEmitter {
    constructor(options) { super(); win = this; this.options = options; this.webContents = page; }
    setMenuBarVisibility() {}
    show() { this.visible = true; opened.resolve(this); }
    isVisible() { return !!this.visible; }
    isDestroyed() { return !!this.closed; }
    destroy() { this.closed = true; this.emit('closed'); }
  }
  const controller = new AbortController();
  const result = confirmBatch({ rows: input, parent: root, language, signal: controller.signal }, {
    session: { fromPartition(key) { session.key = key; return session; } }, BrowserWindow, nativeTheme: {},
    screen: { getDisplayMatching: () => ({ workArea: { width: 1280, height: 760 } }) },
  });
  const navigate = url => {
    let blocked = false;
    page.emit('will-navigate', { preventDefault() { blocked = true; }, isMainFrame: true }, url);
    assert.equal(blocked, true);
  };
  return { page, session, opened: opened.promise, root, result, navigate, abort: () => controller.abort() };
}

test('batch: only a one-time command in this modal grants the batch', async () => {
  const a = fixture(), b = fixture();
  const win = await a.opened;
  await b.opened;
  assert.equal(win.options.parent, a.root);
  assert.equal(win.options.modal, true);
  assert.ok(win.options.webPreferences.sandbox && win.options.webPreferences.contextIsolation);
  assert.equal(win.options.webPreferences.nodeIntegration, false);
  assert.equal(win.options.webPreferences.preload, undefined);
  assert.equal(win.options.webPreferences.session, a.session);
  assert.doesNotMatch(a.session.key, /^persist:/);
  assert.notEqual(a.session.key, b.session.key);
  assert.equal(a.session.check(), false);
  assert.equal(a.session.device(), false);
  a.session.ask(null, 'camera', allowed => assert.equal(allowed, false));
  assert.deepEqual(a.page.popup(), { action: 'deny' });
  assert.equal(a.page.url, b.page.url);
  assert.doesNotMatch(decodeURIComponent(a.page.url), /clip\.mp4|bad\.invalid|cookie|A caption|openfilm\.invalid/);
  for (const url of ['https://example.org/', 'file:///tmp/file', 'data:text/html,alert', a.page.payload.action + 'confirm']) {
    a.session.filter({ url }, result => assert.equal(result.cancel, true));
  }
  assert.notEqual(a.page.payload.action, b.page.payload.action);
  b.navigate(a.page.payload.action + 'confirm');
  assert.equal(await b.result, false);
  a.navigate(a.page.payload.action + 'confirm');
  assert.equal(await a.result, true);
  assert.ok(win.closed);
  assert.equal(a.root.listenerCount('closed'), 0);
});

test('batch: closing, losing the parent, cancellation, a renderer crash or a replaced document all decline', async () => {
  for (const end of [
    f => f.navigate(f.page.payload.action + 'cancel'),
    f => f.page.emit('render-process-gone'),
    f => f.page.emit('before-input-event', { preventDefault() {} }, { type: 'keyDown', key: 'Escape' }),
    f => f.root.emit('closed'),
    f => f.abort(),
    (_f, win) => win.destroy(),
    f => { f.page.url = 'https://example.org'; f.navigate(f.page.payload.action + 'confirm'); },
  ]) {
    const f = fixture();
    const win = await f.opened;
    end(f, win);
    assert.equal(await f.result, false);
    assert.ok(win.closed);
  }
  assert.equal(await fixture([]).result, false);
  assert.equal(await fixture([{ ...rows[0], platform: 'unknown' }]).result, false);
  const stuck = fixture(rows, 'en', () => new Promise(() => {}));
  stuck.abort();
  assert.equal(await stuck.result, false);
});

test('batch: unanswered consent expires without an upload', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture();
  const win = await f.opened;
  t.mock.timers.tick(300_000);
  assert.equal(await f.result, false);
  assert.ok(win.closed);
});

test('batch: text is inert, local handoff explicit, list scrolls and only a real button activation navigates', async t => {
  const browser = await chromium.launch({ headless: true });
  t.after(() => browser.close());
  const context = await browser.newContext({ offline: true, serviceWorkers: 'block' });
  const p = await context.newPage();
  const requests = [];
  p.on('request', request => requests.push(request.url()));
  await context.route('**/*', route => route.abort());
  await p.setViewportSize({ width: 680, height: 596 });
  for (const lang of ['en', 'zh-CN', 'ja', 'ko', 'es']) {
    const f = fixture([...rows, ...Array.from({ length: 9 }, (_, i) => ({ ...rows[0], accountId: 'id-' + i }))], () => lang);
    t.after(() => f.abort());
    await f.opened;
    await p.goto(f.page.url);
    assert.equal(p.url(), f.page.url);
    assert.equal(await p.evaluate(f.page.code), true);
    assert.equal(await p.locator('html').getAttribute('lang'), lang);
    assert.equal(await p.locator('[data-social-batch-row]').count(), 11);
    assert.ok(await p.locator('main').evaluate(el => el.scrollHeight > el.clientHeight));
    const second = p.locator('[data-social-batch-row=youtube]');
    assert.equal(await second.locator('.alias').textContent(), incoming);
    assert.equal(await second.locator('.site').textContent(), 'YouTube Shorts');
    assert.equal(await p.locator('img,script').count(), 0);
    await second.locator('summary').click();
    assert.ok((await second.locator('dl').textContent()).includes(incoming));
    await p.locator('[data-social-batch-confirm]').evaluate(btn => btn.click());
    assert.equal(requests.length, 0);
    const waiting = p.waitForRequest(f.page.payload.action + 'confirm', { timeout: 2500 });
    await p.locator('[data-social-batch-confirm]').click({ noWaitAfter: true });
    await waiting;
    assert.deepEqual(requests.splice(0), [f.page.payload.action + 'confirm']);
    f.abort();
    await f.result;
  }
});
