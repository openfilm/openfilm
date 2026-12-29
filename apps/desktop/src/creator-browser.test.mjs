import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { selectProfile } from './creator-account.mjs';
import { createCreatorBrowser, creatorPage, creatorPartition, creatorRequest } from './creator-browser.mjs';

const upload = 'https://member.bilibili.com/platform/upload/video/frame';
const login = 'https://passport.bilibili.com/login';
const home = 'https://member.bilibili.com/platform/home';
const douyin = 'https://creator.douyin.com/';
const douyinUpload = douyin + 'creator-micro/content/upload';
const douyinManage = douyin + 'creator-micro/content/manage';

test('creator: persistent partitions separate owners and accounts from each other and from the general browser', () => {
  const key = creatorPartition('owner', 'acct');
  assert.match(key, /^persist:openfilm-creator-bilibili-[a-f0-9]{64}$/);
  assert.equal(key, creatorPartition('owner', 'acct'));
  assert.notEqual(key, creatorPartition('owner', 'other'));
  assert.notEqual(key, creatorPartition('other', 'acct'));
  assert.notEqual(creatorPartition('a:b', 'c'), creatorPartition('a', 'b:c'));
  for (const bad of ['', ' ', undefined, {}, 123]) assert.throws(() => creatorPartition('owner', bad));
});

test('creator: Douyin partitions are persistent and distinct, while existing Bilibili sessions retain their keys', () => {
  const key = creatorPartition('owner', 'acct', 'douyin');
  assert.match(key, /^persist:openfilm-creator-douyin-[a-f0-9]{64}$/);
  assert.equal(key, creatorPartition('owner', 'acct', 'douyin'));
  assert.notEqual(key, creatorPartition('owner', 'acct'));
  assert.notEqual(key, creatorPartition('other', 'acct', 'douyin'));
  assert.notEqual(key, creatorPartition('owner', 'other', 'douyin'));
  assert.equal(creatorPartition('owner', 'acct'), creatorPartition('owner', 'acct', 'bilibili'));
  for (const unknown of ['unknown-platform', '__proto__', '', null]) {
    assert.throws(() => creatorPartition('owner', 'acct', unknown));
    assert.equal(creatorPage(douyin, unknown), false);
    assert.equal(creatorRequest(douyin, 'script', [], unknown), false);
  }
});

test('creator: Douyin navigation, verification frames and resource permissions stay separate', () => {
  const allows = (address, type) => creatorRequest(address, type, [], 'douyin');
  for (const address of [douyin, douyinUpload, douyinManage, douyin + 'creator-micro/home']) {
    assert.equal(creatorPage(address, 'douyin'), true);
    assert.equal(allows(address, 'mainFrame'), true);
    assert.equal(creatorPage(address), false);
    assert.equal(creatorRequest(address, 'mainFrame'), false);
  }
  for (const address of ['https://verify.douyin.com/', 'https://verify.bytedance.com/', 'https://verify.zijieapi.com/']) {
    assert.equal(allows(address, 'subFrame'), true);
    assert.equal(allows(address, 'mainFrame'), false);
    assert.equal(creatorRequest(address, 'subFrame'), false);
  }
  for (const address of [upload, login, 'https://api.geetest.com/', 'https://creator.douyin.com.other.test/',
    'https://notdouyin.com/', 'https://user@creator.douyin.com/', 'https://creator.douyin.com:8080/', 'http://creator.douyin.com/']) {
    assert.equal(creatorPage(address, 'douyin'), false, address);
    assert.equal(allows(address, 'mainFrame'), false, address);
    assert.equal(allows(address, 'subFrame'), false, address);
  }
  assert.equal(allows('blob:' + douyinUpload, 'media'), true);
  assert.equal(allows('blob:' + douyinUpload, 'mainFrame'), false);
  assert.equal(allows('https://127.0.0.1/', 'xhr'), false);
});

test('creator: Xiaohongshu login and editor stay in the selected creator partition', () => {
  const platform = 'xiaohongshu';
  const key = creatorPartition('owner', 'acct', platform);
  assert.match(key, /^persist:openfilm-creator-xiaohongshu-[a-f0-9]{64}$/);
  for (const other of ['douyin', 'bilibili']) assert.notEqual(key, creatorPartition('owner', 'acct', other));
  assert.notEqual(key, creatorPartition('owner', 'other', platform));
  assert.notEqual(key, creatorPartition('other', 'acct', platform));
  const allowed = (url, type) => creatorRequest(url, type, [], platform);
  for (const path of ['login', 'publish/publish', 'new/note-manager']) {
    const address = 'https://creator.xiaohongshu.com/' + path;
    assert.equal(allowed(address, 'mainFrame'), true);
    assert.equal(creatorPage(address, 'douyin'), false);
    assert.equal(creatorPage(address, 'bilibili'), false);
  }
  for (const address of [upload, douyin, 'https://creator.xiaohongshu.com.evil.test/',
    'https://notxiaohongshu.com/', 'http://creator.xiaohongshu.com/', 'https://creator.xiaohongshu.com:8090/',
    'https://user@creator.xiaohongshu.com/', 'http://127.0.0.1/']) {
    assert.equal(allowed(address, 'mainFrame'), false);
    assert.equal(allowed(address, 'subFrame'), false);
  }
  assert.equal(allowed('https://www.xiaohongshu.com/', 'mainFrame'), false);
  assert.equal(allowed('https://verify.xiaohongshu.com/', 'subFrame'), true);
  assert.equal(allowed('https://localhost/', 'xhr'), false);
});

test('creator: uploads and login may navigate, but permission to fetch a resource does not let it own the page', () => {
  for (const address of [home, upload, login + '?gourl=' + encodeURIComponent(upload)]) {
    assert.equal(creatorPage(address), true);
    assert.equal(creatorRequest(address, 'mainFrame'), true);
  }
  for (const address of ['https://member.bilibili.com.other.test', 'https://other.test@member.bilibili.com/',
    'http://member.bilibili.com/', 'https://member.bilibili.com:5173', 'https://www.bilibili.com/', 'about:blank',
    'file:///movie.mp4', 'https://openfilm.invalid/center', 'javascript:void(0)', 'data:text/html,test', 'invalid']) {
    assert.equal(creatorPage(address), false);
    assert.equal(creatorRequest(address, 'mainFrame'), false);
  }
  assert.equal(creatorRequest('https://static.hdslb.com/s.js', 'script'), true);
  assert.equal(creatorRequest('https://static.hdslb.com/s.js', 'subFrame'), false);
  assert.equal(creatorRequest('https://api.geetest.com/', 'subFrame'), true);
  assert.equal(creatorRequest('blob:' + upload, 'media'), true);
  assert.equal(creatorRequest('blob:' + upload, 'mainFrame'), false);
  for (const address of ['http://127.0.0.1:8080/', 'https://localhost:8080/', 'wss://[::1]/', 'https://192.168.1.1/',
    'https://intranet/', 'file:///movie.mp4', 'openfilm://community', 'http://static.hdslb.com/']) {
    assert.equal(creatorRequest(address, 'xhr', ['http://127.0.0.1:8080']), false, address);
  }
});

function fixture() {
  const sessions = new Map();
  const views = [];
  const fromPartition = key => {
    if (!sessions.has(key)) {
      const ses = Object.assign(new EventEmitter(), {
        key, cleared: [], webRequest: { onBeforeRequest: fn => { ses.before = fn; } },
        setPermissionRequestHandler(fn) { this.permission = fn; },
        setPermissionCheckHandler(fn) { this.check = fn; },
        setDevicePermissionHandler(fn) { this.device = fn; },
        async closeAllConnections() { this.cleared.push('connections'); },
        async clearData() { this.cleared.push('data'); },
        async clearAuthCache() { this.cleared.push('auth'); },
      });
      sessions.set(key, ses);
    }
    return sessions.get(key);
  };
  class BaseWindow extends EventEmitter {
    contentView = Object.assign(new EventEmitter(), { children: [], addChildView(view) { this.children.push(view); } });
    getBounds() { return { x: 0, y: 0, width: 1180, height: 800 }; }
    getContentBounds() { return this.getBounds(); }
    isDestroyed() { return !!this.closed; }
    isMinimized() { return false; }
    destroy() { this.closed = true; this.emit('closed'); }
    show() {}
    focus() { this.focused = true; }
  }
  class WebContentsView {
    constructor({ webPreferences }) {
      this.webContents = Object.assign(new EventEmitter(), {
        prefs: webPreferences, history: [], navigationHistory: { canGoBack: () => false },
        setWindowOpenHandler(fn) { this.popup = fn; },
        setWebRTCIPHandlingPolicy() {},
        getURL() { return this.history.at(-1) ?? ''; },
        async loadURL(url) { this.history.push(url); this.emit('did-navigate'); this.emit('did-finish-load'); },
        async executeJavaScript(script) { this.script = script; },
        isCrashed() { return false; },
        isLoadingMainFrame() { return false; },
        isDestroyed() { return !!this.closed; },
        close(options) { this.closeOptions = options; this.closed = true; this.emit('destroyed'); },
        reload() { this.reloaded = true; },
        stop() { this.stopped = true; },
      });
      views.push(this.webContents);
    }
    setBounds(bounds) { this.bounds = bounds; }
  }
  const parent = new BaseWindow();
  const screen = { getDisplayMatching: () => ({ workArea: parent.getBounds() }) };
  const app = new EventEmitter();
  const questions = [];
  const dialog = { showMessageBox(win, options) {
    const reply = Promise.withResolvers();
    questions.push({ win, options, ...reply });
    return reply.promise;
  } };
  let closed = 0;
  const create = (accountId, platform) => createCreatorBrowser({ owner: 'creator', accountId, platform, parent, onClose: () => { closed++; } },
    { BaseWindow, WebContentsView, screen, session: { fromPartition }, app, dialog });
  return { create, parent, app, questions, views, closed: () => closed };
}

function prevented(emitter, name, ...args) {
  let stopped = false;
  emitter.emit(name, { preventDefault: () => { stopped = true; } }, ...args);
  return stopped;
}

test('creator: sandboxed site cannot escape to a popup, download, device, auth prompt, or toolbar callback', async () => {
  const { create, parent, closed } = fixture();
  const b = create('one');
  await assert.rejects(b.open('https://outside.test/'));
  assert.equal(b.window(), null);
  const page = await b.open(upload);
  const [body, bar] = b.window().contentView.children;
  assert.equal(page, body.webContents);
  const controls = bar.webContents;
  for (const wc of [page, controls]) {
    assert.equal(wc.prefs.preload, undefined);
    assert.ok(wc.prefs.sandbox && wc.prefs.contextIsolation && wc.prefs.webSecurity);
    assert.ok(!wc.prefs.nodeIntegration && !wc.prefs.devTools && !wc.prefs.webviewTag);
    assert.equal(wc.popup({ url: login }).action, 'deny');
    const ses = wc.prefs.session;
    assert.equal(ses.device(), false);
    assert.equal(ses.check(), false);
    ses.permission(wc, 'media', allowed => assert.equal(allowed, false));
    assert.ok(prevented(ses, 'will-download'));
  }
  assert.notEqual(page.prefs.session, controls.prefs.session);
  assert.ok(prevented(page, 'will-redirect', 'https://outside.test', false, true));
  assert.ok(prevented(page, 'certificate-error', null, null, null, yes => assert.equal(yes, false)));
  assert.ok(prevented(page, 'select-client-certificate', null, [], cert => assert.equal(cert, undefined)));
  assert.ok(prevented(page, 'login', null, null, (...auth) => assert.deepEqual(auth, [])));
  assert.equal(await b.open(upload), page);
  assert.deepEqual(page.history, [upload]);
  assert.equal(await b.open(home + '?code=private'), page);
  assert.doesNotMatch(controls.script, /private/);
  let actions = 0;
  const initialHeight = bar.bounds.height;
  b.toolbar({ text: 'Ready', action: 'Choose file', onAction: () => { actions++; } });
  assert.ok(bar.bounds.height > initialHeight);
  const action = () => controls.script.match(/https:\/\/openfilm\.invalid\/action\/[a-f0-9-]+/)[0];
  const first = action();
  assert.ok(prevented(page, 'will-navigate', first));
  assert.equal(actions, 0);
  b.toolbar({ text: 'Changed', action: 'Choose file', onAction: () => { actions++; } });
  const current = action();
  assert.ok(prevented(controls, 'will-navigate', first));
  assert.equal(actions, 0);
  assert.ok(prevented(controls, 'will-navigate', current));
  assert.ok(prevented(controls, 'will-navigate', current));
  await Promise.resolve();
  assert.equal(actions, 1);
  assert.ok(prevented(controls, 'will-navigate', 'https://openfilm.invalid/center'));
  assert.ok(parent.focused && b.isOpen());
  parent.destroy();
  assert.ok(page.closed && controls.closed && !b.isOpen());
  assert.equal(closed(), 1);
});

test('creator: Douyin windows share only their own sign-in, navigation checks and account cleanup', async () => {
  const { create } = fixture();
  const uploader = create('acct', 'douyin'), manager = create('acct', 'douyin'), bilibili = create('acct');
  const [post, list, other] = await Promise.all([uploader.open(douyinUpload), manager.open(douyinManage), bilibili.open(upload)]);
  const session = post.prefs.session;
  assert.equal(session.key, creatorPartition('creator', 'acct', 'douyin'));
  assert.equal(session, list.prefs.session);
  assert.notEqual(post, list);
  assert.notEqual(session, other.prefs.session);
  assert.notEqual(session, strip(uploader).prefs.session);
  assert.notEqual(strip(uploader).prefs.session, strip(manager).prefs.session);
  for (const [page, allowed, denied] of [[post, douyinManage, login], [list, douyinUpload, upload], [other, login, douyinUpload]]) {
    for (const [url, blocked] of [[allowed, false], [denied, true]]) {
      assert.equal(prevented(page, 'will-navigate', url), blocked);
      assert.equal(prevented(page, 'will-redirect', url, false, true), blocked);
      const decision = await new Promise(resolve => page.prefs.session.before({ url, resourceType: 'mainFrame' }, resolve));
      assert.equal(decision.cancel, blocked);
    }
  }
  await assert.rejects(uploader.open(upload, { force: true }));
  await assert.rejects(bilibili.open(douyin, { force: true }));
  assert.deepEqual(post.history, [douyinUpload]);
  assert.deepEqual(list.history, [douyinManage]);
  manager.close();
  await uploader.clear();
  assert.deepEqual(session.cleared, ['connections', 'data', 'auth']);
  assert.deepEqual(other.prefs.session.cleared, []);
  assert.ok(!other.isDestroyed());
  bilibili.close();
});

test('creator: a failed load can be retried without replacing the private window', async () => {
  const { create } = fixture();
  const b = create('one');
  const page = await b.open(login);
  const load = page.loadURL.bind(page);
  page.loadURL = async () => { throw new Error('Offline'); };
  await assert.rejects(b.open(upload), /Offline/);
  page.loadURL = load;
  assert.equal(await b.open(upload), page);
  assert.equal(page.getURL(), upload);
  b.close();
});

test('creator: clearing closes the account once, forgets only its own data and can reopen', async () => {
  const { create, closed } = fixture();
  const a = create('one'), b = create('two');
  const [pa, pb] = await Promise.all([a.open(upload), b.open(login)]);
  const first = a.clear();
  assert.equal(a.clear(), first);
  await first;
  assert.ok(pa.isDestroyed() && !pb.isDestroyed());
  assert.equal(closed(), 1);
  assert.deepEqual(pa.prefs.session.cleared, ['connections', 'data', 'auth']);
  assert.deepEqual(pb.prefs.session.cleared, []);
  const fresh = await a.open(upload);
  assert.notEqual(fresh, pa);
  assert.equal(fresh.prefs.session, pa.prefs.session);
  assert.equal(fresh.prefs.session.listenerCount('will-download'), 1);
  a.close(); a.close(); b.close();
  assert.equal(closed(), 3);
});

const strip = b => b.window().contentView.children[1].webContents;
const press = (b, key) => prevented(strip(b), 'will-navigate', 'https://openfilm.invalid/' + key);

test('creator: focus preserves the login redirect, a user retry revisits only an allowed address', async () => {
  const { create } = fixture();
  const b = create('one');
  const page = await b.open(upload);
  await page.loadURL(login + '?gourl=secret');
  assert.doesNotMatch(strip(b).script, /secret/);
  await page.loadURL(home);
  assert.equal(await b.open(upload), page);
  assert.equal(page.getURL(), home);
  await assert.rejects(b.open('https://example.com/', { force: true }));
  assert.equal(page.getURL(), home);
  assert.equal(await b.open(upload, { force: true }), page);
  assert.equal(page.getURL(), upload);
  await b.open(upload, { force: true });
  assert.equal(page.history.filter(x => x === upload).length, 3);
  b.close();
});

test('creator: retry replaces a hung load, ignores its old error, and closes pending navigation immediately', async () => {
  const { create, closed, app } = fixture();
  const b = create('one');
  const page = await b.open(login), controls = strip(b);
  const load = page.loadURL.bind(page);
  const stuck = Promise.withResolvers();
  page.loadURL = () => stuck.promise;
  const first = b.open(upload), second = b.open(upload);
  const replaced = Promise.all([first, second].map(p => assert.rejects(p, /replaced/)));
  page.loadURL = load;
  assert.equal(await b.open(upload, { force: true }), page);
  await replaced;
  stuck.reject(new Error('superseded'));
  await b.open(upload);
  assert.deepEqual(page.history, [login, upload]);
  page.loadURL = () => new Promise(() => {});
  const pending = b.open(home);
  b.close();
  await assert.rejects(pending, /closed/);
  assert.equal(closed(), 1);
  assert.equal(app.listenerCount('before-quit'), 0);
  for (const wc of [page, controls]) {
    assert.ok(wc.isDestroyed());
    assert.deepEqual(wc.closeOptions, { waitForBeforeUnload: false });
  }
});

test('creator: an unresponsive server or crashed renderer releases the request and permits a retry', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { create } = fixture();
  const b = create('one');
  const page = await b.open(login);
  const load = page.loadURL.bind(page);
  page.loadURL = () => new Promise(() => {});
  const timedOut = b.open(upload);
  t.mock.timers.tick(30_001);
  await assert.rejects(timedOut, /timed out/);
  assert.ok(page.stopped);
  const pending = b.open(upload);
  page.emit('render-process-gone');
  await assert.rejects(pending, /unavailable/);
  page.loadURL = load;
  await b.open(upload);
  assert.equal(page.getURL(), upload);
  strip(b).close();
  assert.ok(page.isDestroyed());
  assert.equal(b.window(), null);
});

test('creator: closing, reloading or going back during upload requires a per-window choice', async () => {
  const { create, closed, questions, parent } = fixture();
  const b = create('one');
  const page = await b.open(upload);
  let backs = 0;
  page.navigationHistory = { canGoBack: () => true, goBack: () => { backs++; } };
  b.protect(true);
  press(b, 'center');
  assert.equal(questions.length, 0);
  assert.ok(parent.focused);
  assert.ok(prevented(b.window(), 'close'));
  press(b, 'close');
  assert.equal(questions.length, 1);
  const [question] = questions;
  assert.equal(question.win, b.window());
  assert.equal(question.options.cancelId, 0);
  assert.equal(question.options.defaultId, 0);
  question.resolve({ response: 0 });
  await Promise.resolve();
  assert.ok(b.isOpen());
  press(b, 'reload');
  assert.ok(!page.reloaded);
  questions[1].resolve({ response: 1 });
  await Promise.resolve();
  assert.ok(page.reloaded);
  press(b, 'back');
  questions[2].resolve({ response: 0 });
  await Promise.resolve();
  assert.equal(backs, 0);
  press(b, 'back');
  questions[3].resolve({ response: 1 });
  await Promise.resolve();
  assert.equal(backs, 1);
  press(b, 'close');
  questions[4].resolve({ response: 1 });
  await Promise.resolve();
  assert.equal(closed(), 1);
  assert.ok(!b.isOpen());
});

test('creator: a stale question cannot close a later page or delay application quit', async () => {
  const { create, app, closed, questions } = fixture();
  const b = create('one');
  await b.open(upload);
  b.protect(true);
  press(b, 'close');
  b.protect(false);
  assert.ok(questions[0].options.signal.aborted);
  await b.open(home);
  questions[0].resolve({ response: 1 });
  await Promise.resolve();
  assert.ok(b.isOpen());
  b.protect(true);
  app.emit('before-quit', { defaultPrevented: true });
  assert.ok(b.isOpen());
  press(b, 'close');
  app.emit('before-quit', { defaultPrevented: false });
  assert.ok(questions[1].options.signal.aborted);
  await b.open(login);
  questions[1].resolve({ response: 1 });
  await Promise.resolve();
  assert.ok(b.isOpen());
  press(b, 'close');
  assert.equal(questions.length, 2);
  assert.equal(closed(), 2);
  assert.equal(app.listenerCount('before-quit'), 0);
});

test('creator: closing during account cleanup cannot reopen a signed-out window', async () => {
  const { create, parent, closed } = fixture();
  const b = create('one');
  await b.open(login);
  const clearing = b.clear();
  const pending = b.open(upload);
  b.close();
  await clearing;
  await assert.rejects(pending, /closed/);
  assert.ok(!b.isOpen());
  parent.destroy();
  await assert.rejects(b.open(upload), /Studio window closed/);
  assert.equal(closed(), 1);
});

async function waitingAtLogin(t, target = upload) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { create, views } = fixture();
  const b = create('one');
  const page = await b.open(target);
  const checks = [];
  page.executeJavaScriptInIsolatedWorld = async (world, scripts) => {
    checks.push({ world, scripts });
    return page.scanned;
  };
  const address = login + '?gourl=https://outside.test/&key=do-not-copy';
  await page.loadURL(address);
  const tick = async ms => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };
  return { b, page, views, tick, address, checks };
}

test('creator: return from a scanned login requires the original member route to stay loaded', async t => {
  const { b, page, views, tick, address, checks } = await waitingAtLogin(t);
  let actions = 0;
  b.toolbar({ text: 'Ready', action: 'Upload', onAction: () => actions++ });
  await tick(1500);
  assert.equal(views.length, 2);
  page.scanned = true;
  await tick(1500);
  assert.ok(prevented(page, 'will-navigate', 'https://www.bilibili.com/'));
  page.emit('did-start-navigation', { isMainFrame: true, url: 'https://www.bilibili.com/' });
  await tick(2999);
  assert.equal(views.length, 2);
  await tick(1);
  const probe = views[2];
  assert.equal(probe.prefs.session, page.prefs.session);
  assert.ok(probe.prefs.sandbox && !probe.prefs.nodeIntegration && !probe.prefs.preload);
  assert.equal(probe.popup({}).action, 'deny');
  assert.deepEqual(probe.history, [upload]);
  assert.equal(probe.script, undefined);
  await tick(1999);
  assert.equal(page.getURL(), address);
  await tick(1);
  assert.ok(probe.isDestroyed());
  assert.deepEqual(page.history, [upload, address, upload]);
  assert.ok(checks.length >= 3 && checks.every(x => x.world > 0 && x.scripts.length === 1));
  assert.doesNotMatch(JSON.stringify(checks), /do-not-copy|outside\.test|cookie|fetch\(|\.click\(|localStorage|sessionStorage/i);
  assert.equal(actions, 0);
  await page.loadURL(address);
  await tick(120000);
  assert.equal(views.length, 3);
  assert.equal(page.getURL(), address);
  b.close();
});

test('creator: login redirects and unstable destinations keep the QR window intact and stop after three tries', async t => {
  const target = 'https://member.bilibili.com/platform/upload-manager/article';
  const { b, page, views, tick, address } = await waitingAtLogin(t, target);
  page.scanned = true;
  await tick(1500);
  await tick(3000);
  assert.ok(prevented(views[2], 'will-redirect', login, false, true));
  await tick(0);
  assert.ok(views[2].isDestroyed());
  await tick(6000);
  views[3].emit('did-start-navigation', { isMainFrame: true });
  await tick(0);
  await tick(12000);
  await views[4].loadURL(home);
  await tick(2000);
  await tick(120000);
  assert.equal(views.length, 5);
  for (const probe of views.slice(2)) {
    assert.equal(probe.history[0], target);
    assert.ok(probe.isDestroyed());
  }
  assert.equal(page.getURL(), address);
  assert.equal(await b.open(target, { force: true }), page);
  assert.equal(page.getURL(), target);
  b.close();
});

for (const reason of ['close', 'navigation', 'protection', 'status went away']) {
  test('creator: a login check cannot change the original window after ' + reason, async t => {
    const { b, page, views, tick } = await waitingAtLogin(t);
    page.scanned = true;
    await tick(1500);
    await tick(3000);
    if (reason === 'close') b.close();
    if (reason === 'navigation') await page.loadURL(home);
    if (reason === 'protection') b.protect(true);
    if (reason === 'status went away') page.scanned = false;
    const before = page.getURL();
    await tick(2000);
    await tick(120000);
    assert.ok(views[2].isDestroyed());
    assert.equal(views.length, 3);
    assert.equal(page.getURL(), before);
    b.close();
  });
}

test('creator: arbitrary member routes cannot opt into sign-in return', async t => {
  const { b, page, views, tick, checks } = await waitingAtLogin(t, upload + '?draft_id=1');
  page.scanned = true;
  await tick(1500);
  await tick(3000);
  assert.equal(views.length, 2);
  assert.equal(checks.length, 0);
  b.close();
});

test('creator: the account home may settle on its known dashboard, and a main-frame refresh cancels a pending return', async t => {
  const center = 'https://member.bilibili.com/';
  const { b, page, views, tick, address } = await waitingAtLogin(t, center);
  page.scanned = true;
  await tick(1500);
  await tick(3000);
  await views[2].loadURL(home);
  views[2].executeJavaScriptInIsolatedWorld = async () => true;
  await tick(2000);
  assert.deepEqual(page.history, [center, address, center]);
  await b.open(upload);
  await page.loadURL(address);
  await tick(1500);
  page.emit('did-start-navigation', { isMainFrame: true, url: address });
  await tick(3000);
  assert.equal(views.length, 3);
  assert.equal(page.getURL(), address);
  b.close();
});

test('creator: explicit Channels retry preserves the login until a sandboxed check sees the actual channel', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { create, views } = fixture();
  const b = create('one', 'weixin');
  const root = 'https://channels.weixin.qq.com/';
  const page = await b.open(root);
  const address = root + 'login.html?callback=https://outside.test/&key=do-not-copy';
  const tick = async ms => {
    t.mock.timers.tick(ms);
    await new Promise(resolve => setImmediate(resolve));
  };
  await page.loadURL(address);
  await tick(15_000);
  assert.equal(views.length, 2);
  assert.equal(await b.recheckBilibili(), false);
  const failed = b.recheckWeixin();
  await tick(0);
  assert.ok(prevented(views[2], 'will-redirect', address, false, true));
  assert.equal(await failed, false);
  assert.ok(views[2].isDestroyed());
  assert.deepEqual(page.history, [root, address]);
  const check = b.recheckWeixin();
  await tick(0);
  const probe = views[3];
  assert.equal(probe.prefs.session, page.prefs.session);
  assert.ok(probe.prefs.sandbox && !probe.prefs.nodeIntegration && !probe.prefs.preload);
  assert.equal(probe.popup({}).action, 'deny');
  assert.deepEqual(probe.history, [root]);
  let ready = false;
  const scripts = [];
  probe.executeJavaScriptInIsolatedWorld = async (world, [{ code }]) => { scripts.push({ world, code }); return ready; };
  await tick(2000);
  assert.equal(page.getURL(), address);
  ready = true;
  const dashboard = root + 'platform/home';
  probe.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: dashboard });
  await probe.loadURL(dashboard);
  await tick(750);
  assert.equal(await check, true);
  assert.ok(probe.isDestroyed());
  assert.ok(scripts.every(({ world }) => world === 1249));
  assert.equal(scripts.length, 2);
  assert.doesNotMatch(JSON.stringify(scripts), /do-not-copy|outside\.test|cookie|fetch\(|\.click\(|localStorage|sessionStorage/i);
  assert.deepEqual(page.history, [root, address, root]);
  assert.equal(await b.recheckWeixin(), false);
  await page.loadURL(address);
  const stale = b.recheckWeixin();
  await page.loadURL(dashboard);
  assert.equal(await stale, false);
  assert.equal(page.getURL(), dashboard);
  b.close();
});

test('creator: Bilibili sign-in recheck uses the fixed account entry and requires the dashboard badge', async t => {
  const center = 'https://member.bilibili.com/';
  const { b, page, views, tick, address, checks } = await waitingAtLogin(t, center);
  const attempted = b.recheckBilibili();
  await tick(0);
  const probe = views[2];
  assert.equal(probe.prefs.session, page.prefs.session);
  assert.equal(probe.popup({}).action, 'deny');
  assert.deepEqual(probe.history, [center]);
  const dashboard = home + '?from=login';
  probe.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: dashboard });
  await probe.loadURL(dashboard);
  let ready = false;
  const scripts = [];
  probe.executeJavaScriptInIsolatedWorld = async (world, [{ code }]) => { scripts.push({ world, code }); return ready; };
  await tick(2000);
  assert.equal(page.getURL(), address);
  assert.equal(checks.length, 0, 'manual check does not read the sign-in form');
  ready = true;
  await tick(750);
  assert.equal(await attempted, true);
  assert.deepEqual(page.history, [center, address, center]);
  assert.ok(probe.isDestroyed());
  assert.equal(scripts.length, 2);
  assert.ok(scripts.every(({ world }) => world === 1249));
  assert.doesNotMatch(JSON.stringify(scripts), /do-not-copy|outside\.test|cookie|fetch\(|\.click\(|localStorage|sessionStorage/i);
  assert.equal(await b.recheckBilibili(), false);
  b.close();
});

test('creator: Bilibili recheck waits for did-stop-loading when loadURL resolves before the main frame is idle', async t => {
  const center = 'https://member.bilibili.com/';
  const { b, views, page, tick, address } = await waitingAtLogin(t, center);
  const checking = b.recheckBilibili();
  const probe = views[2];
  probe.isLoadingMainFrame = () => true;
  probe.executeJavaScriptInIsolatedWorld = async () => true;
  await tick(0);
  await tick(2000);
  assert.equal(page.getURL(), address);
  assert.equal(probe.isDestroyed(), false);
  probe.isLoadingMainFrame = () => false;
  probe.emit('did-stop-loading');
  await tick(1999);
  assert.equal(page.getURL(), address);
  await tick(1);
  assert.equal(await checking, true);
  assert.equal(page.getURL(), center);
  b.close();
});

test('creator: unsuccessful rechecks never replace the login or outlive the account window', async t => {
  const { b, page, views, tick, address } = await waitingAtLogin(t, 'https://member.bilibili.com/');
  const unavailable = b.recheckBilibili();
  await tick(0);
  assert.ok(prevented(views[2], 'will-redirect', home + '?callback=private', false, true));
  assert.equal(await unavailable, false);
  assert.equal(page.getURL(), address);
  const gated = b.recheckBilibili();
  await tick(0);
  views[3].executeJavaScriptInIsolatedWorld = async () => false;
  await tick(2000);
  await tick(8000);
  assert.equal(await gated, false);
  assert.ok(views[3].isDestroyed());
  assert.equal(page.getURL(), address);
  const closing = b.recheckBilibili();
  await tick(0);
  b.close();
  assert.equal(await closing, false);
  assert.ok(views[4].isDestroyed());
  assert.equal(page.getURL(), address);
});

test('creator: rechecking an account is not an upload retry', async t => {
  const { b, views } = await waitingAtLogin(t, upload);
  assert.equal(await b.recheckBilibili(), false);
  assert.equal(views.length, 2);
  b.close();
});

test('creator: background preparation leaves Studio focused until the original editor is requested', async () => {
  const { create } = fixture();
  const b = create('background');
  const page = await b.open(upload, { background: true });
  assert.equal(b.window().focused, undefined);
  assert.equal(b.address(), upload);
  b.finishBackground();
  assert.equal(await b.open(upload), page);
  assert.equal(b.window().focused, true);
  assert.deepEqual(page.history, [upload]);
  b.close();
  assert.equal(b.address(), null);
});

test('creator: profile selection button is bound to one action on the native strip', async () => {
  const { create } = fixture();
  const b = create('personal');
  const page = await b.open(home);
  let choices = 0, finished = 0;
  const show = () => b.toolbar({ text: 'Confirm your profile', action: 'Finish adding', onAction: () => { finished++; },
    pick: 'Pick photo', onPick: () => { choices++; } });
  show();
  const choice = () => strip(b).script.match(/https:\/\/openfilm\.invalid\/pick\/[a-f0-9-]+/)[0];
  const stale = choice();
  show();
  const current = choice();
  assert.ok(prevented(strip(b), 'will-navigate', stale));
  assert.ok(prevented(page, 'will-navigate', current));
  await Promise.resolve();
  assert.equal(choices, 0);
  assert.ok(prevented(strip(b), 'will-navigate', current));
  assert.ok(prevented(strip(b), 'will-navigate', current));
  await Promise.resolve();
  assert.equal(choices, 1);
  assert.equal(finished, 0);
  b.close();
});

test('creator: selection returns only a bounded local thumbnail and name, tolerates a failed capture', async () => {
  const site = { homeUrl: home, login: () => false };
  const rect = { x: 12, y: 5, width: 56, height: 56 };
  const badge = { name: '  南山  ', rect, subject: 'untrusted', avatar: 'https://example.org/image.jpg' };
  const page = {
    isDestroyed: () => false, getURL: () => home, getZoomFactor: () => 1,
    async executeJavaScriptInIsolatedWorld(world, [{ code }]) {
      assert.ok(world > 999);
      assert.match(code, /\(24,33\)$/);
      return badge;
    },
    async capturePage(area) {
      assert.deepEqual(area, rect);
      return { isEmpty: () => false, resize(size) {
        assert.deepEqual(size, { width: 64, height: 64 });
        return { toPNG: () => Buffer.from('thumb') };
      } };
    },
  };
  const pick = () => selectProfile(site, page, 24, 33, () => true);
  assert.deepEqual(await pick(), { name: '南山', avatar: 'data:image/png;base64,dGh1bWI=' });
  page.capturePage = async () => { throw new Error('capture failed'); };
  assert.deepEqual(await pick(), { name: '南山' });
  page.capturePage = async () => { page.getURL = () => login; };
  assert.equal(await pick(), undefined);
});

test('creator: selection refuses sensitive contexts, stale picks, untrusted URLs and oversized crops', async () => {
  const site = { homeUrl: home, login: url => url === login };
  let reads = 0, captures = 0;
  const page = {
    isDestroyed: () => false, getURL: () => home, getZoomFactor: () => 1,
    async executeJavaScriptInIsolatedWorld() {
      reads++;
      return { name: 'a\u202eb', avatar: 'https://example.org', rect: { x: 0, y: 0, width: 200, height: 200 } };
    },
    async capturePage() { captures++; },
  };
  const pick = () => selectProfile(site, page, 20, 30, () => true);
  await selectProfile(site, page, 'alert(1)', 30, () => true);
  await selectProfile(site, page, 20, 30, () => false);
  for (const url of [login, 'invalid', douyin, home + '/oauth', home + '?token=hidden', home + '#/verify']) {
    page.getURL = () => url;
    assert.equal(await pick(), undefined);
  }
  assert.equal(reads, 0);
  page.getURL = () => home;
  assert.equal(await pick(), undefined);
  assert.equal(reads, 1);
  assert.equal(captures, 0);
});

test('creator: self-space navigation belongs only to the active Bilibili setup window', async () => {
  const { create } = fixture();
  const root = 'https://space.bilibili.com/';
  const b = create('profile');
  const page = await b.open(home);
  page.id = 17;
  const blocked = (url, webContentsId = page.id) => {
    let result;
    page.prefs.session.before({ resourceType: 'mainFrame', url, webContentsId }, response => { result = response.cancel; });
    return result;
  };
  assert.ok(blocked(root));
  assert.ok(prevented(page, 'will-navigate', root));
  await assert.rejects(b.open(root));
  await b.openOwnSpace();
  assert.equal(page.getURL(), root);
  assert.equal(blocked(root + '123'), false);
  assert.equal(prevented(page, 'will-redirect', root + '123', false, true), false);
  assert.ok(blocked(root + '123', 19));
  for (const url of [root + '123/favlist', root + '123?token=x', root + '0', 'https://space.bilibili.com.evil.test/123', 'http://space.bilibili.com/123']) {
    assert.ok(blocked(url), url);
    assert.ok(prevented(page, 'will-navigate', url), url);
  }
  await b.open(upload);
  assert.ok(blocked(root));
  await assert.rejects(b.openOwnSpace());
  b.close();
  const other = create('profile', 'douyin');
  await other.open(douyin + 'creator-micro/home');
  await assert.rejects(other.openOwnSpace());
  other.close();
});
