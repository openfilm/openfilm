import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createExtensionDoor } from './extension-door.mjs';
import { EXTENSION_IDS, EXTENSION_PORTS } from './extension-known.mjs';
import { EXTENSION_WORDS } from './i18n/extension.mjs';

const ID = 'abcdefghijklmnopabcdefghijklmnop', OURS = `chrome-extension://${ID}`;
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

/** The door with a made-up app behind it. `yes`: what the person says; a function is asked for it. */
async function door(t, { yes = true, ask = async () => ({ ok: 1 }), ports = [0], dir = mkdtempSync(join(tmpdir(), 'openfilm-extension-door-')) } = {}) {
  const seen = { asked: [], passed: [], changed: 0, opened: [], followed: [] };
  const made = createExtensionDoor({
    file: join(dir, 'extension.json'), ports, ids: [ID], name: 'OpenFilm', scheme: 'openfilm',
    ask: async (path, how) => { seen.passed.push([path, how]); return ask(path, how); },
    letIn: async (browser) => { seen.asked.push(browser); return typeof yes === 'function' ? yes(browser) : yes; },
    changed: () => { seen.changed += 1; }, open: (paths) => { seen.opened.push(paths); }, follow: (address) => { seen.followed.push(address); }, language: () => 'zh-CN', dark: () => true,
  });
  const port = await made.start();
  t.after(() => { made.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  /** What a browser sends: `origin` and `host` as it would. @returns {Promise<{ status: number, headers: any, body: any }>} */
  const say = (path, { method = 'POST', body, bytes, key, origin = OURS, host = `127.0.0.1:${port}` } = {}) => new Promise((done, fail) => {
    const req = request({ host: '127.0.0.1', port, path, method, headers: { host, ...(origin ? { origin } : {}), ...(key ? { 'x-openfilm-key': key } : {}) } }, async (res) => {
      const parts = [];
      for await (const part of res) parts.push(part);
      const text = Buffer.concat(parts).toString('utf8');
      done({ status: res.statusCode, headers: res.headers, body: text ? JSON.parse(text) : null });
    });
    req.on('error', fail);
    req.end(bytes ?? (/^(?:POST|PUT|PATCH)$/.test(method) ? JSON.stringify(body ?? {}) : undefined));
  });
  const join_ = async (browser = 'Chrome') => {
    const { body: { turn } } = await say('/connect', { body: { browser } });
    for (;;) { const { body } = await say('/connect', { body: { browser, turn } }); if (body.state !== 'asked') return body; await wait(5); }
  };
  return { made, port, seen, say, join: join_, dir };
}

test('nobody but our extension is answered, and is not even told who is here', async (t) => {
  const { say, port } = await door(t);
  for (const how of [{ origin: 'https://example.com' }, { origin: 'chrome-extension://ponmlkjihgfedcbaponmlkjihgfedcba' }, { origin: null }, { origin: 'null' }, { host: `rebind.example.com:${port}` }, { host: `localhost:${port}` }]) {
    for (const method of ['POST', 'OPTIONS', 'GET']) {
      const said = await say('/hello', { ...how, method });
      assert.equal(said.status, 403, JSON.stringify([how, method]));
      assert.equal(said.body, null);
      assert.equal(said.headers['access-control-allow-origin'], undefined);
    }
  }
  const asked = await say('/api/saved/web/take', { method: 'OPTIONS' });
  assert.equal(asked.status, 204);
  assert.equal(asked.headers['access-control-allow-origin'], OURS);
  assert.match(asked.headers['access-control-allow-headers'], /x-openfilm-key/);
});

test('a browser says who it is, the person lets it in once, and it has a key from then on', async (t) => {
  let answer;
  const { say, join: connect, seen, dir } = await door(t, { yes: () => new Promise((done) => { answer = done; }) });
  assert.deepEqual((await say('/hello', { body: { browser: 'Chrome' } })).body, { app: 'openfilm', name: 'OpenFilm', scheme: 'openfilm', known: false, language: 'zh-CN', theme: 'dark', follows: true });
  assert.equal((await say('/api/saved/web/page', { body: { addresses: [] } })).status, 401, 'not before it is let in');

  const first = (await say('/connect', { body: { browser: 'Chrome' } })).body;
  assert.equal(first.state, 'asked');
  await wait(5);
  /* pressed twice, the person is asked once */
  assert.equal((await say('/connect', { body: { browser: 'Chrome' } })).body.turn, first.turn);
  assert.equal((await say('/connect', { body: { browser: 'Chrome', turn: first.turn } })).body.state, 'asked');
  assert.deepEqual(seen.asked, ['Chrome']);
  answer(true);
  await wait(5);
  const { state, key } = (await say('/connect', { body: { browser: 'Chrome', turn: first.turn } })).body;
  assert.equal(state, 'yes');
  assert.ok(key.length > 40);
  assert.equal((await say('/connect', { body: { turn: first.turn } })).body.state, 'no', 'the key is given once');
  assert.equal((await say('/hello', { body: { key } })).body.known, true);
  assert.equal((await say('/hello', { body: { key: `${key}x` } })).body.known, false);
  assert.ok(!readFileSync(join(dir, 'extension.json'), 'utf8').includes(key), 'only its digest is kept');

  /* the app was opened anew: it is still known */
  const again = await door(t, { dir, yes: false });
  assert.equal((await again.say('/hello', { body: { key } })).body.known, true);
  assert.deepEqual(again.made.joined().map((one) => one.name), ['Chrome']);
  /* another browser is asked about for itself, and refused is refused */
  assert.deepEqual(await again.join('Edge'), { state: 'no' });
  assert.deepEqual(again.made.joined().map((one) => one.name), ['Chrome']);
  again.made.part(again.made.joined()[0].id);
  assert.equal((await again.say('/api/saved/web/page', { key })).status, 401, 'no longer once it is disconnected');
  answer = undefined;
  void connect;
});

test('a browser let in once more takes the place it had; two are asked about one after the other', async (t) => {
  const said = [];
  const { made, join: connect } = await door(t, { yes: async (browser) => { said.push(`${browser}?`); await wait(20); said.push(`${browser}!`); return true; } });
  const [one, two] = await Promise.all([connect('Chrome'), connect('Edge')]);
  assert.deepEqual(said, ['Chrome?', 'Chrome!', 'Edge?', 'Edge!']);
  assert.notEqual(one.key, two.key);
  await connect('Chrome');
  assert.deepEqual(made.joined().map((had) => had.name).sort(), ['Chrome', 'Edge']);
});

test('it can keep, move what it kept, have it shown, and have a film begun like a page’s video, and nothing else', async (t) => {
  const { say, join: connect, seen } = await door(t);
  const { key } = await connect();
  const take = { kind: 'picture', url: 'https://example.com/a.jpg', name: 'a', page: 'https://example.com/', into: 'saved/x' };
  assert.deepEqual((await say('/api/saved/web/take', { key, body: take })).body, { ok: 1 });
  assert.deepEqual((await say('/api/saved/web/take?kind=shot&name=b%20c&into=saved%2Fx', { key, method: 'PUT', bytes: Buffer.from([1, 2, 3]) })).body, { ok: 1 });
  assert.deepEqual((await say('/api/saved/files', { key, method: 'PATCH', body: { moves: [['saved/a', 'saved/b']], stars: ['saved/a'], trash: ['saved/a'] } })).body, { ok: 1 });
  assert.deepEqual((await say('/api/saved/web/page', { key, body: { addresses: ['https://example.com/a.jpg'] } })).body, { ok: 1 });
  assert.deepEqual(seen.passed, [
    ['/api/saved/web/take', { method: 'POST', body: take }],
    ['/api/saved/web/take?kind=shot&name=b%20c&into=saved%2Fx', { method: 'PUT', bytes: Buffer.from([1, 2, 3]) }],
    ['/api/saved/files', { method: 'PATCH', body: { moves: [['saved/a', 'saved/b']] } }],
    ['/api/saved/web/page', { method: 'POST', body: { addresses: ['https://example.com/a.jpg'] } }],
  ]);
  await wait(350);
  assert.equal(seen.changed, 1, 'the Library is read again once for all of them');
  await say('/open', { key, body: { paths: ['saved/b', '/etc/passwd', 4] } });
  assert.deepEqual(seen.opened, [['saved/b']]);
  assert.equal((await say('/follow', { key, body: { url: 'https://example.com/v/1' } })).status, 200);
  for (const url of [undefined, 4, 'file:///etc/passwd', 'javascript:1', `https://example.com/${'a'.repeat(4000)}`]) assert.equal((await say('/follow', { key, body: { url } })).status, 400, String(url).slice(0, 30));
  assert.equal((await say('/follow', { body: { url: 'https://example.com/v/1' } })).status, 401, 'only for a browser that was let in');
  assert.deepEqual(seen.followed, ['https://example.com/v/1']);

  const before = seen.passed.length;
  for (const [method, path] of [['POST', '/api/projects'], ['POST', '/api/saved/web/look'], ['DELETE', '/api/saved/files'], ['PUT', '/api/saved/files'], ['GET', '/api/saved/web/picture?at=x'], ['POST', '/api/saved/web/../projects'], ['PATCH', '/api/saved/web/take']]) {
    assert.equal((await say(path, { key, method })).status, 404, `${method} ${path}`);
  }
  assert.equal(seen.passed.length, before);
});

test('what the service says no to is said, what is too large or no words is refused', async (t) => {
  const { say, join: connect, seen } = await door(t, { ask: async () => { throw new Error('not a picture'); } });
  const { key } = await connect();
  assert.deepEqual(await say('/api/saved/web/take', { key, body: {} }).then(({ status, body }) => [status, body]), [502, { error: 'not a picture' }]);
  assert.equal((await say('/api/saved/web/page', { key, bytes: Buffer.from('{') })).status, 400);
  const large = await say('/api/saved/web/page', { key, bytes: Buffer.alloc((2 << 20) + 1, 32) }).catch((error) => ({ status: error.code }));
  assert.ok([413, 'EPIPE', 'ECONNRESET'].includes(large.status), String(large.status));
  assert.equal(seen.passed.length, 1);
  await wait(300);
  assert.equal(seen.changed, 0);
});

test('two of the app are open: each listens at a port of its own', async (t) => {
  const one = await door(t, { ports: [0] });
  const two = await door(t, { ports: [one.port, 0] });
  assert.notEqual(two.port, one.port);
  assert.equal((await two.say('/hello')).status, 200);
  const none = await door(t, { ports: [one.port] });
  assert.equal(none.port, 0);
});

test('our extension is known by the key in its manifest, and it may reach where the app listens', async () => {
  const { createHash } = await import('node:crypto');
  const manifest = JSON.parse(readFileSync(new URL('../extension/manifest.json', import.meta.url), 'utf8'));
  /* a browser makes the id out of the key: its digest, each half byte as a letter from a */
  const id = [...createHash('sha256').update(Buffer.from(manifest.key, 'base64')).digest('hex').slice(0, 32)].map((one) => String.fromCharCode(97 + Number.parseInt(one, 16))).join('');
  assert.ok(EXTENSION_IDS.includes(id), id);
  assert.equal(EXTENSION_PORTS.length, 5);
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting', 'contextMenus', 'storage'], 'no more than it needs');
});

test('the question is there in every language, with the browser\'s name', () => {
  for (const [language, words] of Object.entries(EXTENSION_WORDS)) {
    assert.deepEqual(Object.keys(words), Object.keys(EXTENSION_WORDS.en), language);
    assert.match(words.ask, /\{browser\}/, language);
    assert.match(words.detail, /\{browser\}/, language);
  }
});
