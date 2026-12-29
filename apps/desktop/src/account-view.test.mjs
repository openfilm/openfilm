import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import { phaseOf } from './account/halo.js';
import { strings } from './account/i18n/words.js';
import { accountProtocol, createAccountView } from './account-view.mjs';

const random = () => randomBytes(32).toString('base64url');
const account = { accountToken: 'ofview_' + random(), key: 'device-fixture', email: 'one@example.test', connection: { status: 200 }, baseUrl: 'https://openfilm.dev/v1/agent' };
const id = createHash('sha256').update('account\n' + account.key).digest('hex').slice(0, 16);
const summary = { view: 'summary', plan: 'Starter', step: 1, annual: false, balance: -4, allowance: null, renewsAt: null };
const usage = { view: 'usage', month: '2026-12', daily: [0, 2, 3], breakdown: { video: 0, image: 2, audio: 3, agent: 0, other: 0 } };
const activeFrame = { valid: () => true, activated: () => true };

function fixture({ beforeRead, initial = account } = {}) {
  let current = initial;
  const reads = [];
  const opened = [];
  let onRead = () => Response.json(summary);
  const view = createAccountView({
    readAccount: async () => { await beforeRead?.(); return current; },
    openExternal: async url => { opened.push(new URL(url)); },
    fetchImpl: async (url, options) => {
      reads.push({ url, ...options });
      return onRead();
    },
  });
  const run = (action, input) => view.run({ id, action, ...input }, activeFrame);
  return { run, opened, reads, view, setRead(fn) { onRead = fn; },
    change(next) { current = next; view.observe(next); } };
}

test('first load uses only the separate account token and no browser, cookies or redirects', async () => {
  const f = fixture();
  assert.deepEqual(await f.run('summary'), { data: summary });
  assert.equal(f.opened.length, 0);
  assert.equal(f.reads.length, 1);
  const [sent] = f.reads;
  assert.equal(sent.url, 'https://openfilm.dev/api/desktop/account?view=summary');
  assert.equal(sent.method, 'GET');
  assert.deepEqual(sent.headers, { authorization: 'Bearer ' + account.accountToken, 'x-openfilm-desktop': 'summary-v1' });
  assert.equal(sent.credentials, 'omit');
  assert.equal(sent.redirect, 'error');
  assert.equal(sent.cache, 'no-store');
  assert.equal(JSON.stringify(sent).includes(account.key), false);
  for (const action of ['authorize', 'lock', 'redeem', 'devices', 'prices', 'orders', 'usage7', 'usage30']) {
    assert.deepEqual(await f.run(action), { error: 'locked' });
  }
  assert.equal(f.reads.length, 1);
});

test('website actions never carry identities, payment actions, redirects or credentials', async () => {
  const f = fixture();
  assert.deepEqual(await f.run('website', { destination: 'billing' }), { ok: true });
  assert.equal(f.opened[0].href, 'https://openfilm.dev/account#billing');
  for (const destination of ['billing?amount=100', 'pay', 'delete', 'admin', 'https://example.org']) {
    assert.equal((await f.run('website', { destination })).error, 'locked');
  }
  assert.equal(f.opened.length, 1);
  assert.equal(f.reads.length, 0);
});

test('unconnected, custom and unsigned credentials cannot read or trigger a browser', async () => {
  for (const fields of [{ email: null }, { key: null }, { baseUrl: 'https://example.com/v1/agent' },
    { connection: { status: 401 } }, { signingIn: true }, { canKeepView: false }]) {
    const f = fixture({ initial: { ...account, ...fields } });
    assert.equal((await f.run('summary')).data, undefined);
    assert.equal(f.opened.length + f.reads.length, 0);
  }
});

test('a legacy login sees a reconnect prompt only if the server supports direct display', async () => {
  for (const accountToken of [null, undefined, 'ofread_' + random(), 'ofview_bad', account.key]) {
    const f = fixture({ initial: { ...account, accountToken } });
    for (const version of ['read-v4', 'summary-v1']) {
      f.setRead(() => new Response(null, { status: 204, headers: { 'x-openfilm-desktop': version } }));
      assert.deepEqual(await f.run('summary'), { error: version === 'read-v4' ? 'websiteOnly' : 'reconnect' });
    }
    assert.equal(f.opened.length, 0);
    for (const sent of f.reads) {
      assert.equal(sent.headers, undefined);
      assert.equal(sent.url, 'https://openfilm.dev/api/desktop/account/authorize');
    }
  }
});

test('a revoked connection clears all account pages, and outages never show stale balances', async () => {
  const f = fixture();
  const resets = [];
  f.view.onReset(reason => resets.push(reason));
  f.setRead(() => new Response(null, { status: 401 }));
  assert.deepEqual(await f.run('check'), { error: 'reconnect' });
  assert.equal(f.reads[0].method, 'HEAD');
  assert.deepEqual(resets, ['reconnect']);
  for (const status of [403, 429, 503]) {
    f.setRead(() => new Response(null, { status }));
    assert.equal((await f.run('summary')).data, undefined);
  }
  f.setRead(() => { throw new Error(account.accountToken); });
  assert.deepEqual(await f.run('summary'), { error: 'unavailable' });
  assert.equal(f.opened.length, 0);
});

test('replacing the read credential, closing a frame or switching away and back invalidates in-flight reads', async () => {
  for (const cause of ['switch', 'token', 'close', 'session']) {
    const f = fixture();
    const late = Promise.withResolvers();
    const started = Promise.withResolvers();
    let visible = true;
    f.setRead(() => { started.resolve(); return late.promise; });
    const result = f.view.run({ id, action: 'summary' }, { valid: () => visible });
    await started.promise;
    if (cause === 'switch') { f.change({ ...account, key: 'switched' }); f.change(account); }
    if (cause === 'token') f.change({ ...account, accountToken: 'ofview_' + random() });
    if (cause === 'close') visible = false;
    if (cause === 'session') f.view.reset();
    late.resolve(Response.json(summary));
    assert.deepEqual(await result, { error: 'changed' });
  }
});

test('account and usage switch immediately using only the service reporting period and approved fields', async () => {
  const f = fixture();
  f.setRead(() => Response.json({ ...summary, email: 'private@example.test', token: 'private' }));
  const result = await f.run('summary');
  assert.deepEqual(result.data, summary);
  for (const view of ['usage', 'previous']) {
    f.setRead(() => Response.json({ ...usage, view, breakdown: { ...usage.breakdown, unknown: 5 }, orders: ['hidden'] }));
    assert.deepEqual((await f.run(view)).data, { ...usage, view });
  }
  assert.deepEqual(f.reads.map(({ url }) => new URL(url).search), [
    '?view=summary', '?view=usage', '?view=previous',
  ]);
  for (const offset of [0, -300, 345, 841, -900, 0.2, '300']) {
    for (const action of ['usage', 'previous', 'summary']) assert.equal((await f.run(action, { offset })).error, 'locked');
  }
  assert.equal(f.reads.length, 3);
  for (const input of [summary, { ...usage, daily: [1, '2'] }, { ...usage, month: '2026-13' }, { ...usage, breakdown: {} }]) {
    f.setRead(() => Response.json(input));
    assert.equal((await f.run('usage')).error, 'unavailable');
  }
  f.setRead(() => Response.json(usage));
  assert.deepEqual((await f.run('usage')).data, usage);
});

test('only confirmed plan levels and annual status reach the banner, never payment details', async () => {
  const f = fixture();
  for (const [plan, count] of Object.entries({ Free: 1, Starter: 1, Creator: 3, Studio: 4 })) {
    for (let step = 1; step <= count; step++) {
      for (const annual of [false, true]) {
        const data = { ...summary, plan, step, annual, balance: 0 };
        f.setRead(() => Response.json({ ...data, subscriptionId: 'private', currency: 'USD', amount: 123 }));
        const result = await f.run('summary');
        if (plan === 'Free' && annual) assert.equal(result.error, 'unavailable');
        else assert.deepEqual(result.data, data);
      }
    }
  }
  for (const extra of [{ plan: '__proto__' }, { plan: 'Unknown' }, { annual: 'true' }, { annual: null },
    { step: 0 }, { step: 1.5 }, { step: 2 }, { plan: 'Creator', step: 4 }, { plan: 'Studio', step: 5 }]) {
    f.setRead(() => Response.json({ ...summary, ...extra }));
    assert.equal((await f.run('summary')).error, 'unavailable');
  }
});

test('a pending balance hides allowance and renewal until settlement', async () => {
  const f = fixture();
  const pending = { ...summary, balance: null };
  f.setRead(() => Response.json(pending));
  assert.deepEqual((await f.run('summary')).data, pending);
  for (const extra of [{ allowance: 100 }, { renewsAt: new Date().toISOString() }]) {
    f.setRead(() => Response.json({ ...pending, ...extra }));
    assert.deepEqual(await f.run('summary'), { error: 'unavailable' });
  }
});

test('the parts of a balance come with when they run out, and one that is not understood leaves only them out', async () => {
  const f = fixture();
  const lots = [{ kind: 'plan', credits: 400, expiresAt: '2027-01-12T04:00:00.000Z' }, { kind: 'pack', credits: 4000, expiresAt: '2027-06-01T00:00:00.000Z' },
    { kind: 'permanent', credits: 600, expiresAt: null }];
  const data = { ...summary, balance: 5000 };
  f.setRead(() => Response.json({ ...data, lots: lots.map(lot => ({ ...lot, id: 'private', receiptUrl: 'private' })) }));
  assert.deepEqual((await f.run('summary')).data, { ...data, lots });
  for (const wrong of [undefined, null, 'x', [null], [{ ...lots[0], kind: 'constructor' }], [{ ...lots[0], credits: 0 }], [{ ...lots[0], credits: '4' }],
    [{ ...lots[0], expiresAt: null }], [{ ...lots[0], expiresAt: 'soon' }], [lots[0], { ...lots[2], expiresAt: lots[0].expiresAt }]]) {
    f.setRead(() => Response.json({ ...data, lots: wrong }));
    assert.deepEqual((await f.run('summary')).data, data);
  }
  f.setRead(() => Response.json({ ...summary, balance: null, lots }));
  assert.deepEqual((await f.run('summary')).data, { ...summary, balance: null });
});

test('a background or synthetic action cannot start a connection or launch a website', async () => {
  let reads = 0;
  const f = fixture({ beforeRead: () => { reads++; } });
  for (const action of ['website', 'authorize']) {
    const request = { id, action, destination: 'overview' };
    for (const frame of [{ ...activeFrame, valid: () => false }, { ...activeFrame, activated: () => false }]) {
      assert.deepEqual(await f.view.run(request, frame), { error: 'locked' });
    }
  }
  assert.equal(reads, 0);
  assert.deepEqual(f.opened, []);
});

test('all account locales name the level and recovery actions', () => {
  for (const locale of ['en', 'zh-CN', 'es', 'ja', 'ko']) {
    const { language, labels } = strings(locale);
    assert.equal(language, locale);
    assert.match(labels.level, /[{]n[}]/);
    for (const key of ['openCredits', 'openUsage', 'checkAgain', 'reconnect']) {
      assert.ok(labels[key]?.trim(), locale + ' ' + key);
    }
    for (const [key, value] of Object.entries(strings('en').labels)) {
      const args = text => text.match(/[{]\w+[}]/g)?.sort() ?? [];
      assert.deepEqual(args(labels[key]), args(value), locale + ' ' + key);
    }
  }
});

test('every plan the service names has its light, brighter than the one below, and Free none', () => {
  assert.equal(phaseOf('Free', 1), null);
  const all = [['Starter', 1], ['Creator', 1], ['Creator', 2], ['Creator', 3], ['Studio', 1], ['Studio', 2], ['Studio', 3], ['Studio', 4]].map(([plan, step]) => phaseOf(plan, step));
  assert.ok(all.every(Boolean));
  assert.equal(new Set(all.map(phase => JSON.stringify(phase))).size, all.length);
  // How far round the crescent stands grows up to Creator III; from Studio on it is whole.
  const open = all.map(phase => phase.open ?? Math.PI);
  assert.deepEqual(open, open.toSorted((a, b) => a - b));
  assert.ok(open.slice(4).every(turn => turn === Math.PI));
  assert.equal(phaseOf('Studio', 5), null);
  assert.equal(phaseOf('constructor', 1), null);
});

test('no capability in fetchable assets, nested frames or navigated documents', async () => {
  const studio = 'http://127.0.0.1:5555';
  const origin = 'openfilm-account://view';
  const contents = Object.assign(new EventEmitter(), { mainFrame: { origin: studio }, isDestroyed: () => false });
  let key;
  const frame = { origin, url: origin + '/index.html?page=account&id=' + id, parent: { origin: studio }, isDestroyed: () => false,
    executeJavaScript: async js => { key = js.match(/\('([\w-]{43})'\)$/)[1]; } };
  const api = accountProtocol({ run: async () => ({ ok: true }) }, () => studio);
  api.attach(contents, { fromId: () => frame });
  const request = (from = origin, accountId = id) => api.handle(new Request(origin + '/action', { method: 'POST',
    headers: { origin: from, 'x-account-view': key || 'fake' }, body: JSON.stringify({ id: accountId, action: 'summary' }) }));
  contents.emit('did-frame-finish-load', {}, false);
  assert.equal(key, undefined);
  assert.equal((await request()).status, 403);
  frame.parent = contents.mainFrame;
  contents.emit('did-frame-finish-load', {}, false);
  assert.ok(key);
  for (const file of ['index.html', 'view.js', 'halo.js', 'i18n/words.js', 'style.css']) {
    const res = await api.handle(new Request(origin + '/' + file));
    assert.equal((await res.text()).includes(key), false);
  }
  assert.equal((await request()).status, 200);
  assert.equal((await request(studio)).status, 403);
  assert.equal((await request(origin, '0000000000000000')).status, 403);
  contents.emit('did-start-navigation', { frame });
  assert.equal((await request()).status, 403);
  contents.emit('did-frame-finish-load', {}, false);
  frame.origin = 'https://example.test';
  assert.equal((await request()).status, 403);
  contents.emit('destroyed');
});

test('only a fresh trusted button click in the focused account frame authorizes one external action', async () => {
  const studio = 'http://127.0.0.1:5555';
  const origin = 'openfilm-account://view';
  const root = { origin: studio };
  let front = true, key, click, now = 1, visibility;
  const button = { checkVisibility: () => true };
  const context = {
    location: { origin }, performance: { now: () => now }, navigator: { userActivation: { isActive: true } },
    document: { visibilityState: 'visible', hasFocus: () => true, querySelectorAll: () => [button] },
    IntersectionObserver: class {
      constructor(watch) { visibility = watch; }
      disconnect() {}
      observe() {}
    },
    MutationObserver: class { observe() {} },
    window: { startAccount: k => { key = k; }, addEventListener: (name, fn) => { if (name === 'click') click = fn; } },
  };
  const frame = { origin, url: origin + '/index.html?page=account&id=' + id, parent: root, isDestroyed: () => false,
    executeJavaScript: async js => runInNewContext(js, context) };
  const contents = Object.assign(new EventEmitter(), { mainFrame: root, focusedFrame: frame, isDestroyed: () => false });
  const f = fixture();
  const api = accountProtocol(f.view, () => studio, () => front);
  api.attach(contents, { fromId: () => frame });
  contents.emit('did-frame-finish-load', {}, false);
  const press = (trusted = true, visible = true) => {
    visibility([{ target: button, isVisible: visible, intersectionRatio: 1 }]);
    click({ isTrusted: trusted, target: { closest: () => button } });
  };
  const request = async () => (await api.handle(new Request(origin + '/action', { method: 'POST',
    headers: { origin, 'x-account-view': key }, body: JSON.stringify({ id, action: 'website', destination: 'usage' }) }))).json();
  assert.equal((await request()).error, 'locked');
  press(false);
  assert.equal((await request()).error, 'locked');
  press(true, false);
  assert.equal((await request()).error, 'locked');
  press();
  now += 3000;
  assert.equal((await request()).error, 'locked');
  front = false;
  press();
  assert.equal((await request()).error, 'locked');
  front = true;
  contents.focusedFrame = root;
  press();
  assert.equal((await request()).error, 'locked');
  contents.focusedFrame = frame;
  press();
  assert.equal((await request()).ok, true);
  assert.equal((await request()).error, 'locked');
  assert.equal(f.opened.length, 1);
  contents.emit('destroyed');
});

test('native screenshots discard both private frames and a capture racing the first private paint', async () => {
  const studio = 'http://127.0.0.1:8888';
  const origin = 'openfilm-account://view';
  const late = Promise.withResolvers();
  const root = { origin: studio, framesInSubtree: [] };
  const contents = Object.assign(new EventEmitter(), { mainFrame: root, isDestroyed: () => false,
    executeJavaScript: async () => true, capturePage: () => late.promise });
  const frame = { origin, url: origin + '/index.html?page=account&id=' + id, parent: root, isDestroyed: () => false,
    executeJavaScript: async () => {} };
  const pages = accountProtocol({}, () => studio);
  pages.attach(contents, { fromId: () => frame });
  const capture = pages.capture(contents, {});
  root.framesInSubtree.push(frame);
  contents.emit('did-frame-finish-load', {}, false);
  late.resolve('private image');
  assert.equal(await capture, null);
  assert.equal(await pages.capture(contents, {}), null);
  root.framesInSubtree.length = 0;
  frame.detached = true;
  contents.capturePage = async () => ({ isEmpty: () => false, marker: 'after repaint' });
  assert.equal((await pages.capture(contents, {})).marker, 'after repaint');
  contents.emit('destroyed');
});

function overviewFixture() {
  let session = { overview: true, accountId: id, email: account.email, connection: null,
    baseUrl: account.baseUrl, canKeepView: true, accountToken: account.accountToken, signingIn: false };
  let time = Date.UTC(2026, 11, 31, 12);
  const hits = [];
  let reply = action => Response.json(action === 'summary' ? { ...summary, private: 'discard' } : usage);
  const view = createAccountView({
    readAccount: async () => session,
    now: () => time,
    fetchImpl: async (url, options) => {
      const action = new URL(url).searchParams.get('view') ?? (options.method === 'HEAD' ? 'check' : 'support');
      hits.push({ action, ...options });
      return reply(action);
    },
  });
  return {
    view, hits, actions: () => hits.map(hit => hit.action),
    run: (action, preferCache = true) => view.run({ action, id, preferCache }, activeFrame),
    time: () => time, advance(ms) { time += ms; },
    change(fields) { session = { ...session, ...fields }; },
    reply(fn) { reply = fn; },
  };
}

test('warming starts both aggregates together, shares in-flight work and filters fields before reuse', async () => {
  const f = overviewFixture();
  const slow = Promise.withResolvers();
  const both = Promise.withResolvers();
  f.reply(action => {
    if (f.hits.length === 2) both.resolve();
    return action === 'usage' ? slow.promise : Response.json({ ...summary, secret: 'discard' });
  });
  const warming = f.view.warm();
  await both.promise;
  const initial = f.run('usage');
  assert.deepEqual(await f.run('summary'), { data: summary, updatedAt: f.time() });
  slow.resolve(Response.json(usage));
  await warming;
  assert.deepEqual(await initial, { data: usage, updatedAt: f.time() });
  await f.view.warm();
  assert.deepEqual(await f.run('usage'), { data: usage, updatedAt: f.time() });
  assert.deepEqual(f.actions(), ['summary', 'usage']);
});

test('manual refresh, the 30-second deadline and a new UTC date force fresh reads', async () => {
  const f = overviewFixture();
  const start = f.time();
  await f.view.warm();
  f.advance(29_999);
  assert.equal((await f.run('summary')).updatedAt, start);
  await f.run('summary', false);
  f.advance(1);
  assert.equal((await f.run('summary')).updatedAt, start + 29_999);
  assert.deepEqual(await f.run('usage'), { data: usage, updatedAt: start, stale: true });
  assert.equal(f.hits.length, 3, 'what is stale is shown without asking; the page asks next');
  assert.deepEqual(await f.run('usage', false), { data: usage });
  assert.equal((await f.run('usage')).updatedAt, start + 30_000);
  f.advance(12 * 3600 * 1000 - 30_001);
  await f.view.warm();
  f.advance(1);
  await f.view.warm();
  assert.deepEqual(f.actions(), ['summary', 'usage', 'summary', 'usage', 'summary', 'usage', 'summary', 'usage']);
});

test('warm data cannot survive a changed binding, missing secure storage, sign-out or a reset', async () => {
  for (const fields of [{ accountToken: 'ofview_' + random() }, { accountId: '1234567890abcdef' },
    { email: null }, { signingIn: true }, { canKeepView: false }, { baseUrl: 'https://example.test' }]) {
    const f = overviewFixture();
    await f.view.warm();
    f.change(fields);
    assert.equal((await f.run('summary')).data, undefined);
    assert.equal(f.hits.length, 2);
    f.change({ ...account, overview: true, accountId: id, connection: null, signingIn: false, canKeepView: true });
    await f.view.warm();
    assert.equal(f.hits.length, 4);
    f.view.reset();
    await f.view.warm();
    assert.equal(f.hits.length, 6);
  }
});

test('revocation aborts the sibling read and drops late responses even if transport ignores abort', async () => {
  const f = overviewFixture();
  const late = Promise.withResolvers();
  const reset = Promise.withResolvers();
  f.view.onReset(reset.resolve);
  f.reply(action => action === 'summary' ? late.promise : new Response(null, { status: 403 }));
  const warming = f.view.warm();
  assert.equal(await reset.promise, 'reconnect');
  assert.equal(f.hits[0].signal.aborted, true);
  late.resolve(Response.json(summary));
  await warming;
  f.reply(() => new Response(null, { status: 503 }));
  assert.deepEqual(await f.run('summary'), { error: 'unavailable' });
  assert.deepEqual(await f.run('summary'), { error: 'unavailable' });
  assert.equal(f.hits.length, 4);
});

test('legacy logins share one anonymous capability check and can recheck after a server upgrade', async () => {
  const f = overviewFixture();
  f.change({ accountToken: null });
  f.reply(() => new Response(null, { status: 204, headers: { 'X-OpenFilm-Account': 'read-v4' } }));
  await f.view.warm();
  for (const action of ['summary', 'usage']) assert.deepEqual(await f.run(action), { error: 'websiteOnly' });
  assert.deepEqual(f.actions(), ['support']);
  assert.equal(f.hits[0].headers, undefined);
  f.reply(() => new Response(null, { status: 204, headers: { 'X-OpenFilm-Desktop': 'summary-v1' } }));
  assert.deepEqual(await f.run('summary', false), { error: 'reconnect' });
  assert.deepEqual(f.actions(), ['support', 'support']);
});

test('prefetch never renews an idle grant, and the first visible check confirms the read only once', async () => {
  const f = overviewFixture();
  await f.view.warm();
  assert.ok(f.hits.every(hit => hit.headers['x-openfilm-prefetch'] === '1'));
  await f.run('summary');
  await f.run('usage');
  assert.equal(f.hits.length, 2);
  assert.deepEqual(await f.run('check'), { ok: true });
  assert.equal(f.hits[2].headers['x-openfilm-prefetch'], undefined);
  assert.deepEqual(await f.run('check'), { ok: true });
  assert.deepEqual(f.actions(), ['summary', 'usage', 'summary']);
  f.advance(30_000);
  f.reply(() => new Response(null, { status: 503 }));
  assert.deepEqual(await f.run('check'), { error: 'unavailable' });
  assert.equal(f.hits.at(-1).method, 'HEAD');
  assert.equal((await f.run('usage', false)).error, 'unavailable');
  assert.deepEqual(await f.run('usage'), { data: usage, updatedAt: f.time() - 30_000, stale: true }, 'an outage takes nothing off the page');
  f.reply(() => new Response(null, { status: 401 }));
  assert.deepEqual(await f.run('usage', false), { error: 'reconnect' });
  f.reply(() => new Response(null, { status: 503 }));
  assert.equal((await f.run('usage')).data, undefined, 'a revoked device keeps nothing');
});

test('an answer is kept for a day at most, and never shown as another month\'s', async () => {
  const f = overviewFixture();
  await f.view.warm();
  f.reply(() => new Response(null, { status: 503 }));
  f.advance(11 * 3600 * 1000);
  assert.equal((await f.run('usage')).stale, true);
  f.advance(3600 * 1000);
  assert.deepEqual(await f.run('usage'), { error: 'unavailable' }, 'January has begun');
  const g = overviewFixture();
  g.advance(3600 * 1000 * 24);
  await g.view.warm();
  g.reply(() => new Response(null, { status: 503 }));
  g.advance(86_400_000);
  assert.deepEqual(await g.run('summary'), { error: 'unavailable' });
});

test('a sleeping account page is cleared and only attached Studio frames receive the wake signal', async () => {
  const f = overviewFixture();
  const studio = 'http://127.0.0.1:5555';
  const origin = 'openfilm-account://view';
  const contents = Object.assign(new EventEmitter(), { mainFrame: { origin: studio }, isDestroyed: () => false });
  const scripts = [];
  const frame = { origin, url: origin + '/index.html?page=account&id=' + id, parent: contents.mainFrame,
    isDestroyed: () => false, executeJavaScript: async js => { scripts.push(js); } };
  const api = accountProtocol(f.view, () => studio);
  api.attach(contents, { fromId: () => frame });
  contents.emit('did-frame-finish-load', {}, false);
  api.reset('sleep');
  assert.equal(scripts.at(-1), "window.lockAccount?.('sleep')");
  api.resume();
  assert.equal(scripts.at(-1), 'window.resumeAccount?.()');
  frame.parent = null;
  api.resume();
  assert.equal(scripts.length, 3);
  contents.emit('destroyed');
});

test('a background tab can catch revocations but cannot renew the grant even after resume', async () => {
  const f = overviewFixture();
  const run = action => f.view.run({ action, id, preferCache: true }, { valid: () => true, foreground: () => false });
  await run('summary');
  assert.equal(f.hits[0].headers['x-openfilm-prefetch'], '1');
  assert.deepEqual(await run('check'), { ok: true });
  f.advance(30_000);
  f.reply(() => new Response(null, { status: 401 }));
  assert.deepEqual(await run('check'), { error: 'reconnect' });
  assert.deepEqual(f.actions(), ['summary', 'check']);
  assert.equal(f.hits[1].method, 'HEAD');
});
