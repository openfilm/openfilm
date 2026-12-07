import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { pluginCommand, runPluginCommand } from '../../packages/openfilm/src/plugin-commands.mjs';
import { setPluginOn } from '../../packages/openfilm/src/plugins.mjs';
import { allowProjectSkill, listSkills, setSkillOn } from '../../packages/openfilm/src/skills.mjs';

/** A plugin folder: a SKILL.md, a package.json with `bin`, and its files. */
const plugin = (dir, name, bin, files = {}) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: A tool\n---\n\nSteps.\n`);
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, bin }));
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return dir;
};

const places = () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'of-plugin-commands-')));
  const where = { home: join(root, 'home'), mine: join(root, 'mine'), official: join(root, 'official'), cwd: join(root, 'film') };
  for (const dir of Object.values(where)) mkdirSync(dir, { recursive: true });
  writeFileSync(join(where.cwd, 'film.html'), '<!doctype html>');
  return { root, where };
};

test('openfilm <plugin> <command> names a command a plugin brings', () => {
  const { root, where } = places();
  const folder = plugin(join(where.mine, 'outline'), 'outline', { list: 'bin/list.mjs', count: 'bin/count.mjs' }, { 'bin/list.mjs': '', 'bin/count.mjs': '' });
  const found = pluginCommand(['outline', 'list', '--long', 'a b'], where);
  assert.deepEqual([found.command, found.file, found.rest, found.project], ['list', join(folder, 'bin/list.mjs'), ['--long', 'a b'], where.cwd]);
  /* by its uid too; and from a folder that is no project */
  assert.equal(pluginCommand(['local/outline', 'count'], { ...where, cwd: root }).project, null);
  /* a name that is no plugin's with commands: not ours to answer */
  assert.equal(pluginCommand(['nothing', 'list'], where), null);
  assert.equal(pluginCommand([], where), null);
  plugin(join(where.mine, 'words'), 'words', undefined);
  assert.equal(pluginCommand(['words', 'list'], where), null);
  /* no command, or one it does not have: its commands are said */
  const none = pluginCommand(['outline'], where), wrong = pluginCommand(['outline', 'nope'], where), help = pluginCommand(['outline', '--help'], where);
  assert.equal(none.status, 2);
  assert.match(none.error, /^Its commands: `openfilm outline list`, `openfilm outline count`\. `openfilm skill local\/outline` says what each does\.$/);
  assert.equal(wrong.status, 2);
  assert.match(wrong.error, /^The outline skill has no command nope\. Its commands: /);
  assert.equal(help.status, 0);
  assert.match(help.error, /^Its commands: /);
  rmSync(root, { recursive: true, force: true });
});

test('a plugin with one command named after it is run as openfilm <plugin>', () => {
  const { root, where } = places();
  const folder = plugin(join(where.mine, 'denoise'), 'denoise', 'run.mjs', { 'run.mjs': '' });
  const found = pluginCommand(['denoise', 'take.wav', '--strong'], where);
  assert.deepEqual([found.command, found.file, found.rest], ['denoise', join(folder, 'run.mjs'), ['take.wav', '--strong']]);
  rmSync(root, { recursive: true, force: true });
});

test('a plugin that is off runs nothing, and two of one name are told apart', () => {
  const { root, where } = places();
  plugin(join(where.mine, 'outline'), 'outline', { list: 'list.mjs' }, { 'list.mjs': '' });
  setSkillOn('local/outline', false, where.home);
  const off = pluginCommand(['outline', 'list'], where);
  assert.equal(off.status, 1);
  assert.match(off.error, /^The outline skill is off: the person turns it on under Mine in Community \(the button beside the chat's "\+"\)\.$/);
  /* one with a surface is a plugin, and is said to be */
  plugin(join(where.mine, 'board'), 'board', { list: 'list.mjs' }, { 'list.mjs': '', 'index.html': '<p>' });
  setSkillOn('local/board', false, where.home);
  assert.match(pluginCommand(['board', 'list'], where).error, /^The board plugin is off: the person turns it on under Mine in Community \(the button beside the chat's "\+"\)\.$/);
  setSkillOn('local/outline', true, where.home);
  assert.equal(pluginCommand(['outline', 'list'], where).command, 'list');
  /* the project brings one of the same name */
  plugin(join(where.cwd, 'skills', 'outline'), 'outline', { list: 'list.mjs' }, { 'list.mjs': '' });
  const two = pluginCommand(['outline', 'list'], where);
  assert.equal(two.status, 2);
  assert.match(two.error, /^Two are named outline: say which, `openfilm local\/outline` or `openfilm project\/outline`\.$/);
  /* a project's own runs nothing until allowed in the project (src/skills.mjs projectSkillAllowed) */
  assert.match(pluginCommand(['project/outline', 'list'], where).error, /^The outline skill comes with this project and is not allowed yet/);
  allowProjectSkill(listSkills({ project: where.cwd, mine: where.mine, official: where.official }).find((k) => k.uid === 'project/outline'), where.cwd, true, where.home);
  assert.equal(pluginCommand(['project/outline', 'list'], where).plugin.source, 'project');
  rmSync(root, { recursive: true, force: true });
});

test('running one gives it its words, the project, its own folder and how openfilm is typed; its status is its own', async () => {
  const { root, where } = places();
  const folder = plugin(join(where.mine, 'outline'), 'outline', { list: 'list.mjs', fail: 'fail.mjs' }, {
    /* outside the repository, the kernel by its name: the OpenFilm running it (src/kernel-names.mjs) */
    'list.mjs': `import { writeFileSync } from 'node:fs';\nimport { UsageError } from 'openfilm/plugin-command';\nwriteFileSync(process.env.OUT, JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(), project: process.env.OPENFILM_PROJECT, plugin: process.env.OPENFILM_PLUGIN, run: process.env.OPENFILM_RUN, kernel: typeof UsageError }));\n`,
    'fail.mjs': 'process.exit(3);\n',
  });
  const out = join(root, 'out.json');
  process.env.OUT = out;
  const said = [];
  try {
    assert.equal(await runPluginCommand(['outline', 'list', '--long', 'a b'], 'npx openfilm', (line) => said.push(line), { ...where, stdio: 'ignore' }), 0);
    assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), { args: ['--long', 'a b'], cwd: where.cwd, project: where.cwd, plugin: folder, run: 'npx openfilm', kernel: 'function' });
    assert.equal(await runPluginCommand(['outline', 'fail'], 'openfilm', (line) => said.push(line), { ...where, stdio: 'ignore' }), 3);
    assert.deepEqual(said, []);
    /* what cannot be run is said, with how it was typed */
    assert.equal(await runPluginCommand(['outline', 'nope'], 'openfilm', (line) => said.push(line), where), 2);
    assert.match(said[0], /^openfilm outline: The outline skill has no command nope\. /);
    assert.equal(await runPluginCommand(['nothing'], 'openfilm', (line) => said.push(line), where), null);
  } finally { delete process.env.OUT; }
  rmSync(root, { recursive: true, force: true });
});

test('a running plugin owns one Windows SIGINT listener and releases it on completion or spawn failure', async () => {
  const { root, where } = places();
  plugin(join(where.mine, 'waiting'), 'waiting', 'wait.mjs', { 'wait.mjs': 'setTimeout(() => {}, 100);\n' });
  const unrelated = () => {};
  process.on('SIGINT', unrelated);
  const before = process.listeners('SIGINT');
  const waiting = process.platform === 'win32' ? 1 : 0;
  let running;
  try {
    const completion = running = runPluginCommand(['waiting'], 'openfilm', () => {}, { ...where, stdio: 'ignore' });
    assert.equal(process.listenerCount('SIGINT'), before.length + waiting);
    assert.equal(await completion, 0);
    assert.deepEqual(process.listeners('SIGINT'), before);

    const said = [];
    const failure = running = runPluginCommand(['waiting'], 'openfilm', (line) => said.push(line), { ...where, cwd: join(root, 'missing'), stdio: 'ignore' });
    assert.equal(process.listenerCount('SIGINT'), before.length + waiting);
    assert.equal(await failure, 1);
    assert.match(said[0], /it could not be run:/);
    assert.deepEqual(process.listeners('SIGINT'), before);
  } finally { await running; process.removeListener('SIGINT', unrelated); rmSync(root, { recursive: true, force: true }); }
});

test('the Windows wait listener consumes only the first SIGINT', { skip: process.platform !== 'win32' }, async () => {
  const { root, where } = places();
  plugin(join(where.mine, 'waiting'), 'waiting', 'wait.mjs', { 'wait.mjs': 'setTimeout(() => {}, 100);\n' });
  const before = process.listeners('SIGINT');
  const completion = runPluginCommand(['waiting'], 'openfilm', () => {}, { ...where, stdio: 'ignore' });
  try {
    assert.equal(process.listenerCount('SIGINT'), before.length + 1);
    // This checks listener ownership, not native console delivery. Do not emit a second signal in the test runner.
    process.emit('SIGINT');
    assert.deepEqual(process.listeners('SIGINT'), before);
    assert.equal(await completion, 0);
    assert.deepEqual(process.listeners('SIGINT'), before);
  } finally { await completion; rmSync(root, { recursive: true, force: true }); }
});

test('a plugin command waits for its inherited streams to close and keeps the plugin exit status', async () => {
  const { root, where } = places();
  const marker = join(root, 'streams-closed');
  const descendant = `import { writeFileSync } from 'node:fs'; setTimeout(() => writeFileSync(${JSON.stringify(marker)}, 'done'), 200); process.send('ready');`;
  plugin(join(where.mine, 'streams'), 'streams', 'run.mjs', {
    // A Windows child must be detached to outlive its parent. Keep its inherited output pipes open either way.
    // Wait for the actual program, rather than just CreateProcess, before testing the parent's close boundary.
    'run.mjs': `import { spawn } from 'node:child_process';\nconst child = spawn(process.execPath, ['--input-type=module', '-e', ${JSON.stringify(descendant)}], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], detached: process.platform === 'win32', windowsHide: true });\nchild.once('message', () => process.exit(3));\nchild.once('error', (error) => { console.error(error); process.exit(4); });\n`,
  });
  try {
    assert.equal(await runPluginCommand(['streams'], 'openfilm', () => {}, { ...where, stdio: ['ignore', 'pipe', 'pipe'] }), 3);
    assert.equal(readFileSync(marker, 'utf8'), 'done');
  } finally {
    // Even an unfixed host must let this test's descendant finish before its temporary directory is removed.
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      try { readFileSync(marker); break; } catch { await delay(20); }
    }
    rmSync(root, { recursive: true, force: true });
  }
});
