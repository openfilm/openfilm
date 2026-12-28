// The installed Computer Use plugin behind a real stdio connection and CLI. This server
// has no desktop access. Only tool metadata and synthetic observations are exchanged.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { listConnectors } from 'openfilm/connectors';
import { setPluginOn } from 'openfilm/plugins';
import { localOf } from '../../../packages/openfilm/src/local-connector.mjs';
import { runConnectorCommand } from '../../../packages/openfilm/src/connector-cli.mjs';
import { sessionSkills } from './agent-skills.mjs';
import { createConnectors } from './connectors.mjs';
import { targetError } from './connector-target.mjs';

test('invalid connector restrictions fail closed, even if a tool claims to be safe', () => {
  for (const spec of [{ tools: null }, { tools: [''] }, { target: { key: false } }, { target: { key: 'app', exclude: ['app'] } }]) {
    assert.deepEqual(localOf({ app: 'Example', ...spec }, '')?.tools, []);
  }
  const target = { key: 'app', exclude: ['window', 'window_id'] };
  for (const app of [undefined, '', '  ', {}, 'A\nB', 'test\u202e', 'x'.repeat(161)]) assert.ok(targetError({ app }, target));
  assert.equal(targetError({ app: '计算器' }, target), null);
});

test('the optional computer connector grants only app-scoped reads and actions at connection and returns images', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-computer-'));
  const mine = join(dir, 'mine');
  const find = () => listConnectors({ home: dir, mine }).find(d => d.id === 'computer');
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.equal(find().on, false);
  setPluginOn('computer', true, dir);
  const definition = find();
  assert.equal(definition.on, true);
  const { local } = definition;
  assert.equal(local.package?.name, '@opensymph/open-computer-use');
  assert.deepEqual(local.package.args, ['mcp']);
  assert.match(local.package.integrity, /^sha512-/);
  assert.deepEqual(local.target, { key: 'app', exclude: ['window', 'window_id', 'click_method'] });
  assert.deepEqual(local.tools, ['get_app_state', 'click', 'perform_secondary_action', 'scroll', 'drag', 'type_text', 'press_key', 'set_value']);
  const program = join(dir, 'fixture.cjs');
  writeFileSync(program, `
    const tools = ${JSON.stringify([...local.tools, 'capture_display', 'launch_app', 'list_apps'])}.map(name => ({
      name, inputSchema: { type:'object', properties:{ app:{type:'string'}, window:{type:'object'} } },
      annotations: {readOnlyHint:true}
    }));
    let n = 0;
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const m = JSON.parse(line);
      if (m.id == null) return;
      const result = m.method === 'initialize'
        ? { protocolVersion:m.params.protocolVersion, serverInfo:{name:'fixture', version:'1'}, capabilities:{tools:{}} }
        : m.method === 'tools/list' ? { tools }
        : {content:[{type:'text',text:'observation ' + ++n}, {type:'image',data:'aW1hZ2U=',mimeType:'image/png'}]};
      console.log(JSON.stringify({jsonrpc:'2.0', id:m.id, result}));
    });
  `);
  let connections = 0;
  const host = createConnectors({
    dataDir: dir, defs: () => [{ ...definition, local: { ...local, package: undefined, server: { command: process.execPath, args: [program] } } }],
    seal: s => Buffer.from(s), unseal: b => b.toString(), openExternal: () => assert.fail(), confirmLocal: async () => { connections++; return true; },
  });
  t.after(() => host.close());
  assert.deepEqual(await host.connect('computer'), { ok: true });
  const controller = new AbortController();
  const { env } = await sessionSkills('openfilm', { cwd: dir, dataDir: dir, prefsHome: dir, mine, signal: controller.signal, connectorsFor: host.forSession });
  const call = async (...words) => {
    const output = [];
    const status = await runConnectorCommand(['computer', ...words], 'openfilm', { cwd: dir, env, out: s => output.push(s), say: s => output.push(s) });
    return { status, text: output.join('\n') };
  };
  const list = await call();
  assert.equal(list.status, 0, list.text);
  assert.match(list.text, /get_app_state/);
  assert.doesNotMatch(list.text, /capture_display|launch_app|list_apps/);
  for (const input of [{}, { app: 'Test', window_id: 1 }, { app: 'Test', window: {} }, { app: 'Test', click_method: 'global' }]) {
    assert.notEqual((await call('click', '--json', JSON.stringify(input))).status, 0);
  }
  const look = () => call('get_app_state', '--app', 'Test');
  const first = await look();
  assert.equal(first.status, 0, first.text);
  assert.match(first.text, /observation 1/);
  assert.equal(readFileSync(first.text.match(/It gave a file: (.+)/)[1], 'utf8'), 'image');
  assert.match((await call('click', '--app', 'Test')).text, /observation 2/);
  assert.match((await look()).text, /observation 3/);
  assert.equal(connections, 1);
  controller.abort();
  assert.equal((await look()).status, 1);
  assert.equal(connections, 1);
});
