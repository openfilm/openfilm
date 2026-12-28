// Windows only. Use an open QA draft from check-cut-bridge.mjs. The official MCP program reports
// diagnostics and device information to Jianying. Never submit a creation task or access other drafts.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs, promisify } from 'node:util';
import { createConnectors } from '../apps/desktop/src/connectors.mjs';
import { osEnvironment } from '../apps/desktop/src/environment.mjs';
import { runConnectorCommand } from '../packages/openfilm/src/connector-cli.mjs';

const { positionals, values } = parseArgs({ allowPositionals: true, options: {
  stress: { type: 'boolean' }, render: { type: 'string', multiple: true }, connect: { type: 'boolean' },
} });
const [name] = positionals;
assert.ok(values.connect && positionals.length === 1 && /^(OF)?JY[0-9a-f]{6}$/.test(name),
  'Usage: node scripts/check-jianying-mcp.mjs <QA draft name> --connect [--stress] [--render 24] [--render 30]');
const rates = (values.render || []).map(Number);
assert.ok(rates.every(f => [24, 30].includes(f)) && rates.length <= 6);
const base = resolve(import.meta.dirname, '../.dev/connector-qa/cut-bridge');
mkdirSync(base, { recursive: true });
const home = mkdtempSync(join(base, 'mcp-'));
const id = 'jianying';
console.log('Output folder', home);
process.env.OPENFILM_PLUGINS = resolve(import.meta.dirname, '../plugins');
const { listConnectors } = await import('../packages/openfilm/src/connector-list.mjs');
const def = listConnectors({ home, mine: home }).find(d => d.id === id);
assert.equal(def?.local?.package?.name, '@capcut/jianying-mcp');
const env = { ...osEnvironment(), PATH: process.env.PATH, OPENFILM_HOME: home };
const host = createConnectors({
  dataDir: home, env: () => env, defs: () => [def], node: { command: process.execPath, env: {} },
  seal: value => Buffer.from(value), unseal: bytes => bytes.toString(),
  openExternal: () => { throw Error('Unexpected external request'); },
  confirmLocal: async q => q.id === id && !q.setup,
  confirm: async q => ['list_projects', 'get_jianying_state', 'export_video'].includes(q.tool) ? 'once' : 'no',
});
const report = { name, passed: false, exports: [], reads: [] };
const save = () => writeFileSync(join(home, 'report.json'), JSON.stringify(report, null, 2) + '\n');
const exec = promisify(execFile);
try {
  const attempt = await host.connect(id);
  assert.ok(attempt.ok, attempt.error);
  const doors = await host.forSession([{ name: id, plugin: id, type: 'stdio' }]);
  assert.equal(doors.length, 1);
  const session = { ...env, OPENFILM_CONNECTORS: JSON.stringify(doors) };
  const command = async (tool, data) => {
    const lines = [];
    const code = await runConnectorCommand([id, tool, '--json', JSON.stringify(data)], 'openfilm',
      { env: session, cwd: home, out: line => lines.push(line) });
    const result = JSON.parse(lines.join('\n'));
    if (code || result.error) throw Error(tool + ' failed (' + (result.code || code) + ')');
    return result;
  };
  async function lookup() {
    const data = await command('list_projects', { query: name, kind: 'editor' });
    assert.equal(data.totalMatched, 1);
    assert.equal(data.projects[0].draft_name, name);
    assert.ok(data.projects[0].project_id);
    return data.projects[0].project_id;
  }
  const projectId = await lookup();
  async function checkActive() {
    const data = await command('get_jianying_state', { kind: 'editor' });
    assert.ok(data.ready && data.projectId === projectId && data.projectName === name, 'Open the QA draft before testing');
    assert.deepEqual([data.preview?.width, data.preview?.height, data.preview?.durationUs], [1920, 1080, 2250000]);
  }
  await checkActive();
  for (const frameRate of rates) {
    await checkActive();
    const requestId = randomUUID();
    const title = name + '-' + frameRate + '-' + requestId.slice(0, 8);
    const args = { projectId, requestId, title, directory: home, confirmed: true, format: 'MP4', frameRate, resolution: '1080P' };
    const entry = { title, requestId, frameRate };
    report.exports.push(entry);
    save();
    const deadline = Date.now() + 120000;
    let result = await command('export_video', args);
    while (result.status === 'running' && Date.now() < deadline) {
      const beat = result.heartbeat;
      assert.equal(beat?.tool, 'export_video');
      assert.equal(beat.arguments?.projectId, projectId);
      assert.equal(beat.arguments?.requestId, requestId);
      assert.ok(Number.isFinite(beat.pollAfterMs) && beat.pollAfterMs >= 0 && beat.pollAfterMs <= 60000);
      await delay(Math.max(beat.pollAfterMs, 500));
      result = await command('export_video', args);
    }
    assert.equal(result.status, 'completed', result.code || result.status);
    const item = result.artifacts.find(a => a.kind === 'video' && a.status === 'ready');
    const file = join(home, title + '.mp4');
    assert.equal(realpathSync.native(item.path), realpathSync.native(file));
    assert.equal(statSync(file).size, item.bytes);
    const { stdout } = await exec('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file], { windowsHide: true });
    const streams = JSON.parse(stdout).streams;
    const video = streams.find(s => s.codec_type === 'video');
    assert.deepEqual([video.width, video.height, video.avg_frame_rate, Number(video.nb_frames)],
      [1920, 1080, frameRate + '/1', Math.round(2.25 * frameRate)]);
    assert.ok(streams.some(s => s.codec_type === 'audio' && s.channels === 2));
    entry.file = file;
    console.log('Rendered', title);
    save();
  }
  if (values.stress) {
    for (const [parallel, count] of [[1, 40], [4, 240], [8, 720]]) {
      const times = [];
      for (let i = 0; i < count; i += parallel) await Promise.all(Array.from({ length: parallel }, async (_, k) => {
        const start = performance.now();
        if ((i + k) % 5) assert.equal(await lookup(), projectId);
        else await checkActive();
        times.push(performance.now() - start);
      }));
      times.sort((a, b) => a - b);
      report.reads.push({ parallel, count, p95Ms: Math.round(times[Math.ceil(count * .95) - 1]), maxMs: Math.round(times.at(-1)) });
      console.log(report.reads.at(-1));
      save();
    }
  }
  report.passed = true;
} finally {
  save();
  await host.close();
}
