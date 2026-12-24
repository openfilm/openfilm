import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { setRepositoryNetwork } from 'openfilm/repository-network';
import { previewSkills, commitSkills } from 'openfilm/skills-cli';
import { cloneInto, fetchProject, parseRepoUrl, remoteRefs } from '../../../packages/openfilm/studio/server/fetch-repo.mjs';
import { readPreferences, writePreferences } from './chat-ipc.mjs';
import { repositoryProxy, repositoryTransport, testRepositoryProxy } from './repository-proxy.mjs';

const manual = url => ({ mode: 'manual', url });
function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'of-repo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a manual proxy is just a host and port, persisted only in the app preferences', async t => {
  const dir = temporary(t);
  const setting = manual('http://127.0.0.1:7890');
  assert.deepEqual(repositoryProxy(manual(' 127.0.0.1:7890 ')), setting);
  assert.deepEqual(repositoryProxy(manual('HTTPS://LOCALHOST:443/')), manual('https://localhost:443'));
  assert.deepEqual(repositoryProxy(manual('socks5h://[::1]:1080')), manual('socks5://[::1]:1080'));
  assert.deepEqual(repositoryProxy({ mode: 'system', url: 'ignored' }), { mode: 'system' });
  for (const url of ['file:///tmp/file', '', 'https://host', 'x:0', 'host:65536', 'user:pass@host:80', 'http://user@host:80',
    '127.0.0.1:8080/path', 'http://host:8080?token=secret', 'host:8080#tag', 'https://bad\nhost:8080', 'socks4://host:1080']) {
    assert.equal(repositoryProxy(manual(url)), null);
    assert.equal(await testRepositoryProxy(manual(url), {}), 'invalid');
  }
  writePreferences(dir, { repositoryProxy: setting });
  writePreferences(dir, { notify: true });
  assert.deepEqual(readPreferences(dir).repositoryProxy, setting);
  writePreferences(dir, { repositoryProxy: { mode: 'system' } });
  assert.equal(readFileSync(join(dir, 'preferences.json'), 'utf8').includes('7890'), false);
});

async function listen(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return 'http://127.0.0.1:' + server.address().port;
}

test('GitHub lookup, listing and skill downloads use the chosen proxy and keep the real origin', async t => {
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
  const proxy = createServer();
  proxy.on('connect', (_req, socket) => {
    socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
    github.emit('connection', socket);
  });
  const url = await listen(t, proxy);
  const network = repositoryTransport(manual(url), { NO_PROXY: '*' });
  const before = process.env.HTTPS_PROXY;
  setRepositoryNetwork(network);
  t.after(async () => { setRepositoryNetwork(undefined); await network.close(); });
  const mine = temporary(t);
  const address = 'https://github.com/example/framing';
  const result = await previewSkills(address, {
    mine, fetch: (input, library) => fetchProject(parseRepoUrl(input), {
      library, skill: true, timeoutMs: 3000, hosts: { api: 'http://api.invalid', raw: 'http://raw.invalid' },
    }),
  });
  assert.equal(result.skills[0].name, 'framing');
  await commitSkills(result.staging, { mine });
  assert.equal(readFileSync(join(mine, 'framing', 'SKILL.md'), 'utf8'), file);
  assert.deepEqual(seen, [
    ['api.invalid', '/repos/example/framing/commits/HEAD'],
    ['api.invalid', '/repos/example/framing/git/trees/' + commit + '?recursive=1'],
    ['raw.invalid', '/example/framing/' + commit + '/SKILL.md'],
  ]);
  assert.equal(process.env.HTTPS_PROXY, before);
});

test('the Git fallback uses the same proxy, and probing an unavailable proxy fails without going direct', async t => {
  const seen = [];
  const proxy = createServer();
  proxy.on('connect', (req, socket) => {
    seen.push(req.url);
    socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\n\r\n');
  });
  const setting = manual(await listen(t, proxy));
  const network = repositoryTransport(setting, {});
  setRepositoryNetwork(network);
  t.after(() => setRepositoryNetwork(undefined));
  await assert.rejects(remoteRefs('https://127.0.0.1:9001/demo.git', AbortSignal.timeout(4000)));
  assert.deepEqual(seen, ['127.0.0.1:9001']);
  assert.equal(await testRepositoryProxy(setting, {}, 3000), 'failed');
  assert.ok(seen.some(host => host === 'api.github.com:443' || host === 'raw.githubusercontent.com:443'));
});

test('system honors proxy exceptions and direct bypasses inherited proxies for both transports', async t => {
  const server = createServer((req, res) => res.end('direct'));
  const url = await listen(t, server);
  const env = { HTTPS_PROXY: 'http://127.0.0.1:1', HTTP_PROXY: 'http://127.0.0.1:1', NO_PROXY: '127.0.0.1' };
  const system = repositoryTransport({ mode: 'system' }, env);
  const direct = repositoryTransport({ mode: 'direct' }, { ...env, NO_PROXY: '' });
  for (const network of [system, direct]) {
    t.after(() => network.close());
    assert.equal(await (await network.fetch(url)).text(), 'direct');
  }
  assert.equal(system.gitEnv.no_proxy, '127.0.0.1');
  assert.equal(direct.gitEnv.HTTPS_PROXY, '');
  assert.equal(direct.gitProxy, '');
  assert.equal(repositoryTransport(manual('socks5://localhost:1080'), env).gitProxy, 'socks5h://localhost:1080');
});

test('explicit download settings override a Git proxy scoped to the repository', async t => {
  const dir = temporary(t);
  const seen = [];
  const endpoint = name => listen(t, createServer((_req, res) => {
    seen.push(name);
    res.writeHead(404);
    res.end();
  }));
  const repo = (await endpoint('direct')) + '/film.git';
  const inherited = await endpoint('git');
  const chosen = await endpoint('manual');
  const config = join(dir, 'gitconfig');
  const original = `[http "${repo}/"]\n  proxy = ${inherited}\n`;
  writeFileSync(config, original);
  t.after(() => setRepositoryNetwork(undefined));
  for (const setting of [{ mode: 'system' }, { mode: 'direct' }, manual(chosen)]) {
    const network = repositoryTransport(setting, {});
    Object.assign(network.gitEnv, { GIT_CONFIG_GLOBAL: config, GIT_CONFIG_NOSYSTEM: '1' });
    if (setting.mode === 'system') Object.assign(network.gitEnv, { NO_PROXY: '', no_proxy: '' });
    setRepositoryNetwork(network);
    const want = setting.mode === 'system' ? 'git' : setting.mode;
    for (const request of [
      () => remoteRefs(repo, AbortSignal.timeout(4000)),
      () => cloneInto({ cloneUrl: repo, ref: null, folder: [], dir: join(dir, want), signal: AbortSignal.timeout(4000) }),
    ]) {
      await assert.rejects(request());
      assert.deepEqual(seen.splice(0), [want]);
    }
    await network.close();
  }
  assert.equal(readFileSync(config, 'utf8'), original);
});
