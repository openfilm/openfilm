import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  linuxProcessAlive, linuxTerminalCandidates, linuxTerminalLaunch, linuxTerminalScript, linuxTerminalWindow,
  powerShellWindowLaunch, signInScript, terminalTabOpenScript, updateWithReceipt,
} from './agents.mjs';

test('a tracked Mac login returns its exact terminal tab, and checks do not reopen Terminal', () => {
  const script = signInScript('/bin/qwen', [], { cwd: '/tmp/login', track: true });
  assert.match(script, /set loginTab to do script/);
  assert.match(script, /return tty of loginTab/);
  const check = terminalTabOpenScript('/dev/ttys012');
  assert.match(check, /^if application "Terminal" is not running then return "closed"/);
  assert.match(check, /if tty of terminalTab is "\/dev\/ttys012" then return "open"/);
  assert.doesNotMatch(check, /activate|do script/);
  assert.throws(() => terminalTabOpenScript('"\nactivate'), /Invalid terminal tty/);
});

test('tracking a Windows login waits for its console instead of the short lived launcher', () => {
  const file = 'C:\\Users\\someone\\Temp\\qwen login.ps1';
  const plain = powerShellWindowLaunch(file);
  const tracked = powerShellWindowLaunch(file, { wait: true });
  assert.doesNotMatch(plain.args[3], /\/wait/);
  assert.match(tracked.args[3], /^"start "" \/wait /);
  assert.match(tracked.args[3], /-NoExit.*-File "C:\\Users\\someone\\Temp\\qwen login.ps1""$/);
});

test('on Windows the tracked launcher exits when its sign-in window closes', { skip: process.platform !== 'win32' }, async () => {
  const { spawn } = await import('node:child_process');
  const { mkdtempSync, writeFileSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-login-window '));
  const mark = join(dir, 'opened');
  const file = join(dir, 'sign-in.ps1');
  writeFileSync(file, `\ufeffSet-Content -LiteralPath '${mark.replace(/'/g, "''")}' -Value opened\r\nStart-Sleep -Seconds 1\r\n[Environment]::Exit(0)\r\n`, 'utf8');
  const how = powerShellWindowLaunch(file, { wait: true });
  const child = spawn(how.cmd, how.args, { cwd: dir, detached: true, stdio: 'ignore', ...how.options });
  const exited = new Promise((resolve, reject) => { child.once('exit', resolve); child.once('error', reject); });
  for (let i = 0; i < 100 && !existsSync(mark); i++) await new Promise((done) => setTimeout(done, 50));
  assert.ok(existsSync(mark));
  assert.equal(child.exitCode, null, 'the launcher remains alive while its terminal is open');
  assert.equal(await exited, 0);
});

test('linuxProcessAlive treats Linux zombie processes as exited', () => {
  const kill = () => true;
  assert.equal(linuxProcessAlive(0, { kill, platform: 'linux' }), false);
  assert.equal(linuxProcessAlive(-1, { kill, platform: 'linux' }), false);
  assert.equal(linuxProcessAlive(123, { kill, platform: 'linux', readFile: () => 'Name:\tnode\nState:\tZ (zombie)\nPid:\t123\n' }), false);
  assert.equal(linuxProcessAlive(123, { kill, platform: 'linux', readFile: () => 'Name:\tnode\nState:\tS (sleeping)\nPid:\t123\n' }), true);
  assert.equal(linuxProcessAlive(123, { kill, platform: 'linux', readFile: () => { throw new Error('ENOENT'); } }), false);
  assert.equal(linuxProcessAlive(123, { kill: () => { throw new Error('ESRCH'); }, platform: 'linux' }), false);
});

test('linuxTerminalLaunch orders terminal emulators by desktop environment and supports $TERMINAL and fallbacks', () => {
  const script = '/tmp/openfilm-sign-in/login.sh';
  assert.equal(linuxTerminalCandidates('zorin:GNOME')[0], 'gnome-terminal');
  assert.equal(linuxTerminalCandidates('KDE')[0], 'konsole');
  assert.equal(linuxTerminalCandidates('XFCE')[0], 'xfce4-terminal');
  assert.equal(linuxTerminalCandidates('MATE')[0], 'mate-terminal');

  const gnome = linuxTerminalLaunch(script, {
    env: { XDG_CURRENT_DESKTOP: 'zorin:GNOME', PATH: '/usr/bin:/bin' },
    exists: (p) => p === '/usr/bin/gnome-terminal' || p === '/usr/bin/xterm',
  });
  assert.deepEqual(gnome, { cmd: '/usr/bin/gnome-terminal', args: ['--wait', '--', '/bin/sh', script] });

  const kde = linuxTerminalLaunch(script, {
    env: { XDG_CURRENT_DESKTOP: 'KDE', PATH: '/usr/bin:/bin' },
    exists: (p) => p === '/usr/bin/gnome-terminal' || p === '/usr/bin/konsole',
  });
  assert.deepEqual(kde, { cmd: '/usr/bin/konsole', args: ['--nofork', '-e', '/bin/sh', script] });

  const xfce = linuxTerminalLaunch(script, {
    env: { XDG_CURRENT_DESKTOP: 'XFCE', PATH: '/usr/bin:/bin' },
    exists: (p) => p === '/usr/bin/xfce4-terminal' || p === '/usr/bin/xterm',
  });
  assert.deepEqual(xfce, { cmd: '/usr/bin/xfce4-terminal', args: ['--disable-server', '-x', '/bin/sh', script] });

  const custom = linuxTerminalLaunch(script, {
    env: { TERMINAL: '/opt/bin/kitty', XDG_CURRENT_DESKTOP: 'zorin:GNOME', PATH: '/usr/bin' },
    exists: (p) => p === '/opt/bin/kitty' || p === '/usr/bin/gnome-terminal',
  });
  assert.deepEqual(custom, { cmd: '/opt/bin/kitty', args: ['--', '/bin/sh', script] });

  const fallback = linuxTerminalLaunch(script, {
    env: { XDG_CURRENT_DESKTOP: 'GNOME', PATH: '/usr/bin' },
    exists: (p) => p === '/usr/bin/x-terminal-emulator',
  });
  assert.deepEqual(fallback, { cmd: '/usr/bin/x-terminal-emulator', args: ['-e', '/bin/sh', script] });

  assert.equal(linuxTerminalLaunch(script, { env: { PATH: '/usr/bin' }, exists: () => false }), null);
});

test('linuxTerminalScript safely quotes paths, exports env, cleans up marker, and embeds update receipts', () => {
  const script = linuxTerminalScript({
    title: "Claude\nCode 'sign-in'\x07",
    command: updateWithReceipt("'claude' 'update'", "/tmp/it's here/r", { win: false }),
    cwd: "/tmp/it's here",
    env: { GOOD_KEY: "a'b", 'BAD-KEY': 'ignored', CLAUDE_CODE: '/opt/claude' },
    script: "/tmp/it's here/run.sh",
    marker: "/tmp/it's here/run.pid",
  });
  assert.match(script, /^#!\/bin\/sh\n/);
  assert.match(script, /^trap 'exit 129' HUP\ntrap 'exit 143' TERM/m);
  assert.doesNotMatch(script, /^trap .* INT\b/m);
  const plain = linuxTerminalScript({ command: 'echo ok', script: '/tmp/a.sh', marker: '/tmp/a.pid' });
  assert.doesNotMatch(plain, /trap .* INT\b/);
  assert.match(script, /printf '%s' "\$\$" > '\/tmp\/it'\\''s here\/run\.pid'/);
  assert.match(script, /printf '\\033\]0;%s\\007' 'Claude Code '\\''sign-in'\\'''/);
  assert.match(script, /cd '\/tmp\/it'\\''s here' \|\| exit 1/);
  assert.match(script, /export GOOD_KEY='a'\\''b'/);
  assert.doesNotMatch(script, /BAD-KEY/);
  assert.match(script, /openfilm_update_receipt=/);
  assert.match(script, /if \[ -t 0 \]; then "\$\{SHELL:-\/bin\/sh\}" -i; fi/);
});

test('on Linux, linuxTerminalWindow tracks a detached terminal shell via its PID marker even when the launcher exits immediately', { skip: process.platform !== 'linux' }, async () => {
  const { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-linux-term-'));
  const fakeTerm = join(dir, 'fake-dbus-terminal');
  const gate = join(dir, 'gate');
  const started = join(dir, 'started');
  /* Mimic a D-Bus terminal client: launch `/bin/sh <script>` detached and exit 0 at once */
  writeFileSync(fakeTerm, `#!/bin/sh
if [ "$1" = "-e" ]; then shift; fi
nohup "$@" </dev/null >/dev/null 2>&1 &
exit 0
`);
  chmodSync(fakeTerm, 0o755);
  let launched;
  try {
    launched = await linuxTerminalWindow('track-test.sh', {
      title: 'Test Login',
      command: `printf 'up' > '${started}'; while [ ! -f '${gate}' ]; do sleep 0.05; done`,
      keepOpen: false,
    }, { ...process.env, TERMINAL: fakeTerm }, { track: true });

    for (let i = 0; i < 100 && !existsSync(started); i++) await new Promise((r) => setTimeout(r, 25));
    assert.ok(existsSync(started), 'the wrapped command started');
    for (let i = 0; i < 100 && launched.child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 25));
    assert.equal(launched.child.exitCode, 0, 'the D-Bus launcher exited immediately');
    assert.equal(await launched.isOpen(), true, 'isOpen stays true while the detached shell is alive');

    writeFileSync(gate, 'done');
    let open = true;
    for (let i = 0; i < 100; i++) {
      open = await launched.isOpen();
      if (!open) break;
      await new Promise((r) => setTimeout(r, 30));
    }
    assert.equal(open, false, 'isOpen turns false after the shell exits');
    for (let i = 0; i < 40 && (existsSync(launched.file) || existsSync(launched.marker)); i++) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(existsSync(launched.file), false, 'temporary script is cleaned up');
    assert.equal(existsSync(launched.marker), false, 'PID marker is cleaned up');
  } finally {
    if (launched) {
      try { rmSync(launched.file, { force: true }); } catch {}
      if (launched.marker) try { rmSync(launched.marker, { force: true }); } catch {}
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
