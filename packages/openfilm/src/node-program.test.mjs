import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

const PROGRAM = new URL('./node-program.mjs', import.meta.url).href;

/* what a model's fetch, a model's run or a plugin's program is started with, from a process on Node or on Electron
   (the desktop app's Studio), with what it says it is in `env` */
const startedWith = (/** @type {boolean} */ electron, /** @type {Record<string, string>} */ env = {}) => {
  const code = `${electron ? "Object.defineProperty(process.versions, 'electron', { value: '44.0.0' });" : ''}
    const { nodeProgram } = await import(${JSON.stringify(PROGRAM)});
    const node = nodeProgram();
    process.stdout.write(JSON.stringify({ command: node.command, asNode: node.env.ELECTRON_RUN_AS_NODE ?? null,
      script: node.file('/Applications/OpenFilm.app/Contents/Resources/app.asar/node_modules/openfilm/src/local-run.mjs'),
      windows: node.file('C:\\\\OpenFilm\\\\resources\\\\app.asar\\\\node_modules\\\\openfilm\\\\src\\\\local-run.mjs'),
      elsewhere: node.file('/Users/me/app.asar.d/run.mjs') }));`;
  const base = { ...process.env, ...env };
  delete base.OPENFILM_NODE;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { env: { ...base, ...env }, encoding: 'utf8' }));
};

test('the installed desktop app: its own Node, never the app run as Node, reading what it unpacked beside app.asar', () => {
  const started = startedWith(true, { OPENFILM_NODE: '/Applications/OpenFilm.app/Contents/Resources/runtime/node/node', ELECTRON_RUN_AS_NODE: '1' });
  assert.equal(started.command, '/Applications/OpenFilm.app/Contents/Resources/runtime/node/node');
  assert.equal(started.asNode, null, 'nothing it starts runs Electron as Node');
  assert.equal(started.script, '/Applications/OpenFilm.app/Contents/Resources/app.asar.unpacked/node_modules/openfilm/src/local-run.mjs');
  assert.equal(started.windows, 'C:\\OpenFilm\\resources\\app.asar.unpacked\\node_modules\\openfilm\\src\\local-run.mjs');
  assert.equal(started.elsewhere, '/Users/me/app.asar.d/run.mjs');
});

test("from source, Electron's development build runs as Node, not as the app again (Install did nothing in the desktop app)", () => {
  const started = startedWith(true);
  assert.equal(started.command, process.execPath);
  assert.equal(started.asNode, '1');
  assert.equal(started.script, '/Applications/OpenFilm.app/Contents/Resources/app.asar/node_modules/openfilm/src/local-run.mjs');
});

test('on Node, this Node, and nothing it starts runs Electron as Node', () => {
  const started = startedWith(false, { ELECTRON_RUN_AS_NODE: '1' });
  assert.equal(started.command, process.execPath);
  assert.equal(started.asNode, null);
});

/* what Studio runs (its server, the plugins' server code and libraries) starts Node programs on OpenFilm's Node, never
   with child_process.fork() or this process's program: in the installed desktop app Studio runs on Electron, whose
   RunAsNode fuse is off, so fork() is refused ("child_process.fork() is not supported when the runAsNode fuse is
   disabled") and process.execPath is the app itself. 0.5.0's renders and editing-software exports failed so. What only
   the `openfilm` command runs (on Node: its plugin commands, `openfilm studio`'s supervisor, doctor) may use this Node. */
test("Studio's code starts no Node program with fork() or as this process's program", async () => {
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join, relative } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  const commandOnly = new Set(['packages/openfilm/src/plugin-commands.mjs', 'packages/openfilm/studio/server/main.mjs', 'packages/openfilm/src/doctor.mjs', 'packages/openfilm/src/node-program.mjs']);
  const roots = ['packages/openfilm/src', 'packages/openfilm/studio/server', ...readdirSync(join(repo, 'plugins')).flatMap((p) => [`plugins/${p}/server`, `plugins/${p}/lib`])];
  /** @type {string[]} */
  const found = [];
  const walk = (/** @type {string} */ dir) => {
    let names;
    try { names = readdirSync(join(repo, dir)); } catch { return; }
    for (const name of names) {
      const path = `${dir}/${name}`;
      if (name === 'node_modules' || name === 'dist') continue;
      if (statSync(join(repo, path)).isDirectory()) { walk(path); continue; }
      if (!/\.(mjs|js|cjs|ts)$/.test(name) || /\.test\.|\.d\.ts$/.test(name) || commandOnly.has(path)) continue;
      const text = readFileSync(join(repo, path), 'utf8');
      for (const [i, line] of text.split('\n').entries()) {
        if (/^\s*(\*|\/\/)/.test(line)) continue;
        if (/\bimport\s*\{[^}]*\bfork\b[^}]*\}\s*from\s*['"]node:child_process['"]/.test(line) || /\b(spawn|spawnSync|execFile|execFileSync|fork)\(\s*process\.execPath\b/.test(line)) {
          found.push(`${relative(repo, join(repo, path))}:${i + 1}`);
        }
      }
    }
  };
  for (const root of roots) walk(root);
  assert.deepEqual(found, [], 'start it with nodeProgram() (node-program.mjs), as plugins/film/server/render-process.mjs does');
});
