// node scripts/fixtures/check-hugging-face.mjs --live
// Anonymous public metadata only. Never connect the desktop app, sign in or start a Space.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { mcpClient, runConnectorCommand } from '../../packages/openfilm/src/connector-cli.mjs';

const id = 'hugging-face', name = 'hub_repo_details';
const expected = [
  { repo: 'openai/whisper-small', task: 'automatic-speech-recognition' },
  { repo: 'openai/clip-vit-base-patch32', task: 'zero-shot-image-classification' },
];
const args = { repo_ids: expected.map(m => m.repo), repo_type: 'model', operations: ['overview'] };

export function endpoint() {
  const manifest = JSON.parse(readFileSync(new URL('../../plugins/hugging-face/mcp.json', import.meta.url), 'utf8'));
  const server = manifest.mcpServers[id];
  assert.deepEqual(server, { type: 'streamable-http', url: 'https://huggingface.co/mcp' });
  return server.url;
}

export function readOnly(tools) {
  const matches = tools.filter(t => t.name === name);
  assert.equal(matches.length, 1);
  assert.equal(matches[0].annotations?.readOnlyHint, true);
  for (const key of Object.keys(args)) assert.ok(Object.hasOwn(matches[0].inputSchema.properties, key));
}

// Associate each task with its own heading. Two model names anywhere in a body
// would also match snippets, related results or swapped task labels.
export function overview(markdown) {
  const models = [];
  for (const line of markdown.split(/\r?\n/)) {
    const heading = /^#\s+(\S+)\s*$/.exec(line);
    if (heading) models.push({ repo: heading[1] });
    const task = /^-\s+\*\*Task:\*\*\s+(\S+)\s*$/.exec(line);
    if (task) {
      assert.ok(models.length && !models.at(-1).task);
      models.at(-1).task = task[1];
    }
  }
  assert.deepEqual(models, expected);
  return models;
}

async function live(url, report) {
  const cwd = mkdtempSync(join(tmpdir(), 'openfilm-hf-'));
  const env = { OPENFILM_CONNECTORS: JSON.stringify([{ plugin: id, name: id, url }]) };
  const cli = async json => {
    const lines = [], errors = [];
    const code = await runConnectorCommand([id, name, '--json', json], 'openfilm', {
      cwd, env, out: line => lines.push(line), say: line => errors.push(line),
    });
    return { code, text: lines.join('\n'), errors };
  };
  // Guard both product paths, including CLI discovery. The test is a standalone
  // process and restores fetch before returning. Only allow the fixed query.
  const request = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    assert.equal(input, url);
    assert.equal(init?.method, 'POST');
    const headers = new Headers(init.headers);
    assert.ok(!headers.has('authorization') && !headers.has('cookie') && !headers.has('x-api-key'));
    const body = JSON.parse(init.body);
    if (body.method === 'tools/call') {
      assert.deepEqual(body.params, { name, arguments: args });
      calls++;
    } else assert.ok(['initialize', 'notifications/initialized', 'tools/list'].includes(body.method));
    const signal = AbortSignal.any([init.signal, AbortSignal.timeout(25000)]);
    return request(input, { ...init, signal, redirect: 'error', credentials: 'omit' });
  };
  try {
    for (let round = 1; round <= 3; round++) {
      const row = { round, passed: false };
      report.rounds.push(row);
      const start = performance.now();
      let stage = 'discovery';
      try {
        const client = await mcpClient(url, AbortSignal.timeout(30000));
        const { tools } = await client.request('tools/list', {});
        readOnly(tools);
        row.tools = tools.length;
        row.readOnly = true;
        stage = 'mcp';
        const result = await client.request('tools/call', { name, arguments: args });
        assert.ok(!result.isError && result.content.every(c => c.type === 'text'));
        row.mcp = overview(result.content.map(c => c.text).join('\n'));
        row.mcpMs = Math.round(performance.now() - start);
        stage = 'malformed-json';
        const before = calls;
        const negative = await cli('{');
        assert.ok(negative.code === 2 && !negative.text && negative.errors.length && calls === before);
        row.negative = { code: negative.code, toolCalls: calls - before };
        stage = 'cli';
        const again = performance.now();
        const valid = await cli(JSON.stringify(args));
        assert.ok(valid.code === 0 && !valid.errors.length && calls === before + 1);
        row.cli = overview(valid.text);
        row.cliMs = Math.round(performance.now() - again);
        row.passed = true;
      } catch (error) {
        // Do not include raw responses, transport details or MCP session identifiers.
        row.failedAt = stage;
        row.status = Number(/HTTP (\d{3})/.exec(error.message)?.[1]) || undefined;
        row.reason = error.code === 'ERR_ASSERTION' ? 'contract' : 'request';
      }
    }
    report.calls = calls;
    report.passed = calls === 6 && report.rounds.every(r => r.passed);
  } finally {
    globalThis.fetch = request;
    rmSync(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { live: { type: 'boolean' } } });
  const url = endpoint();
  const report = { id, tool: name, mode: values.live ? 'anonymous-public-metadata' : 'offline',
    checkedAt: new Date().toISOString(), rounds: [], calls: 0 };
  if (values.live) await live(url, report);
  console.log(JSON.stringify(report, null, 2));
  if (values.live && !report.passed) process.exitCode = 1;
}
