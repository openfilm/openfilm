import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const PROGRAM = new URL('./node-program.mjs', import.meta.url).href;

test('Studio in app.asar starts the color ledger from the unpacked package', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-ledger-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const pkg = join('node_modules', 'openfilm');
  const src = join(root, 'app.asar', pkg, 'src');
  mkdirSync(join(src, 'i18n'), { recursive: true });
  for (const name of ['color-ledger-invoke.mjs', 'node-program.mjs', 'i18n/color-ledger.zh-CN.mjs']) {
    copyFileSync(new URL(name, import.meta.url), join(src, name));
  }
  const { resolveLedgerBinary } = await import(pathToFileURL(join(src, 'color-ledger-invoke.mjs')).href);
  const exe = process.platform === 'win32' ? 'openfilm-color-ledger.exe' : 'openfilm-color-ledger';
  assert.equal(resolveLedgerBinary({}), join(root, 'app.asar.unpacked', pkg, 'bin/color-ledger', `${process.platform}-${process.arch}`, exe));
  const override = join(root, 'custom', exe);
  assert.equal(resolveLedgerBinary({ OPENFILM_COLOR_LEDGER_BIN: override }), override);
});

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

test('the desktop sends built-in actions and their folder to its separate Node on disk', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'of-plugin-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const folder = join(root, 'app.asar', 'plugins', 'test');
  const unpacked = join(root, 'app.asar.unpacked', 'plugins', 'test');
  for (const path of [folder, unpacked]) {
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'action.mjs'), `export default (_, ctx) => ({
      lines: [${JSON.stringify(path)}, ctx.folder, process.env.OPENFILM_PLUGIN],
    });`);
  }
  const code = `
    Object.defineProperty(process.versions, 'electron', { value: '44.0.0' });
    const { runAction } = await import(${JSON.stringify(new URL('./actions.mjs', import.meta.url).href)});
    const action = { input: { type: 'object' }, folder: ${JSON.stringify(folder)},
      run: { file: ${JSON.stringify(join(folder, 'action.mjs'))}, export: 'default' } };
    for (const own of [true, false]) {
      const result = await runAction({ ...action, own }, {}, { apart: true });
      console.log(JSON.stringify(result.lines));
    }`;
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    env: { ...process.env, OPENFILM_NODE: process.execPath }, encoding: 'utf8',
  });
  assert.deepEqual(out.trim().split('\n').map(line => JSON.parse(line)), [[unpacked, unpacked, unpacked], [folder, folder, folder]]);
});
