// node scripts/fixtures/check-shutterstock.mjs --live
// Six anonymous image metadata searches through the desktop proxy and real CLI.
// Default to offline manifest checks. Never visit asset URLs or print raw responses.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const id = 'shutterstock';
const endpoint = 'https://www.shutterstock.com/cciq/mcp';
const bin = fileURLToPath(new URL('../../packages/openfilm/bin/openfilm.mjs', import.meta.url));
const queries = ['mountains', 'forest', 'waterfall', 'desert', 'valley', 'lake'];

async function manifest() {
  const load = async file => JSON.parse(await readFile(new URL('../../plugins/shutterstock/' + file, import.meta.url), 'utf8'));
  const { mcpServers } = await load('mcp.json');
  const plugin = await load('plugin.json');
  assert.deepEqual(mcpServers, { [id]: { type: 'streamable-http', url: endpoint } });
  assert.equal(plugin.name, id);
  assert.equal(plugin.extensions['dev.openfilm'].signIn, false);
  return { id, title: 'Shutterstock', url: endpoint, open: true };
}

export function metadata(result, query, stdout) {
  assert.ok(!result?.isError && result.content?.every(c => c.type === 'text'));
  const data = result.structuredContent;
  assert.equal(data.query, query);
  assert.ok(stdout.includes(JSON.stringify(data, null, 2)), 'CLI omitted structured results');
  assert.equal(data.results.length, 1);
  const [{ assetType, docs, ok, error }] = data.results;
  assert.ok(ok && !error && assetType === 'image' && Array.isArray(docs) && docs.length);
  assert.equal(new Set(docs.map(d => d.classicId)).size, docs.length);
  const https = s => new URL(s).protocol === 'https:';
  assert.ok(docs.every(d => d.classicId && d.description?.trim() && d.previewWidth > 0 && d.previewHeight > 0 && https(d.url) && https(d.previewUrl)));
  const keywordMatches = docs.filter(d => d.description.toLowerCase().includes(query.replace(/s$/, ''))).length;
  assert.ok(keywordMatches > 0);
  return { count: docs.length, keywordMatches };
}

async function live(def, report) {
  const home = await mkdtemp(join(tmpdir(), 'openfilm-shutterstock-'));
  let client, expectedQuery, result;
  const guarded = async (url, init = {}) => {
    assert.equal(String(url), endpoint);
    const headers = new Headers(init.headers);
    for (const key of ['authorization', 'cookie', 'x-api-key']) assert.ok(!headers.has(key));
    const msg = init.body && JSON.parse(init.body);
    if (msg?.method === 'tools/call') {
      assert.ok(queries.includes(expectedQuery));
      assert.deepEqual(msg.params, { name: 'search', arguments: { query: expectedQuery, assetType: 'image' } });
      expectedQuery = undefined;
      report.calls++;
    } else if (init.method === 'DELETE') assert.ok(!init.body);
    else assert.ok(['initialize', 'notifications/initialized', 'tools/list'].includes(msg?.method));
    const signal = AbortSignal.any([AbortSignal.timeout(25000), ...(init.signal ? [init.signal] : [])]);
    const res = await fetch(url, { ...init, signal, credentials: 'omit', redirect: 'error' });
    if (!res.ok) report.httpError = res.status;
    if (msg?.method === 'tools/call') {
      const body = await res.clone().text();
      const response = body.trim().startsWith('{') ? JSON.parse(body) : body.split(/\r?\n/)
        .filter(l => l.startsWith('data:')).map(l => JSON.parse(l.slice(5))).find(r => r.id === msg.id);
      result = response?.result;
      assert.ok(result?.content?.every(c => c.type === 'text'));
    }
    return res;
  };
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|PATHEXT|SYSTEMROOT|COMSPEC|WINDIR|OS|SYSTEMDRIVE)$/i.test(key)));
  Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TMP: home, TEMP: home,
    OPENFILM_HOME: home, OPENFILM_SHARED_HOME: home, OPENFILM_SKILLS: home, OPENFILM_OFFICIAL_SKILLS: home });
  const cli = async (doors, ...args) => promisify(execFile)(process.execPath, [bin, id, ...args], {
    cwd: home, env: { ...env, OPENFILM_CONNECTORS: JSON.stringify(doors) }, windowsHide: true, timeout: 45000, maxBuffer: 5e6,
  }).then(({ stdout }) => ({ code: 0, stdout }), e => ({ code: e.code }));
  try {
    const { createConnectors } = await import('../../apps/desktop/src/connectors.mjs');
    const host = () => createConnectors({ dataDir: home, defs: () => [def], fetch: guarded,
      seal: s => Buffer.from(s), unseal: b => b.toString(), openExternal: () => assert.fail('Sign-in not permitted'),
      confirm: async () => { report.prompts++; return 'no'; } });
    const session = () => client.forSession([{ name: id, plugin: id, type: 'http' }]);
    client = host();
    for (const [i, stage] of ['connect', 'reopen', 'reconnect'].entries()) {
      report.stage = stage;
      if (stage === 'reopen') { await client.close(); client = host(); }
      else assert.ok((await client.connect(id)).ok);
      report.stage = stage + '-state';
      const [state] = await client.states();
      assert.ok(state.connected && state.open && state.tools.some(t => t.name === 'search' && t.readOnly));
      const doors = await session();
      assert.equal(doors.length, 1);
      report.stage = stage + '-list';
      const listed = await cli(doors);
      assert.ok(listed.code === 0 && listed.stdout.includes('search'));
      report.stage = stage + '-malformed';
      const before = report.calls;
      const invalid = await cli(doors, 'search', '--json', '{');
      assert.ok(invalid.code === 2 && report.calls === before);
      const row = { stage, invalidExit: invalid.code, searches: [] };
      report.rounds.push(row);
      for (const query of queries.slice(2 * i, 2 * i + 2)) {
        report.stage = query;
        result = undefined;
        expectedQuery = query;
        const start = performance.now();
        const { code, stdout } = await cli(doors, 'search', '--query', query, '--assetType', 'image');
        const ms = Math.round(performance.now() - start);
        assert.equal(code, 0);
        row.searches.push({ query, ...metadata(result, query, stdout), ms });
      }
      if (stage !== 'connect') {
        report.stage = 'disconnect';
        client.disconnect(id);
        assert.deepEqual(await session(), []);
        assert.equal((await cli(doors)).code, 1);
        row.revoked = true;
      }
    }
    assert.equal(report.calls, 6);
    assert.equal(report.prompts, 0);
    report.stage = 'verified';
    report.passed = true;
  } finally {
    client?.disconnect(id);
    await client?.close();
    await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const report = { id, checkedAt: new Date().toISOString(), stage: 'manifest', calls: 0, prompts: 0, rounds: [] };
  try {
    const { values } = parseArgs({ options: { live: { type: 'boolean' } } });
    const def = await manifest();
    if (values.live) await live(def, report);
    else report.stage = 'offline';
  } catch (error) {
    // CLI and network exceptions can contain raw results or session URLs.
    const at = /check-shutterstock\.mjs:(\d+):\d+/.exec(error.stack);
    if (at) report.line = Number(at[1]);
    report.passed = false;
    process.exitCode = 1;
  }
  console.log(JSON.stringify(report, null, 2));
}
