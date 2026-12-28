import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createConnectors } from '../apps/desktop/src/connectors.mjs';
import { runConnectorCommand } from '../packages/openfilm/src/connector-cli.mjs';

test('Figma desktop loopback simulation: CLI reads, refusal, outage, restart and disconnect', async (t) => {
  const { mcpServers: { figma } } = JSON.parse(await readFile(new URL('../plugins/figma/mcp.json', import.meta.url), 'utf8'));
  assert.equal(figma.type, 'streamable-http');
  assert.equal(figma.url, 'http://127.0.0.1:3845/mcp');
  const address = new URL(figma.url);
  const dataDir = await mkdtemp(join(tmpdir(), 'openfilm-figma-'));
  const calls = [], prompts = [], unexpected = [];
  const tools = [
    { name: 'get_metadata', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: {} } },
    { name: 'requires_confirmation', inputSchema: { type: 'object', properties: {} } },
  ];
  let status = 401, selection = 'Test card';
  // Never use the port belonging to a real Figma instance or access an actual design.
  const service = createServer(async (req, res) => {
    if (req.headers.authorization || req.headers.cookie || req.url !== '/mcp') unexpected.push('request');
    if (req.method === 'DELETE') return res.writeHead(204).end();
    let body = '';
    for await (const chunk of req) body += chunk;
    if (status !== 200) return res.writeHead(status).end();
    const { method, params, id } = JSON.parse(body);
    const reply = (result) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    if (method === 'initialize') return reply({ protocolVersion: params.protocolVersion, serverInfo: { name: 'Figma test', version: '1' }, capabilities: { tools: {} } });
    if (method === 'notifications/initialized') return res.writeHead(202).end();
    if (method === 'tools/list') return reply({ tools });
    if (method === 'tools/call') {
      calls.push(params.name);
      return reply({ content: [{ type: 'text', text: `<frame name="${selection}" />` }] });
    }
    unexpected.push(method);
    res.writeHead(400).end();
  });
  await new Promise((resolve) => service.listen(0, address.hostname, resolve));
  address.port = String(service.address().port);
  const host = () => createConnectors({
    dataDir, seal: (s) => Buffer.from(s), unseal: (b) => b.toString(),
    defs: () => [{ id: 'figma', title: 'Figma', here: true, url: address.href }],
    openExternal: () => unexpected.push('browser'),
    confirm: async ({ tool }) => { prompts.push(tool); return 'no'; },
  });
  let connectors = host();
  t.after(async () => {
    await connectors.close();
    service.closeAllConnections();
    await new Promise((resolve) => service.close(resolve));
    await rm(dataDir, { recursive: true, force: true });
  });
  const session = () => connectors.forSession([{ plugin: 'figma', name: 'figma', type: 'http' }]);
  assert.equal((await connectors.connect('figma')).ok, false);
  assert.deepEqual(await session(), []);
  status = 200;
  assert.deepEqual(await connectors.connect('figma'), { ok: true });
  const [state] = await connectors.states();
  assert.deepEqual([state.connected, state.here, state.open, state.error], [true, true, true, undefined]);
  let doors = await session();
  const cli = async (...args) => {
    const out = [];
    const code = await runConnectorCommand(['figma', ...args], 'openfilm', {
      cwd: dataDir, env: { OPENFILM_CONNECTORS: JSON.stringify(doors) }, out: (s) => out.push(s), say: (s) => out.push(s),
    });
    return { code, text: out.join('\n') };
  };
  assert.match((await cli()).text, /get_metadata/);
  assert.deepEqual(await cli('get_metadata'), { code: 0, text: '<frame name="Test card" />' });
  assert.equal((await cli('requires_confirmation')).code, 1);
  assert.equal((await cli('get_metadata', '--json', '{')).code, 2);
  assert.deepEqual(calls, ['get_metadata']);
  status = 503;
  assert.equal((await cli('get_metadata')).code, 1);
  status = 200;
  selection = '中文标题';
  const read = async () => assert.deepEqual(await cli('get_metadata'), { code: 0, text: '<frame name="中文标题" />' });
  await Promise.all(Array.from({ length: 4 }, read));
  await connectors.close();
  connectors = host();
  doors = await session();
  await read();
  connectors.disconnect('figma');
  assert.deepEqual(await session(), []);
  assert.equal((await cli('get_metadata')).code, 1);
  assert.deepEqual(await connectors.connect('figma'), { ok: true });
  doors = await session();
  await read();
  assert.deepEqual(calls, Array(7).fill('get_metadata'));
  assert.deepEqual(prompts, ['requires_confirmation']);
  assert.deepEqual(unexpected, []);
});
