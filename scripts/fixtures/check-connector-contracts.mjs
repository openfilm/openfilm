// node scripts/fixtures/check-connector-contracts.mjs [--json] [plugin ...]
// Synthetic transport checks only. Use checkout manifests and the real CLI/desktop host.
// No provider endpoint, OS keychain, existing connection, browser or editor is used.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { CLIENT_DOCUMENT, createConnectors } from '../../apps/desktop/src/connectors.mjs';
import { runConnectorCommand } from '../../packages/openfilm/src/connector-cli.mjs';

const repo = resolve(import.meta.dirname, '../..');
const exec = promisify(execFile);
const nonce = () => randomBytes(16).toString('hex');
const kind = d => d.here ? 'loopback' : d.open ? 'public' : d.asks ? 'key' : d.document ? 'oauth-document' : 'oauth';
const schema = { type: 'object', properties: { test: { type: 'string' } } };
const tools = [
  { name: 'lookup', inputSchema: schema, annotations: { readOnlyHint: true } },
  { name: 'submit', inputSchema: schema },
  { name: 'button', inputSchema: schema, _meta: { ui: { visibility: ['app'] } } },
];

export function loopback(input, origin) {
  const url = new URL(typeof input === 'string' ? input : input.url ?? input.href);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password ||
      (origin && url.origin !== origin)) throw new Error('Non-fixture address');
  return url;
}

// The issuer and all resources have one private origin per case. Preserve the manifest
// request path and search string, never its host. OAuth redirects terminate at the
// callback server created by the product. Document ports are ephemeral in this fixture.
async function provider(original) {
  const auth = kind(original).startsWith('oauth');
  const values = Object.fromEntries(Object.keys(original.asks ?? {}).map(k => [k, nonce()]));
  const headers = Object.entries(original.headers ?? {}).map(([k, v]) =>
    [k.toLowerCase(), v.replace(/\$\{user_config\.(\w+)\}/g, (_, name) => values[name])]);
  const scopes = original.scopes ?? ['fixture.read'];
  const seen = { requests: 0, calls: 0, registrations: 0, grants: 0, refreshes: 0, timeouts: 0, cancelled: 0 };
  const state = { reject: false, refresh: 'ok', violation: false };
  const clients = new Map(), codes = new Map();
  let access, refresh;
  const server = createServer((req, res) => {
    handle(req, res).catch(() => { state.violation = true; res.writeHead(500).end(); });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const endpoint = new URL(original.url);
  const def = { ...original, url: origin + endpoint.pathname + endpoint.search };
  async function handle(req, res) {
    seen.requests++;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString();
    const respond = (status, data, extra = {}) => res.writeHead(status, { 'content-type': 'application/json', ...extra }).end(JSON.stringify(data));
    const url = loopback(origin + req.url, origin);
    assert.equal(req.headers.host, url.host);
    assert.ok(!req.headers.cookie && !req.headers['x-agent-secret']);
    if (auth && url.pathname === '/fixture/resource') {
      return respond(200, { resource: def.url, authorization_servers: [origin], scopes_supported: ['fixture.read'] });
    }
    if (auth && url.pathname === '/.well-known/oauth-authorization-server') {
      return respond(200, { issuer: origin, authorization_endpoint: origin + '/fixture/authorize', token_endpoint: origin + '/fixture/token',
        registration_endpoint: origin + '/fixture/register', client_id_metadata_document_supported: true,
        scopes_supported: ['offline_access', ...scopes], response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'] });
    }
    if (auth && url.pathname === '/fixture/register') {
      seen.registrations++;
      const meta = JSON.parse(body), id = nonce();
      clients.set(id, meta.redirect_uris);
      return respond(201, { ...meta, client_id: id });
    }
    if (auth && url.pathname === '/fixture/authorize') {
      const q = url.searchParams, client = q.get('client_id');
      const redirect = loopback(q.get('redirect_uri'));
      assert.equal(redirect.pathname, '/callback');
      assert.ok(def.document ? client === CLIENT_DOCUMENT : clients.get(client)?.includes(redirect.href));
      assert.deepEqual(new Set(q.get('scope').split(' ')), new Set([...scopes, 'offline_access']));
      assert.ok(q.get('state') && q.get('code_challenge') && q.get('code_challenge_method') === 'S256');
      const code = nonce();
      codes.set(code, { client, challenge: q.get('code_challenge'), redirect: redirect.href });
      redirect.search = new URLSearchParams({ code, state: q.get('state') }).toString();
      return res.writeHead(302, { location: redirect.href }).end();
    }
    if (auth && url.pathname === '/fixture/token') {
      const form = new URLSearchParams(body);
      if (form.get('grant_type') === 'authorization_code') {
        const grant = codes.get(form.get('code'));
        assert.ok(grant && form.get('client_id') === grant.client && form.get('redirect_uri') === grant.redirect);
        assert.ok(grant.challenge === createHash('sha256').update(form.get('code_verifier')).digest('base64url'));
        codes.delete(form.get('code'));
        seen.grants++;
      } else {
        assert.equal(form.get('grant_type'), 'refresh_token');
        assert.ok(refresh && refresh === form.get('refresh_token'));
        seen.refreshes++;
        if (state.refresh === 'outage') return respond(503, { error: 'temporarily_unavailable' });
        if (state.refresh === 'revoked') return respond(400, { error: 'invalid_grant' });
      }
      access = nonce();
      refresh = nonce();
      state.reject = false;
      return respond(200, { token_type: 'Bearer', access_token: access, refresh_token: refresh, expires_in: 3600 });
    }
    if (url.href !== def.url) return res.writeHead(404).end();
    if (req.method !== 'POST') return res.writeHead(405).end();
    if (auth && (!access || req.headers.authorization !== 'Bearer ' + access || state.reject)) {
      return res.writeHead(401, { 'www-authenticate': 'Bearer resource_metadata="' + origin + '/fixture/resource"' }).end();
    }
    if (headers.some(([name, value]) => req.headers[name] !== value)) return res.writeHead(403).end();
    if (!auth && !headers.some(([k]) => k === 'authorization')) assert.ok(!req.headers.authorization);
    if (state.reject) return res.writeHead(401).end();
    const msg = JSON.parse(body);
    if (msg.id === undefined) return res.writeHead(202).end();
    const reply = result => ({ jsonrpc: '2.0', id: msg.id, result });
    if (msg.method === 'initialize') return respond(200, reply({
      protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: def.id, version: '1' },
    }), { 'mcp-session-id': nonce() });
    if (msg.method === 'tools/list') {
      assert.ok(req.headers['mcp-session-id']);
      if (msg.params?.cursor) assert.equal(msg.params.cursor, 'next');
      return respond(200, reply(msg.params?.cursor ? { tools: tools.slice(1) } : { tools: tools.slice(0, 1), nextCursor: 'next' }));
    }
    assert.equal(msg.method, 'tools/call');
    assert.ok(req.headers['mcp-session-id']);
    seen.calls++;
    const { name, arguments: { test } } = msg.params;
    if (test === 'timeout') {
      seen.timeouts++;
      const timer = setTimeout(() => res.writeHead(504).end(), 3000);
      res.on('close', () => { clearTimeout(timer); if (!res.writableEnded) seen.cancelled++; });
      return;
    }
    if (test === 'limited') return respond(429, { error: 'slow down' }, { 'retry-after': '1' });
    if (test === 'drop') return res.destroy();
    if (test === 'unavailable') return respond(503, { error: 'temporary outage' });
    if (test === 'error') return respond(200, reply({ isError: true, content: [{ type: 'text', text: 'fixture error' }] }));
    const data = { connector: def.id, name, test };
    const result = reply({ content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data });
    if (test === 'stream') {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      return res.end('data: ' + JSON.stringify(result) + '\n\n');
    }
    return respond(200, result, { 'set-cookie': 'synthetic=1', 'x-provider-secret': 'discard' });
  }
  const request = async (input, init) => {
    loopback(input, origin);
    let signal = init?.signal;
    // Inject a short transport deadline. Never wait the normal five minutes per connector.
    if (init?.body?.toString().includes('"test":"timeout"')) {
      signal = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(150)]);
    }
    return fetch(input, { ...init, signal, redirect: 'error' });
  };
  const browser = async input => {
    const page = loopback(input, origin);
    assert.equal(page.pathname, '/fixture/authorize');
    const result = await fetch(page, { redirect: 'manual', signal: AbortSignal.timeout(3000) });
    assert.equal(result.status, 302);
    const redirect = loopback(result.headers.get('location'));
    assert.equal(redirect.origin + redirect.pathname, page.searchParams.get('redirect_uri'));
    const complete = await fetch(redirect, { redirect: 'error', signal: AbortSignal.timeout(3000) });
    await complete.text();
  };
  return { def, values, seen, state, request, browser, close: async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  } };
}

async function exercise(original, root) {
  const { id } = original, start = performance.now();
  const dataDir = mkdtempSync(join(root, 'contract-'));
  const svc = await provider(original);
  const { def, seen, values, state } = svc;
  const row = { id, kind: kind(def), passed: false, checks: [], seen };
  const memory = new Map(), approvals = [];
  const server = [{ plugin: id, name: id, type: 'http' }];
  let current = def, answer = 'no', env, door, stage = 'setup';
  const create = () => createConnectors({
    dataDir, defs: () => [current], callbackHost: '127.0.0.1', documentPorts: [0],
    fetch: svc.request, openExternal: url => {
      // Launch asynchronously, as the desktop does. The callback listener
      // begins waiting after openExternal returns.
      void svc.browser(url).catch(() => { state.violation = true; host.cancel(id); });
    },
    // The fixture saves only an opaque handle under a fresh temporary home.
    seal: text => { const handle = nonce(); memory.set(handle, text); return Buffer.from(handle); },
    unseal: bytes => memory.get(bytes.toString()),
    confirm: async q => { approvals.push([q.id, q.tool]); return answer; },
  });
  let host = create();
  const status = async () => (await host.states())[0];
  const connect = async () => {
    const timer = setTimeout(() => host.cancel(id), 8000);
    try { assert.ok((await host.connect(id, { values })).ok); }
    finally { clearTimeout(timer); }
  };
  const session = async () => {
    const doors = await host.forSession(server);
    assert.equal(doors.length, 1);
    door = loopback(doors[0].url);
    env = { OPENFILM_CONNECTORS: JSON.stringify(doors) };
    assert.deepEqual(Object.keys(doors[0]).sort(), ['name', 'plugin', 'title', 'type', 'url']);
  };
  const call = async (test, code = 0, name = 'lookup') => {
    const lines = [], out = line => lines.push(line);
    const exit = await runConnectorCommand([id, name, '--json', JSON.stringify({ test })], 'openfilm',
      { cwd: dataDir, env, out, say: out });
    assert.equal(exit, code);
    const text = lines.join('\n');
    if (code === 0) assert.deepEqual(JSON.parse(text), { connector: id, name, test });
    else assert.ok(text.length);
    return text;
  };
  const check = async (name, fn) => {
    stage = name;
    await fn();
    assert.ok(!state.violation);
    row.checks.push(name);
  };
  try {
    await check('connect', async () => {
      assert.deepEqual(await host.forSession(server), []);
      if (def.asks) {
        assert.ok((await host.connect(id)).needsKey);
        const wrong = Object.fromEntries(Object.keys(values).map(k => [k, nonce()]));
        assert.ok((await host.connect(id, { values: wrong })).refused);
        assert.ok(!(await status()).connected);
      }
      await connect();
      const connected = await status();
      assert.ok(connected.connected && !connected.expired);
      assert.deepEqual(connected.tools.map(t => [t.name, t.readOnly]), [['lookup', true], ['submit', false]]);
      assert.equal(seen.grants, row.kind.startsWith('oauth') ? 1 : 0);
      assert.equal(seen.registrations, row.kind === 'oauth' ? 1 : 0);
      await session();
    });
    await check('cli', async () => {
      const { stdout } = await exec(process.execPath, [join(repo, 'packages/openfilm/bin/openfilm.mjs'),
        id, 'lookup', '--test', '剪辑 24 帧'], { cwd: dataDir, timeout: 20000, windowsHide: true,
        env: { ...env, HOME: dataDir, USERPROFILE: dataDir, OPENFILM_HOME: dataDir, SystemRoot: process.env.SystemRoot } });
      assert.deepEqual(JSON.parse(stdout), { connector: id, name: 'lookup', test: '剪辑 24 帧' });
      assert.deepEqual(approvals, []);
    });
    await check('isolation', async () => {
      // Agent headers must not replace the connection's own identity. Only
      // protocol headers should travel through the proxy in either direction.
      const headers = { accept: 'application/json, text/event-stream', 'content-type': 'application/json',
        'mcp-session-id': nonce(), 'mcp-protocol-version': '2025-06-18',
        authorization: 'Bearer ' + nonce(), cookie: 'synthetic=1', 'x-agent-secret': 'discard' };
      for (const key of Object.keys(def.headers ?? {})) headers[key.toLowerCase()] = nonce();
      const response = await fetch(door, { method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(5000),
        body: JSON.stringify({ jsonrpc: '2.0', id: 41, method: 'tools/call', params: { name: 'lookup', arguments: { test: 'isolation' } } }) });
      assert.equal(response.status, 200);
      assert.ok(!response.headers.has('set-cookie') && !response.headers.has('x-provider-secret'));
      const { result } = await response.json();
      assert.deepEqual(JSON.parse(result.content[0].text), { connector: id, name: 'lookup', test: 'isolation' });
      const before = seen.calls;
      await call('hidden', 2, 'button');
      assert.equal(seen.calls, before);
    });
    await check('approval', async () => {
      const sent = seen.calls;
      assert.match(await call('deny', 1, 'submit'), /did not allow/);
      assert.equal(seen.calls, sent);
      answer = 'once';
      await call('allow', 0, 'submit');
      answer = 'no';
      await call('deny', 1, 'submit');
      assert.equal(seen.calls, sent + 1);
      assert.deepEqual(approvals, Array(3).fill([id, 'submit']));
    });
    await check('errors', async () => {
      assert.equal(await call('error', 1), 'fixture error');
      for (const failure of ['limited', 'drop', 'unavailable']) {
        const before = seen.calls;
        await call(failure, 1);
        assert.equal(seen.calls, before + 1, 'no automatic replay');
        assert.ok((await status()).connected);
        await call('after-' + failure);
      }
      await call('stream');
    });
    await check('timeout', async () => {
      await call('timeout', 1);
      for (let i = 0; i < 25 && seen.cancelled === 0; i++) await delay(20);
      assert.deepEqual([seen.timeouts, seen.cancelled], [1, 1]);
      await call('after-timeout');
    });
    await check('address', async () => {
      const sent = seen.requests;
      current = { ...def, url: new URL('/fixture/changed', def.url).href };
      assert.deepEqual(await host.forSession(server), []);
      await call('moved', 1);
      assert.equal(seen.requests, sent);
      current = def;
    });
    await check('restart', async () => {
      await host.close();
      host = create();
      await session();
      await call('after-restart');
      const before = approvals.length;
      answer = 'always';
      await call('remember', 0, 'submit');
      answer = 'no';
      await call('remembered', 0, 'submit');
      assert.equal(approvals.length, before + 1);
    });
    if (row.kind.startsWith('oauth')) await check('refresh', async () => {
      state.reject = true;
      await Promise.all(Array.from({ length: 4 }, (_, i) => call('concurrent-' + i)));
      assert.equal(seen.refreshes, 1);
      state.reject = true;
      state.refresh = 'outage';
      await call('outage', 1);
      assert.ok((await status()).connected);
      state.refresh = 'ok';
      await call('retry');
      assert.deepEqual([seen.grants, seen.refreshes], [1, 3]);
    });
    if (!def.here) await check('revocation', async () => {
      state.reject = true;
      state.refresh = 'revoked';
      await call('revoked', 1);
      assert.ok((await status()).expired);
      assert.deepEqual(await host.forSession(server), []);
      state.refresh = 'ok';
      state.reject = false;
    });
    await check('reconnect', async () => {
      host.disconnect(id);
      const sent = seen.requests;
      assert.ok(!existsSync(join(dataDir, 'connectors', id + '.json')));
      await call('disconnected', 1);
      assert.equal(seen.requests, sent);
      await connect();
      await session();
      await call('reconnected');
      const before = seen.calls;
      assert.match(await call('ask-again', 1, 'submit'), /did not allow/);
      assert.equal(seen.calls, before);
    });
    row.passed = true;
  } catch (e) {
    // Never serialize a request, URL, token, command line or response error.
    row.failedAt = stage;
    row.line = Number(/check-connector-contracts\.mjs:(\d+)/.exec(e.stack)?.[1]) || null;
    row.providerViolation = state.violation;
  } finally {
    await host.close();
    await svc.close();
    row.ms = Math.round(performance.now() - start);
  }
  return row;
}

export async function contracts(ids = []) {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-contracts-'));
  const paths = { OPENFILM_PLUGINS: join(repo, 'plugins'), OPENFILM_HOME: home,
    OPENFILM_OFFICIAL_SKILLS: join(home, 'official'), OPENFILM_SKILLS: join(home, 'mine') };
  const prior = Object.fromEntries(Object.keys(paths).map(k => [k, process.env[k]]));
  try {
    Object.assign(process.env, paths);
    const { listConnectors } = await import('../../packages/openfilm/src/connector-list.mjs');
    const all = listConnectors({ home, mine: paths.OPENFILM_SKILLS }).filter(d => d.url && !d.local && d.uid === 'openfilm/' + d.id);
    const defs = all.filter(d => !ids.length || ids.includes(d.id));
    assert.ok(defs.length && ids.every(id => defs.some(d => d.id === id)), 'Select HTTP connector IDs in this checkout.');
    const queue = defs.entries(), rows = [];
    const worker = async () => { for (const [index, d] of queue) rows[index] = await exercise(d, home); };
    await Promise.all(Array.from({ length: Math.min(defs.length, 4) }, worker));
    const passed = rows.filter(r => r.passed).length;
    const counts = Object.fromEntries(Object.entries(Object.groupBy(rows, r => r.kind)).map(([k, v]) => [k, v.length]));
    return { mode: 'synthetic-loopback', online: false, checkedAt: new Date().toISOString(),
      total: rows.length, passed, failed: rows.length - passed, counts, rows };
  } finally {
    for (const [k, v] of Object.entries(prior)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { json: { type: 'boolean' } } });
  const result = await contracts(positionals);
  if (values.json) console.log(JSON.stringify(result, null, 2));
  else {
    console.table(result.rows.map(({ id, kind, passed, failedAt, line, ms }) => ({ id, kind, passed, failedAt, line, ms })));
    console.log('Synthetic loopback only. Passed', result.passed, 'of', result.total);
  }
  if (result.failed) process.exitCode = 1;
}
