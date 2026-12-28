import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { claudeEnvFile, commandScript, commandScriptWindows, installOpenfilmCommand, installOutsideCommand, openfilmCommand } from './openfilm-command.mjs';

test("the openfilm command alone has the app's ffmpeg first and its browser; the agent's PATH is left as it is", () => {
  const node = { command: '/app/node', env: {} };
  const sh = commandScript(node, '/app/openfilm.mjs', { ffmpeg: '/app/ffmpeg', env: { PLAYWRIGHT_BROWSERS_PATH: '/app/pw' } });
  assert.match(sh, /^#!\/bin\/sh\n/);
  assert.match(sh, /PLAYWRIGHT_BROWSERS_PATH='\/app\/pw' PATH='\/app\/ffmpeg':"\$PATH" OPENFILM_NO_UPDATE_CHECK=1 exec '\/app\/node' '\/app\/openfilm.mjs' "\$@"\n$/);
  assert.doesNotMatch(commandScript(node, '/c'), /PATH=/);
  const cmd = commandScriptWindows({ command: 'C:\\app\\node.exe', env: {} }, 'C:\\app\\openfilm.mjs', { ffmpeg: 'C:\\app\\ffmpeg', env: { PLAYWRIGHT_BROWSERS_PATH: 'C:\\pw' } });
  assert.match(cmd, /setlocal\r\nset "PLAYWRIGHT_BROWSERS_PATH=C:\\pw"\r\nset "PATH=C:\\app\\ffmpeg;%PATH%"\r\nset OPENFILM_NO_UPDATE_CHECK=1\r\n"C:\\app\\node.exe" /);
});

test("the installed app's command runs on its own Node, never on the app run as Node; from source, on Electron as Node", () => {
  assert.doesNotMatch(commandScript({ command: '/OpenFilm.app/Contents/Resources/runtime/node/node', env: {} }, '/c'), /ELECTRON_RUN_AS_NODE/);
  assert.doesNotMatch(commandScriptWindows({ command: 'C:\\OpenFilm\\resources\\runtime\\node\\node.exe', env: {} }, 'C:\\c'), /ELECTRON_RUN_AS_NODE/);
  assert.match(commandScript({ command: '/Electron Helper', env: { ELECTRON_RUN_AS_NODE: '1' } }, '/c'), /ELECTRON_RUN_AS_NODE='1' OPENFILM_NO_UPDATE_CHECK=1 exec '\/Electron Helper' '\/c' "\$@"\n$/);
  assert.match(commandScriptWindows({ command: 'C:\\electron.exe', env: { ELECTRON_RUN_AS_NODE: '1' } }, 'C:\\c'), /set "ELECTRON_RUN_AS_NODE=1"\r\nset OPENFILM_NO_UPDATE_CHECK=1\r\n/);
});

test('the installed command prints itself as the agent types it (OPENFILM_RUN, set by its session), and runs by its whole path, a space in it too', { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm app '));
  try {
    /* stands in for the app's Node: says what the CLI would be run with */
    const node = join(dir, 'node');
    writeFileSync(node, '#!/bin/sh\nprintf %s "$OPENFILM_RUN"\n');
    chmodSync(node, 0o755);
    const bin = installOpenfilmCommand(dir, { node: { command: node, env: {} } });
    const env = (run) => ({ ...process.env, OPENFILM_RUN: run });
    assert.equal(execFileSync(join(bin, 'openfilm'), { encoding: 'utf8', env: env('openfilm') }), 'openfilm', 'by its name, for an agent whose PATH has it first');
    assert.equal(execFileSync('/bin/sh', ['-c', `${openfilmCommand(bin)} --version`], { encoding: 'utf8', env: env(openfilmCommand(bin)) }), openfilmCommand(bin), 'runs as the agent types it');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("an agent outside the app runs the app's command by its path: with its ffmpeg and home, naming itself so, and told when the app is gone", { skip: process.platform === 'win32' }, () => {
  const home = mkdtempSync(join(tmpdir(), "openfilm mia's home "));
  try {
    const node = join(home, 'node');
    writeFileSync(node, '#!/bin/sh\nprintf "%s|%s|%s|%s" "$OPENFILM_RUN" "$OPENFILM_HOME" "${PATH%%:*}" "$2"\n');
    chmodSync(node, 0o755);
    const file = installOutsideCommand(home, { node: { command: node, env: {} }, ffmpeg: '/app/ffmpeg', env: { OPENFILM_HOME: '/a home' } });
    assert.equal(file, join(home, 'bin', 'openfilm'));
    const typed = `'${file.replace("'", "'\\''")}'`;
    /* as a host starts it: next to nothing in its environment */
    assert.equal(execFileSync(file, ['mcp'], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } }), `${typed}|/a home|/app/ffmpeg|mcp`);
    assert.equal(execFileSync('/bin/sh', ['-c', `${typed} mcp`], { encoding: 'utf8' }), `${typed}|/a home|/app/ffmpeg|mcp`, 'the name it gives itself runs it');
    rmSync(node);
    assert.throws(() => execFileSync(file, ['mcp'], { stdio: 'pipe' }), (e) => e.status === 1 && /open the app once/.test(String(e.stderr)));
  } finally { rmSync(home, { recursive: true, force: true }); }
});

test('on Windows the outside command is a .cmd for its hosts and a script for Git Bash', () => {
  const home = mkdtempSync(join(tmpdir(), 'openfilm-home-'));
  try {
    const file = installOutsideCommand(home, { platform: 'win32', node: { command: 'C:\\app\\node.exe', env: {} }, ffmpeg: 'C:\\app\\ffmpeg' });
    assert.equal(file, `${join(home, 'bin', 'openfilm')}.cmd`);
    assert.match(readFileSync(file, 'utf8'), /set "OPENFILM_RUN=[^"]*bin\/openfilm\.cmd"\r\nset "PATH=C:\\app\\ffmpeg;%PATH%"/);
    assert.match(readFileSync(join(home, 'bin', 'openfilm'), 'utf8'), /^#!\/bin\/sh\n#.*\n\[ -x '\/c\/app\/node\.exe' \]/);
  } finally { rmSync(home, { recursive: true, force: true }); }
});

const GIT_BASH = join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe');

test("on Windows, Git Bash finds the app's openfilm by its name, before another one on the PATH, and runs it with its ffmpeg first", { skip: (process.platform !== 'win32' || !existsSync(GIT_BASH)) && 'needs Git Bash' }, () => {
  const dir = mkdtempSync(join(tmpdir(), "openfilm app's 影片 "));
  try {
    /* loaded before the CLI, in its place: says what it is run with */
    const show = join(dir, 'show.mjs');
    writeFileSync(show, 'console.log(JSON.stringify({ args: process.argv.slice(2), browsers: process.env.PLAYWRIGHT_BROWSERS_PATH, path: process.env.PATH }));\nprocess.exit(0);\n');
    const ffmpeg = join(dir, 'ffmpeg');
    const browsers = join(dir, 'pw');
    const bin = installOpenfilmCommand(dir, { node: { command: process.execPath, env: { NODE_OPTIONS: `--import=${pathToFileURL(show).href}` } }, ffmpeg, env: { PLAYWRIGHT_BROWSERS_PATH: browsers } });
    /* another openfilm, installed with npm */
    const npm = join(dir, 'npm');
    mkdirSync(npm);
    writeFileSync(join(npm, 'openfilm'), '#!/bin/sh\necho another\n');
    const { PATH: _, Path: __, ...rest } = process.env;
    const out = execFileSync(GIT_BASH, ['-c', "openfilm film look 'a b' 影片"], { encoding: 'utf8', env: { ...rest, PATH: `${bin};${npm};${process.env.PATH}` } });
    assert.notEqual(out.trim(), 'another');
    const run = JSON.parse(out);
    assert.deepEqual(run.args, ['film', 'look', 'a b', '影片']);
    assert.equal(run.browsers, browsers);
    assert.equal(run.path.split(';')[0].toLowerCase(), ffmpeg.toLowerCase());
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("Claude Code's env file puts the app's openfilm first on the PATH, after the person's own file", { skip: process.platform === 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm app '));
  try {
    const bin = join(dir, 'bin');
    const theirs = join(dir, 'their env.sh');
    writeFileSync(theirs, 'export PATH=/theirs:"$PATH"\nexport THEIRS=1\n');
    const mine = claudeEnvFile(bin, undefined, 'darwin');
    assert.equal(execFileSync('/bin/sh', ['-c', `. "$F"; printf %s "$PATH"`], { encoding: 'utf8', env: { ...process.env, F: mine, PATH: '/usr/bin:/bin' } }), `${bin}:/usr/bin:/bin`);
    const both = claudeEnvFile(bin, theirs, 'darwin');
    assert.equal(execFileSync('/bin/sh', ['-c', `. "$F"; printf '%s|%s' "$PATH" "$THEIRS"`], { encoding: 'utf8', env: { ...process.env, F: both, PATH: '/usr/bin:/bin' } }), `${bin}:/theirs:/usr/bin:/bin|1`);
    assert.equal(claudeEnvFile(bin, undefined, 'win32'), null);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a script run after as-node.mjs is the main module, with its arguments, and no ELECTRON_RUN_AS_NODE', () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-as-node-'));
  try {
    const script = join(dir, 'show.mjs');
    writeFileSync(script, "console.log(JSON.stringify({ main: import.meta.main, argv: process.argv.slice(1), runAsNode: process.env.ELECTRON_RUN_AS_NODE ?? null }));\n");
    const asNode = new URL('./as-node.mjs', import.meta.url).href;
    const out = JSON.parse(execFileSync(process.execPath, ['--import', asNode, script, '--flag', 'x'], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' }));
    assert.deepEqual(out, { main: true, argv: [script, '--flag', 'x'], runAsNode: null });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('a Windows command doubles % and leaves & alone in env, ffmpeg and the node and CLI paths', () => {
  const cmd = commandScriptWindows({ command: 'C:\\R&D%\\node.exe', env: {} }, 'C:\\R&D%\\openfilm.mjs', {
    ffmpeg: 'C:\\R&D\\ffmpeg',
    env: { PLAYWRIGHT_BROWSERS_PATH: 'C:\\OpenFilm\\R&D%\\pw' },
  });
  assert.match(cmd, /set "PLAYWRIGHT_BROWSERS_PATH=C:\\OpenFilm\\R&D%%\\pw"\r\n/);
  assert.match(cmd, /set "PATH=C:\\R&D\\ffmpeg;%PATH%"\r\n/, 'the appended %PATH% stays one expansion');
  assert.match(cmd, /"C:\\R&D%%\\node\.exe" "C:\\R&D%%\\openfilm\.mjs" %\*\r\n$/, 'the node and CLI come from the same folder');
});

test('the generated .cmd keeps % and & literal when cmd.exe runs it', { skip: process.platform !== 'win32' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-cmd-'));
  try {
    /* stands in for the app's Node: prints back what the command set for it */
    const show = join(dir, 'show.cmd');
    writeFileSync(show, '@echo off\r\nset PLAYWRIGHT_BROWSERS_PATH\r\nset PATH\r\n');
    const script = join(dir, 'openfilm.cmd');
    writeFileSync(script, commandScriptWindows({ command: show, env: {} }, join(dir, 'openfilm.mjs'), {
      ffmpeg: 'C:\\R&D\\ffmpeg',
      env: { PLAYWRIGHT_BROWSERS_PATH: 'C:\\OpenFilm\\R&D%\\pw' },
    }));
    const out = execFileSync('cmd', ['/c', script], { encoding: 'utf8' });
    assert.match(out, /PLAYWRIGHT_BROWSERS_PATH=C:\\OpenFilm\\R&D%\\pw/);
    assert.match(out, /^Path=C:\\R&D\\ffmpeg;/im, 'cmd prints the variable as Path');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
