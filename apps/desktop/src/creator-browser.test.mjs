import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import { createCreatorBrowser, creatorPage, creatorPartition, creatorRequest } from './creator-browser.mjs';

const upload = 'https://member.bilibili.com/platform/upload/video/frame';
const login = 'https://passport.bilibili.com/login';
const home = 'https://member.bilibili.com/platform/home';

test('creator: persistent partitions separate owners and accounts from each other and from the general browser', () => {
  const key = creatorPartition('owner', 'acct');
  assert.match(key, /^persist:openfilm-creator-bilibili-[a-f0-9]{64}$/);
  assert.equal(key, creatorPartition('owner', 'acct'));
  assert.notEqual(key, creatorPartition('owner', 'other'));
  assert.notEqual(key, creatorPartition('other', 'acct'));
  assert.notEqual(creatorPartition('a:b', 'c'), creatorPartition('a', 'b:c'));
  for (const bad of ['', ' ', undefined, {}, 123]) assert.throws(() => creatorPartition('owner', bad));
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
        isDestroyed() { return !!this.closed; },
        close() { this.closed = true; },
      });
    }
    setBounds(bounds) { this.bounds = bounds; }
  }
  const parent = new BaseWindow();
  const screen = { getDisplayMatching: () => ({ workArea: parent.getBounds() }) };
  let closed = 0;
  const create = accountId => createCreatorBrowser({ owner: 'creator', accountId, parent, onClose: () => { closed++; } },
    { BaseWindow, WebContentsView, screen, session: { fromPartition } });
  return { create, parent, closed: () => closed };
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
