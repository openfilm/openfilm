import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connectorsLine, mcpClient, runConnectorCommand, sessionConnectors, toolInput, toolsOf } from './connector-cli.mjs';

/**
 * A connector's door as the app's is: Streamable HTTP, a session of its own, answers as a stream. `pages`: the tools it
 * offers, a page at a time (`next`: what the last one gives as the next, a server that never comes to its end).
 * @param {{ pages?: object[][], next?: string, replies?: Record<string, Function> }} [o]
 */
async function door({ pages, next, replies = {} } = {}) {
  const calls = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const m = JSON.parse(body);
      calls.push({ method: m.method, session: req.headers['mcp-session-id'] ?? null, params: m.params });
      switch (m.method) {
        case 'initialize':
          if (replies.initialize) return replies.initialize(res, m.id);
          break;
        case 'notifications/initialized':
          if (replies['notifications/initialized']) return replies['notifications/initialized'](res, m.id);
          break;
        case 'tools/list':
          if (replies['tools/list']) return replies['tools/list'](res, m.id);
          break;
        case 'tools/call':
          if (replies['tools/call']) return replies['tools/call'](res, m.id);
          break;
      }
      if (m.id === undefined) { res.writeHead(202).end(); return; }
      if (!['initialize', 'tools/list', 'tools/call'].includes(m.method)) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Method not found' } }));
        return;
      }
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
  return { calls, url: `http://127.0.0.1:${server.address().port}/secret/notion`, close: () => { server.close(); server.closeAllConnections(); } };
}

const pageOf = (pages, at, next) => ({ tools: pages[at], ...(at + 1 < pages.length ? { nextCursor: String(at + 1) } : next ? { nextCursor: next } : {}) });

test('the connector fixture dispatches only registered methods', async t => {
  const d = await door();
  t.after(d.close);
  const res = await fetch(d.url, { method: 'POST', body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'toString' }) });
  assert.equal((await res.json()).error.code, -32601);
});

const run = async (words, env, cwd) => {
  const out = [], said = [];
  const code = await runConnectorCommand(words, 'openfilm', { env, cwd, out: (l) => out.push(l), say: (l) => said.push(l) });
  return { code, out: out.join('\n'), said: said.join('\n') };
};

test("a connector's id wins over another server's name, and an unambiguous name still works", async (t) => {
  const other = await door();
  t.after(other.close);
  const films = await door({ pages: [[{ name: 'find-film' }]] });
  t.after(films.close);
  const env = { OPENFILM_CONNECTORS: JSON.stringify([
    { plugin: 'other--archive', name: 'studio--archive', url: other.url },
    { plugin: 'studio--archive', name: 'films', url: films.url },
  ]) };
  for (const command of ['studio--archive', 'films']) {
    const list = await run([command], env);
    assert.equal(list.code, 0, list.said);
    assert.match(list.out, /find-film/);
  }
  assert.deepEqual(other.calls, []);
});

test('a command takes its own answer from a stream and closes it even when the server keeps it open', { timeout: 5000 }, async (t) => {
  const closed = Promise.withResolvers();
  const d = await door({ replies: {
    'tools/call': (res, id) => {
      res.on('close', closed.resolve);
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' });
      res.write(': keep-alive\r\ndata: {"method":"notifications/progress"}\r\n\r\n');
      res.write(`data: {"id":${id + 1},"result":{}}\r\n\r\ndata: {"id":${id},"method":"ping"}\r\n\r\n`);
      /* A multiline event, split across the wire in a line ending and in a character. */
      res.write(`data: {"jsonrpc":"2.0","id":${id},\r`);
      const tail = Buffer.from('\ndata: "result":{"content":[{"type":"text","text":"映像"}]}}\r\n\r\n');
      const at = tail.indexOf('映') + 1;
      setImmediate(() => { res.write(tail.subarray(0, at)); setImmediate(() => res.write(tail.subarray(at))); });
    },
  } });
  t.after(d.close);
  const env = { OPENFILM_CONNECTORS: JSON.stringify([{ name: 'notion', plugin: 'notion', url: d.url }]) };
  assert.deepEqual(await run(['notion', 'search'], env), { code: 0, out: '映像', said: '' });
  await closed.promise;
});

test('only matching progress reaches stderr and embedded binary resources go to files', async (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'of-connector-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const d = await door({ replies: {
    'tools/call': (res, id) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const progressToken of [id + 1, id]) res.write(`data: ${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/progress',
        params: { progressToken, progress: 2, total: 4, message: progressToken === id ? 'rendering' : 'unrelated' } })}\n\n`);
      const content = [{ type: 'resource', resource: { mimeType: 'image/png', uri: 'app://screenshot', blob: Buffer.from('image').toString('base64') } }];
      res.end(`data: ${JSON.stringify({ jsonrpc: '2.0', id, result: { content } })}\n\n`);
    },
  } });
  t.after(d.close);
  const env = { OPENFILM_CONNECTORS: JSON.stringify([{ name: 'app', plugin: 'app', url: d.url }]) };
  const result = await run(['app', 'search', '--query', 'preview'], env, cwd);
  assert.equal(result.code, 0, result.said);
  assert.ok(Number.isInteger(d.calls.at(-1).params._meta.progressToken));
  assert.equal(result.said, 'app search 2/4 rendering');
  assert.match(result.out, /^It gave a file: .*\.png$/);
  assert.equal(readFileSync(result.out.slice('It gave a file: '.length), 'utf8'), 'image');
});

test('a short summary keeps the structured search hits, and JSON already printed is not duplicated', async (t) => {
  const structuredContent = { query: 'hills', results: [{ id: 42 }] };
  let text = 'One match';
  const d = await door({ replies: {
    'tools/call': (res, id) => res.end(JSON.stringify({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], structuredContent } })),
  } });
  t.after(d.close);
  const env = { OPENFILM_CONNECTORS: JSON.stringify([{ name: 'images', plugin: 'images', url: d.url }]) };
  const hits = await run(['images', 'search'], env);
  assert.equal(hits.code, 0);
  assert.equal(hits.out, `One match\n${JSON.stringify(structuredContent, null, 2)}`);
  text = JSON.stringify({ results: structuredContent.results, query: 'hills' });
  assert.equal((await run(['images', 'search'], env)).out, text);
});

test('a rejected initialization notification stops the command before any tool is used', async (t) => {
  const d = await door({ replies: { 'notifications/initialized': (res) => res.writeHead(401).end() } });
  t.after(d.close);
  const env = { OPENFILM_CONNECTORS: JSON.stringify([{ name: 'notion', plugin: 'notion', url: d.url }]) };
  const failed = await run(['notion', 'create-page'], env);
  assert.equal(failed.code, 1);
  assert.match(failed.said, /connects it again/);
  assert.deepEqual(d.calls.map((c) => c.method), ['initialize', 'notifications/initialized']);
});

test('a malformed tool list is reported instead of looking empty', async (t) => {
  const d = await door({ replies: { 'tools/list': (res, id) => res.end(JSON.stringify({ jsonrpc: '2.0', id, result: {} })) } });
  t.after(d.close);
  const env = { OPENFILM_CONNECTORS: JSON.stringify([{ name: 'notion', plugin: 'notion', url: d.url }]) };
  const failed = await run(['notion'], env);
  assert.equal(failed.code, 1);
  assert.match(failed.said, /no list of tools/);
});

test('a wrong, missing or interrupted reply fails the command without repeating the call', async (t) => {
  for (const reply of [
    (res, id) => res.end(JSON.stringify({ jsonrpc: '2.0', id: id + 1, result: {} })),
    (res, id) => res.end(JSON.stringify({ jsonrpc: '2.0', id })),
    (res, id) => res.end(JSON.stringify({ jsonrpc: '2.0', id, result: null })),
    (res, id) => res.writeHead(200, { 'content-type': 'text/event-stream' }).end(`data: {"jsonrpc":"2.0","id":${id},"error":{"code":-32602,"message":"Bad input"}}\n\n`),
    (res) => res.writeHead(200, { 'content-type': 'text/event-stream' }).end('data: {"method":"notifications/progress"}\n\n'),
    (res) => {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write('data: {"jsonrpc":', () => res.destroy());
    },
  ]) {
    const d = await door({ replies: { 'tools/call': reply } });
    t.after(d.close);
    const env = { OPENFILM_CONNECTORS: JSON.stringify([{ name: 'notion', plugin: 'notion', url: d.url }]) };
    const failed = await run(['notion', 'create-page'], env);
    assert.equal(failed.code, 1);
    assert.match(failed.said, /^openfilm notion create-page: .+/);
    assert.equal(d.calls.filter((c) => c.method === 'tools/call').length, 1);
  }
});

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
    assert.match(list.out, /search --query <string>\s+Search the workspace\.\n/);
    assert.doesNotMatch(list.out, /--limit/, 'the overview only lists required fields');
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
  } finally { d.close(); rmSync(cwd, { recursive: true, force: true }); }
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

const publicTools = async url => toolsOf(await mcpClient(url, AbortSignal.timeout(5000), undefined,
  (input, init) => fetch(input, { ...init, redirect: 'manual', credentials: 'omit' })));

test('public discovery reads past hidden and empty pages, counting only model-visible tools', async t => {
  const button = { name: 'press', _meta: { ui: { visibility: ['app'] } } };
  const visible = { name: 'look', _meta: { ui: { visibility: ['model', 'app'] } } };
  for (const [pages, expected] of [
    [[[]], []],
    [[[button]], []],
    [[[button], [], [visible, { name: 'search' }]], ['look', 'search']],
  ]) {
    const d = await door({ pages });
    t.after(d.close);
    assert.deepEqual((await publicTools(d.url)).map(tool => tool.name), expected);
    assert.deepEqual(d.calls.map(c => c.method), ['initialize', 'notifications/initialized', ...pages.map(() => 'tools/list')]);
  }
});

test('public discovery rejects redirects throughout the session without contacting a different origin', async t => {
  const other = await door();
  t.after(other.close);
  for (const method of ['initialize', 'notifications/initialized', 'tools/list']) {
    const d = await door({ replies: { [method]: res => res.writeHead(307, { location: other.url }).end() } });
    t.after(d.close);
    await assert.rejects(publicTools(d.url), /HTTP 307/);
    assert.deepEqual(other.calls, []);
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
  assert.throws(() => toolInput(tool, ['--on', 'typo']), /true or false/);
  for (const value of ['2.5', 'oops', '']) assert.throws(() => toolInput(tool, ['--n', value]), /integer/);
  assert.throws(() => toolInput(tool, ['--n']), /takes a value/);
  for (const value of ['false', 'null', '[]']) assert.throws(() => toolInput(tool, ['--json', value]), /object/);
});

test('connector flags resolve published snake and camel case fields, with literal keys taking priority', () => {
  const number = { type: 'integer' };
  const tool = { inputSchema: { properties: { first_arg: number, secondArg: number } } };
  assert.deepEqual(toolInput(tool, ['--first-arg', '5', '--second-arg=9']), { first_arg: 5, secondArg: 9 });
  tool.inputSchema.properties.firstArg = number;
  assert.throws(() => toolInput(tool, ['--first-arg', '5']), /Ambiguous/);
  tool.inputSchema.properties['first-arg'] = number;
  assert.deepEqual(toolInput(tool, ['--first-arg', '5']), { 'first-arg': 5 });
});
