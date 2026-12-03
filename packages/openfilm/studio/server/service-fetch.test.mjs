// Requests to OpenFilm's service over one kept HTTP/2 connection (service-fetch.mjs), against a local h2c service.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import http2 from 'node:http2';
import net from 'node:net';
import { gzipSync } from 'node:zlib';
import { createServiceFetch } from './service-fetch.mjs';

const { NGHTTP2_INTERNAL_ERROR, NGHTTP2_REFUSED_STREAM } = http2.constants;

/** A service answering over HTTP/2 without TLS: how many connections it took, and each request it was asked. */
async function service() {
  const server = http2.createServer();
  /** @type {import('node:http2').ServerHttp2Session[]} */
  const sessions = [];
  let closed = 0;
  server.on('session', (s) => { sessions.push(s); s.on('close', () => { closed += 1; }); });
  server.on('stream', (stream, head) => {
    /* a stream it resets itself says so here */
    stream.on('error', () => {});
    const path = String(head[':path']);
    const chunks = [];
    stream.on('data', (c) => chunks.push(c));
    stream.on('end', () => {
      const said = { method: head[':method'], path, authorization: head.authorization ?? null, type: head['content-type'] ?? null, body: Buffer.concat(chunks).toString() };
      if (path === '/reset') { stream.close(NGHTTP2_INTERNAL_ERROR); return; }
      if (path === '/refuse') { stream.close(NGHTTP2_REFUSED_STREAM); return; }
      if (path === '/hang') return;
      if (path === '/moved') { stream.respond({ ':status': 302, location: '/json' }); stream.end(); return; }
      if (path === '/none') { stream.respond({ ':status': 204 }); stream.end(); return; }
      if (path === '/gzip') {
        stream.respond({ ':status': 200, 'content-type': 'application/json', 'content-encoding': 'gzip' });
        stream.end(gzipSync(JSON.stringify({ zipped: true, ...said })));
        return;
      }
      const status = path === '/missing' ? 404 : 200;
      setTimeout(() => {
        if (stream.closed) return;
        stream.respond({ ':status': status, 'content-type': 'application/json' });
        stream.end(JSON.stringify(said));
      }, path === '/slow' ? 80 : 0);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(undefined)));
  const address = /** @type {import('node:net').AddressInfo} */ (server.address());
  return {
    origin: `http://127.0.0.1:${address.port}`, sessions, closed: () => closed,
    stop: () => new Promise((resolve) => { for (const s of sessions) s.destroy(); server.close(() => resolve(undefined)); }),
  };
}

/** What sends a request HTTP/2 does not: noted, and answered `{ via: 'fetch' }`. */
function fallback() {
  /** @type {string[]} */
  const asked = [];
  /** @type {typeof fetch} */
  const get = async (input, init = {}) => { asked.push(`${init.method ?? 'GET'} ${new URL(String(input)).pathname}`); return Response.json({ via: 'fetch' }); };
  return { asked, get };
}

test('requests side by side and after go on one connection, with their headers, bodies and statuses', async (t) => {
  const s = await service();
  const f = fallback();
  const get = createServiceFetch({ fallback: f.get, cleartext: true });
  t.after(async () => { get.closeAll(); await s.stop(); });
  const answers = await Promise.all(['/slow', '/json', '/slow'].map((p) => get(`${s.origin}${p}?a=1`, { headers: { authorization: 'Bearer k' } })));
  assert.deepEqual(answers.map((r) => r.status), [200, 200, 200]);
  const read = await answers[1].json();
  assert.equal(read.path, '/json?a=1');
  assert.equal(read.authorization, 'Bearer k');
  const posted = await get(`${s.origin}/json`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ hi: 1 }) });
  assert.deepEqual(await posted.json(), { method: 'POST', path: '/json', authorization: null, type: 'application/json', body: '{"hi":1}' });
  const words = await get(`${s.origin}/json`, { method: 'PUT', body: 'plain' });
  assert.equal((await words.json()).type, 'text/plain;charset=UTF-8');
  const missing = await get(`${s.origin}/missing`);
  assert.equal(missing.status, 404);
  assert.equal(missing.ok, false);
  await missing.json();
  const none = await get(`${s.origin}/none`, { method: 'DELETE' });
  assert.equal(none.status, 204);
  assert.equal(s.sessions.length, 1, 'one connection for all of them');
  assert.deepEqual(f.asked, []);
});

test('a gzipped answer is read unzipped', async (t) => {
  const s = await service();
  const get = createServiceFetch({ fallback: fallback().get, cleartext: true });
  t.after(async () => { get.closeAll(); await s.stop(); });
  const r = await get(`${s.origin}/gzip`);
  assert.equal(r.headers.get('content-encoding'), null);
  assert.equal((await r.json()).zipped, true);
});

test('a connection the service closed is opened again for the next request', async (t) => {
  const s = await service();
  const get = createServiceFetch({ fallback: fallback().get, cleartext: true });
  t.after(async () => { get.closeAll(); await s.stop(); });
  await (await get(`${s.origin}/json`)).json();
  s.sessions[0].goaway();
  s.sessions[0].close();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const again = await get(`${s.origin}/json`);
  assert.equal((await again.json()).path, '/json');
  assert.equal(s.sessions.length, 2);
});

test('dropped before an answer: a GET or a refused POST is sent again by fetch, a POST that may have arrived is not', async (t) => {
  const s = await service();
  const f = fallback();
  const get = createServiceFetch({ fallback: f.get, cleartext: true });
  t.after(async () => { get.closeAll(); await s.stop(); });
  assert.deepEqual(await (await get(`${s.origin}/reset`)).json(), { via: 'fetch' });
  assert.deepEqual(await (await get(`${s.origin}/refuse`, { method: 'POST', body: '{}' })).json(), { via: 'fetch' });
  await assert.rejects(get(`${s.origin}/reset`, { method: 'POST', body: '{}' }), (e) => e instanceof TypeError && e.message === 'fetch failed');
  assert.deepEqual(f.asked, ['GET /reset', 'POST /refuse']);
});

test('a redirect is refused when asked to be, as fetch refuses it, and a GET\'s is followed by fetch', async (t) => {
  const s = await service();
  const f = fallback();
  const get = createServiceFetch({ fallback: f.get, cleartext: true });
  t.after(async () => { get.closeAll(); await s.stop(); });
  await assert.rejects(get(`${s.origin}/moved`, { redirect: 'error' }), TypeError);
  assert.deepEqual(await (await get(`${s.origin}/moved`)).json(), { via: 'fetch' });
  assert.equal((await get(`${s.origin}/moved`, { redirect: 'manual' })).status, 302);
  assert.deepEqual(f.asked, ['GET /moved']);
});

test('given up on (a timeout): rejected with its reason and not sent again', async (t) => {
  const s = await service();
  const f = fallback();
  const get = createServiceFetch({ fallback: f.get, cleartext: true });
  t.after(async () => { get.closeAll(); await s.stop(); });
  await assert.rejects(get(`${s.origin}/hang`, { signal: AbortSignal.timeout(60) }), (e) => e instanceof Error && e.name === 'TimeoutError');
  const stopped = new AbortController();
  stopped.abort();
  await assert.rejects(get(`${s.origin}/json`, { signal: stopped.signal }), (e) => e instanceof Error && e.name === 'AbortError');
  assert.deepEqual(f.asked, []);
});

test('fetch as before: a proxy set, another address than the service, a body that streams, a service without HTTP/2', async (t) => {
  const s = await service();
  const plain = http.createServer((req, res) => { res.end('{}'); });
  await new Promise((resolve) => plain.listen(0, '127.0.0.1', () => resolve(undefined)));
  const plainOrigin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (plain.address()).port}`;
  const f = fallback();
  const get = createServiceFetch({ fallback: f.get, cleartext: true, only: () => [s.origin, plainOrigin], connectMs: 500 });
  const before = process.env.HTTPS_PROXY;
  t.after(async () => {
    if (before === undefined) delete process.env.HTTPS_PROXY; else process.env.HTTPS_PROXY = before;
    get.closeAll();
    await s.stop();
    await new Promise((resolve) => { plain.closeAllConnections(); plain.close(() => resolve(undefined)); });
  });
  process.env.HTTPS_PROXY = 'http://127.0.0.1:9';
  await get(`${s.origin}/json`);
  delete process.env.HTTPS_PROXY;
  await get('http://127.0.0.2:1/elsewhere');
  await get(`${s.origin}/json`, { method: 'POST', body: new ReadableStream({ start(c) { c.enqueue(new Uint8Array([1])); c.close(); } }), duplex: 'half' });
  await get(`${plainOrigin}/old`);
  await get(`${plainOrigin}/old-again`);
  assert.deepEqual(f.asked, ['GET /json', 'GET /elsewhere', 'POST /json', 'GET /old', 'GET /old-again']);
  assert.equal(s.sessions.length, 0, 'the HTTP/2 service never asked');
});

test('an idle connection closes on its own, and does not keep the process alive meanwhile', async (t) => {
  const s = await service();
  const get = createServiceFetch({ fallback: fallback().get, cleartext: true, idleMs: 60 });
  t.after(async () => { get.closeAll(); await s.stop(); });
  await (await get(`${s.origin}/json`)).json();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(s.closed(), 1);
  await (await get(`${s.origin}/json`)).json();
  assert.equal(s.sessions.length, 2);
});

test('a connection whose pings go unanswered is let go, and the next request opens another', async (t) => {
  const s = await service();
  /* the way to the service, as a network between: one that can stop carrying anything on the connections it has */
  /** @type {{ client: import('node:net').Socket, up: import('node:net').Socket }[]} */
  const ways = [];
  const between = net.createServer((client) => {
    const up = net.connect(Number(new URL(s.origin).port), '127.0.0.1');
    client.pipe(up);
    up.pipe(client);
    client.on('error', () => {});
    up.on('error', () => {});
    ways.push({ client, up });
  });
  await new Promise((resolve) => between.listen(0, '127.0.0.1', () => resolve(undefined)));
  const origin = `http://127.0.0.1:${/** @type {import('node:net').AddressInfo} */ (between.address()).port}`;
  const get = createServiceFetch({ fallback: fallback().get, cleartext: true, pingMs: 40, pingWaitMs: 30 });
  t.after(async () => {
    get.closeAll();
    for (const w of ways) { w.client.destroy(); w.up.destroy(); }
    await new Promise((resolve) => between.close(() => resolve(undefined)));
    await s.stop();
  });
  await (await get(`${origin}/json`)).json();
  /* the network drops it without a word: nothing more goes either way, pings neither */
  ways[0].client.unpipe(ways[0].up);
  ways[0].up.unpipe(ways[0].client);
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal((await (await get(`${origin}/json`, { signal: AbortSignal.timeout(2000) })).json()).path, '/json');
  assert.equal(ways.length, 2, 'a second connection');
});
