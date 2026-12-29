import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { localOf, onDisk } from './local-connector.mjs';
import { readMcpServers } from './plugin-manifest.mjs';

test('in the installed app a plugin is read beside Studio, inside app.asar, and a local connector\'s own files are named where they were unpacked', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'OpenFilm app ')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const override = process.env.OPENFILM_PLUGINS;
  delete process.env.OPENFILM_PLUGINS;
  t.after(() => { if (override === undefined) delete process.env.OPENFILM_PLUGINS; else process.env.OPENFILM_PLUGINS = override; });
  // Studio and the plugins' code run from the archive: a plugin read from the unpacked copy would import a second
  // OpenFilm, with a write lock and a history of its own. Python, Blender and the app's own Node read no archive.
  const pkg = join('node_modules', 'openfilm');
  const src = join(root, 'app.asar', pkg, 'src');
  const plugins = join(root, 'app.asar', pkg, 'plugins');
  const folder = join(plugins, 'scene');
  const kept = join(root, 'app.asar.unpacked', pkg, 'plugins', 'scene');
  mkdirSync(src, { recursive: true });
  mkdirSync(folder, { recursive: true });
  mkdirSync(kept, { recursive: true });
  for (const name of ['plugins-dir.mjs', 'node-program.mjs']) copyFileSync(new URL(name, import.meta.url), join(src, name));
  writeFileSync(join(folder, 'mcp.json'), JSON.stringify({ mcpServers: {
    scene: { type: 'stdio', command: 'python', args: ['${PLUGIN_ROOT}/server.py'] },
  } }));
  for (const name of ['setup.py', 'server.py']) writeFileSync(join(kept, name), '# fixture');
  const { pluginsDir } = await import(pathToFileURL(join(src, 'plugins-dir.mjs')).href);
  assert.equal(pluginsDir(), plugins);
  const plugin = join(pluginsDir(), 'scene');
  const declared = localOf({ app: 'Scene', setup: [['${APP}', '${PLUGIN_ROOT}/setup.py']] }, plugin);
  const server = readMcpServers(plugin)?.scene;
  const local = onDisk({ ...declared, server, folder: plugin });
  assert.equal(local.folder, kept);
  assert.equal(local.setup[0][0], '${APP}');
  assert.ok(readFileSync(local.setup[0][1]).length);
  assert.ok(readFileSync(local.server.args.at(-1)).length);
  process.env.OPENFILM_PLUGINS = join(root, 'custom');
  assert.equal(pluginsDir(), process.env.OPENFILM_PLUGINS);
});
