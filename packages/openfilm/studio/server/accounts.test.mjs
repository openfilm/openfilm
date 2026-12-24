import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/* a fake openfilm.dev: the sign-in's token trade (a new key each time), revoking, each key's profile, the agent's
   models. Set before the providers load: OpenFilm's sign-in addresses are read as it loads. */
const revoked = [];
let minted = 0;
let onRevoke;
const PEOPLE = { river: { email: 'river@example.com', name: 'River' }, openfilm: { email: 'community@openfilm.dev', name: 'OpenFilm' } };
const owner = new Map();
const site = createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null;
  const key = req.headers.authorization?.replace(/^Bearer /, '') ?? '';
  res.setHeader('content-type', 'application/json');
  if (req.url === '/api/connect/token') {
    const who = PEOPLE[body?.code];
    if (!who) return res.writeHead(400).end(JSON.stringify({ message: 'The sign-in expired.' }));
    const token = `ofk-${body.code}-${++minted}-${randomBytes(6).toString('hex')}`;
    owner.set(token, who);
    return res.end(JSON.stringify({ token, email: who.email }));
  }
  if (req.url === '/api/connect/revoke') {
    revoked.push(key);
    if (onRevoke) return onRevoke(res);
    return res.end('{"ok":true}');
  }
  if (req.url === '/api/desktop/profile') return res.end(JSON.stringify({ user: { name: owner.get(key)?.name ?? null } }));
  if (req.url === '/v1/media/models') return res.end(JSON.stringify({ models: {} }));
  if (req.url === '/v1/agent/models') return res.end(JSON.stringify({ default: 'm', data: [{ id: 'm', name: 'M' }] }));
  res.writeHead(404).end('{}');
});
await new Promise((done) => site.listen(0, '127.0.0.1', done));
const base = `http://127.0.0.1:${site.address().port}`;
process.env.OPENFILM_API_URL = base;
const scratch = mkdtempSync(join(tmpdir(), 'of-accounts-'));
process.env.OPENFILM_HOME = join(scratch, 'home');
process.env.OPENFILM_LIBRARY = join(scratch, 'library');
delete process.env.OPENFILM_API_KEY;

const { changeSettings, keepAccountView, openAccountView, onDesktopAccountChanged, providersFile, readSettings, sealKeysWith, vaultSealer } = await import('./keys.mjs');
const { accountId, forgetAccount, signedIn, signedInAccounts, useAccount } = await import('./accounts.mjs');
const { desktopAccount } = await import('./account.mjs');
const { startStudio } = await import('./server.mjs');

let studio;
const opened = [];
before(async () => { studio = await startStudio({ port: 0, openBrowser: (url) => opened.push(url) }); });
after(async () => { await studio.close(); sealKeysWith(null); await new Promise((done) => site.close(done)); });

const blank = () => ({ keys: {}, use: {}, model: {}, off: [], custom: [], accounts: {}, others: {}, libraryOff: false });
const who = (s) => signedInAccounts(s, 'openfilm').map((a) => [a.email, a.current]);

test('signing in adds the account (the one in use stays signed in) or replaces it; one account is never kept twice', () => {
  const s = blank();
  assert.deepEqual(signedIn(s, 'openfilm', { key: 'ofk-a', email: 'a@example.com' }), []);
  assert.deepEqual([s.keys.openfilm, s.accounts.openfilm, s.others], ['ofk-a', 'a@example.com', {}]);
  assert.deepEqual(signedIn(s, 'openfilm', { key: 'ofk-b', email: 'b@example.com' }, { add: true }), [], 'added: nothing to revoke');
  assert.deepEqual([s.keys.openfilm, s.accounts.openfilm], ['ofk-b', 'b@example.com'], 'the one signed in to is used');
  assert.deepEqual(s.others.openfilm, [{ email: 'a@example.com', key: 'ofk-a' }]);
  /* the same account again, in another case: its new key in use, the old one to revoke, still one of it */
  assert.deepEqual(signedIn(s, 'openfilm', { key: 'ofk-a2', email: 'A@Example.com' }, { add: true }), ['ofk-a']);
  assert.deepEqual(who(s), [['A@Example.com', true], ['b@example.com', false]]);
  assert.deepEqual(signedIn(s, 'openfilm', { key: 'ofk-a3', email: 'a@example.com' }, { add: true }), ['ofk-a2'], 'the one in use signed in again');
  assert.deepEqual(who(s), [['a@example.com', true], ['b@example.com', false]]);
  /* not adding: the one in use is replaced (revoked), the others stay */
  assert.deepEqual(signedIn(s, 'openfilm', { key: 'ofk-c', email: 'c@example.com' }), ['ofk-a3']);
  assert.deepEqual(who(s), [['c@example.com', true], ['b@example.com', false]]);
  /* an account the service names no email for is told by its key */
  assert.deepEqual(signedIn(s, 'openfilm', { key: 'ofk-d', email: null }, { add: true }), []);
  assert.deepEqual([s.keys.openfilm, s.accounts.openfilm], ['ofk-d', undefined]);
  assert.deepEqual(who(s), [[null, true], ['c@example.com', false], ['b@example.com', false]]);
});

test('switching puts the one in use first among the others; signing out of it uses the last used', () => {
  const s = blank();
  signedIn(s, 'openfilm', { key: 'ofk-a', email: 'a@example.com' });
  signedIn(s, 'openfilm', { key: 'ofk-b', email: 'b@example.com' }, { add: true });
  signedIn(s, 'openfilm', { key: 'ofk-c', email: 'c@example.com' }, { add: true });
  assert.deepEqual(who(s), [['c@example.com', true], ['b@example.com', false], ['a@example.com', false]]);
  assert.equal(useAccount(s, 'openfilm', accountId('ofk-a')), true);
  assert.deepEqual([s.keys.openfilm, s.accounts.openfilm], ['ofk-a', 'a@example.com'], 'what every OpenFilm reads is the one in use');
  assert.deepEqual(who(s), [['a@example.com', true], ['c@example.com', false], ['b@example.com', false]]);
  assert.equal(useAccount(s, 'openfilm', accountId('ofk-a')), true, 'the one in use already');
  assert.equal(useAccount(s, 'openfilm', 'not-one'), false);
  assert.deepEqual(who(s), [['a@example.com', true], ['c@example.com', false], ['b@example.com', false]]);

  assert.equal(forgetAccount(s, 'openfilm', accountId('ofk-b')), 'ofk-b', 'another one: the one in use stays');
  assert.deepEqual(who(s), [['a@example.com', true], ['c@example.com', false]]);
  assert.equal(forgetAccount(s, 'openfilm', null), 'ofk-a', 'the one in use');
  assert.deepEqual(who(s), [['c@example.com', true]], 'the last used is used in its place');
  assert.equal(s.others.openfilm, undefined);
  assert.equal(forgetAccount(s, 'openfilm', 'not-one'), null);
  assert.equal(forgetAccount(s, 'openfilm', accountId('ofk-c')), 'ofk-c');
  assert.deepEqual([s.keys, s.accounts, s.others], [{}, {}, {}], 'none left: signed out');
  assert.equal(forgetAccount(s, 'openfilm', null), null);
});

test('an account\'s id says nothing of its key and stays the same while the key does', () => {
  const id = accountId('ofk-secret-0123456789');
  assert.match(id, /^[0-9a-f]{16}$/);
  assert.equal(accountId('ofk-secret-0123456789'), id);
  assert.notEqual(accountId('ofk-secret-0123456780'), id);
});

test('the other accounts are kept in providers.json: plain for `npx openfilm`, sealed in the app, each bound to its email', async () => {
  sealKeysWith(null);
  try {
    await changeSettings((s) => {
      signedIn(s, 'openfilm', { key: 'ofk-file-one', email: 'one@example.com' });
      signedIn(s, 'openfilm', { key: 'ofk-file-two', email: 'two@example.com' }, { add: true });
    });
    let kept = JSON.parse(readFileSync(providersFile(), 'utf8'));
    assert.deepEqual([kept.keys.openfilm, kept.accounts.openfilm], ['ofk-file-two', 'two@example.com'], 'the one in use where every OpenFilm looks');
    assert.deepEqual(kept.others, { openfilm: [{ email: 'one@example.com', key: 'ofk-file-one' }] });

    const vault = randomBytes(32);
    sealKeysWith(vaultSealer(vault));
    await changeSettings(() => {});
    const raw = readFileSync(providersFile(), 'utf8');
    kept = JSON.parse(raw);
    assert.ok(!raw.includes('ofk-file-one') && !raw.includes('ofk-file-two'), 'no key in the file');
    assert.deepEqual(kept.others, {});
    assert.equal(kept.sealed.others.openfilm[0].email, 'one@example.com');
    assert.match(kept.sealed.others.openfilm[0].key, /^v1:/);
    assert.deepEqual((await readSettings()).others, { openfilm: [{ email: 'one@example.com', key: 'ofk-file-one' }] });

    /* a sealed key moved to another email opens to nothing */
    const moved = structuredClone(kept);
    moved.sealed.others.openfilm[0].email = 'someone@example.com';
    writeFileSync(providersFile(), JSON.stringify(moved));
    assert.deepEqual((await readSettings()).others, {});
    writeFileSync(providersFile(), raw);

    /* without the sealer (`npx openfilm`) they are not seen, and its writes leave them as they were */
    sealKeysWith(null);
    assert.deepEqual((await readSettings()).others, {});
    await changeSettings((s) => { s.use.tts = 'elevenlabs'; });
    assert.deepEqual(JSON.parse(readFileSync(providersFile(), 'utf8')).sealed.others, kept.sealed.others);
    sealKeysWith(vaultSealer(vault));
    assert.equal((await readSettings()).others.openfilm[0].key, 'ofk-file-one');

    /* one written plain since (`npx openfilm`) wins over the sealed one of the same account; the one in use is never
       also another */
    const plain = { ...JSON.parse(readFileSync(providersFile(), 'utf8')), others: { openfilm: [
      { email: 'ONE@example.com', key: 'ofk-file-one-newer' }, { email: 'two@example.com', key: 'ofk-file-two-again' },
    ] } };
    writeFileSync(providersFile(), JSON.stringify(plain));
    assert.deepEqual((await readSettings()).others, { openfilm: [{ email: 'ONE@example.com', key: 'ofk-file-one-newer' }] });
  } finally {
    sealKeysWith(null);
    await changeSettings((s) => { s.keys = {}; s.accounts = {}; s.others = {}; s.use = {}; });
  }
});

const api = (path, { method = 'GET', body, localFirst = false } = {}) => fetch(`${studio.origin}/api/providers${path}`, {
  method, headers: { 'x-studio-key': studio.key, ...(localFirst ? { 'x-openfilm-sign-out': 'local-first' } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
});
const openfilm = (state) => state.providers.find((p) => p.id === 'openfilm');

/** Signing in from Studio, the browser played: the person says yes on the connect page as `person`. */
async function signInAs(person, add = false) {
  const asked = await api('/openfilm/sign-in', { method: 'POST', ...(add ? { body: { add: true } } : {}) });
  assert.equal(asked.status, 200);
  assert.deepEqual((await asked.json()).signingIn, { provider: 'openfilm', adding: add, error: null, errorFor: null });
  const page = new URL(opened.at(-1));
  const back = await fetch(`http://127.0.0.1:${page.searchParams.get('port')}/callback?state=${page.searchParams.get('state')}&code=${person}`, { redirect: 'manual' });
  assert.equal(back.headers.get('location'), `${base}/account/connect?result=connected`);
  return (await readSettings()).keys.openfilm;
}

test('the providers API: accounts added, listed, switched and signed out of one by one; keys never come back', async () => {
  const river = await signInAs('river');
  let state = await (await api('')).json();
  assert.deepEqual([openfilm(state).source, openfilm(state).account, openfilm(state).others], ['file', 'river@example.com', undefined]);

  /* adding: River's account stays signed in, the new one is used */
  const official = await signInAs('openfilm', true);
  assert.equal((await desktopAccount()).signingIn, false, 'the agent kept working while the browser was open');
  let text = await (await api('')).text();
  assert.ok(!text.includes('ofk-'), 'no key comes back');
  state = JSON.parse(text);
  assert.equal(openfilm(state).account, 'community@openfilm.dev');
  assert.deepEqual(openfilm(state).others, [{ id: accountId(river), account: 'river@example.com', profile: { name: 'River', avatar: null } }]);
  text = await (await api('/openfilm/accounts')).text();
  assert.ok(!text.includes('ofk-'));
  assert.deepEqual(JSON.parse(text).accounts, [
    { id: accountId(official), account: 'community@openfilm.dev', current: true, profile: { name: 'OpenFilm', avatar: null } },
    { id: accountId(river), account: 'river@example.com', current: false, profile: { name: 'River', avatar: null } },
  ]);
  assert.equal((await (await api('/openfilm/account')).json()).account.others[0].account, 'river@example.com', 'the quick account has them too');
  assert.deepEqual(revoked, []);

  /* switching: the one used everywhere (`openfilm get`, sharing, the agent's next conversation) is River's again */
  state = await (await api(`/openfilm/accounts/${accountId(river)}/use`, { method: 'POST' })).json();
  assert.deepEqual([openfilm(state).account, openfilm(state).others.map((a) => a.account)], ['river@example.com', ['community@openfilm.dev']]);
  assert.equal((await readSettings()).keys.openfilm, river);
  assert.deepEqual([(await desktopAccount()).key, (await desktopAccount()).email], [river, 'river@example.com']);
  assert.equal((await api('/openfilm/accounts/0123456789abcdef/use', { method: 'POST' })).status, 404);
  assert.equal((await api('/openai/accounts')).status, 404, 'only a provider signed in to has accounts');

  /* the same account signed in again is still one account, with its new key; the old one is revoked */
  const officialAgain = await signInAs('openfilm', true);
  assert.deepEqual(revoked, [official]);
  state = await (await api('')).json();
  assert.deepEqual([openfilm(state).account, openfilm(state).others.map((a) => a.account)], ['community@openfilm.dev', ['river@example.com']]);

  /* signing out of the one not in use: revoked and forgotten; the one in use stays */
  await api(`/openfilm/accounts/${accountId(river)}/use`, { method: 'POST' });
  state = await (await api(`/openfilm/accounts/${accountId(officialAgain)}`, { method: 'DELETE' })).json();
  assert.deepEqual([openfilm(state).account, openfilm(state).others], ['river@example.com', undefined]);
  assert.deepEqual(revoked, [official, officialAgain]);
  assert.equal((await api(`/openfilm/accounts/${accountId(officialAgain)}`, { method: 'DELETE' })).status, 404);

  /* signing out of the one in use (the account menu's Sign out): the last used one is used in its place */
  const third = await signInAs('openfilm', true);
  state = await (await api('/openfilm/key', { method: 'DELETE' })).json();
  assert.deepEqual([openfilm(state).source, openfilm(state).account, openfilm(state).others], ['file', 'river@example.com', undefined]);
  assert.equal(revoked.at(-1), third);
  state = await (await api('/openfilm/key', { method: 'DELETE' })).json();
  assert.deepEqual([openfilm(state).source, openfilm(state).account], [null, null], 'the last one: signed out');
  assert.equal(revoked.at(-1), river);
  assert.equal((await readSettings()).keys.openfilm, undefined);

  /* signing in without adding replaces the one in use */
  const first = await signInAs('river');
  const replacing = await signInAs('openfilm');
  assert.equal(revoked.at(-1), first);
  state = await (await api('')).json();
  assert.deepEqual([openfilm(state).account, openfilm(state).others], ['community@openfilm.dev', undefined]);
  await api('/openfilm/key', { method: 'DELETE' });
  assert.equal(revoked.at(-1), replacing);
});

const disconnect = key => api(`/openfilm/accounts/${accountId(key)}`, { method: 'DELETE', localFirst: true });

test('local-first sign-out removes both credentials before replying, even while the cloud is blocked', async () => {
  sealKeysWith(vaultSealer(randomBytes(32)));
  const key = await signInAs('river');
  const token = 'ofview_' + randomBytes(32).toString('base64url');
  await changeSettings(s => keepAccountView(s, token));
  assert.equal(openAccountView(await readSettings()), token);
  const gate = Promise.withResolvers();
  const started = Promise.withResolvers();
  let resets = 0;
  const stop = onDesktopAccountChanged(() => { resets++; });
  onRevoke = async res => {
    started.resolve();
    await gate.promise;
    res.end('{"ok":true}');
  };
  try {
    const pending = disconnect(key);
    await started.promise;
    const response = await pending;
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('x-openfilm-sign-out'), 'local');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(resets, 1);
    assert.equal((await readSettings()).keys.openfilm, undefined);
    assert.equal(JSON.parse(readFileSync(providersFile(), 'utf8')).sealed.accountViews, undefined);
    assert.equal((await (await api('/openfilm/account')).json()).account.source, null);
    const next = await signInAs('openfilm');
    gate.resolve();
    assert.deepEqual(await response.json(), { revoked: true });
    assert.equal(revoked.at(-1), key);
    assert.equal((await readSettings()).keys.openfilm, next);
    const stale = await disconnect(key);
    assert.equal(stale.status, 404);
    assert.equal(stale.headers.get('x-openfilm-sign-out'), null);
    assert.equal((await readSettings()).keys.openfilm, next);
    await (await disconnect(next)).json();
  } finally {
    stop();
    gate.resolve();
    onRevoke = undefined;
    sealKeysWith(null);
  }
});

test('a temporary failure retries only the removed credential, permanent failure is explicit', async () => {
  const first = await signInAs('river');
  const second = await signInAs('openfilm', true);
  let attempts = 0;
  try {
    onRevoke = res => ++attempts === 1 ? res.writeHead(503).end() : res.end('{"ok":true}');
    const removal = await disconnect(second);
    assert.equal((await readSettings()).keys.openfilm, first);
    assert.deepEqual(await removal.json(), { revoked: true });
    assert.equal(attempts, 2);
    assert.deepEqual(revoked.slice(-2), [second, second]);
    onRevoke = res => res.writeHead(403).end('private error');
    assert.deepEqual(await (await disconnect(first)).json(), { revoked: false });
    assert.equal((await readSettings()).keys.openfilm, undefined);
  } finally { onRevoke = undefined; }
});

test('a failed local write never acknowledges sign-out or starts a revocation', async () => {
  const sealer = vaultSealer(randomBytes(32));
  sealKeysWith(sealer);
  const other = await signInAs('river');
  const current = await signInAs('openfilm', true);
  const count = revoked.length;
  const before = readFileSync(providersFile(), 'utf8');
  try {
    sealKeysWith({ ...sealer, seal() { throw new Error('Test storage failure'); } });
    const response = await disconnect(current);
    assert.equal(response.ok, false);
    assert.equal(response.headers.get('x-openfilm-sign-out'), null);
    assert.equal(revoked.length, count);
    assert.equal(readFileSync(providersFile(), 'utf8'), before);
  } finally {
    sealKeysWith(sealer);
    await (await disconnect(current)).json();
    await (await disconnect(other)).json();
    sealKeysWith(null);
  }
});

test('profile and service checks finishing after sign-out do not refill the caches', async () => {
  const { accountProfile, lastAccountProfile } = await import('./account-profile.mjs');
  const { lastAccountConnection } = await import('./account.mjs');
  const key = await signInAs('river');
  const gate = Promise.withResolvers();
  const fetch = async () => {
    await gate.promise;
    return Response.json({ user: { name: 'Former account' } });
  };
  const settings = await readSettings();
  const profile = accountProfile(key, { fetch });
  const connection = desktopAccount({ settings, fresh: true, fetch });
  try {
    const response = await disconnect(key);
    assert.deepEqual(await response.json(), { revoked: true });
  } finally { gate.resolve(); }
  await Promise.all([profile, connection]);
  assert.equal(lastAccountProfile(key), null);
  assert.equal(lastAccountConnection(key), null);
});
