import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { localOf } from './local-connector.mjs';
import { readMcpServers } from './plugin-manifest.mjs';

test('a local connector runs its setup and server scripts unpacked beside app.asar', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'OpenFilm app ')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const override = process.env.OPENFILM_PLUGINS;
  delete process.env.OPENFILM_PLUGINS;
  t.after(() => { if (override === undefined) delete process.env.OPENFILM_PLUGINS; else process.env.OPENFILM_PLUGINS = override; });
  // Electron sees the package in the archive. External programs can only read the unpacked files.
  const pkg = join('node_modules', 'openfilm');
  const src = join(root, 'app.asar', pkg, 'src');
  const plugins = join(root, 'app.asar.unpacked', pkg, 'plugins');
  const folder = join(plugins, 'scene');
  mkdirSync(src, { recursive: true });
  mkdirSync(join(root, 'app.asar', pkg, 'plugins'));
  mkdirSync(folder, { recursive: true });
  for (const name of ['plugins-dir.mjs', 'node-program.mjs']) copyFileSync(new URL(name, import.meta.url), join(src, name));
  writeFileSync(join(folder, 'mcp.json'), JSON.stringify({ mcpServers: {
    scene: { type: 'stdio', command: 'python', args: ['${PLUGIN_ROOT}/server.py'] },
  } }));
  for (const name of ['setup.py', 'server.py']) writeFileSync(join(folder, name), '# fixture');
  const { pluginsDir } = await import(pathToFileURL(join(src, 'plugins-dir.mjs')).href);
  assert.equal(pluginsDir(), plugins);
  const plugin = join(pluginsDir(), 'scene');
  const local = localOf({ app: 'Scene', setup: [['${APP}', '${PLUGIN_ROOT}/setup.py']] }, plugin);
  const server = readMcpServers(plugin)?.scene;
  const setup = local?.setup?.[0]?.at(-1);
  const script = server?.args?.at(-1);
  assert.ok(setup && readFileSync(setup).length);
  assert.ok(script && readFileSync(script).length);
  process.env.OPENFILM_PLUGINS = join(root, 'custom');
  assert.equal(pluginsDir(), process.env.OPENFILM_PLUGINS);
});
