// A short-lived Node process exercises the report contract, never a licensed application.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inspector, localPath, readText, runEditor, versions } from './project-tools.mjs';

const spec = { id: 'sample', executable: 'Sample.exe', variable: 'SAMPLE_EDITOR',
  valid: (data) => Array.isArray(data.cuts), tools: [] };

function temp(t) {
  // The system's folder is a link on macOS: programs started there report its real path.
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'of-project-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('project paths are local and report sizes are bounded', async (t) => {
  const dir = temp(t);
  for (const path of ['x', '../x', null, '//host/path', '\\\\server\\share', dir + '\0x']) assert.throws(() => localPath(path));
  if (process.platform === 'win32') {
    for (const path of ['C:x', '\\temp\\scene', 'D:\\cache:stream']) assert.throws(() => localPath(path));
  }
  const file = join(dir, '镜头 1.txt');
  writeFileSync(file, '\uFEFFok');
  assert.equal(await readText(file, 5), 'ok');
  await assert.rejects(readText(file, 4), /at most/);
  await assert.rejects(readText(dir));
});

test('read_editor_report labels snapshots and rejects a different product, malformed and incomplete reports', async (t) => {
  const { call } = inspector(spec);
  const file = join(temp(t), '镜头 1.json');
  const read = () => call('read_editor_report', { file });
  for (const [text, e] of [['{', /Invalid/], ['{"connector":"other"}', /Expected/],
    ['{"connector":"sample"}', /Incomplete/], ['{"connector":"sample","error":"Failed load"}', /Failed load/]]) {
    writeFileSync(file, text);
    await assert.rejects(read(), e);
  }
  const report = { connector: 'sample', cuts: [1, 12] };
  writeFileSync(file, JSON.stringify(report));
  assert.deepEqual(await read(), { source: 'saved_report', file, report });
  await assert.rejects(call('read_editor_report', { file, extra: true }), /Invalid/);
  await assert.rejects(call('missing'), /Unknown/);
});

test('a file reader with no snapshot format advertises neither a batch program nor a report importer', async (t) => {
  const program = join(temp(t), 'Sample.exe');
  writeFileSync(program, '');
  const { tools, call } = inspector({ ...spec, paths: async () => [program], gui: name => name, report: false });
  assert.deepEqual(tools.map(tool => tool.name), ['editor_status']);
  const status = await call('editor_status');
  if (process.platform === 'win32') assert.equal(status.editor, program);
  assert.equal(status.batch, null);
  assert.equal(Object.hasOwn(status, 'script'), false);
  await assert.rejects(call('read_editor_report', { file: 'missing' }), /Unknown/);
});

test('each launch receives a unique report file that is removed after reading', async (t) => {
  const dir = temp(t);
  const signal = new AbortController().signal;
  const run = () => runEditor(spec, process.execPath, { args: ['-e',
    'const f = process.env.OPENFILM_REPORT; require("fs").writeFileSync(f, JSON.stringify({connector:"sample",cuts:[],f,where:process.cwd()}),{flag:"wx"})'],
    cwd: dir, env: { OPENFILM_REPORT: join(dir, 'old.json') } }, signal);
  const [a, b] = await Promise.all([run(), run()]);
  assert.notEqual(a.f, b.f);
  assert.equal(a.where, dir);
  assert.deepEqual(readdirSync(dir), []);
  await assert.rejects(readText(a.f), /ENOENT/);
  await assert.rejects(readText(b.f), /ENOENT/);
});

test('a missing report, non-zero exit, cancellation and timeout all fail closed', async () => {
  const abort = new AbortController();
  const run = (code, timeout) => runEditor(spec, process.execPath, { args: ['-e', code] }, abort.signal, timeout);
  await assert.rejects(run('process.exit(0)'), /without producing/);
  await assert.rejects(run('console.error("invalid scene"); process.exit(7)'), /invalid scene/);
  await assert.rejects(run('setTimeout(()=>{}, 9000)', 200), /timed out/);
  const active = run('setTimeout(()=>{}, 9000)');
  setTimeout(() => abort.abort(), 100);
  await assert.rejects(active, /cancel/i);
  await assert.rejects(run('process.exit(0)'), /abort/i);
});

test('installation discovery ignores files and orders versions numerically', async (t) => {
  const dir = temp(t);
  const first = mkdtempSync(join(dir, 'Editor 5.9-'));
  const last = mkdtempSync(join(dir, 'Editor 5.10-'));
  writeFileSync(join(dir, 'Editor 6.0'), '');
  assert.deepEqual(await versions(dir, 'Editor ', 'bin'), [join(last, 'bin'), join(first, 'bin')]);
});

test('a cancelled background program is ended with the program it started', { skip: process.platform !== 'win32' && 'Windows only' }, async (t) => {
  const file = join(temp(t), 'pid');
  const abort = new AbortController();
  const active = runEditor(spec, process.execPath, { args: ['-e',
    'const c = require("child_process").spawn(process.execPath, ["-e", "setTimeout(()=>{}, 20000)"]); require("fs").writeFileSync(process.argv[1], String(c.pid)); setTimeout(()=>{}, 20000)',
    file] }, abort.signal);
  let pid = 0;
  for (let i = 0; i < 250 && !pid; i++) { await new Promise((r) => setTimeout(r, 20)); try { pid = Number(readFileSync(file, 'utf8')); } catch { /* not yet */ } }
  abort.abort();
  await assert.rejects(active, /cancel/i);
  await new Promise((r) => setTimeout(r, 500));
  assert.throws(() => process.kill(pid, 0));
});
