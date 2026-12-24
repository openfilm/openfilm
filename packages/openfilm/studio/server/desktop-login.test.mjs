import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { accountId, forgetAccount, signedIn, useAccount } from './accounts.mjs';
import { canKeepAccountView, changeSettings, keepAccountView, openAccountView, readSettings, sealKeysWith, vaultSealer } from './keys.mjs';
import { startSignIn, cancelSignIn } from './sign-in.mjs';
import { desktopAccount } from './account.mjs';

const site = 'https://openfilm.dev';
const provider = { id: 'openfilm', name: 'OpenFilm', signIn: {
  page: site + '/account/connect', token: site + '/api/connect/token', revoke: site + '/api/connect/revoke',
} };
const issue = () => 'ofview_' + randomBytes(32).toString('base64url');
const first = { key: 'ofk_' + 'a'.repeat(32), email: 'a@example.test' };
const second = { key: 'connection-b', email: 'b@example.test' };
const file = async () => join(await mkdtemp(join(tmpdir(), 'of-view-')), 'providers.json');
const localFetch = globalThis.fetch;
for (const name of ['OPENFILM_API_URL', 'OPENFILM_API_KEY', 'OPENFILM_DISABLE_ACCOUNT_VIEW']) delete process.env[name];
afterEach(() => {
  cancelSignIn();
  sealKeysWith(null);
  globalThis.fetch = localFetch;
});

test('one browser connection delivers a separate sealed overview to the desktop and none to generation', async () => {
  const store = await file();
  const vault = randomBytes(32);
  sealKeysWith(vaultSealer(vault));
  const token = issue();
  let page, exchange;
  globalThis.fetch = async (url, options) => {
    exchange = { url, options };
    return Response.json({ token: first.key, email: first.email, accountToken: token });
  };
  await startSignIn(provider, { desktop: canKeepAccountView(), openBrowser: url => { page = new URL(url); },
    done: async got => { await changeSettings(s => {
      signedIn(s, 'openfilm', got);
      keepAccountView(s, got.accountToken);
    }, store); },
  });
  const { state, challenge, port, desktop } = Object.fromEntries(page.searchParams);
  assert.equal(desktop, 'summary-v1');
  const callback = 'http://127.0.0.1:' + port + '/callback?state=' + state + '&code=sample';
  assert.equal((await localFetch(callback + '&code=duplicate')).status, 404);
  const reply = await localFetch(callback, { redirect: 'manual' });
  assert.equal(reply.headers.get('location'), provider.signIn.page + '?result=connected');
  assert.equal(exchange.url, provider.signIn.token);
  assert.equal(exchange.options.credentials, 'omit');
  assert.equal(exchange.options.redirect, 'error');
  const body = JSON.parse(exchange.options.body);
  assert.equal(createHash('sha256').update(body.verifier).digest('base64url'), challenge);
  assert.deepEqual(body, { code: 'sample', desktop, verifier: body.verifier });
  assert.ok(!(await readFile(store, 'utf8')).includes(token));
  sealKeysWith(null);
  assert.equal(openAccountView(await readSettings(store)), null);
  sealKeysWith(vaultSealer(vault));
  const settings = await readSettings(store);
  assert.ok(!JSON.stringify(settings).includes(token));
  const options = { settings, fetch: async () => Response.json({ data: [] }) };
  assert.equal((await desktopAccount(options)).accountToken, undefined);
  assert.equal((await desktopAccount({ ...options, overview: true })).accountToken, token);
});

test('account replacement, a different email and sign-out never carry the previous token', async () => {
  const store = await file();
  const a = issue(), b = issue();
  sealKeysWith(vaultSealer(randomBytes(32)));
  await changeSettings(s => {
    signedIn(s, 'openfilm', first);
    keepAccountView(s, a);
    signedIn(s, 'openfilm', second, { add: true });
    keepAccountView(s, b);
  }, store);
  assert.equal(openAccountView(await readSettings(store)), b);
  await changeSettings(s => useAccount(s, 'openfilm', accountId(first.key)), store);
  assert.equal(openAccountView(await readSettings(store)), a);
  const saved = JSON.parse(await readFile(store, 'utf8'));
  const slots = Object.keys(saved.sealed.accountViews);
  assert.equal(slots.length, 2);
  const [x, y] = slots;
  const tampered = structuredClone(saved);
  tampered.sealed.accountViews = { [x]: saved.sealed.accountViews[y], [y]: saved.sealed.accountViews[x] };
  await writeFile(store, JSON.stringify(tampered));
  assert.equal(openAccountView(await readSettings(store)), null);
  await writeFile(store, JSON.stringify(saved));
  const wrong = await readSettings(store);
  wrong.accounts.openfilm = second.email;
  assert.equal(openAccountView(wrong), null);
  await changeSettings(s => forgetAccount(s, 'openfilm', null), store);
  assert.equal(openAccountView(await readSettings(store)), b);
  assert.equal(Object.keys(JSON.parse(await readFile(store, 'utf8')).sealed.accountViews).length, 1);
  await changeSettings(s => signedIn(s, 'openfilm', { ...second, key: 'replacement' }), store);
  assert.equal(openAccountView(await readSettings(store)), null);
  assert.equal(JSON.parse(await readFile(store, 'utf8')).sealed.accountViews, undefined);
});

test('overview reads only local identity and its dedicated credential while generation is slow', async t => {
  const store = await file();
  sealKeysWith(vaultSealer(randomBytes(32)));
  const token = issue();
  const login = { key: 'fixture-slow', email: first.email };
  await changeSettings(s => {
    signedIn(s, 'openfilm', login);
    keepAccountView(s, token);
  }, store);
  const settings = await readSettings(store);
  let requests = 0;
  const fetch = async () => { requests++; throw new Error('unexpected request'); };
  const overview = () => desktopAccount({ settings, overview: true, fresh: true, fetch });
  const expected = {
    overview: true, accountId: accountId(login.key), email: login.email, baseUrl: site + '/v1/agent',
    canKeepView: true, accountToken: token, signingIn: false, connection: null,
  };
  assert.deepEqual(await overview(), expected);
  assert.equal(requests, 0);
  const slow = Promise.withResolvers();
  const generation = desktopAccount({ settings, fresh: true, fetch: () => slow.promise });
  t.after(() => slow.resolve(Response.json({})));
  // The private read completes before the unrelated request, even with no previous validation.
  const quick = await Promise.race([overview(), new Promise(resolve => setTimeout(() => resolve(null), 500).unref())]);
  slow.resolve(Response.json({ data: [] }));
  assert.equal((await generation).connection.status, 200);
  assert.deepEqual(quick, expected);
  assert.equal(requests, 0);
  for (const status of [401, 403]) {
    await desktopAccount({ settings, fresh: true, fetch: async () => new Response(null, { status }) });
    const denied = await overview();
    assert.equal(denied.accountId, null);
    assert.equal(denied.email, null);
    assert.equal('accountToken' in denied, false);
    assert.equal('key' in denied, false);
  }
});

test('overview cannot use a login in progress, an environment key, or a custom endpoint', async t => {
  const store = await file();
  const token = issue();
  sealKeysWith(vaultSealer(randomBytes(32)));
  await changeSettings(s => { signedIn(s, 'openfilm', first); keepAccountView(s, token); }, store);
  const settings = await readSettings(store);
  const check = async () => {
    const data = await desktopAccount({ settings, overview: true, fetch: async () => { throw new Error('offline'); } });
    assert.equal(data.accountId, null);
    assert.equal('accountToken' in data, false);
    assert.equal('key' in data, false);
    return data;
  };
  await startSignIn(provider, { desktop: true, add: true, openBrowser: () => {}, done: async () => {} });
  assert.equal((await check()).signingIn, true);
  cancelSignIn();
  t.after(() => { delete process.env.OPENFILM_API_URL; delete process.env.OPENFILM_API_KEY; });
  process.env.OPENFILM_API_URL = 'https://example.test';
  await check();
  delete process.env.OPENFILM_API_URL;
  settings.off.push('openfilm');
  await check();
  settings.off = [];
  delete settings.keys.openfilm;
  process.env.OPENFILM_API_KEY = first.key;
  await check();
});

test('an unsealed client and a nonstandard endpoint never request account access', async () => {
  assert.equal(canKeepAccountView(), false);
  const store = await file();
  const token = issue();
  await changeSettings(s => { signedIn(s, 'openfilm', first); keepAccountView(s, token); }, store);
  assert.ok(!(await readFile(store, 'utf8')).includes(token));
  const other = { ...provider, signIn: { ...provider.signIn, token: 'https://example.test/token' } };
  for (const p of [provider, other]) {
    let page;
    await startSignIn(p, { desktop: p === other, openBrowser: url => { page = new URL(url); }, done: async () => {} });
    assert.equal(page.searchParams.has('desktop'), false);
  }
});

test('a failed save or cancellation revokes the issued device and never accepts a view credential as a key', async () => {
  for (const mode of ['write', 'cancel', 'wrong']) {
    const revoked = [];
    let page, saved = false;
    globalThis.fetch = async (url, options) => {
      if (url === provider.signIn.revoke) {
        revoked.push(options.headers.authorization);
        return new Response(null, { status: 204 });
      }
      if (mode === 'cancel') cancelSignIn();
      return Response.json({ token: mode === 'wrong' ? issue() : first.key, email: first.email, accountToken: issue() });
    };
    await startSignIn(provider, { desktop: true, openBrowser: url => { page = new URL(url); },
      done: async () => { saved = true; throw new Error('no space left'); } });
    const { state, port } = Object.fromEntries(page.searchParams);
    const reply = await localFetch('http://127.0.0.1:' + port + '/callback?state=' + state + '&code=test', { redirect: 'manual' });
    assert.equal(reply.status, mode === 'cancel' ? 410 : 302);
    assert.equal(saved, mode === 'write');
    assert.deepEqual(revoked, mode === 'wrong' ? [] : ['Bearer ' + first.key]);
  }
});

test('a cancellation during the write keeps the previously connected account intact', async () => {
  const store = await file();
  const token = issue();
  sealKeysWith(vaultSealer(randomBytes(32)));
  await changeSettings(s => { signedIn(s, 'openfilm', first); keepAccountView(s, token); }, store);
  const before = await readFile(store);
  let current = true;
  await assert.rejects(changeSettings(s => {
    signedIn(s, 'openfilm', second);
    keepAccountView(s, issue());
    current = false;
  }, store, () => current), /cancelled/);
  assert.deepEqual(await readdir(dirname(store)), ['providers.json']);
  assert.deepEqual(await readFile(store), before);
  assert.equal(openAccountView(await readSettings(store)), token);
});
