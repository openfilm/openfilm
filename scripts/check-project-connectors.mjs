// End-to-end checks for local readers. Never starts an editor or writes to the input project.
// Pass a JSON file with one entry per connector: {"unity":{"project":"…","scene":"Assets/…"}}.
// Entries are the arguments for inspect_project or check_cache. Use --stress for 1,000 calls per entry.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';
import { createConnectors } from '../apps/desktop/src/connectors.mjs';
import { runConnectorCommand } from '../packages/openfilm/src/connector-cli.mjs';

const { values, positionals } = parseArgs({ options: { stress: { type: 'boolean' } }, allowPositionals: true });
assert.equal(positionals.length, 1, 'Usage: node scripts/check-project-connectors.mjs inputs.json [--stress]');
const inputs = JSON.parse(readFileSync(positionals[0], 'utf8').replace(/^\uFEFF/, ''));
const base = resolve(import.meta.dirname, '../.dev/connector-qa');
mkdirSync(base, { recursive: true });
const home = mkdtempSync(join(base, 'project-check-'));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  /^(PATH|PATHEXT|SYSTEMROOT|COMSPEC|WINDIR|NUMBER_OF_PROCESSORS|OS|SYSTEMDRIVE|ProgramData|ProgramFiles|LOCALAPPDATA|UE_ROOT|HFS|UNITY_EDITOR_PATH|UNREAL_EDITOR_CMD|HOUDINI_HYTHON|GODOT_HOME|GODOT_EDITOR|AFTER_EFFECTS_PATH|PREMIERE_PRO_EDITOR)$/i.test(k)));
Object.assign(env, { HOME: home, USERPROFILE: home, OPENFILM_HOME: home, TMP: home, TEMP: home });
process.env.OPENFILM_PLUGINS = resolve(import.meta.dirname, '../plugins');
const { listConnectors } = await import('../packages/openfilm/src/connector-list.mjs');
const defs = listConnectors({ home, mine: home });
const cli = resolve(import.meta.dirname, '../packages/openfilm/bin/openfilm.mjs');
const exec = promisify(execFile);
const results = {};
// Deliberately synthetic. These exercise the report importer, not the native APIs.
const examples = {
  'unreal-engine': { project: 'Demo.uproject', sequence: '/Game/Shot', frame_rate: { numerator: 24000, denominator: 1001 },
    camera_bindings: [], cuts: [] },
  unity: { unityVersion: '2022.3.0f1', scene: 'Assets/Scene.unity', cameras: [], directors: [], animators: [] },
  godot: { project: 'D:/Demo', scene: 'res://Shot.tscn', source: 'editor', editorVersion: '4.8',
    root: { name: 'Shot', type: 'Node3D' }, cameras: [], animationPlayers: [], warnings: [] },
  'after-effects': { source: 'editor', editorVersion: 'synthetic', project: null, layers: [],
    composition: { name: 'Shot', width: 1920, height: 1080, duration: 2, frameRate: 30, time: 0, activeCameraIndex: null } },
  'premiere-pro': null,
  houdini: { source: 'scene.hip', fps: 24, frameRange: [1, 48], nodes: [], cacheTemplates: [] },
};
const output = join(home, 'results.json');
console.log('Windows project checks', output);

async function check(id, args) {
  const tool = id === 'houdini' ? 'check_cache' : 'inspect_project';
  const native = ['after-effects', 'premiere-pro'].includes(id) ? null : id === 'unreal-engine' ? 'inspect_sequence' : 'inspect_scene';
  const adobeWrites = id === 'after-effects' ? ['create_shot', 'edit_shot', 'render_shot'] :
    id === 'premiere-pro' ? ['export_timeline'] : [];
  const def = defs.find((d) => d.id === id);
  assert.equal(realpathSync(def.local.folder), realpathSync(join(process.env.OPENFILM_PLUGINS, id)));
  const result = results[id] = { passed: false, nativeRun: false };
  let accept = false;
  const connectors = createConnectors({
    // Enable only this optional connector in the isolated test host.
    dataDir: home, defs: () => [{ ...def, on: true }], env: () => env, idleMs: 1500,
    seal: (s) => Buffer.from(s), unseal: (b) => b.toString(), openExternal: () => assert.fail('Unexpected browser'),
    confirmLocal: async (ask) => accept && ask.id === id && !ask.setup && !ask.installs,
  });
  const state = async () => (await connectors.states())[0];
  async function connect() {
    const attempt = await connectors.connect(id);
    assert.equal(attempt.ok, true, attempt.error);
    const doors = await connectors.forSession([{ name: id, plugin: id, type: 'stdio' }]);
    assert.equal(doors.length, 1);
    return { ...env, OPENFILM_CONNECTORS: JSON.stringify(doors) };
  }
  let session;
  async function run(name, data = {}, error) {
    const words = [id, name, '--json', JSON.stringify(data)];
    try {
      const { stdout } = await exec(process.execPath, [cli, ...words],
        { env: session, cwd: home, timeout: 25_000, maxBuffer: 5 << 20, windowsHide: true });
      assert.equal(error, undefined, 'An invalid invocation succeeded');
      return JSON.parse(stdout);
    } catch (e) {
      if (!error || e.code !== 1) throw e;
      assert.match(e.stdout + e.stderr, error);
    }
  }
  try {
    assert.equal((await connectors.connect(id)).ok, false);
    assert.equal((await state()).connected, false);
    accept = true;
    session = await connect();
    const offered = (await state()).tools;
    const names = id === 'premiere-pro' ? ['editor_status', tool, 'check_media', 'compare_edits'] :
      ['editor_status', 'read_editor_report', tool, native ?? 'inspect_scene'];
    const authoring = ['unreal-engine', 'unity', 'houdini', 'godot'].includes(id) ? ['create_project', 'open_editor', 'close_editor', 'create_shot',
      'edit_shot', 'inspect_shot', 'render_shot'] : adobeWrites;
    assert.deepEqual(offered.map((t) => t.name).sort(), [...names, ...authoring].sort());
    for (const t of offered) assert.equal(t.readOnly, t.name !== native && !authoring.includes(t.name));
    result.status = await run('editor_status');
    assert.equal(result.status.connector, id);
    result.offline = await run(tool, args);
    assert.ok(result.offline && typeof result.offline === 'object');
    if (id === 'after-effects') assert.equal(result.offline.source, 'aepx');
    else if (id !== 'houdini') assert.equal(result.offline.connector, id);
    else assert.equal(result.offline.expected, result.offline.present + result.offline.missing.length +
      result.offline.empty.length + result.offline.invalid.length);
    // A connection covers the named editor tools, including inspections that can run project code.
    const granted = offered.filter((t) => !t.readOnly).map((t) => t.name);
    // Reach the server's argument check without starting an editor or writing files.
    for (const action of granted) await run(action, { unexpected: true }, /invalid or missing arguments/i);
    await run(tool, { ...args, unexpected: true }, /invalid/i);
    if (id === 'premiere-pro') {
      const unchanged = await run('compare_edits', { before: args.file, after: args.file });
      assert.equal(unchanged.changed, false);
    } else {
      const foreign = join(home, 'foreign.json');
      writeFileSync(foreign, '{"connector":"other"}');
      await run('read_editor_report', { file: foreign }, /expected a report/i);
      const sample = join(home, id + ' 合成样例.json');
      const data = { connector: id, ...examples[id] };
      writeFileSync(sample, JSON.stringify(data));
      const snapshot = await run('read_editor_report', { file: sample });
      assert.equal(snapshot.source, 'saved_report');
      assert.deepEqual(snapshot.report, data);
      result.syntheticReportRead = true;
    }
    if (values.stress) {
      result.stress = [];
      for (const [parallel, count] of [[1, 40], [4, 240], [8, 720]]) {
        const times = [];
        for (let n = 0; n < count; n += parallel) {
          await Promise.all(Array.from({ length: parallel }, async (_, i) => {
            const lines = [];
            const start = performance.now();
            // Mix two result types so a crossed response cannot pass unnoticed.
            const status = (n + i) % 7 === 0;
            const code = await runConnectorCommand([id, status ? 'editor_status' : tool, '--json',
              JSON.stringify(status ? {} : args)], 'openfilm', { env: session, cwd: home, out: (line) => lines.push(line) });
            times.push(performance.now() - start);
            assert.equal(code, 0, lines.join('\n'));
            assert.deepEqual(JSON.parse(lines.join('\n')), status ? result.status : result.offline);
          }));
        }
        times.sort((a, b) => a - b);
        const p95 = Math.round(times[Math.ceil(times.length * .95) - 1]);
        result.stress.push({ parallel, count, p95, max: Math.round(times.at(-1)) });
      }
    }
    await delay(2200);
    assert.equal((await state()).running, false);
    assert.deepEqual(await run(tool, args), result.offline);
    connectors.disconnect(id);
    assert.equal((await state()).tools.length, 0);
    await run(tool, args, /connect|reach|sign|fetch/i);
    session = await connect();
    assert.deepEqual(await run(tool, args), result.offline);
    connectors.disconnect(id);
    assert.equal((await state()).connected, false);
    result.passed = true;
    console.log('PASS', id, result.status.mode, result.stress ?? []);
  } finally {
    await connectors.close();
  }
}

assert.ok(Object.keys(inputs).length);
for (const [id, args] of Object.entries(inputs)) {
  assert.ok(Object.hasOwn(examples, id));
  try { await check(id, args); } catch (e) {
    console.error(id, e.message);
    results[id] = { ...results[id], error: e.message };
    process.exitCode = 1;
  }
  writeFileSync(output, JSON.stringify(results, null, 2) + '\n');
}
