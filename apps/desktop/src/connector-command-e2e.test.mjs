// A connector from the person's switch to the app's own agent's turn: a connector on (prefs), signed in (the app's
// `connectorsFor`), is told in the conversation as a command and is never a tool; the model runs `openfilm notion search`
// with its shell, the command reaches the service through the session's door, and what the service answered goes back
// to the model as the command's output.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { sandboxUnavailable } from './process-sandbox.mjs';
import { createConnectors } from './connectors.mjs';

/* the agent's shell runs `node` as a person's would; on Linux a `node` the shell may not find (nvm's, outside its PATH)
   is this one, by its path. On Windows a quoted path first is not a command cmd runs, so `node` stays there. */
const NODE = process.platform === 'linux' ? `"${process.execPath}"` : 'node';

/* the connector's plugin: one of its own in a folder of plugins (OpenFilm's own connectors are no longer in the
   repository: they reach people through the Community), read before the agents' module loads the plugins' list */
const pluginsDir = mkdtempSync(join(tmpdir(), 'of-pi-plugins-'));
mkdirSync(join(pluginsDir, 'notion'));
writeFileSync(join(pluginsDir, 'notion', 'plugin.json'), JSON.stringify({ $schema: 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json', name: 'notion',
  extensions: { 'dev.openfilm': { title: { en: 'Notion' } } } }));
writeFileSync(join(pluginsDir, 'notion', 'mcp.json'), JSON.stringify({ mcpServers: { notion: { type: 'streamable-http', url: 'https://mcp.notion.com/mcp' } } }));
process.env.OPENFILM_PLUGINS = pluginsDir;
/* no skill of the person's: their own and their installed ones are scratch folders here */
process.env.OPENFILM_OFFICIAL_SKILLS = mkdtempSync(join(tmpdir(), 'of-pi-installed-'));
const { AgentSession } = await import('./agents.mjs');
const { agentTools } = await import('./pi-config.mjs');
/** The `openfilm` command, as the agent's shell runs it. */
const cli = fileURLToPath(new URL('../../../packages/openfilm/bin/openfilm.mjs', import.meta.url));

/** Notion as an MCP server: one tool, its answers noted. */
async function notion() {
  const calls = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    if (req.method !== 'POST') { res.writeHead(405).end(); return; }
    const m = JSON.parse(Buffer.concat(chunks).toString());
    if (!('id' in m)) { res.writeHead(202).end(); return; }
    if (m.method === 'tools/call') calls.push(m.params);
    const result = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'Notion MCP', version: '1' } }
      : m.method === 'tools/list' ? { tools: [{ name: 'search', title: 'Search', description: 'Searches the workspace.', inputSchema: { type: 'object', properties: { query: { type: 'string' } } }, annotations: { readOnlyHint: true } }] }
        : { content: [{ type: 'text', text: 'Launch script: open on the product, 3 beats, end on the logo.' }] };
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }));
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { url: `http://127.0.0.1:${server.address().port}/mcp`, calls, close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }) };
}

/** A model on the Chat Completions API: first it runs Notion's search with its shell, then it answers; each request kept. */
async function model() {
  const bodies = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      bodies.push(JSON.parse(body || '{}'));
      const chunk = (choice) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: 'm', choices: [choice] })}\n\n`;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      if (bodies.length === 1) {
        res.end(chunk({ index: 0, delta: { role: 'assistant', tool_calls: [{ index: 0, id: 'call-1', type: 'function', function: { name: agentTools()[1], arguments: JSON.stringify({ command: `${NODE} "${cli}" notion search --query "launch script"` }) } }] }, finish_reason: null })
          + chunk({ index: 0, delta: {}, finish_reason: 'tool_calls' }) + 'data: [DONE]\n\n');
        return;
      }
      res.end(chunk({ index: 0, delta: { role: 'assistant', content: 'Found it.' }, finish_reason: null }) + chunk({ index: 0, delta: {}, finish_reason: 'stop' }) + 'data: [DONE]\n\n');
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { bodies, url: `http://127.0.0.1:${server.address().port}/v1`, close: () => server.close() };
}

test('a connector on and signed in is the app\'s own agent\'s as a command: told in the conversation, run with the shell, never a tool', { timeout: 90_000 }, async () => {
  const svc = await notion();
  const llm = await model();
  const cwd = mkdtempSync(join(tmpdir(), 'of-pi-connector-'));
  const prefsHome = mkdtempSync(join(tmpdir(), 'of-pi-prefs-'));
  mkdirSync(prefsHome, { recursive: true });
  writeFileSync(join(prefsHome, 'prefs.json'), JSON.stringify({ plugins: { notion: true } }));
  const unavailable = await sandboxUnavailable();
  const given = [], approvals = [];
  const connectors = createConnectors({
    dataDir: prefsHome, seal: (text) => Buffer.from(text), unseal: (bytes) => bytes.toString(),
    defs: () => [{ id: 'notion', title: 'Notion', open: true, url: svc.url }], openExternal: () => assert.fail('no login'),
  });
  assert.deepEqual(await connectors.connect('notion'), { ok: true });
  const session = new AgentSession({
    agent: 'byok', cwd,
    onPermission: async request => {
      approvals.push(request._meta?.openfilm?.scope);
      return unavailable ? 'once' : null;
    },
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [{ id: 'm', name: 'm', api: 'openai-completions', baseUrl: llm.url, keyEnv: 'OPENFILM_BYOK_KEY_m', model: 'm', levels: ['auto'], effort: 'auto' }], model: 'm', env: { OPENFILM_BYOK_KEY_m: 'k' } },
    skills: { dataDir: mkdtempSync(join(tmpdir(), 'of-pi-data-')), prefsHome, mine: join(prefsHome, 'Skills'),
      connectorsFor: async (servers, signal) => { given.push(...await connectors.forSession(servers, signal)); return given; } },
  });
  try {
    await session.start();
    assert.deepEqual(given.map((d) => d.plugin), ['notion'], 'only the connector on is asked for');
    await session.prompt([{ type: 'text', text: 'use the launch script in Notion' }], { turnId: 'turn-1' });
    /* no tool of the service's: the five, and the connector told as a command before the person's message */
    assert.deepEqual(llm.bodies[0].tools.map((t) => t.function?.name).sort(), [...agentTools()].sort());
    assert.match(JSON.stringify(llm.bodies[0].messages), /`openfilm notion` \(Notion\)/);
    /* the command reached the service through the session's door, and the model read what it said */
    assert.deepEqual(approvals, unavailable ? ['unsandboxed'] : [], 'a sandboxed connector search needs no confirmation');
    assert.deepEqual(svc.calls.map(({ name, arguments: args }) => ({ name, arguments: args })), [{ name: 'search', arguments: { query: 'launch script' } }]);
    assert.ok(Number.isInteger(svc.calls[0]._meta.progressToken));
    assert.match(JSON.stringify(llm.bodies[1].messages), /Launch script: open on the product/);
    session.close();
    assert.equal((await fetch(given[0].url, { method: 'POST' })).status, 404, 'closing the agent revokes its connector URL');
  } finally {
    session.close();
    llm.close();
    await connectors.close();
    await svc.close();
    /* Windows will not remove a folder a process still works in */
    await session.ended();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(prefsHome, { recursive: true, force: true });
  }
});
