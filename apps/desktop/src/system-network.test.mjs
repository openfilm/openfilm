import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, get } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { commitSkills, previewSkills } from 'openfilm/skills-cli';
import { fetchProject, parseRepoUrl, remoteRefs } from '../../../packages/openfilm/studio/server/fetch-repo.mjs';
import { followProxy, putProxy, sameProxy } from './system-network.mjs';

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}
/** A proxy that joins every tunnel to `site`, noting where each was to go. */
async function proxyTo(t, site) {
  const asked = [];
  const proxy = createServer();
  proxy.on('connect', (req, socket) => {
    asked.push(req.url);
    if (!site) { socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n'); return; }
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    site.emit('connection', socket);
  });
  return { asked, url: await listen(t, proxy) };
}
const through = (url) => ({ HTTP_PROXY: url, HTTPS_PROXY: url, http_proxy: url, https_proxy: url, NO_PROXY: 'localhost', no_proxy: 'localhost' });

test('a proxy switched on, changed and switched off is followed at once, never for this computer', async (t) => {
  t.after(() => followProxy({}));
  const far = createServer((_req, res) => res.end('far'));
  const here = await listen(t, createServer((_req, res) => res.end('here')));
  const first = await proxyTo(t, far);
  const second = await proxyTo(t, far);
  const ask = async () => (await fetch('http://service.invalid/v1', { signal: AbortSignal.timeout(3000) })).text();
  for (const { asked, url } of [first, second]) {
    followProxy(through(url));
    assert.equal(await ask(), 'far');
    assert.deepEqual(asked, ['service.invalid:80']);
    assert.equal(await (await fetch(here)).text(), 'here');
    const plain = await new Promise((ok, no) => get(here, (res) => { let out = ''; res.on('data', (d) => { out += d; }).on('end', () => ok(out)); }).on('error', no));
    assert.equal(plain, 'here');
    assert.equal(asked.length, 1);
  }
  assert.equal(first.asked.length, 1);
  followProxy({});
  await assert.rejects(ask());
  assert.equal(second.asked.length, 1);
});

test('GitHub downloads and git go through the computer\'s proxy like everything else', async (t) => {
  const commit = 'a'.repeat(40);
  const file = '---\nname: framing\ndescription: A framing guide\n---\nInstructions.';
  const seen = [];
  const github = createServer((req, res) => {
    seen.push([req.headers.host, req.url]);
    if (req.url.endsWith('/commits/HEAD')) res.end(commit);
    else if (req.url.includes('/git/trees/')) res.end(JSON.stringify({ tree: [{ path: 'SKILL.md', type: 'blob', size: file.length }] }));
    else if (req.url.endsWith('/SKILL.md')) res.end(file);
    else { res.writeHead(404); res.end(); }
  });
  const mine = mkdtempSync(join(tmpdir(), 'of-net-'));
  const before = { ...process.env };
  t.after(() => { rmSync(mine, { recursive: true, force: true }); followProxy({}); putProxy(process.env, {}); Object.assign(process.env, before); });
  followProxy(through((await proxyTo(t, github)).url));
  const result = await previewSkills('https://github.com/example/framing', {
    mine, fetch: (input, library) => fetchProject(parseRepoUrl(input), {
      library, skill: true, timeoutMs: 3000, hosts: { api: 'http://api.invalid', raw: 'http://raw.invalid' },
    }),
  });
  await commitSkills(result.staging, { mine });
  assert.equal(readFileSync(join(mine, 'framing', 'SKILL.md'), 'utf8'), file);
  assert.deepEqual(seen.map(([host]) => host), ['api.invalid', 'api.invalid', 'raw.invalid']);

  const closed = await proxyTo(t, null);
  putProxy(process.env, through(closed.url));
  await assert.rejects(remoteRefs('https://git.invalid/demo.git', AbortSignal.timeout(4000)));
  assert.deepEqual(closed.asked, ['git.invalid:443']);
});

test('one proxy in place of another leaves nothing of the first, in either case', () => {
  const env = { PATH: '/usr/bin', HTTPS_PROXY: 'http://a:1', https_proxy: 'http://a:1', NO_PROXY: 'x', NODE_USE_ENV_PROXY: '1' };
  assert.deepEqual(putProxy(env, { ALL_PROXY: 'socks5h://b:2' }), { PATH: '/usr/bin', ALL_PROXY: 'socks5h://b:2' });
  assert.deepEqual(putProxy(env, {}), { PATH: '/usr/bin' });
  assert.equal(sameProxy({ PATH: '1', https_proxy: 'a', NO_PROXY: 'b' }, { NO_PROXY: 'b', https_proxy: 'a' }), true);
  assert.equal(sameProxy({ https_proxy: 'a' }, {}), false);
});
