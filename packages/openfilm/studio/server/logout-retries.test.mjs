import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { forgetAccount, signedIn } from './accounts.mjs';
import { changeSettings, logoutReceipts, readSettings, sealKeysWith, vaultSealer } from './keys.mjs';
import { createLogoutRetries, queueDeviceLogout } from './logout-retries.mjs';

const official = 'https://openfilm.dev/api/connect/revoke';
const sample = 'ofk_' + 'a'.repeat(32);
delete process.env.OPENFILM_DISABLE_ACCOUNT_VIEW;
const login = (s, key = sample) => signedIn(s, 'openfilm', { key, email: 'test@example.test' });
const leave = s => queueDeviceLogout(s, forgetAccount(s, 'openfilm', null), official);
const file = async () => join(await mkdtemp(join(tmpdir(), 'of-logout-')), 'providers.json');
const ack = () => new Response(null, { status: 204, headers: { 'x-openfilm-revoked': 'device-v1' } });
afterEach(() => sealKeysWith(null));

test('ordinary offline restart keeps the session, no background revoke or plaintext fallback', async () => {
  const path = await file();
  const vault = randomBytes(32);
  sealKeysWith(vaultSealer(vault));
  await changeSettings(s => login(s), path);
  sealKeysWith(vaultSealer(vault));
  let attempts = 0;
  const retries = createLogoutRetries(path, async () => { attempts++; throw new Error('Offline'); });
  await retries.retry();
  retries.close();
  assert.equal(attempts, 0);
  assert.equal((await readSettings(path)).keys.openfilm, sample);
  assert.equal(queueDeviceLogout({}, sample, 'https://example.org/api/connect/revoke'), null);
  assert.equal(queueDeviceLogout({}, 'ofview_' + 'a'.repeat(43), official), null);
  process.env.OPENFILM_DISABLE_ACCOUNT_VIEW = '1';
  try { assert.equal(queueDeviceLogout({}, sample, official), null); }
  finally { delete process.env.OPENFILM_DISABLE_ACCOUNT_VIEW; }
  sealKeysWith(null);
  assert.equal(queueDeviceLogout({}, sample, official), null);
});

test('a confirmed online logout removes only its own receipt, an interrupted write leaves the session intact', async () => {
  const path = await file();
  sealKeysWith(vaultSealer(randomBytes(32)));
  await changeSettings(s => login(s), path);
  await assert.rejects(changeSettings(leave, path, () => false));
  assert.equal((await readSettings(path)).keys.openfilm, sample);
  assert.deepEqual(await logoutReceipts(path), []);
  await changeSettings(leave, path);
  const [first] = await logoutReceipts(path);
  await changeSettings(s => login(s, 'ofk_' + 'd'.repeat(32)), path);
  let second;
  await changeSettings(s => { second = leave(s); }, path);
  let calls = 0;
  const retries = createLogoutRetries(path, async () => { calls++; return ack(); });
  await retries.finish(second, true);
  assert.deepEqual(await logoutReceipts(path), [first]);
  await retries.retry();
  retries.close();
  assert.equal(calls, 1);
  assert.deepEqual(await retries.status(), { pending: false });
});

test('a process killed after local logout leaves only a sealed revocation, replay never changes a new login', async () => {
  const path = await file();
  const folder = join(path, '..');
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { changeSettings, sealKeysWith, vaultSealer, keepAccountView } from './keys.mjs';
    import { signedIn, forgetAccount } from './accounts.mjs';
    import { queueDeviceLogout } from './logout-retries.mjs';
    sealKeysWith(vaultSealer(Buffer.alloc(32, 9)));
    const file = process.argv[1];
    await changeSettings(s => {
      signedIn(s, 'openfilm', { key: 'ofk_' + 'a'.repeat(32), email: 'test@example.test' });
      keepAccountView(s, 'ofview_' + 'a'.repeat(43));
    }, file);
    await changeSettings(s => queueDeviceLogout(s, forgetAccount(s, 'openfilm', null), '${official}'), file);
    process.exit(17);
  `, path], { cwd: new URL('.', import.meta.url), env: { ...process.env, OPENFILM_HOME: folder,
    OPENFILM_LIBRARY: join(folder, 'library'), OPENFILM_STUDIO_PORT: '0' } });
  assert.equal(child.status, 17, String(child.stderr));
  sealKeysWith(vaultSealer(Buffer.alloc(32, 9)));
  const raw = await readFile(path, 'utf8');
  assert.equal(JSON.parse(raw).sealed.accountViews, undefined);
  assert.equal((await readSettings(path)).keys.openfilm, undefined);
  const hash = createHash('sha256').update(sample).digest();
  const mac = createHmac('sha256', hash).update('openfilm.dev/revoke-device/v1').digest('hex');
  for (const text of [sample, 'test@example.test', mac, hash.toString('hex').slice(0, 24)]) assert.ok(!raw.includes(text));
  const blocked = Promise.withResolvers();
  const called = Promise.withResolvers();
  let count = 0;
  const worker = createLogoutRetries(path, async (url, init) => {
    count++;
    called.resolve({ url, init });
    return blocked.promise;
  });
  const first = worker.retry();
  const { url, init } = await called.promise;
  assert.equal(worker.retry(), first);
  assert.equal(url, official + '-device');
  assert.equal(init.method, 'POST');
  assert.equal(init.redirect, 'error');
  assert.equal(init.credentials, 'omit');
  assert.deepEqual(init.headers, { authorization: 'OpenFilm-Revoke v1.' + hash.toString('hex').slice(0, 24) + '.' + mac });
  const next = 'ofk_' + 'b'.repeat(32);
  await changeSettings(s => login(s, next), path);
  blocked.resolve(ack());
  await first;
  worker.close();
  assert.equal(count, 1);
  assert.equal((await readSettings(path)).keys.openfilm, next);
  assert.deepEqual(await logoutReceipts(path), []);
});

test('failures and missing acknowledgements survive a restart, a copied receipt is not sent', async () => {
  const path = await file();
  sealKeysWith(vaultSealer(randomBytes(32)));
  await changeSettings(s => login(s), path);
  await changeSettings(leave, path);
  for (const send of [async () => { throw new Error('offline'); }, async () => new Response(null, { status: 503 }),
    async () => new Response(null, { status: 204 })]) {
    const worker = createLogoutRetries(path, send);
    await worker.retry();
    assert.deepEqual(await worker.status(), { pending: true });
    worker.close();
  }
  const data = JSON.parse(await readFile(path, 'utf8'));
  data.pendingLogouts = { [randomBytes(16).toString('hex')]: Object.values(data.pendingLogouts)[0] };
  await writeFile(path, JSON.stringify(data));
  let attempts = 0;
  const worker = createLogoutRetries(path, async () => { attempts++; return ack(); });
  await worker.retry();
  assert.deepEqual(await worker.status(), { pending: true, manual: true });
  worker.close();
  assert.equal(attempts, 0);
  assert.equal((await readSettings(path)).keys.openfilm, undefined);
});

test('only a definitive refusal leaves a durable website reminder, dismissing it cannot discard a retry', async () => {
  const path = await file();
  sealKeysWith(vaultSealer(randomBytes(32)));
  await changeSettings(s => login(s), path);
  await changeSettings(leave, path);
  const gateway = createLogoutRetries(path, async () => new Response(null, { status: 401 }));
  await gateway.retry();
  assert.deepEqual(await gateway.status(), { pending: true });
  gateway.close();
  const legacy = createLogoutRetries(path, async () =>
    new Response(null, { status: 401, headers: { 'x-openfilm-revoked': 'unconfirmed-v1' } }));
  await legacy.retry();
  legacy.close();
  let attempts = 0;
  const restarted = createLogoutRetries(path, async () => { attempts++; return ack(); });
  await restarted.retry();
  assert.equal(attempts, 0);
  assert.deepEqual(await restarted.status(), { pending: true, manual: true });
  await changeSettings(s => login(s, 'ofk_' + 'c'.repeat(32)), path);
  await changeSettings(leave, path);
  await restarted.dismissReminder();
  assert.deepEqual(await restarted.status(), { pending: true });
  await restarted.retry();
  assert.equal(attempts, 1);
  assert.deepEqual(await restarted.status(), { pending: false });
  restarted.close();
});
