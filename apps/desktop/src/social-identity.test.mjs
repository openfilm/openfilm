import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createServer, get } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { registerSocialIdentityIpc } from './social-identity.mjs';

const youtube = { client_id: 'test.apps.googleusercontent.com', client_secret: 'desktop-pair' };
const tiktok = { client_key: 'example', profile_origin: 'https://identity.example.com' };
const token = { access_token: 'temporary', refresh_token: 'never-returned' };
const channel = (n, avatar) => ({
  id: 'UC' + String(n).padStart(22, '0'),
  snippet: { title: 'Channel ' + n, customUrl: '@mychannel' + n, thumbnails: { default: { url: avatar } } },
});

async function harness(t, config, options = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'social-identity-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  if (config) {
    await mkdir(join(dataDir, 'creator-studio'));
    await writeFile(join(dataDir, 'creator-studio', 'oauth.json'), JSON.stringify(config));
  }
  let invoke;
  const sender = new EventEmitter();
  const { promise, resolve } = Promise.withResolvers();
  const opened = [];
  const calls = [];
  const browser = { openExternal(url) { opened.push(url); resolve(new URL(url)); } };
  registerSocialIdentityIpc({
    ipcMain: { handle(name, handler) { assert.equal(name, 'desktop:social:identity'); invoke = handler; } },
    dataDir, fromPage: e => e.trusted, shell: browser, timeout: 3000,
    fetch: async (url, init) => {
      calls.push([url, init]);
      return options.answer?.(url, init) ?? Response.json({});
    },
    ...options,
  });
  const req = { platform: 'youtube', owner: 'local', requestId: randomUUID() };
  const send = (op, args, event) => invoke({ sender, trusted: true, ...event }, { ...req, op, ...args });
  const redirect = async extra => {
    const { searchParams } = await promise;
    const url = new URL(searchParams.get('redirect_uri'));
    url.search = new URLSearchParams({ state: searchParams.get('state'), ...extra });
    return fetch(url);
  };
  return { sender, send, opened, calls, url: promise, redirect };
}

test('absent or invalid client configurations use local accounts without opening a browser', async t => {
  for (const cfg of [null, { youtube: { client_id: 'not-google.com' }, x: { client_id: 'x', port: 0 }, tiktok: { ...tiktok, profile_origin: 'https://127.0.0.1' } }]) {
    const h = await harness(t, cfg);
    assert.deepEqual(await h.send('providers'), { platforms: [] });
    assert.deepEqual(await h.send('authorize', { client_id: youtube.client_id, redirect_uri: 'http://example.org' }), { status: 'unavailable' });
    assert.deepEqual(h.opened, []);
  }
});

test('YouTube uses a single-use loopback callback and returns distinct channels, never OAuth material or remote URLs', async t => {
  const h = await harness(t, { youtube }, {
    answer(url) {
      if (url === 'https://oauth2.googleapis.com/token') return Response.json(token);
      if (url.startsWith('https://yt3.ggpht.com/')) return new Response(Buffer.from('89504e470000000000000000000000000000000100000001', 'hex'));
      const next = new URL(url).searchParams.has('pageToken');
      return Response.json(next ? { items: [channel(1), channel(2, 'https://yt3.ggpht.com.attacker.invalid/')] } :
        { nextPageToken: 'next', items: [channel(1, 'https://yt3.ggpht.com/test'), channel(3, 'http://127.0.0.1/')] });
    },
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => false, resize: () => ({ toJPEG: () => Buffer.from('small') }) }) },
  });
  assert.deepEqual(await h.send('providers'), { platforms: ['youtube'] });
  assert.equal((await h.send('authorize', {}, { trusted: false })).status, 'unavailable');
  assert.equal((await h.send('authorize', { platform: 'unknown' })).status, 'unavailable');
  const result = h.send('authorize', { redirect_uri: 'https://example.com', scope: 'write' });
  const auth = await h.url;
  assert.equal(auth.origin, 'https://accounts.google.com');
  const q = auth.searchParams;
  assert.equal(q.get('scope'), 'https://www.googleapis.com/auth/youtube.readonly');
  assert.equal(q.get('client_secret'), null);
  assert.equal(q.get('code_challenge_method'), 'S256');
  const redirect = q.get('redirect_uri');
  assert.match(redirect, /^http:\/\/127\.0\.0\.1:\d+\/$/);
  assert.equal((await h.redirect({ code: 'invalid', state: 'other' })).status, 400);
  assert.equal((await h.redirect({ code: 'invalid', error: 'access_denied' })).status, 400);
  assert.equal((await fetch(redirect + 'wrong?state=' + q.get('state') + '&code=bad')).status, 400);
  assert.equal((await fetch(redirect + '?state=' + q.get('state') + '&state=second&code=bad')).status, 400);
  const [foreign] = await once(get(redirect + '?state=' + q.get('state') + '&code=bad',
    { headers: { Host: 'foreign.invalid' } }), 'response');
  foreign.resume();
  assert.equal(foreign.statusCode, 400);
  assert.equal(h.calls.length, 0);
  const response = await h.redirect({ code: 'secret-code' });
  assert.equal(response.status, 200);
  assert.doesNotMatch(await response.text(), /secret-code/);
  const profiles = await result;
  assert.equal(profiles.status, 'connected');
  assert.deepEqual(profiles.profiles.map(c => c.name), ['Channel 1', 'Channel 3', 'Channel 2']);
  assert.equal(profiles.profiles[0].handle, 'mychannel1');
  assert.equal(profiles.profiles[0].avatar, 'data:image/jpeg;base64,' + Buffer.from('small').toString('base64'));
  assert.match(profiles.profiles[0].subject, /^[a-f0-9]{64}$/);
  assert.notEqual(profiles.profiles[0].subject, profiles.profiles[1].subject);
  assert.doesNotMatch(JSON.stringify(profiles), /https?:|temporary|never-returned|desktop-pair|secret-code/);
  assert.equal(h.calls.length, 4);
  const params = h.calls[0][1].body;
  assert.equal(params.get('code'), 'secret-code');
  assert.equal(params.get('redirect_uri'), redirect);
  assert.equal(params.get('client_secret'), youtube.client_secret);
  assert.equal(createHash('sha256').update(params.get('code_verifier')).digest('base64url'), q.get('code_challenge'));
  assert.equal(h.calls[1][1].headers.Authorization, 'Bearer temporary');
  assert.equal(h.calls[3][1].headers, undefined);
  for (const [, opts] of h.calls) {
    assert.equal(opts.redirect, 'error');
    assert.equal(opts.credentials, 'omit');
  }
  await assert.rejects(fetch(redirect));
  assert.deepEqual(h.sender.eventNames(), []);
});

test('an empty channel list is not a Google profile; repeated channel IDs are scoped to the client', async t => {
  let items = [];
  const answer = url => Response.json(url.endsWith('/token') ? token : { items });
  const authorize = async client => {
    const h = await harness(t, { youtube: client }, { answer });
    const pending = h.send('authorize');
    await h.redirect({ code: 'fresh' });
    return pending;
  };
  assert.deepEqual(await authorize(youtube), { status: 'unavailable' });
  items = [channel(1)];
  const { profiles: [before] } = await authorize(youtube);
  items[0].snippet.title = 'Renamed';
  const { profiles: [after] } = await authorize(youtube);
  const { profiles: [other] } = await authorize({ client_id: 'second.apps.googleusercontent.com' });
  assert.equal(before.subject, after.subject);
  assert.equal(after.name, 'Renamed');
  assert.notEqual(after.subject, other.subject);
});

test('an occupied X callback port fails before launching the browser', async t => {
  const occupied = createServer().listen(0, '127.0.0.1');
  await once(occupied, 'listening');
  t.after(() => occupied.close());
  const h = await harness(t, { x: { client_id: 'example', port: occupied.address().port } });
  assert.deepEqual(await h.send('authorize', { platform: 'x' }), { status: 'failed' });
  assert.deepEqual(h.opened, []);
  assert.deepEqual(h.sender.eventNames(), []);
});

test('X uses a pre-registered callback and public client credentials; a missing image does not prevent success', async t => {
  const free = createServer().listen(0, '127.0.0.1');
  await once(free, 'listening');
  const port = free.address().port;
  await new Promise(resolve => free.close(resolve));
  const h = await harness(t, { x: { client_id: 'example', port } }, {
    answer(url) {
      if (url === 'https://api.x.com/2/oauth2/token') return Response.json(token);
      if (url.startsWith('https://pbs.twimg.com/')) return new Response('missing', { status: 404 });
      return Response.json({ data: { id: '12345678', name: 'Studio\u202e', username: 'film', profile_image_url: 'https://pbs.twimg.com/image' } });
    },
  });
  const result = h.send('authorize', { platform: 'x' });
  const auth = await h.url;
  assert.equal(auth.origin, 'https://x.com');
  assert.equal(auth.searchParams.get('redirect_uri'), 'http://127.0.0.1:' + port + '/callback/');
  assert.equal(auth.searchParams.get('scope'), 'tweet.read users.read');
  await h.redirect({ code: 'example' });
  const { profiles } = await result;
  assert.equal(profiles[0].name, 'Studio');
  assert.equal(profiles[0].handle, 'film');
  assert.equal(profiles[0].avatar, undefined);
  assert.equal(h.calls[0][1].body.has('client_secret'), false);
  assert.equal(h.calls[1][0], 'https://api.x.com/2/users/me?user.fields=profile_image_url');
});

test('TikTok delegates the confidential exchange, using the desktop hex challenge and user.info.basic only', async t => {
  const h = await harness(t, { tiktok }, { answer: () => Response.json({
    open_id: 'test-account', display_name: '旅行', avatar_url: 'https://attacker.invalid', access_token: 'discard',
  }) });
  const result = h.send('authorize', { platform: 'tiktok', profile_origin: 'https://attacker.invalid' });
  const auth = await h.url;
  assert.equal(auth.origin, 'https://www.tiktok.com');
  assert.equal(auth.searchParams.get('scope'), 'user.info.basic');
  assert.match(auth.searchParams.get('redirect_uri'), /^http:\/\/127\.0\.0\.1:\d+\/callback\/$/);
  await h.redirect({ code: 'one-use' });
  const profiles = await result;
  assert.equal(profiles.status, 'connected');
  assert.equal(profiles.profiles[0].name, '旅行');
  assert.doesNotMatch(JSON.stringify(profiles), /https?:|discard|test-account/);
  assert.equal(h.calls.length, 1);
  assert.equal(h.calls[0][0], 'https://identity.example.com/openfilm/tiktok/profile');
  const params = h.calls[0][1].body;
  assert.deepEqual([...params.keys()].sort(), ['client_key', 'code', 'code_verifier', 'redirect_uri']);
  assert.equal(createHash('sha256').update(params.get('code_verifier')).digest('hex'), auth.searchParams.get('code_challenge'));
});

test('cancellation is scoped to the initiating page, owner and request and interrupts pending operations', async t => {
  const h = await harness(t, { youtube });
  const result = h.send('authorize');
  const auth = await h.url;
  assert.equal((await h.send('authorize')).status, 'unavailable');
  await h.send('cancel', { owner: 'another' });
  await h.send('cancel', { requestId: randomUUID() });
  await h.send('cancel', {}, { sender: new EventEmitter() });
  assert.equal((await h.send('authorize')).status, 'unavailable');
  await h.send('cancel');
  assert.deepEqual(await result, { status: 'cancelled' });
  assert.deepEqual(h.sender.eventNames(), []);
  await assert.rejects(fetch(auth.searchParams.get('redirect_uri')));
  const running = Promise.withResolvers();
  const request = await harness(t, { youtube }, {
    answer: (_url, { signal }) => {
      running.resolve();
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('sensitive')), { once: true }));
    },
  });
  const pending = request.send('authorize');
  await request.redirect({ code: 'test' });
  await running.promise;
  request.sender.emit('destroyed');
  assert.deepEqual(await pending, { status: 'cancelled' });
  assert.deepEqual(request.sender.eventNames(), []);
});

test('access denial, timeout and HTTP failures do not leak errors or retain callback listeners', async t => {
  const denied = await harness(t, { youtube });
  const first = denied.send('authorize');
  await denied.redirect({ error: 'access_denied' });
  assert.deepEqual(await first, { status: 'cancelled' });
  const expired = await harness(t, { youtube }, { timeout: 80 });
  assert.deepEqual(await expired.send('authorize'), { status: 'failed' });
  const error = await harness(t, { youtube }, { answer: () => { throw new Error('secret'); } });
  const failed = error.send('authorize');
  await error.redirect({ code: 'sensitive' });
  assert.deepEqual(await failed, { status: 'failed' });
  assert.deepEqual(error.sender.eventNames(), []);
  assert.equal((await error.send('authorize', { platform: 'not-enabled' })).status, 'unavailable');
});

test('public YouTube preview discards Studio parameters, uses no sign-in and never invents a verified subject', async t => {
  const id = 'UC' + '1'.repeat(22);
  const page = 'https://www.youtube.com/channel/' + id;
  const h = await harness(t, null, {
    answer(url) {
      if (url.startsWith('https://yt3.googleusercontent.com/')) return new Response(Buffer.from('89504e470000000000000000000000000000000100000001', 'hex'));
      return new Response('<head></head><meta property="og:title" content="North &amp; South">' +
        '<meta property="og:url" content="' + page + '"><meta property="og:image" content="https://yt3.googleusercontent.com/profile">',
      { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    },
    nativeImage: { createFromBuffer: () => ({ isEmpty: () => false, resize: () => ({ toJPEG: () => Buffer.from('small') }) }) },
  });
  const result = await h.send('channel', { link: 'https://studio.youtube.com/channel/' + id + '/videos?secret=discard' });
  assert.deepEqual(result, { status: 'preview', profile: { name: 'North & South', avatar: 'data:image/jpeg;base64,c21hbGw=' } });
  assert.equal(h.calls[0][0], page);
  assert.equal(h.opened.length, 0);
  const linked = await h.send('channel', { link: 'https://youtube.com/@test-channel/videos?si=discard' });
  assert.equal(linked.profile.handle, '@test-channel');
  assert.equal(h.calls[2][0], 'https://www.youtube.com/@test-channel');
  for (const [, options] of h.calls) {
    assert.equal(options.credentials, 'omit');
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers?.Authorization, undefined);
  }
  assert.equal((await h.send('channel', { link: page.replaceAll('1', '2') })).status, 'unavailable');
  assert.equal(h.calls.length, 5);
  assert.deepEqual(h.sender.eventNames(), []);
});

test('public channel preview rejects other hosts, malformed paths, unsupported sites and ambiguous metadata', async t => {
  const h = await harness(t, null, { answer: () => new Response(
    '<meta property="og:url" content="https://www.youtube.com/channel/UC0123456789012345678901">' +
    '<meta property="og:title" content="A"><meta property="og:title" content="B">',
    { headers: { 'Content-Type': 'text/html' } }) });
  for (const link of ['https://localhost/@a', 'http://youtube.com/@name', 'https://youtube.com.example.org/@me',
    'https://www.youtube.com:8081/@me', 'https://bad@youtube.com/@me', 'https://studio.youtube.com/', 'https://www.youtube.com/watch?v=123',
    'youtube.com/@name%2fphotos', 'https://www.youtube.com/channel/UC123', 'https://youtube.com/@bad%ZZ', '']) {
    assert.equal((await h.send('channel', { link })).status, 'unavailable', link);
  }
  assert.equal((await h.send('channel', { platform: 'x', link: '@me' })).status, 'unavailable');
  assert.equal((await h.send('channel', { link: '@me' }, { trusted: false })).status, 'unavailable');
  assert.deepEqual(h.calls, []);
  assert.equal((await h.send('channel', { link: '@me' })).status, 'unavailable');
  assert.equal(h.calls.length, 1);
});
