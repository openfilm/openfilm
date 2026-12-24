import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectorsLine, runConnectorCommand, sessionConnectors, toolInput } from './connector-cli.mjs';

/**
 * A connector's door as the app's is: Streamable HTTP, a session of its own, answers as a stream. `pages`: the tools it
 * offers, a page at a time (`next`: what the last one gives as the next, a server that never comes to its end).
 * @param {{ pages?: object[][], next?: string }} [o]
 */
async function door({ pages, next } = {}) {
  const calls = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const m = JSON.parse(body);
      calls.push({ method: m.method, session: req.headers['mcp-session-id'] ?? null, params: m.params });
      if (m.id === undefined) { res.writeHead(202).end(); return; }
      const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'notion' }, instructions: 'Notion: pages and databases.' }
        : m.method === 'tools/list' && pages ? pageOf(pages, Number(m.params.cursor ?? 0), next)
        : m.method === 'tools/list' ? { tools: [
          { name: 'search', description: 'Search the workspace.', inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Words.' }, limit: { type: 'integer' } }, required: ['query'] }, annotations: { readOnlyHint: true } },
          { name: 'create-page', description: 'Make a page.', inputSchema: { type: 'object', properties: { title: { type: 'string' } } } },
        ] }
        : m.params.name === 'search' ? { content: [{ type: 'text', text: `found ${m.params.arguments.query} (${m.params.arguments.limit})` }, { type: 'image', mimeType: 'image/png', data: Buffer.from('png').toString('base64') }] }
        : { isError: true, content: [{ type: 'text', text: 'The person said no.' }] };
      res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 's-1' });
      res.end(`event: message\ndata: ${JSON.stringify({ jsonrpc: '2.0', id: m.id, result })}\n\n`);
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { calls, url: `http://127.0.0.1:${server.address().port}/secret/notion`, close: () => server.close() };
}

const pageOf = (pages, at, next) => ({ tools: pages[at], ...(at + 1 < pages.length ? { nextCursor: String(at + 1) } : next ? { nextCursor: next } : {}) });

const run = async (words, env, cwd) => {
  const out = [], said = [];
  const code = await runConnectorCommand(words, 'openfilm', { env, cwd, out: (l) => out.push(l), say: (l) => said.push(l) });
  return { code, out: out.join('\n'), said: said.join('\n') };
};

test("a session's connectors are commands: listed, each tool's help, called through the door, its pictures written to files", async () => {
  const d = await door();
  /* a folder of no project: what a tool gives goes under the folder the command runs in */
  const cwd = mkdtempSync(join(tmpdir(), 'of-connector-'));
  const env = { OPENFILM_CONNECTORS: JSON.stringify([{ name: 'notion', plugin: 'notion', title: 'Notion', url: d.url }]) };
  try {
    const list = await run(['notion'], env, cwd);
    assert.equal(list.code, 0);
    assert.match(list.out, /Notion, a service or app the person connected in OpenFilm/);
    assert.match(list.out, /Notion: pages and databases\./);
    assert.match(list.out, /search\s+Search the workspace\.\n/);
    assert.match(list.out, /create-page\s+Make a page\.\s+\[may change\]/);
    const help = await run(['notion', 'search', '--help'], env, cwd);
    assert.match(help.out, /--query\s+string, needed: Words\./);
    const found = await run(['notion', 'search', '--query', 'brand', '--limit', '3'], env, cwd);
    assert.equal(found.code, 0, found.said);
    assert.match(found.out, /^found brand \(3\)\nIt gave a file: /);
    const [file] = readdirSync(join(cwd, '.openfilm', 'cache', 'connectors'));
    assert.equal(readFileSync(join(cwd, '.openfilm', 'cache', 'connectors', file), 'utf8'), 'png');
    const refused = await run(['notion', 'create-page', '--json', '{"title":"x"}'], env, cwd);
    assert.equal(refused.code, 1);
    assert.match(refused.out, /The person said no\./);
    assert.equal((await run(['notion', 'nope'], env, cwd)).code, 2);
    /* one session at the door, as MCP has it */
    assert.ok(d.calls.filter((c) => c.method === 'tools/call').every((c) => c.session === 's-1'));
    assert.equal(await runConnectorCommand(['dropbox'], 'openfilm', { env }), null, 'none of this session: not a connector\'s');
  } finally { d.close(); }
});

test("a connector's tools are listed from every page its server gives, but for those it keeps for its own cards", async () => {
  const readOnly = { annotations: { readOnlyHint: true } };
  const pages = [
    [{ name: 'draw', description: 'Draw on the board.' }, { name: 'press', description: 'A button of its card.', _meta: { ui: { visibility: ['app'] } } }],
    [{ name: 'look', description: 'See the board.', ...readOnly, _meta: { ui: { visibility: ['model', 'app'] } } }],
    [{ name: 'boards', description: 'Lists the boards.', ...readOnly, _meta: { ui: {} } }],
  ];
  for (const next of [undefined, '1']) {
    const d = await door({ pages, next });
    const env = { OPENFILM_CONNECTORS: JSON.stringify([{ name: 'boards', plugin: 'boards', title: 'Boards', url: d.url }]) };
    try {
      const list = await run(['boards'], env);
      assert.equal(list.code, 0, list.said);
      assert.deepEqual([...list.out.matchAll(/^ {2}(\S+) {2,}\S/gm)].map((m) => m[1]), ['draw', 'look', 'boards']);
      assert.equal(d.calls.filter((c) => c.method === 'tools/list').length, 3, 'each page read once, a server that goes round and round too');
      assert.match((await run(['boards', 'look', '--help'], env)).out, /See the board\./);
      const kept = await run(['boards', 'press'], env);
      assert.deepEqual([kept.code, kept.said], [2, 'openfilm boards: it has no tool press. `openfilm boards` lists them.']);
    } finally { d.close(); }
  }
});

test('connectors are said where an agent is told what it has; none, nothing', () => {
  const env = { OPENFILM_CONNECTORS: JSON.stringify([{ name: 'notion', plugin: 'notion', title: 'Notion', url: 'http://127.0.0.1:1/x' }, { nope: 1 }]) };
  assert.equal(sessionConnectors(env).length, 1);
  assert.match(connectorsLine('openfilm', env), /`openfilm notion` \(Notion\)/);
  assert.equal(connectorsLine('openfilm', {}), '');
  assert.equal(sessionConnectors({ OPENFILM_CONNECTORS: 'not json' }).length, 0);
});

test("a tool's input from words: --field value by its schema, --json whole", () => {
  const tool = { inputSchema: { type: 'object', properties: { n: { type: 'integer' }, on: { type: 'boolean' }, tags: { type: 'array' } } } };
  assert.deepEqual(toolInput(tool, ['--n', '4', '--on', 'true', '--tags', '["a"]', '--q', 'x']), { n: 4, on: true, tags: ['a'], q: 'x' });
  assert.deepEqual(toolInput(tool, ['--json', '{"n":1}', '--flag']), { n: 1, flag: true });
  assert.throws(() => toolInput(tool, ['loose']), /--field value/);
});
