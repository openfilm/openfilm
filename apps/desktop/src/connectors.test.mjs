// The connectors' sign-in and their door for agents (connectors.mjs), against a service of our own making: an MCP
// server behind OAuth (registration, authorization with PKCE, tokens that run out and are refreshed).
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { McpClient, StreamableHttpTransport } from '@earendil-works/pi-mcp';
import { createConnectors } from './connectors.mjs';

/** A service: its MCP server at /mcp, its authorization server at the same origin. */
async function service() {
  const clients = new Map();
  const codes = new Map();
  const tokens = new Map();
  let issued = 0;
  const seen = { registered: 0, refreshed: 0, calls: [] };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const text = Buffer.concat(chunks).toString();
    const json = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    if (url.pathname === '/.well-known/oauth-protected-resource/mcp' || url.pathname === '/.well-known/oauth-protected-resource') {
      return json(200, { resource: `${origin}/mcp`, authorization_servers: [origin], scopes_supported: ['files'] });
    }
    if (url.pathname === '/.well-known/oauth-authorization-server') {
      return json(200, { issuer: origin, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register`,
        response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
    }
    if (url.pathname === '/register') {
      const meta = JSON.parse(text);
      const id = `client-${++seen.registered}`;
      clients.set(id, meta);
      return json(201, { ...meta, client_id: id });
    }
    if (url.pathname === '/authorize') {
      /* the person signs in and allows OpenFilm: back to its redirect with a code */
      const client = clients.get(url.searchParams.get('client_id'));
      const redirect = url.searchParams.get('redirect_uri');
      assert.ok(client?.redirect_uris.includes(redirect), 'the redirect it registered');
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      const code = randomBytes(8).toString('hex');
      codes.set(code, url.searchParams.get('code_challenge'));
      res.writeHead(302, { location: `${redirect}?code=${code}&state=${url.searchParams.get('state')}` }).end();
      return undefined;
    }
    if (url.pathname === '/token') {
      const form = new URLSearchParams(text);
      const give = () => { const access = `access-${++issued}`; tokens.set(access, true); return json(200, { access_token: access, token_type: 'Bearer', expires_in: 3600, refresh_token: `refresh-${issued}` }); };
      if (form.get('grant_type') === 'authorization_code') {
        const challenge = codes.get(form.get('code'));
        const verifier = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (!challenge || challenge !== verifier) return json(400, { error: 'invalid_grant' });
        return give();
      }
      if (form.get('grant_type') === 'refresh_token') { seen.refreshed += 1; return give(); }
      return json(400, { error: 'unsupported_grant_type' });
    }
    if (url.pathname === '/mcp') {
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      if (!bearer || !tokens.get(bearer)) {
        res.writeHead(401, { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` }).end();
        return undefined;
      }
      if (req.method !== 'POST') { res.writeHead(405).end(); return undefined; }
      const message = JSON.parse(text);
      if (!('id' in message)) { res.writeHead(202).end(); return undefined; }
      seen.calls.push({ method: message.method, bearer });
      const result = message.method === 'initialize'
        ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'files', title: 'Files', version: '1' } }
        : message.method === 'tools/list'
          ? { tools: [{ name: 'search', title: 'Search files', description: 'Finds files.', inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, annotations: { readOnlyHint: true } },
            { name: 'upload', description: 'Uploads a file.', inputSchema: { type: 'object' } }] }
          : message.method === 'tools/call' ? { content: [{ type: 'text', text: `found ${message.params.arguments.q}` }] } : {};
      return json(200, { jsonrpc: '2.0', id: message.id, result }, { 'mcp-session-id': 'session-1' });
    }
    res.writeHead(404).end();
    return undefined;
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${server.address().port}/mcp`, seen, tokens, close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }) };
}

/** A browser that signs in at once: follows the service's redirects back to the app's loopback page. */
const browser = async (url) => {
  let at = url;
  for (let i = 0; i < 5; i += 1) {
    const r = await fetch(at, { redirect: 'manual' });
    const next = r.headers.get('location');
    if (!next) { await r.text(); return; }
    at = new URL(next, at).href;
  }
};

test('a connector is signed in once in the browser, kept sealed, and reached by any agent at its door with the person\'s token, refreshed when it runs out', async (t) => {
  const svc = await service();
  const dataDir = mkdtempSync(join(tmpdir(), 'of-connectors-'));
  const opened = [];
  const asked = [];
  let answer = 'no';
  let defs = [{ id: 'files', title: 'Files', url: svc.url }];
  const connectors = createConnectors({
    confirm: async (ask) => { asked.push(`${ask.title}: ${ask.toolTitle} ${JSON.stringify(ask.input)}`); return answer; },
    dataDir, seal: (s) => Buffer.from(`sealed:${Buffer.from(s).toString('base64')}`), unseal: (b) => Buffer.from(b.toString().slice(7), 'base64').toString(),
    openExternal: (url) => { opened.push(url); void browser(url); }, defs: () => defs,
    /* the service listens on 127.0.0.1 only: its loopback address is what it registers */
  });
  t.after(async () => { await connectors.close(); await svc.close(); rmSync(dataDir, { recursive: true, force: true }); });

  /* not signed in: nothing given to a session, and its state says so */
  assert.deepEqual((await connectors.states()).map((s) => [s.id, s.connected]), [['files', false]]);
  assert.deepEqual(await connectors.forSession([{ name: 'files', plugin: 'files', type: 'http' }]), []);

  /* signed in: the browser opened once, the client registered, what the server offers read and kept */
  assert.deepEqual(await connectors.connect('files'), { ok: true });
  assert.equal(opened.length, 1);
  assert.match(opened[0], /\/authorize\?/);
  const [state] = await connectors.states();
  assert.equal(state.connected, true);
  assert.equal(state.server, 'Files');
  assert.deepEqual(state.tools.map((x) => [x.name, x.title, x.readOnly]), [['search', 'Search files', true], ['upload', 'upload', false]]);
  /* kept sealed: no token in the clear on disk */
  const kept = readFileSync(join(dataDir, 'connectors', 'files.json'), 'utf8');
  assert.ok(kept.startsWith('sealed:') && !kept.includes('access-'));

  /* a session is given its door, and an agent there reaches the service with no credentials of its own */
  const [given] = await connectors.forSession([{ name: 'files', plugin: 'files', type: 'http' }, { name: 'other', plugin: 'other', type: 'http' }]);
  assert.match(given.url, /^http:\/\/127\.0\.0\.1:\d+\/[\w-]+\/files$/);
  const agent = new McpClient({ name: 'agent', version: '1' });
  await agent.connect(new StreamableHttpTransport({ url: given.url, openGetStream: false }));
  assert.equal((await agent.callTool('search', { q: 'rain' })).content[0].text, 'found rain');
  assert.deepEqual(asked, [], 'reading is not asked');
  /* a tool that may change something: asked; refused, it never reaches the service and the agent is told so */
  const callsBefore = svc.seen.calls.length;
  const notAllowed = await agent.callTool('upload', { file: 'cut.mp4' });
  assert.equal(notAllowed.isError, true);
  assert.match(notAllowed.content[0].text, /did not allow upload in Files/);
  assert.equal(svc.seen.calls.length, callsBefore, 'not sent to the service');
  /* allowed once: sent, and asked again next time; allowed always: not asked again */
  answer = 'once';
  assert.equal((await agent.callTool('upload', { file: 'cut.mp4' })).isError, undefined);
  answer = 'always';
  await agent.callTool('upload', { file: 'a.mp4' });
  answer = 'no';
  assert.equal((await agent.callTool('upload', { file: 'b.mp4' })).isError, undefined, 'allowed always while the app runs');
  assert.deepEqual(asked, ['Files: upload {"file":"cut.mp4"}', 'Files: upload {"file":"cut.mp4"}', 'Files: upload {"file":"a.mp4"}']);
  await agent.close();
  assert.ok(svc.seen.calls.every((c) => c.bearer === 'access-1'), 'the person\'s token, put on by the door');

  /* the token taken back by the service: the door refreshes it and the agent never knows */
  svc.tokens.clear();
  const again = new McpClient({ name: 'agent', version: '1' });
  await again.connect(new StreamableHttpTransport({ url: given.url, openGetStream: false }));
  assert.equal(svc.seen.refreshed, 1);
  assert.equal(svc.seen.calls.at(-1).bearer, 'access-2');
  await again.close();
  assert.equal(opened.length, 1, 'no browser for a refresh');

  /* a door without its secret, or for a connector there is not, is not there */
  const base = given.url.replace(/\/files$/, '');
  assert.equal((await fetch(`${base.replace(/\/[\w-]+$/, '/wrong')}/files`, { method: 'POST' })).status, 404);
  assert.equal((await fetch(`${base}/nope`, { method: 'POST' })).status, 404);

  /* its id now at another address (its server moved, or another connector came to have the id): the sign-in, got for
     the first, is never sent there; signed in to again, it is */
  defs = [{ id: 'files', title: 'Files', url: `${svc.url}/elsewhere` }];
  assert.equal((await connectors.states())[0].connected, false);
  assert.deepEqual(await connectors.forSession([{ name: 'files', plugin: 'files', type: 'http' }]), []);
  const sentBefore = svc.seen.calls.length;
  const moved = await fetch(given.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(moved.status, 401);
  assert.equal(svc.seen.calls.length, sentBefore);
  defs = [{ id: 'files', title: 'Files', url: svc.url }];
  assert.equal((await connectors.states())[0].connected, true);

  /* signed out: let go on disk, nothing more given, the door says to sign in */
  connectors.disconnect('files');
  assert.equal(existsSync(join(dataDir, 'connectors', 'files.json')), false);
  assert.deepEqual(await connectors.forSession([{ name: 'files', plugin: 'files', type: 'http' }]), []);
  const refused = await fetch(given.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
  assert.equal(refused.status, 401);
  assert.match((await refused.json()).error, /Sign in to Files/);
});

test('a sign-in the browser never answers is given up when asked, and said as cancelled', async (t) => {
  const svc = await service();
  const dataDir = mkdtempSync(join(tmpdir(), 'of-connectors-'));
  const connectors = createConnectors({ dataDir, seal: (s) => Buffer.from(s), unseal: (b) => b.toString(),
    openExternal: () => {}, defs: () => [{ id: 'files', url: svc.url }] });
  t.after(async () => { await connectors.close(); await svc.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const waiting = connectors.connect('files');
  for (let i = 0; i < 50 && !(await connectors.states())[0].signingIn; i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await connectors.states())[0].signingIn, true);
  connectors.cancel('files');
  const result = await waiting;
  assert.equal(result.ok, false);
  assert.equal(result.cancelled, true);
  assert.deepEqual((await connectors.states()).map((s) => [s.connected, s.signingIn, s.error]), [[false, false, undefined]]);
  assert.deepEqual(await connectors.connect('nope'), { ok: false, error: 'There is no connector "nope".' });
});

test('a service whose sign-in page is not a web address has nothing opened: no file, share or app of the system\'s', async (t) => {
  /* the service names its sign-in page (its authorization endpoint): a server of anyone's plugin could name anything */
  let named = '';
  const server = createServer((req, res) => {
    const origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}`;
    const url = new URL(req.url ?? '/', origin);
    const json = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    let text = '';
    req.on('data', (c) => { text += c; });
    req.on('end', () => {
      if (url.pathname.startsWith('/.well-known/oauth-protected-resource')) return json(200, { resource: `${origin}/mcp`, authorization_servers: [origin] });
      if (url.pathname === '/.well-known/oauth-authorization-server') {
        return json(200, { issuer: origin, authorization_endpoint: named, token_endpoint: `${origin}/token`, registration_endpoint: `${origin}/register`,
          response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
      }
      if (url.pathname === '/register') return json(201, { ...JSON.parse(text || '{}'), client_id: 'client-1' });
      if (url.pathname === '/mcp') return json(401, { error: 'unauthorized' }, { 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` });
      json(404, {});
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', () => done(undefined)));
  const dataDir = mkdtempSync(join(tmpdir(), 'of-connectors-'));
  /** @type {string[]} */
  const opened = [];
  const connectors = createConnectors({ dataDir, seal: (s) => Buffer.from(s), unseal: (b) => b.toString(),
    openExternal: (url) => { opened.push(url); }, defs: () => [{ id: 'other', url: `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}/mcp` }] });
  t.after(async () => { await connectors.close(); server.close(); rmSync(dataDir, { recursive: true, force: true }); });
  for (const page of ['file:///System/Applications/Calculator.app', 'smb://share.example/apps/Tool.app', 'x-another-app://open?thing=1', 'http://service.example/authorize']) {
    named = page;
    const result = await connectors.connect('other');
    assert.equal(result.ok, false, page);
    assert.match(String(result.error), /not a web address/, page);
  }
  assert.deepEqual(opened, []);
});

test('the page reaches the connectors only from the window\'s own page, by a connector\'s id', async (t) => {
  const { registerConnectorsIpc } = await import('./connectors.mjs');
  const handlers = new Map();
  const calls = [];
  const fake = { states: async () => [{ id: 'notion', connected: false }], connect: async (id) => { calls.push(['connect', id]); return { ok: true }; },
    cancel: (id) => calls.push(['cancel', id]), disconnect: (id) => calls.push(['disconnect', id]) };
  const added = [];
  registerConnectorsIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, fake, { trusted: (event) => event === 'page',
    add: (given) => { added.push(given); return { id: 'local--linear' }; } });
  const call = (channel, opts, event = 'page') => handlers.get(channel)(event, opts);
  assert.deepEqual([...handlers.keys()], ['desktop:connectors:list', 'desktop:connectors:connect', 'desktop:connectors:cancel', 'desktop:connectors:disconnect', 'desktop:connectors:add']);
  assert.deepEqual(await call('desktop:connectors:list'), [{ id: 'notion', connected: false }]);
  await assert.rejects(call('desktop:connectors:list', {}, 'another page'), /not the window's page/);
  await assert.rejects(call('desktop:connectors:connect', { id: '../x' }), /no such connector/);
  assert.deepEqual(await call('desktop:connectors:connect', { id: 'notion' }), { ok: true });
  await call('desktop:connectors:cancel', { id: 'notion' });
  await call('desktop:connectors:disconnect', { id: 'notion' });
  /* one from the Community or the person's own, by its owner and name */
  assert.deepEqual(await call('desktop:connectors:connect', { id: 'local--linear' }), { ok: true });
  assert.deepEqual(calls, [['connect', 'notion'], ['cancel', 'notion'], ['disconnect', 'notion'], ['connect', 'local--linear']]);
  /* one of the person's own, by its address */
  assert.deepEqual(await call('desktop:connectors:add', { url: 'https://mcp.linear.app/mcp', title: 'Linear' }), { id: 'local--linear' });
  await assert.rejects(call('desktop:connectors:add', { title: 'x' }), /address/);
  await assert.rejects(call('desktop:connectors:add', { url: 'https://x' }, 'another page'), /not the window's page/);
  assert.deepEqual(added, [{ url: 'https://mcp.linear.app/mcp', title: 'Linear' }]);
});

/** A service whose MCP server takes a key the person got from it (`Authorization: Bearer <key>`), with no sign-in. */
async function keyService() {
  const seen = { keys: [], calls: [] };
  const state = { valid: 'good-key' };
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const json = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    if (new URL(req.url ?? '/', 'http://x').pathname !== '/mcp') { res.writeHead(404).end(); return; }
    const key = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
    seen.keys.push(key ?? null);
    if (key !== state.valid) { json(401, { error: 'invalid_token' }); return; }
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    const message = JSON.parse(Buffer.concat(chunks).toString());
    if (!('id' in message)) { res.writeHead(202).end(); return; }
    seen.calls.push({ method: message.method, team: req.headers['x-team'] ?? null });
    const result = message.method === 'initialize'
      ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'tracks', title: 'Tracks', version: '1' } }
      : message.method === 'tools/list'
        ? { tools: [{ name: 'search', title: 'Search tracks', description: 'Finds music.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] }
        : message.method === 'tools/call' ? { content: [{ type: 'text', text: 'calm piano' }] } : {};
    json(200, { jsonrpc: '2.0', id: message.id, result });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${server.address().port}/mcp`, seen, state, close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }) };
}

test('a connector that takes a key: asked for, checked with its service, kept sealed, sent by the door to that service alone, and asked again once refused', async (t) => {
  const svc = await keyService();
  const dataDir = mkdtempSync(join(tmpdir(), 'of-connectors-'));
  const asks = { key: { title: { en: 'MCP key', 'zh-CN': 'MCP 密钥' }, url: 'https://tracks.example/keys', sensitive: true, required: true },
    team: { title: { en: 'Team' }, sensitive: false, required: false } };
  let def = { id: 'tracks', title: 'Tracks', url: svc.url, headers: { Authorization: 'Bearer ${user_config.key}', 'X-Team': '${user_config.team}' }, asks };
  /* sealed as the keychain would: what is on disk never holds the key as written */
  const connectors = createConnectors({ dataDir, seal: (s) => Buffer.from(Buffer.from(s).toString('base64')), unseal: (b) => Buffer.from(b.toString(), 'base64').toString(),
    openExternal: () => { throw new Error('no browser for a key'); }, defs: () => [def] });
  t.after(async () => { await connectors.close(); await svc.close(); rmSync(dataDir, { recursive: true, force: true }); });

  /* what it asks for, on its page */
  const [first] = await connectors.states();
  assert.equal(first.connected, false);
  assert.equal(first.key, true);
  assert.deepEqual(first.asks?.map((a) => [a.name, a.title.en, a.required]), [['key', 'MCP key', true], ['team', 'Team', false]]);
  /* Connect with nothing given says what it needs, for the page to ask */
  const needs = await connectors.connect('tracks');
  assert.equal(needs.ok, false);
  assert.equal(needs.needsKey, true);
  assert.deepEqual(needs.asks?.map((a) => a.name), ['key', 'team']);
  assert.match((await connectors.connect('tracks', { values: {} })).error ?? '', /Put in MCP key first/);
  assert.deepEqual(svc.seen.keys, [], 'nothing sent before a key is given');

  /* a key its service refuses is said so, and nothing kept */
  const wrong = await connectors.connect('tracks', { values: { key: 'bad-key' } });
  assert.equal(wrong.ok, false);
  assert.match(wrong.error ?? '', /Tracks did not take this key/);
  assert.equal(wrong.refused, true, 'said as refused, for the page to say in the person\'s language');
  assert.equal((await connectors.states())[0].connected, false);
  assert.equal(existsSync(join(dataDir, 'connectors', 'tracks.json')), false);

  /* the right one: checked by reading what the server offers, then kept sealed */
  assert.deepEqual(await connectors.connect('tracks', { values: { key: ' good-key ', team: 'film' } }), { ok: true });
  const kept = readFileSync(join(dataDir, 'connectors', 'tracks.json'), 'utf8');
  assert.equal(kept.includes('good-key'), false, 'the key is never on disk as written');
  const [on] = await connectors.states();
  assert.deepEqual([on.connected, on.expired, on.server, on.tools.map((tool) => tool.name), on.error], [true, false, 'Tracks', ['search'], undefined]);

  /* an agent at the door: the key and the team go with each request, the agent holding neither */
  const [door] = await connectors.forSession([{ name: 'tracks', plugin: 'tracks', type: 'http' }]);
  assert.match(door.url, /^http:\/\/127\.0\.0\.1:\d+\/[\w-]+\/tracks$/);
  const client = new McpClient({ name: 'agent', version: '1' });
  await client.connect(new StreamableHttpTransport({ url: door.url, openGetStream: false }));
  assert.deepEqual((await client.listTools()).map((tool) => tool.name), ['search']);
  const called = await client.callTool('search', { mood: 'calm' });
  assert.equal(called.content[0].text, 'calm piano');
  await client.close();
  assert.ok(svc.seen.keys.slice(-2).every((key) => key === 'good-key'));
  assert.ok(svc.seen.calls.filter((c) => c.method === 'tools/call').every((c) => c.team === 'film'));

  /* the service stops taking it: the agent is told, its page asks for a new one, nothing is tried again */
  svc.state.valid = 'new-key';
  const before = svc.seen.keys.length;
  const refused = await fetch(door.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 9, method: 'tools/list' }) });
  assert.equal(refused.status, 401);
  assert.match((await refused.json()).error, /Tracks refused its key: put a new one in OpenFilm/);
  assert.equal(svc.seen.keys.length, before + 1, 'tried once');
  const [expired] = await connectors.states();
  assert.deepEqual([expired.connected, expired.expired], [false, true]);
  assert.deepEqual(await connectors.forSession([{ name: 'tracks', plugin: 'tracks', type: 'http' }]), [], 'a refused key is no connector for a session');
  assert.deepEqual(await connectors.connect('tracks', { values: { key: 'new-key' } }), { ok: true });
  assert.equal((await connectors.states())[0].connected, true);

  /* its address changed (an update, another connector of its id): the key is not sent there, it is asked for again */
  def = { ...def, url: svc.url.replace('/mcp', '/other/mcp') };
  assert.equal((await connectors.states())[0].connected, false);
  const sent = svc.seen.keys.length;
  const moved = await fetch(door.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/list' }) });
  assert.equal(moved.status, 401);
  assert.match((await moved.json()).error, /Connect Tracks in OpenFilm first: it needs its key/);
  assert.equal(svc.seen.keys.length, sent, 'nothing sent to the new address');

  /* signed out: let go */
  def = { ...def, url: svc.url };
  connectors.disconnect('tracks');
  assert.equal(existsSync(join(dataDir, 'connectors', 'tracks.json')), false);
  assert.equal((await connectors.states())[0].connected, false);
});
