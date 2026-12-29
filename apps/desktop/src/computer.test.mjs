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
import { targetOf, targetPolicyValid } from './computer-target.mjs';
import { targetError, targetTools } from './connector-target.mjs';

test('invalid connector restrictions fail closed, even if a tool claims to be safe', () => {
  for (const spec of [{ tools: null }, { tools: [''] }, { target: { key: false } }, { target: { key: 'app', scope: 'wildcard' } }, { target: { key: 'app', exclude: ['app'] } }]) {
    assert.deepEqual(localOf({ app: 'Example', ...spec }, '')?.tools, []);
  }
  const target = { key: 'app', exclude: ['window', 'window_id'] };
  for (const app of [undefined, '', '  ', {}, 'A\nB', 'test\u202e', 'x'.repeat(161)]) assert.ok(targetError({ app }, target));
  assert.equal(targetError({ app: '计算器' }, target), null);
});

test('only the built-in Linux connector can use the native, element-only accessibility service', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-native-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  setPluginOn('computer', true, dir);
  const def = listConnectors({ home: dir, mine: join(dir, 'mine') }).find(d => d.id === 'computer');
  assert.equal(targetPolicyValid(def, 'linux'), true);
  assert.equal(targetPolicyValid({ ...def, external: true }, 'linux'), false);
  assert.equal(targetPolicyValid({ ...def, id: 'another' }, 'linux'), false);
  const target = targetOf(def, 'linux');
  const tools = targetTools(target.native.tools, target);
  assert.deepEqual(tools.map(t => t.name), ['get_app_state', 'click', 'set_value', 'perform_secondary_action']);
  const click = tools.find(t => t.name === 'click');
  assert.ok(targetError({ app: 'Test', x: 3, y: 4 }, target, click));
  assert.ok(targetError({ app: 'Test' }, target, click));
  assert.equal(targetError({ app: 'Test', element_index: 7000000000 }, target, click), null);
  const requested = [];
  const host = createConnectors({
    platform: 'linux', dataDir: dir, defs: () => [def], openExternal: () => assert.fail(),
    seal: s => Buffer.from(s), unseal: b => b.toString(), fetch: () => assert.fail(),
    confirmLocal: async request => { requested.push(request.app); return false; },
  });
  t.after(() => host.close());
  assert.equal((await host.connect('computer')).ok, false);
  assert.deepEqual(requested, ['AT-SPI 2']);
});

for (const platform of ['darwin', 'win32']) test(`one approval across a running app’s observations and actions (${platform})`, async (t) => {
  const bundle = platform === 'darwin' ? 'com.example.Test' : undefined;
  const executable = platform === 'win32' ? 'Test.exe' : undefined;
  const pid = 1234567;
  const canonical = bundle ?? executable ?? String(pid);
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
  assert.deepEqual(local.target, { key: 'app', exclude: ['window', 'window_id', 'click_method'], scope: 'application' });
  assert.deepEqual(local.tools, ['get_app_state', 'click', 'perform_secondary_action', 'scroll', 'drag', 'type_text', 'press_key', 'set_value']);
  const program = join(dir, 'fixture.cjs');
  writeFileSync(program, `
    const tools = ${JSON.stringify([...local.tools, 'capture_display', 'launch_app', 'list_apps'])}.map(name => ({
      name, inputSchema: { type:'object', properties:{ app:{type:'string'}, window:{type:'object'},
        click_method:{type:'string'}, input_method:{type:'string'}, x:{type:'number'}, y:{type:'number'}, element_index:{type:'string'} } },
      annotations: {readOnlyHint:true}
    }));
    let n = 0;
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const m = JSON.parse(line);
      if (m.id == null) return;
      const result = m.method === 'initialize'
        ? { protocolVersion:m.params.protocolVersion, serverInfo:{name:'fixture', version:'1'}, capabilities:{tools:{}} }
        : m.method === 'tools/list' ? { tools }
        : {content:[{type:'text',text:'observation ' + ++n + ' in ' + m.params.arguments.app +
          ' via ' + m.params.arguments.click_method + ' display ' + (process.env.DISPLAY === 'disabled' ? 'off' : 'on')}, {type:'image',data:'aW1hZ2U=',mimeType:'image/png'}]};
      console.log(JSON.stringify({jsonrpc:'2.0', id:m.id, result}));
    });
  `);
  let connections = 0;
  const approvals = [];
  const configured = { ...definition, local: { ...local, package: undefined, server: { command: process.execPath, args: [program] } } };
  const host = createConnectors({
    platform,
    resolveTarget: async query => query === 'Test' ? { name: 'Test', path: '/fixture', pid, started: '100', bundle, executable } : undefined,
    confirmTarget: async request => { approvals.push(request); return 'session'; },
    dataDir: dir, defs: () => [configured],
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
  for (const input of [{}, { app: 'Test', window_id: 1 }, { app: 'Test', window: {} }, { app: 'Test', click_method: 'global' }, { app: 'Test', app_id: 'Injected' }, { app: 'Te' }]) {
    assert.notEqual((await call('click', '--json', JSON.stringify(input))).status, 0);
  }
  if (platform === 'win32') assert.notEqual((await call('click', '--app', 'Test', '--input_method', 'global')).status, 0);
  assert.equal(approvals.length, 0);
  const look = () => call('get_app_state', '--app', 'Test');
  const first = await look();
  assert.equal(first.status, 0, first.text);
  assert.ok(first.text.includes(`observation 1 in ${canonical}`), first.text);
  const click = await call('click', '--app', 'Test', '--element_index', '7');
  assert.match(click.text, /observation 2/);
  assert.equal(readFileSync(first.text.match(/It gave a file: (.+)/)[1], 'utf8'), 'image');
  assert.match((await look()).text, /observation 3/);
  assert.equal(connections, 1);
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].target, 'Test');
  assert.equal(approvals[0].identity, bundle ?? `PID ${pid}`);
  assert.equal(approvals[0].tool, 'get_app_state');
  assert.equal(host.targets().length, 1);
  {
    // An older manifest must neither inherit this connection nor use its existing private endpoint.
    configured.local.target = { ...local.target, scope: undefined };
    assert.equal((await look()).status, 1);
    assert.deepEqual(host.targets(), []);
    assert.equal((await host.states())[0].connected, false);
    assert.equal((await host.connect('computer')).ok, false);
    configured.local.target = local.target;
    configured.local.tools = undefined;
    assert.equal((await host.connect('computer')).ok, false);
  }
  controller.abort();
  assert.deepEqual(host.targets(), []);
  assert.equal((await look()).status, 1);
  assert.equal(connections, 1);
});
