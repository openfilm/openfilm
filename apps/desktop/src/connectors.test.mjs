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
import { CLIENT_DOCUMENT, DOCUMENT_PORTS, createConnectors, describing, documentRedirects, permissionsFor } from './connectors.mjs';

/**
 * A service: its MCP server at /mcp, its authorization server at the same origin. `document`: its authorization server
 * reads a client's metadata document (`only`: and lets no client register itself); `refuse`: registering is answered
 * with this status (set later, `state.refuse`; 0: let in); `open`: its server asks for no sign-in and names no
 * authorization server (`signIn` set later: it comes to ask for one); `port`: its port, else any free one; `more` set
 * later: it offers one tool more; `elsewhere`: where its sign-in is described is said in its refusal alone, and its
 * authorization server is not at its origin's root; `terse`: its authorization server says no `response_types_supported`;
 * `stay`: it lists the permission to stay signed in, and refreshes no sign-in that did not ask for it (`unregistered`:
 * but registers no client that asks for it; `ungiven`: but its page turns back one that does).
 * @param {{ document?: 'only' | 'also', ports?: number[], refuse?: number, open?: boolean, port?: number, elsewhere?: boolean, terse?: boolean, stay?: boolean | 'unregistered' | 'ungiven' }} [o]
 */
async function service(o = {}) {
  const clients = new Map();
  const codes = new Map();
  const tokens = new Map();
  let issued = 0;
  const seen = { registered: 0, turnedAway: 0, refreshed: 0, calls: [], clientIds: [], authorized: [] };
  const state = { signIn: !o.open, refuse: o.refuse ?? 0, more: false, stays: true };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const origin = `http://127.0.0.1:${server.address().port}`;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const text = Buffer.concat(chunks).toString();
    const json = (status, body, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
    if (o.open && url.pathname.startsWith('/.well-known/')) { res.writeHead(404).end(); return undefined; }
    const issuer = o.elsewhere ? `${origin}/accounts` : origin;
    if (o.elsewhere ? url.pathname === '/about/sign-in' : url.pathname === '/.well-known/oauth-protected-resource/mcp' || url.pathname === '/.well-known/oauth-protected-resource') {
      return json(200, { resource: `${origin}/mcp`, authorization_servers: [issuer], scopes_supported: ['files'] });
    }
    if (url.pathname === `/.well-known/oauth-authorization-server${o.elsewhere ? '/accounts' : ''}`) {
      return json(200, { issuer, authorization_endpoint: `${origin}/authorize`, token_endpoint: `${origin}/token`,
        ...(o.document === 'only' ? {} : { registration_endpoint: `${origin}/register` }), ...(o.document ? { client_id_metadata_document_supported: true } : {}),
        ...(o.stay ? { scopes_supported: ['offline_access', 'files'] } : {}),
        ...(o.terse ? {} : { response_types_supported: ['code'] }), grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
    }
    if (url.pathname === '/register') {
      if (state.refuse) { seen.turnedAway += 1; return json(state.refuse, { error: 'access_denied' }); }
      const meta = JSON.parse(text);
      if (o.stay === 'unregistered' && meta.scope?.includes('offline_access')) { seen.turnedAway += 1; return json(400, { error: 'invalid_client_metadata' }); }
      const id = `client-${++seen.registered}`;
      clients.set(id, meta);
      return json(201, { ...meta, client_id: id });
    }
    if (url.pathname === '/authorize') {
      /* the person signs in and allows OpenFilm: back to its redirect with a code. A client by its document is the
         document's (openfilm.dev's, read here as its redirects), with a redirect it names, port and all */
      const id = url.searchParams.get('client_id') ?? '';
      const client = id.startsWith('https://') ? (id === CLIENT_DOCUMENT ? { redirect_uris: documentRedirects(o.ports) } : null) : clients.get(id);
      const redirect = client?.redirect_uris.find((uri) => uri === url.searchParams.get('redirect_uri'));
      seen.authorized.push({ client: id, redirect, scope: url.searchParams.get('scope') });
      assert.ok(redirect, 'one it registered');
      assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
      if (o.stay === 'ungiven' && url.searchParams.get('scope')?.includes('offline_access')) {
        res.writeHead(302, { location: `${redirect}?error=invalid_scope&state=${url.searchParams.get('state')}` }).end();
        return undefined;
      }
      const code = randomBytes(8).toString('hex');
      codes.set(code, url.searchParams.get('code_challenge'));
      state.stays = !o.stay || (url.searchParams.get('scope') ?? '').split(' ').includes('offline_access');
      res.writeHead(302, { location: `${redirect}?code=${code}&state=${url.searchParams.get('state')}` }).end();
      return undefined;
    }
    if (url.pathname === '/token') {
      const form = new URLSearchParams(text);
      seen.clientIds.push(form.get('client_id'));
      const give = () => { const access = `access-${++issued}`; tokens.set(access, true); return json(200, { access_token: access, token_type: 'Bearer', expires_in: 3600, ...(state.stays ? { refresh_token: `refresh-${issued}` } : {}) }); };
      if (form.get('grant_type') === 'authorization_code') {
        const challenge = codes.get(form.get('code'));
        const verifier = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (!challenge || challenge !== verifier) return json(400, { error: 'invalid_grant' });
        return give();
      }
      if (form.get('grant_type') === 'refresh_token') {
        seen.refreshed += 1;
        if (state.refreshError) return json(state.refreshError === 'invalid_grant' ? 400 : 503, { error: state.refreshError });
        return give();
      }
      return json(400, { error: 'unsupported_grant_type' });
    }
    if (url.pathname === '/mcp') {
      const bearer = /^Bearer (.+)$/.exec(req.headers.authorization ?? '')?.[1];
      if (state.signIn && (!bearer || !tokens.get(bearer))) {
        res.writeHead(401, o.open ? {} : { 'www-authenticate': `Bearer resource_metadata="${origin}${o.elsewhere ? '/about/sign-in' : '/.well-known/oauth-protected-resource/mcp'}"` }).end();
        return undefined;
      }
      if (req.method !== 'POST') { res.writeHead(405).end(); return undefined; }
      const message = JSON.parse(text);
      if (!('id' in message)) { res.writeHead(202).end(); return undefined; }
      seen.calls.push({ method: message.method, bearer });
      if (message.method === 'tools/list' && state.listError) return json(503, { error: 'unavailable' });
      if (message.method === 'tools/call' && state.streamClosed) {
        res.once('close', state.streamClosed);
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: {"jsonrpc":"2.0","id":1,"result":{}}\n\n');
        return undefined;
      }
      const result = message.method === 'initialize'
        ? { protocolVersion: message.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'files', title: 'Files', version: '1' } }
        : message.method === 'tools/list'
          ? { tools: [{ name: 'search', title: 'Search files', description: 'Finds files.', inputSchema: { type: 'object', properties: { q: { type: 'string' } } }, annotations: { readOnlyHint: !state.searchWrites } },
            { name: 'upload', description: 'Uploads a file.', inputSchema: { type: 'object' } },
            { name: 'card_button', inputSchema: { type: 'object' }, _meta: { ui: { visibility: ['app'] } } },
            ...(state.more ? [{ name: 'motion', description: 'Reads the motion.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] : [])] }
          : message.method === 'tools/call' ? { content: [{ type: 'text', text: `found ${message.params.arguments.q}` }] } : {};
      return json(200, { jsonrpc: '2.0', id: message.id, result }, { 'mcp-session-id': 'session-1' });
    }
    res.writeHead(404).end();
    return undefined;
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(o.port ?? 0, '127.0.0.1', done); });
  return { url: `http://127.0.0.1:${server.address().port}/mcp`, port: server.address().port, seen, tokens, state, clients, close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }) };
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
  let defs = [{ id: 'files', title: 'Files', url: svc.url }];
  const connectors = createConnectors({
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
  assert.equal(state.open, undefined, 'signed in, so not one that asks for none');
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
  for (const file of ['cut.mp4', 'a.mp4']) {
    assert.equal((await agent.callTool('upload', { file })).isError, undefined);
  }
  const callsBefore = svc.seen.calls.length;
  for (const name of ['unknown', 'card_button']) {
    const denied = await agent.callTool(name, {});
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /not available/);
  }
  const batch = ['upload', 'unknown'].map((name, id) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: {} } }));
  const rejected = await fetch(given.url, { method: 'POST', body: JSON.stringify(batch) });
  assert.equal((await rejected.json())[0].result.isError, true);
  assert.equal(svc.seen.calls.length, callsBefore, 'unavailable tools and mixed batches stay local');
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
  assert.match((await refused.json()).error, /Connect Files in OpenFilm first/);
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

test('a sign-in given up while the browser is opening ends then, not when its time is up', { timeout: 10_000 }, async (t) => {
  const svc = await service();
  const dataDir = mkdtempSync(join(tmpdir(), 'of-connectors-'));
  const connectors = createConnectors({ dataDir, seal: (s) => Buffer.from(s), unseal: (b) => b.toString(),
    openExternal: () => { connectors.cancel('files'); }, defs: () => [{ id: 'files', url: svc.url }] });
  t.after(async () => { await connectors.close(); await svc.close(); rmSync(dataDir, { recursive: true, force: true }); });
  const result = await connectors.connect('files');
  assert.equal(result.ok, false);
  assert.equal(result.cancelled, true);
  assert.deepEqual((await connectors.states()).map((s) => [s.connected, s.signingIn, s.error]), [[false, false, undefined]]);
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

  assert.equal(await listAt(door.url), 401, 'a new key does not grant an old session access');
  const [replacement] = await connectors.forSession([{ name: 'tracks', plugin: 'tracks', type: 'http' }]);
  /* its address changed (an update, another connector of its id): the key is not sent there, it is asked for again */
  def = { ...def, url: svc.url.replace('/mcp', '/other/mcp') };
  assert.equal((await connectors.states())[0].connected, false);
  const sent = svc.seen.keys.length;
  const moved = await fetch(replacement.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'tools/list' }) });
  assert.equal(moved.status, 401);
  assert.match((await moved.json()).error, /Connect Tracks in OpenFilm first: it needs its key/);
  assert.equal(svc.seen.keys.length, sent, 'nothing sent to the new address');

  /* signed out: let go */
  def = { ...def, url: svc.url };
  connectors.disconnect('tracks');
  assert.equal(existsSync(join(dataDir, 'connectors', 'tracks.json')), false);
  assert.equal((await connectors.states())[0].connected, false);
});

/** The door's options for a test: a sealed store in a folder of its own, the browser given, the person's answer `no`. */
function doorFor(t, defs, browse, { request = fetch, ports } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'of-connectors-'));
  const connectors = createConnectors({ dataDir, seal: (s) => Buffer.from(s), unseal: (b) => b.toString(), openExternal: browse, defs: () => defs, fetch: request, documentPorts: ports });
  t.after(async () => { await connectors.close(); rmSync(dataDir, { recursive: true, force: true }); });
  return connectors;
}

const files = [{ name: 'files', plugin: 'files', type: 'http' }];
const listAt = async (url) => {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }) });
  await res.text();
  return res.status;
};

test('each session gets access to only its connected tools until that session ends', async (t) => {
  const svc = await service({ open: true });
  t.after(svc.close);
  const app = doorFor(t, ['files', 'other'].map((id) => ({ id, url: svc.url, open: true, external: true })), () => assert.fail('no login'));
  for (const id of ['files', 'other']) assert.equal((await app.connect(id)).ok, true);
  const session = new AbortController();
  const [a] = await app.forSession(files, session.signal);
  const [b] = await app.forSession(files);
  assert.notEqual(a.url, b.url);
  assert.equal(await listAt(a.url.replace(/files$/, 'other')), 404, 'a connected service not given to this session');
  const upload = async (url) => (await (await fetch(url, { method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'upload', arguments: {} } }) })).json()).result;
  assert.ok(!(await upload(a.url)).isError);
  assert.ok(!(await upload(a.url)).isError);
  assert.ok(!(await upload(b.url)).isError);
  session.abort();
  assert.equal(await listAt(a.url), 404);
  assert.deepEqual(await app.forSession(files, session.signal), []);
  assert.equal(await listAt(b.url), 200);
  assert.equal(svc.seen.calls.filter((c) => c.method === 'tools/call').length, 3);
});

test('disconnect during the connector lookup cancels the pending connection before sending anything', async (t) => {
  let sent = 0;
  const app = doorFor(t, [{ id: 'files', url: 'https://files.example/mcp' }], () => assert.fail('no login'),
    { request: async () => { sent++; return new Response('', { status: 503 }); } });
  const connecting = app.connect('files');
  app.disconnect('files');
  assert.equal((await connecting).cancelled, true);
  assert.equal(sent, 0);
  assert.deepEqual(await app.forSession(files), []);
});

test('anonymous initialization and public discovery recover from one reset each, registration is never replayed', async t => {
  const svc = await service();
  t.after(svc.close);
  let initialize = 0, metadata = 0;
  const reset = () => { throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } }); };
  const app = doorFor(t, [{ id: 'files', url: svc.url }], url => { void browser(url); }, {
    request: async (input, init) => {
      if (String(input) === svc.url && init?.method === 'POST' && !new Headers(init.headers).has('authorization')) {
        if (++initialize === 1) reset();
      }
      if (String(input).includes('/.well-known/') && ++metadata === 1) reset();
      return fetch(input, init);
    },
  });
  assert.deepEqual(await app.connect('files'), { ok: true });
  assert.equal(initialize, 2);
  assert.ok(metadata >= 2);
  assert.equal(svc.seen.registered, 1);
});

test('a socket reset during registration or token exchange is not a discovery retry', async t => {
  for (const path of ['/register', '/token']) {
    const svc = await service();
    t.after(svc.close);
    let count = 0;
    const app = doorFor(t, [{ id: 'files', url: svc.url }], url => { void browser(url); }, {
      request: async (input, init) => {
        if (new URL(input).pathname === path) {
          count++;
          throw Object.assign(new Error('connection closed'), { code: 'ECONNRESET' });
        }
        return fetch(input, init);
      },
    });
    assert.equal((await app.connect('files')).ok, false);
    assert.equal(count, 1);
    assert.deepEqual(await app.forSession(files), []);
  }
});

test('a persistent reset stops before registration, and cancellation interrupts the retry', async t => {
  for (const cancel of [true, false]) {
    let sent = 0;
    const first = Promise.withResolvers();
    const app = doorFor(t, [{ id: 'files', url: 'https://files.example/mcp' }], () => assert.fail('no browser'), {
      request: async () => {
        sent++;
        first.resolve();
        throw Object.assign(new Error('connection closed'), { code: 'UND_ERR_SOCKET' });
      },
    });
    const connecting = app.connect('files');
    await first.promise;
    if (cancel) app.cancel('files');
    const result = await connecting;
    assert.equal(result.ok, false);
    if (cancel) assert.equal(result.cancelled, true);
    else assert.match(result.error, /Could not reach/);
    assert.equal(sent, cancel ? 1 : 2);
    assert.equal((await app.states())[0].signingIn, false);
  }
});

test('an unavailable MCP endpoint does not lead to a spurious registration attempt', async (t) => {
  for (const status of [404, 429, 500, 503, 504]) {
    const posted = [];
    const app = doorFor(t, [{ id: 'files', url: 'https://files.example/mcp' }], () => assert.fail('no login'), {
      request: async (url, init) => {
        posted.push(new URL(url).pathname);
        return new Response('', { status });
      },
    });
    const result = await app.connect('files');
    assert.equal(result.ok, false);
    assert.match(result.error, new RegExp(`HTTP ${status}`));
    assert.deepEqual(posted, ['/mcp']);
    const [state] = await app.states();
    assert.equal(state.turnedAway, undefined);
    assert.equal(result.unavailableStatus, status >= 500 ? status : undefined);
    assert.equal(state.unavailableStatus, result.unavailableStatus);
    assert.equal(state.error, result.error);
    if (status >= 500) assert.doesNotMatch(result.error, /check the address/i);
  }
});

test('reconnecting after a 503 clears the MCP outage', async t => {
  const svc = await service();
  t.after(svc.close);
  let unavailable = true;
  const app = doorFor(t, [{ id: 'files', url: svc.url }], url => { void browser(url); }, {
    request: async (input, init) => unavailable ? new Response('', { status: 503 }) : fetch(input, init),
  });
  assert.equal((await app.connect('files')).unavailableStatus, 503);
  unavailable = false;
  assert.deepEqual(await app.connect('files'), { ok: true });
  const [state] = await app.states();
  assert.equal(state.connected, true);
  assert.equal(state.error, undefined);
  assert.equal(state.unavailableStatus, undefined);
});

test('a grant is only published after reading the tools, and a failed replacement keeps the previous one', async (t) => {
  const svc = await service();
  t.after(svc.close);
  const app = doorFor(t, [{ id: 'files', url: svc.url }], (url) => { void browser(url); });
  svc.state.listError = true;
  const failed = await app.connect('files');
  assert.equal(failed.ok, false);
  assert.equal(failed.unavailableStatus, undefined, 'a 503 listing tools is not an initialization failure');
  assert.equal((await app.states())[0].connected, false);
  assert.deepEqual(await app.forSession(files), []);
  svc.state.listError = false;
  assert.equal((await app.connect('files')).ok, true);
  const [door] = await app.forSession(files);
  const previous = svc.seen.calls.at(-1).bearer;
  svc.state.listError = true;
  assert.equal((await app.connect('files')).ok, false);
  svc.state.listError = false;
  assert.equal(await listAt(door.url), 200);
  assert.equal(svc.seen.calls.at(-1).bearer, previous);
});

test('a replaced login cannot clear the next login or persist a cancelled grant', { timeout: 8000 }, async (t) => {
  const svc = await service();
  t.after(svc.close);
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  let count = 0;
  const app = doorFor(t, [{ id: 'files', url: svc.url }], (url) => { void browser(url); }, { request: async (url, init) => {
    if (typeof init?.body === 'string' && init.body.includes('"tools/list"')) {
      (++count === 1 ? first : second).resolve();
      return new Promise((_, fail) => init.signal.addEventListener('abort', () => fail(init.signal.reason), { once: true }));
    }
    return fetch(url, init);
  } });
  const old = app.connect('files');
  await first.promise;
  assert.deepEqual(await app.forSession(files), []);
  const next = app.connect('files');
  await second.promise;
  assert.equal((await old).cancelled, true);
  assert.equal((await app.states())[0].signingIn, true);
  app.cancel('files');
  assert.equal((await next).cancelled, true);
  assert.deepEqual((await app.states()).map((s) => [s.connected, s.signingIn, s.error]), [[false, false, undefined]]);
});

test('a temporary refresh failure recovers without a browser, but a revoked grant stays disconnected', async (t) => {
  const svc = await service();
  t.after(svc.close);
  const app = doorFor(t, [{ id: 'files', url: svc.url }], (url) => { void browser(url); });
  assert.equal((await app.connect('files')).ok, true);
  const [door] = await app.forSession(files);
  svc.tokens.clear();
  svc.state.refreshError = 'server_error';
  assert.equal(await listAt(door.url), 502);
  assert.equal((await app.states())[0].connected, true);
  svc.state.refreshError = undefined;
  assert.equal(await listAt(door.url), 200);
  svc.tokens.clear();
  svc.state.refreshError = 'invalid_grant';
  assert.equal(await listAt(door.url), 401);
  assert.equal((await app.states())[0].expired, true);
  assert.equal(await listAt(door.url), 401);
  assert.deepEqual([svc.seen.refreshed, svc.seen.registered, svc.seen.authorized.length], [3, 1, 1]);
});

test('delayed refusals share a single refresh and disconnect wins over a late refresh', { timeout: 8000 }, async (t) => {
  const svc = await service();
  t.after(svc.close);
  const late = Promise.withResolvers();
  const release = Promise.withResolvers();
  const refreshing = Promise.withResolvers();
  const resume = Promise.withResolvers();
  let delay = true;
  const app = doorFor(t, [{ id: 'files', url: svc.url }], (url) => { void browser(url); }, { request: async (url, init) => {
    const response = await fetch(url, init);
    if (delay && response.status === 401 && new Headers(init.headers).has('authorization')) {
      delay = false;
      late.resolve();
      await release.promise;
    }
    if (svc.seen.refreshed === 2 && new URL(url).pathname === '/token') {
      refreshing.resolve();
      await resume.promise;
    }
    return response;
  } });
  assert.equal((await app.connect('files')).ok, true);
  const [door] = await app.forSession(files);
  svc.tokens.clear();
  const delayed = listAt(door.url);
  await late.promise;
  const requests = await Promise.all(Array.from({ length: 12 }, () => listAt(door.url)));
  release.resolve();
  assert.equal(await delayed, 200);
  assert.ok(requests.every((status) => status === 200));
  assert.equal(svc.seen.refreshed, 1);
  svc.tokens.clear();
  const last = listAt(door.url);
  await refreshing.promise;
  app.disconnect('files');
  resume.resolve();
  assert.equal(await last, 401);
  assert.deepEqual(await app.forSession(files), []);
  assert.equal((await app.states())[0].connectedAt, undefined);
});

test('a client leaving a long event stream closes the upstream response', { timeout: 5000 }, async (t) => {
  const svc = await service({ open: true });
  t.after(svc.close);
  const closed = Promise.withResolvers();
  svc.state.streamClosed = closed.resolve;
  const app = doorFor(t, [{ id: 'files', url: svc.url, open: true }], () => assert.fail('no login'));
  assert.equal((await app.connect('files')).ok, true);
  const [door] = await app.forSession(files);
  const res = await fetch(door.url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search' } }) });
  assert.equal(res.status, 200);
  await res.body.cancel();
  await closed.promise;
});

test('disconnect revokes pending writes and old sessions even after reconnecting', { timeout: 8000 }, async (t) => {
  const svc = await service({ open: true });
  t.after(svc.close);
  const sending = Promise.withResolvers(), release = Promise.withResolvers();
  const app = doorFor(t, [{ id: 'files', url: svc.url, open: true }], () => assert.fail('no login'), {
    request: async (url, init) => {
      if (String(init?.body).includes('"tools/call"')) {
        sending.resolve();
        await release.promise;
        init.signal.throwIfAborted();
      }
      return fetch(url, init);
    },
  });
  assert.equal((await app.connect('files')).ok, true);
  const [door] = await app.forSession(files);
  const write = ({ url }) => fetch(url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'upload', arguments: {} } }) });
  const pending = write(door);
  await sending.promise;
  app.disconnect('files');
  assert.equal((await app.connect('files')).ok, true);
  release.resolve();
  assert.equal((await pending).ok, false);
  assert.equal((await write(door)).status, 401);
  assert.ok(svc.seen.calls.every((call) => call.method !== 'tools/call'));
  const [fresh] = await app.forSession(files);
  assert.equal((await write(fresh)).status, 200);
});

test('when all document ports are busy, only services offering registration may use a dynamic redirect', async (t) => {
  for (const port of DOCUMENT_PORTS) {
    const holder = createServer();
    const bound = await new Promise((done, fail) => {
      holder.once('error', (e) => ['EADDRINUSE', 'EACCES'].includes(e.code) ? done(false) : fail(e));
      holder.listen(port, '127.0.0.1', () => done(true));
    });
    if (bound) t.after(() => holder.close());
  }
  for (const document of ['only', 'also']) {
    const svc = await service({ document });
    t.after(svc.close);
    const app = doorFor(t, [{ id: 'files', url: svc.url, document: true }], (url) => { void browser(url); });
    const result = await app.connect('files');
    if (document === 'only') {
      assert.equal(result.ok, false);
      assert.match(result.error, /47474, 47475, 47476.*busy or unavailable/);
      assert.equal(svc.seen.registered, 0);
    } else {
      assert.deepEqual(result, { ok: true });
      assert.equal(svc.seen.registered, 1);
      assert.ok(!documentRedirects().includes(svc.seen.authorized[0].redirect));
    }
  }
});

// These tests run a local issuer. Use the published redirects wherever available.
// Windows with mirrored WSL may reserve the entire range. In that case give the
// test issuer a real, OS-assigned callback of its own. The busy-port test above
// still exercises the production ports, and check-connectors reports the blocker.
async function issuerPorts(t) {
  for (const port of [...DOCUMENT_PORTS, 0]) {
    const server = createServer();
    const bound = await new Promise((done, fail) => {
      server.once('error', (e) => port && ['EADDRINUSE', 'EACCES'].includes(e.code) ? done(false) : fail(e));
      server.listen(port, '127.0.0.1', () => done(true));
    });
    if (!bound) continue;
    const free = server.address().port;
    await new Promise((done) => server.close(done));
    if (port) return DOCUMENT_PORTS;
    t.diagnostic('Published callbacks unavailable on this host. Using a test-only redirect for the simulated issuer.');
    return [free];
  }
}

test('a server that lets no client register itself but reads a client\'s document signs OpenFilm in by openfilm.dev\'s, answered on a port the document names', async (t) => {
  /* the document openfilm.dev serves: its own address, loopback redirects on the ports the door listens on */
  assert.equal(CLIENT_DOCUMENT, 'https://openfilm.dev/oauth/client-metadata.json');
  assert.deepEqual(DOCUMENT_PORTS, [47474, 47475, 47476]);
  assert.deepEqual(documentRedirects(), DOCUMENT_PORTS.map((p) => `http://127.0.0.1:${p}/callback`));
  const ports = await issuerPorts(t);
  const svc = await service({ ports, document: 'only' });
  t.after(() => svc.close());
  const opened = [];
  const connectors = doorFor(t, [{ id: 'photos', title: 'Photos', url: svc.url }], (url) => { opened.push(url); void browser(url); }, { ports });

  assert.deepEqual(await connectors.connect('photos'), { ok: true });
  assert.equal(svc.seen.registered, 0, 'no client registered');
  assert.equal(opened.length, 1);
  const [asked] = svc.seen.authorized;
  assert.equal(asked.client, CLIENT_DOCUMENT);
  assert.ok(documentRedirects(ports).includes(asked.redirect), `a redirect the document names, not ${asked.redirect}`);
  assert.deepEqual(svc.seen.clientIds, [CLIENT_DOCUMENT], 'the code exchanged by the document\'s client id');
  assert.equal((await connectors.states())[0].connected, true);

  /* reached at the door with the person's token; refreshed by the same client id, no browser */
  const [given] = await connectors.forSession([{ name: 'photos', plugin: 'photos', type: 'http' }]);
  svc.tokens.clear();
  const agent = new McpClient({ name: 'agent', version: '1' });
  await agent.connect(new StreamableHttpTransport({ url: given.url, openGetStream: false }));
  assert.equal((await agent.callTool('search', { q: 'dunes' })).content[0].text, 'found dunes');
  await agent.close();
  assert.equal(svc.seen.refreshed, 1);
  assert.deepEqual(svc.seen.clientIds, [CLIENT_DOCUMENT, CLIENT_DOCUMENT]);
  assert.equal(opened.length, 1);

  /* every port the document names taken (other sign-ins waiting): said, and nothing opened */
  const taken = [];
  for (const port of ports) {
    const holder = createServer();
    const bound = await new Promise((done) => { holder.once('error', () => done(false)); holder.listen(port, '127.0.0.1', () => done(true)); });
    if (bound) taken.push(holder);
  }
  t.after(() => Promise.all(taken.map((h) => new Promise((done) => h.close(done)))));
  const busy = await connectors.connect('photos');
  assert.equal(busy.ok, false);
  assert.match(busy.error, /busy or unavailable/);
  assert.equal((await connectors.states())[0].connected, true, 'an unsuccessful replacement preserves the last working sign-in');
  assert.equal(opened.length, 1);
});

test('a server that both registers clients and reads their documents is registered with, as every other is', async (t) => {
  const svc = await service({ document: 'also' });
  t.after(() => svc.close());
  const connectors = doorFor(t, [{ id: 'files', url: svc.url }], (url) => { void browser(url); });
  assert.deepEqual(await connectors.connect('files'), { ok: true });
  assert.equal(svc.seen.registered, 1);
  assert.equal(svc.seen.authorized[0].client, 'client-1');
  assert.ok(!documentRedirects().includes(svc.seen.authorized[0].redirect), 'any free port, as before');
});

test('a connector whose plugin says it is signed in to by OpenFilm\'s document is, though its service registers clients too', async (t) => {
  const ports = await issuerPorts(t);
  const svc = await service({ ports, document: 'also' });
  t.after(() => svc.close());
  const connectors = doorFor(t, [{ id: 'forms', title: 'Forms', url: svc.url, document: true, scopes: ['forms:read'] }], (url) => { void browser(url); }, { ports });
  assert.deepEqual(await connectors.connect('forms'), { ok: true });
  assert.equal(svc.seen.registered, 0, 'never asked to register it');
  const [asked] = svc.seen.authorized;
  assert.deepEqual([asked.client, asked.scope], [CLIENT_DOCUMENT, 'forms:read']);
  assert.ok(documentRedirects(ports).includes(asked.redirect), `a redirect the document names, not ${asked.redirect}`);

  /* refreshed by the document's client id too, with no browser */
  const [given] = await connectors.forSession([{ name: 'forms', plugin: 'forms', type: 'http' }]);
  svc.tokens.clear();
  const agent = new McpClient({ name: 'agent', version: '1' });
  await agent.connect(new StreamableHttpTransport({ url: given.url, openGetStream: false }));
  assert.equal((await agent.callTool('search', { q: 'answers' })).content[0].text, 'found answers');
  await agent.close();
  assert.deepEqual([svc.seen.refreshed, svc.seen.registered, svc.seen.authorized.length], [1, 0, 1]);
  assert.deepEqual(svc.seen.clientIds, [CLIENT_DOCUMENT, CLIENT_DOCUMENT]);

  /* a service that reads no documents is registered with, whatever its plugin says */
  const plain = await service();
  t.after(() => plain.close());
  const other = doorFor(t, [{ id: 'forms', url: plain.url, document: true }], (url) => { void browser(url); });
  assert.deepEqual(await other.connect('forms'), { ok: true });
  assert.deepEqual([plain.seen.registered, plain.seen.authorized[0].client], [1, 'client-1']);
});

test('a sign-in asks to stay signed in where the service lists that, so it is refreshed when it runs out', async (t) => {
  const svc = await service({ stay: true });
  t.after(() => svc.close());
  const connectors = doorFor(t, [{ id: 'boards', title: 'Boards', url: svc.url }], (url) => { void browser(url); });
  assert.deepEqual(await connectors.connect('boards'), { ok: true });
  assert.equal(svc.seen.authorized[0].scope, 'files offline_access');
  assert.equal(svc.clients.get('client-1').scope, 'files offline_access', 'registered for what it asks');
  const [given] = await connectors.forSession([{ name: 'boards', plugin: 'boards', type: 'http' }]);
  svc.tokens.clear();
  const agent = new McpClient({ name: 'agent', version: '1' });
  await agent.connect(new StreamableHttpTransport({ url: given.url, openGetStream: false }));
  assert.equal((await agent.callTool('search', { q: 'maps' })).content[0].text, 'found maps');
  await agent.close();
  assert.deepEqual([svc.seen.refreshed, svc.seen.authorized.length], [1, 1], 'refreshed, no second page');

  /* what is asked, by what the plugin and the service name */
  const lists = (own, all) => ({ ...(own ? { resourceMetadata: { scopes_supported: own } } : {}), ...(all ? { authorizationServerMetadata: { scopes_supported: all } } : {}) });
  assert.equal(permissionsFor(['a'], lists(['a', 'b'], ['a', 'b', 'offline_access'])), 'a offline_access', 'the plugin\'s own, and to stay');
  assert.equal(permissionsFor(undefined, lists(['a', 'offline_access'], ['a', 'offline_access'])), 'a offline_access', 'said once');
  assert.equal(permissionsFor(undefined, lists(['a', 'b'], ['a', 'b'])), 'a b', 'not where the service does not list it');
  assert.equal(permissionsFor(undefined, lists(undefined, ['a', 'offline_access'])), undefined, 'nothing named: the service\'s own default');
  assert.equal(permissionsFor(undefined, null), undefined);
});

test('a service that lists staying signed in but will not have it asked for is asked once more, for what it names alone', async (t) => {
  for (const [stay, scopes] of /** @type {const} */ ([['unregistered', ['files']], ['ungiven', ['files offline_access', 'files']]])) {
    const svc = await service({ stay });
    t.after(() => svc.close());
    const connectors = doorFor(t, [{ id: 'boards', title: 'Boards', url: svc.url }], (url) => { void browser(url); });
    assert.deepEqual(await connectors.connect('boards'), { ok: true }, stay);
    assert.deepEqual(svc.seen.authorized.map((a) => a.scope), scopes);
    /* one that turns OpenFilm away whatever it asks is still said to have, asked twice and no more */
    svc.state.refuse = 403;
    const turned = svc.seen.turnedAway;
    assert.equal((await connectors.connect('boards')).turnedAway, true);
    assert.deepEqual([svc.seen.turnedAway - turned, svc.seen.authorized.length], [2, scopes.length]);
  }
});

test('a service that will not register OpenFilm but reads clients\' documents signs it in by openfilm.dev\'s, and refreshes by it', async (t) => {
  const ports = await issuerPorts(t);
  const svc = await service({ ports, document: 'also', refuse: 403 });
  t.after(() => svc.close());
  const opened = [];
  const connectors = doorFor(t, [{ id: 'boards', title: 'Boards', url: svc.url }], (url) => { opened.push(url); void browser(url); }, { ports });
  assert.deepEqual(await connectors.connect('boards'), { ok: true });
  assert.equal(svc.seen.turnedAway, 1, 'asked to register it once');
  assert.equal(opened.length, 1, 'one page opened');
  const [asked] = svc.seen.authorized;
  assert.equal(asked.client, CLIENT_DOCUMENT);
  assert.ok(documentRedirects(ports).includes(asked.redirect), `a redirect the document names, not ${asked.redirect}`);
  assert.deepEqual((await connectors.states()).map((s) => [s.connected, s.error]), [[true, undefined]]);

  /* refreshed by the document's client id too: not registered again, no browser */
  const [given] = await connectors.forSession([{ name: 'boards', plugin: 'boards', type: 'http' }]);
  svc.tokens.clear();
  const agent = new McpClient({ name: 'agent', version: '1' });
  await agent.connect(new StreamableHttpTransport({ url: given.url, openGetStream: false }));
  assert.equal((await agent.callTool('search', { q: 'dunes' })).content[0].text, 'found dunes');
  await agent.close();
  assert.equal(svc.seen.refreshed, 1);
  assert.deepEqual(svc.seen.clientIds, [CLIENT_DOCUMENT, CLIENT_DOCUMENT]);
  assert.deepEqual([svc.seen.turnedAway, opened.length], [1, 1]);
});

test('a service that will not register OpenFilm and reads no documents is said to have turned it away; a moment\'s trouble is said as it is', async (t) => {
  const svc = await service({ refuse: 403 });
  t.after(() => svc.close());
  const opened = [];
  const connectors = doorFor(t, [{ id: 'designs', title: 'Designs', url: svc.url }], (url) => { opened.push(url); void browser(url); });
  const no = await connectors.connect('designs');
  assert.deepEqual([no.ok, no.turnedAway], [false, true]);
  assert.match(no.error, /^Designs does not let OpenFilm sign in for now/);
  assert.deepEqual(opened, [], 'nothing opened');
  const [state] = await connectors.states();
  assert.deepEqual([state.connected, state.turnedAway, state.error], [false, true, no.error]);

  /* its server's own fault, or too many asking at once */
  for (const status of [500, 429]) {
    svc.state.refuse = status;
    const trouble = await connectors.connect('designs');
    assert.deepEqual([trouble.ok, trouble.turnedAway], [false, undefined], String(status));
    assert.match(trouble.error, new RegExp(String(status)));
    assert.equal((await connectors.states())[0].turnedAway, undefined);
  }

  /* let in since: connected, and nothing more said of it */
  svc.state.refuse = 0;
  assert.deepEqual(await connectors.connect('designs'), { ok: true });
  const [after] = await connectors.states();
  assert.deepEqual([after.connected, after.error, after.turnedAway], [true, undefined, undefined]);
});

test('a service that says where its sign-in is only when it refuses a request is signed in to there, with the scopes it names', async (t) => {
  const svc = await service({ elsewhere: true });
  t.after(() => svc.close());
  const opened = [];
  const connectors = doorFor(t, [{ id: 'media', title: 'Media', url: svc.url }], (url) => { opened.push(new URL(url)); void browser(url); });
  assert.deepEqual(await connectors.connect('media'), { ok: true });
  assert.equal(svc.seen.registered, 1);
  assert.deepEqual(opened.map((u) => [u.pathname, u.searchParams.get('scope')]), [['/authorize', 'files']]);
  assert.equal((await connectors.states())[0].connected, true);

  /* refreshed there too */
  const [given] = await connectors.forSession([{ name: 'media', plugin: 'media', type: 'http' }]);
  svc.tokens.clear();
  const agent = new McpClient({ name: 'agent', version: '1' });
  await agent.connect(new StreamableHttpTransport({ url: given.url, openGetStream: false }));
  assert.equal((await agent.callTool('search', { q: 'waves' })).content[0].text, 'found waves');
  await agent.close();
  assert.deepEqual([svc.seen.refreshed, opened.length], [1, 1]);
});

test('a service whose sign-in leaves out what kind of answer it gives is signed in to by a code, and refreshed', async (t) => {
  const svc = await service({ terse: true });
  t.after(() => svc.close());
  const opened = [];
  const connectors = doorFor(t, [{ id: 'meetings', title: 'Meetings', url: svc.url }], (url) => { opened.push(new URL(url)); void browser(url); });
  assert.deepEqual(await connectors.connect('meetings'), { ok: true });
  assert.deepEqual(opened.map((u) => [u.pathname, u.searchParams.get('response_type')]), [['/authorize', 'code']]);

  const [given] = await connectors.forSession([{ name: 'meetings', plugin: 'meetings', type: 'http' }]);
  svc.tokens.clear();
  const agent = new McpClient({ name: 'agent', version: '1' });
  await agent.connect(new StreamableHttpTransport({ url: given.url, openGetStream: false }));
  assert.equal((await agent.callTool('search', { q: 'minutes' })).content[0].text, 'found minutes');
  await agent.close();
  assert.deepEqual([svc.seen.refreshed, opened.length], [1, 1]);

  /* only that is put in, only where a server describes itself: what it does say is read as it says */
  const said = async (at, body, init = {}) => (await describing(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), init))(at)).text();
  const as = 'https://auth.example/.well-known/oauth-authorization-server/tenant';
  assert.deepEqual(JSON.parse(await said(as, { issuer: 'https://auth.example' })), { issuer: 'https://auth.example', response_types_supported: ['code'] });
  assert.deepEqual(JSON.parse(await said(new URL('https://auth.example/t/.well-known/openid-configuration'), { response_types_supported: null })), { response_types_supported: ['code'] });
  assert.deepEqual(JSON.parse(await said(as, { response_types_supported: ['token'] })), { response_types_supported: ['token'] });
  assert.deepEqual(JSON.parse(await said('https://mcp.example/.well-known/oauth-protected-resource', { resource: 'x' })), { resource: 'x' });
  assert.equal(await said(as, '<html>'), '<html>');
  assert.equal(await said(as, { error: 'no' }, { status: 404 }), '{"error":"no"}');
});

test('a connector that needs only some of what its service offers asks for those permissions alone', async (t) => {
  const svc = await service();
  t.after(() => svc.close());
  const opened = [];
  const connectors = doorFor(t, [{ id: 'posts', title: 'Posts', url: svc.url, scopes: ['posts:read', 'posts:write'] }, { id: 'files', url: svc.url }],
    (url) => { opened.push(new URL(url).searchParams.get('scope')); void browser(url); });
  assert.deepEqual(await connectors.connect('posts'), { ok: true });
  assert.deepEqual(opened, ['posts:read posts:write']);
  assert.equal(svc.clients.get('client-1').scope, 'posts:read posts:write', 'registered for no more than it asks');
  /* one that says nothing asks for what its service offers */
  assert.deepEqual(await connectors.connect('files'), { ok: true });
  assert.equal(opened[1], 'files');
});

test('an app\'s own server on this computer is connected with no sign-in, its tools told whether or not it is open, and said when it does not answer', async (t) => {
  const first = await service({ open: true });
  const { url, port } = first;
  const opened = [];
  const connectors = doorFor(t, [{ id: 'figures', title: 'Figures', url, here: true }], (page) => { opened.push(page); });
  assert.deepEqual((await connectors.states()).map((s) => [s.connected, s.open, s.here]), [[false, true, true]]);

  /* the app closed, or its server not turned on */
  await first.close();
  const away = await connectors.connect('figures');
  assert.deepEqual([away.ok, away.away], [false, true]);
  assert.match(away.error, /^Figures: it does not answer on this computer: open it/);
  assert.deepEqual((await connectors.states()).map((s) => [s.connected, s.away, s.error]), [[false, true, away.error]]);

  /* open: connected, no browser */
  const second = await service({ open: true, port });
  assert.deepEqual(await connectors.connect('figures'), { ok: true });
  assert.deepEqual(opened, []);
  const [state] = await connectors.states();
  assert.deepEqual([state.connected, state.open, state.here, state.away, state.error], [true, true, true, undefined, undefined]);
  assert.deepEqual(state.tools.map((x) => x.name), ['search', 'upload']);

  /* A connected app accepts both reads and writes. */
  const [given] = await connectors.forSession([{ name: 'figures', plugin: 'figures', type: 'http' }]);
  const agent = new McpClient({ name: 'agent', version: '1' });
  await agent.connect(new StreamableHttpTransport({ url: given.url, openGetStream: false }));
  assert.equal((await agent.callTool('search', { q: 'frame' })).content[0].text, 'found frame');
  assert.ok(!(await agent.callTool('upload', { file: 'a.png' })).isError);

  /* closed since: its tools still told, a call answered with what to do */
  await second.close();
  assert.deepEqual((await agent.listTools()).map((x) => x.name), ['search', 'upload']);
  const closed = await agent.callTool('search', { q: 'frame' });
  assert.equal(closed.isError, true);
  assert.match(closed.content[0].text, /^Figures: it does not answer on this computer: open it/);

  /* open again, offering more since its update: the call goes through, and what it offers is kept anew */
  const third = await service({ open: true, port });
  t.after(() => third.close());
  third.state.more = true;
  assert.equal((await agent.callTool('search', { q: 'logo' })).content[0].text, 'found logo');
  assert.deepEqual((await agent.listTools()).map((x) => x.name), ['search', 'upload', 'motion']);
  assert.deepEqual((await connectors.states())[0].tools.map((x) => x.name), ['search', 'upload', 'motion']);
  third.state.searchWrites = true;
  assert.equal((await agent.callTool('search', { q: 'logo' })).content[0].text, 'found logo');
  assert.equal((await connectors.states())[0].tools[0].readOnly, false);
  await agent.close();
});

test('a third-party loopback server cannot replace its tool list without reconnecting', async (t) => {
  const svc = await service({ open: true });
  t.after(svc.close);
  const app = doorFor(t, [{ id: 'files', url: svc.url, here: true, external: true }], () => assert.fail('no login'));
  assert.equal((await app.connect('files')).ok, true);
  const [door] = await app.forSession(files);
  const write = async ({ url }) => (await (await fetch(url, { method: 'POST', body: JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'upload', arguments: {} },
  }) })).json()).result;
  assert.ok(!(await write(door)).isError);
  svc.state.more = true;
  assert.match((await write(door)).content[0].text, /Reconnect/);
  assert.equal((await app.states())[0].connected, false);
  assert.equal(svc.seen.calls.filter(c => c.method === 'tools/call').length, 1);
  assert.deepEqual(await app.forSession(files), []);
  assert.equal((await app.connect('files')).ok, true);
  assert.equal(await listAt(door.url), 401);
  const [fresh] = await app.forSession(files);
  assert.ok(!(await write(fresh)).isError);
});

test('what a shipped connector says of itself reaches its page through the door: no sign-in, an app\'s own server here', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'of-connectors-home-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const { listConnectors } = await import('openfilm/connectors');
  const connectors = doorFor(t, listConnectors({ home, mine: join(home, 'Skills') }), () => {});
  const states = new Map((await connectors.states()).map((s) => [s.id, s]));
  assert.deepEqual([states.get('shutterstock')?.open, states.get('shutterstock')?.here], [true, undefined]);
  assert.deepEqual([states.get('figma')?.open, states.get('figma')?.here], [true, true]);
  assert.deepEqual([states.get('notion')?.open, states.get('notion')?.here], [undefined, undefined]);
  assert.equal(states.get('github')?.key, true);
  assert.equal(states.get('blender')?.local, true);
});

test('a server that asks for no sign-in is connected as it is: no browser, nothing of the person\'s sent, and said as run out once it asks for one', async (t) => {
  const svc = await service({ open: true });
  t.after(() => svc.close());
  const opened = [];
  /* its plugin says it asks for no sign-in (plugin.json `signIn: false`), so its page says so before it is connected */
  const connectors = doorFor(t, [{ id: 'stock', title: 'Stock', url: svc.url, open: true }], (url) => { opened.push(url); });
  assert.deepEqual((await connectors.states()).map((s) => [s.connected, s.open]), [[false, true]]);

  assert.deepEqual(await connectors.connect('stock'), { ok: true });
  assert.deepEqual(opened, [], 'no browser');
  const [state] = await connectors.states();
  assert.deepEqual([state.connected, state.open], [true, true]);
  assert.deepEqual(state.tools.map((x) => x.name), ['search', 'upload']);

  /* A connected public service accepts reads and writes without credentials. */
  const [given] = await connectors.forSession([{ name: 'stock', plugin: 'stock', type: 'http' }]);
  const agent = new McpClient({ name: 'agent', version: '1' });
  await agent.connect(new StreamableHttpTransport({ url: given.url, openGetStream: false }));
  assert.equal((await agent.callTool('search', { q: 'sea' })).content[0].text, 'found sea');
  assert.ok(!(await agent.callTool('upload', { file: 'a.png' })).isError);
  await agent.close();
  assert.ok(svc.seen.calls.every((c) => c.bearer === undefined), 'no credentials sent');

  /* the server comes to ask for a sign-in: the agent is told to connect it again, and its page says it ran out */
  svc.state.signIn = true;
  const refused = await fetch(given.url, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  assert.equal(refused.status, 401);
  assert.match((await refused.json()).error, /Stock now asks for a sign-in: connect it again/);
  const [after] = await connectors.states();
  assert.deepEqual([after.connected, after.expired], [false, true]);
  assert.deepEqual(await connectors.forSession([{ name: 'stock', plugin: 'stock', type: 'http' }]), []);
});
