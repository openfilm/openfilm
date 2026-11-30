import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPasted, mayCarry, openDoor, parseKey, service, withDoor } from './door.mjs';

const KEY = 'sk-test_0123456789abcdef';
/** A fetch that records what was sent and answers 200 with what `answer` gives. */
function recorder(answer = () => new Response('{}')) {
  const sent = [];
  const fetch = async (url, init = {}) => { sent.push({ url: String(url), init }); return answer(String(url), init); };
  return { sent, fetch };
}

test('the door puts the key where {key} is written, in a header or the address, and only there', async () => {
  const { sent, fetch } = recorder();
  const door = openDoor({ name: 'Acme', spec: { hosts: ['api.acme.test'] }, value: KEY, fetch });
  await door.fetch('https://api.acme.test/v1/run?key={key}&x=1', { method: 'POST', headers: { authorization: 'Bearer {key}', 'x-other': 'plain' }, body: '{}' });
  const q = new URLSearchParams({ key: '{key}', q: 'cats' });
  await door.fetch(`https://api.acme.test/v1/search?${q}`);
  assert.equal(sent[0].url, `https://api.acme.test/v1/run?key=${encodeURIComponent(KEY)}&x=1`);
  assert.equal(sent[0].init.headers.authorization, `Bearer ${KEY}`);
  assert.equal(sent[0].init.headers['x-other'], 'plain');
  assert.equal(sent[0].init.method, 'POST');
  assert.equal(sent[0].init.body, '{}');
  /* URLSearchParams writes {key} as %7Bkey%7D: the door reads it all the same */
  assert.equal(sent[1].url, `https://api.acme.test/v1/search?key=${encodeURIComponent(KEY)}&q=cats`);
});

test('a key goes to the service\'s own hosts only: any other address is refused before anything is sent', async () => {
  const { sent, fetch } = recorder();
  const door = openDoor({ name: 'Acme', spec: { hosts: ['api.acme.test', '*.speech.acme.test', 'https://edge.acme.test:8443'] }, value: KEY, fetch });
  for (const url of ['https://evil.test/steal', 'http://api.acme.test/v1', 'https://api.acme.test.evil.test/', 'https://speech.acme.test/x',
    'https://x.speech.acme.test.evil.test/', 'https://api.acme.test:444/', 'https://edge.acme.test/', 'https://user:pw@api.acme.test/']) {
    await assert.rejects(door.fetch(url, { headers: { 'x-api-key': '{key}' } }), /not its own; your key was not sent there/, url);
  }
  assert.equal(sent.length, 0);
  await door.fetch('https://eastus.speech.acme.test/v1', { headers: { 'x-api-key': '{key}' } });
  await door.fetch('https://edge.acme.test:8443/v1', { headers: { 'x-api-key': '{key}' } });
  assert.equal(sent.length, 2);
  /* a request that names no key goes anywhere, as it was given (a download from a signed address) */
  const plain = { method: 'GET' };
  await door.fetch('https://cdn.elsewhere.test/file.mp4', plain);
  assert.equal(sent[2].init, plain);
  assert.equal(sent[2].init.headers, undefined);
});

test('an address the person set in one of the service\'s OPENFILM_<NAME>_URL takes its key too, as it is set now', async () => {
  const { sent, fetch } = recorder();
  const env = {};
  const door = openDoor({ name: 'Acme', spec: { hosts: ['api.acme.test'], urls: ['OPENFILM_ACME_URL'] }, value: KEY, fetch, env });
  await assert.rejects(door.fetch('http://127.0.0.1:9/x', { headers: { a: '{key}' } }), /not its own/);
  env.OPENFILM_ACME_URL = 'http://127.0.0.1:9/base';
  await door.fetch('http://127.0.0.1:9/x', { headers: { a: '{key}' } });
  assert.equal(sent[0].init.headers.a, KEY);
  assert.equal(mayCarry({ hosts: [], urls: ['OPENFILM_ACME_URL'] }, 'http://127.0.0.1:10/x', env), false);
});

test('what the service echoes is blanked out, as written and as an address writes it; an error naming the address does not name the key', async () => {
  const weird = 'ab/c+d=e&f';
  const door = openDoor({ name: 'Acme', spec: { hosts: ['api.acme.test'] }, value: weird, fetch: async (url) => { throw new TypeError(`fetch failed for ${url}`); } });
  assert.equal(door.hide(`bad key ${weird} at ?key=${encodeURIComponent(weird)}`), 'bad key ••• at ?key=•••');
  await assert.rejects(door.fetch('https://api.acme.test/x?key={key}'), (e) => !e.message.includes(weird) && !e.message.includes(encodeURIComponent(weird)) && /•••/.test(e.message));
  assert.equal(openDoor({ name: 'Acme', value: '' }).hide('nothing to hide'), 'nothing to hide');
});

test('connected without a key, a service knows it (keyless) and a request naming one is refused', async () => {
  const { sent, fetch } = recorder();
  const door = openDoor({ name: 'Acme', spec: { hosts: ['api.acme.test'] }, value: '', fetch });
  assert.equal(door.keyless, true);
  await assert.rejects(door.fetch('https://api.acme.test/x', { headers: { a: '{key}' } }), /Acme has no key here/);
  await door.fetch('https://api.acme.test/public');
  assert.equal(sent.length, 1);
  assert.equal(openDoor({ name: 'Acme', value: KEY }).keyless, false);
  /* a service that does not say where its key goes (one the person added without key.hosts) sends it nowhere */
  await assert.rejects(openDoor({ name: 'Mine', value: KEY, fetch }).fetch('https://api.mine.test/', { headers: { a: '{key}' } }), /Mine does not say where its key goes/);
  assert.equal(sent.length, 1);
});

test('what is pasted is read by the service\'s shape: the secret, and beside it what is not secret (a region, a host, a plan)', () => {
  const azure = { shape: '^(?<region>[a-z0-9]+):(?<key>.{8,})$', flags: 'i' };
  assert.deepEqual(parseKey(azure, 'EastUS:a1b2c3d4e5'), { secret: 'a1b2c3d4e5', account: { region: 'EastUS' } });
  assert.deepEqual(parseKey(azure, 'a1b2c3d4e5f6'), { secret: 'a1b2c3d4e5f6', account: {} });
  const dashscope = { shape: '^(?<host>[^:]*):(?<key>.*)$' };
  assert.deepEqual(parseKey(dashscope, 'ws.cn-beijing.maas.aliyuncs.com:sk-1:2'), { secret: 'sk-1:2', account: { host: 'ws.cn-beijing.maas.aliyuncs.com' } });
  const mimo = { shape: '^(?<key>(?<plan>tp|sk)-.*)$' };
  assert.deepEqual(parseKey(mimo, 'tp-abc'), { secret: 'tp-abc', account: { plan: 'tp' } });
  assert.deepEqual(parseKey(mimo, 'other'), { secret: 'other', account: {} });
  assert.deepEqual(parseKey(undefined, KEY), { secret: KEY, account: {} });
  /* the door gives the service only what is not secret */
  const door = openDoor({ name: 'Azure', spec: azure, value: 'westeurope:a1b2c3d4e5' });
  assert.deepEqual({ ...door.account }, { region: 'westeurope' });
  assert.ok(Object.isFrozen(door) && Object.isFrozen(door.account));
});

test('a pasted key is held to the service\'s rules where it is pasted; a strict one before it is sent too', async () => {
  const definition = { key: { shape: '^(?<host>[^:]*):(?<key>.*)$', valid: '^[a-z0-9._-]{8,}$', flags: 'i', invalid: 'Enter a valid key.' },
    checkAccount: (account) => { if (account.host && !account.host.endsWith('.acme.test')) throw new Error('Use an Acme host.'); } };
  checkPasted(definition, 'ws.acme.test:abcdefgh');
  checkPasted(definition, 'abcdefgh');
  assert.throws(() => checkPasted(definition, 'evil.test:abcdefgh'), /Use an Acme host/);
  assert.throws(() => checkPasted(definition, 'ws.acme.test:short'), /Enter a valid key/);
  /* the account's own rule is said before the key's */
  assert.throws(() => checkPasted(definition, 'evil.test:no'), /Use an Acme host/);
  const { sent, fetch } = recorder();
  const loose = openDoor({ name: 'Acme', spec: { hosts: ['api.acme.test'], valid: '^ofk_' }, value: 'x', fetch });
  await loose.fetch('https://api.acme.test/', { headers: { a: '{key}' } });
  const strict = openDoor({ name: 'Acme', spec: { hosts: ['api.acme.test'], valid: '^ofk_', strict: true, invalid: 'An Acme key starts with ofk_.' }, value: 'x', fetch });
  await assert.rejects(strict.fetch('https://api.acme.test/', { headers: { a: '{key}' } }), /starts with ofk_/);
  assert.equal(sent.length, 1);
});

test('a redirect stays the caller\'s when the door is told so (a plugin\'s program follows it back through the door)', async () => {
  const { sent, fetch } = recorder();
  const door = openDoor({ name: 'Acme', spec: { hosts: ['api.acme.test'] }, value: KEY, fetch, redirect: 'manual' });
  await door.fetch('https://api.acme.test/', { headers: { a: '{key}' }, redirect: 'follow' });
  await door.fetch('https://cdn.test/plain', { redirect: 'follow' });
  assert.deepEqual(sent.map((s) => s.init.redirect), ['manual', 'manual']);
});

test('a service\'s own code runs with a door and no key: reading ctx.key throws, and the caller\'s key is never read when it gave a door', async () => {
  const definition = { name: 'Acme', key: { hosts: ['api.acme.test'] } };
  const door = openDoor({ name: 'Acme', spec: definition.key, value: KEY });
  let read = 0;
  const given = { door, model: 'm', get key() { read += 1; throw new Error('read'); } };
  const inner = withDoor(given, definition);
  assert.equal(inner.door, door);
  assert.equal(inner.model, 'm');
  assert.throws(() => inner.key, /never reads its key/);
  assert.equal(read, 0);
  /* a caller that hands a key (OpenFilm's cloud, the tests) gets a door made from it */
  const handed = withDoor({ key: KEY, model: 'm' }, definition);
  assert.equal(handed.door.keyless, false);
  assert.throws(() => handed.key, /never reads its key/);
  assert.ok(!Object.keys(handed).includes('key'));
});

test('service(): run, voice clones and renewResult get a door whoever calls them; checkKey holds a pasted key to the rules', async () => {
  const { sent, fetch } = recorder();
  const seen = [];
  const provider = service({
    id: 'acme', name: 'Acme', env: 'ACME_KEY', key: { hosts: ['api.acme.test'], valid: '^sk-', invalid: 'An Acme key starts with sk-.' },
    async run(verb, args, ctx) { seen.push(['run', ctx.door.keyless]); await ctx.door.fetch('https://api.acme.test/', { headers: { a: '{key}' } }); return { files: [], index: [], receipt: {} }; },
    clones: { async list(ctx) { seen.push(['list', ctx.door.keyless]); return []; } },
    async renewResult(receipt, ctx) { seen.push(['renew', ctx.door.keyless]); return null; },
  });
  const original = globalThis.fetch;
  globalThis.fetch = fetch;
  try {
    await provider.run('image', {}, { key: KEY, signal: new AbortController().signal });
    await provider.clones.list({ key: KEY });
    await provider.renewResult({}, { door: openDoor({ name: 'Acme', value: '' }) });
  } finally { globalThis.fetch = original; }
  assert.deepEqual(seen, [['run', false], ['list', false], ['renew', true]]);
  assert.equal(sent[0].init.headers.a, KEY);
  provider.checkKey(KEY);
  assert.throws(() => provider.checkKey('pk-1'), /starts with sk-/);
});
