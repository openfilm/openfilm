/**
 * Linux: node bench/computer-use.test.mjs
 * Requires Node 24, bubblewrap with user namespaces, socat, ripgrep, Bash, Xvfb,
 * dbus-run-session, AT-SPI2 and /usr/bin/python3 with PyGObject + GTK3.
 * Pi runs the CLI in the system sandbox. The broker uses the system AT-SPI service on
 * a private display and a fresh accessibility bus. Only the consent decisions are scripted.
 * No model calls, package downloads or unsandboxed fallback.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { connectorServers, listConnectors } from 'openfilm/connectors';
import { resolveApplication } from '../src/computer-target.mjs';
import { createConnectors } from '../src/connectors.mjs';
import { installOpenfilmCommand } from '../src/openfilm-command.mjs';

if (process.platform !== 'linux') {
  console.log('Skipped. Run on Linux with Xvfb and AT-SPI2.');
} else if (!process.env.OPENFILM_COMPUTER_BENCH) {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-computer-'));
  try {
    execFileSync('dbus-run-session', ['--', process.execPath, process.argv[1]], {
      stdio: 'inherit',
      env: {
        PATH: process.env.PATH, LANG: 'C.UTF-8', HOME: dir, XDG_RUNTIME_DIR: dir,
        GDK_BACKEND: 'x11', NO_AT_BRIDGE: '0', GSETTINGS_BACKEND: 'memory',
        OPENFILM_COMPUTER_BENCH: dir, OPENFILM_HOME: dir,
        OPENFILM_PLUGINS: fileURLToPath(new URL('../../../plugins/', import.meta.url)),
      },
    });
  } finally { rmSync(dir, { recursive: true, force: true }); }
} else {
  assert.ok(process.env.DBUS_SESSION_BUS_ADDRESS && !process.env.DISPLAY, 'Expected a private D-Bus session');
  assert.equal(process.env.HOME, process.env.OPENFILM_COMPUTER_BENCH);
  const display = spawn('Xvfb', ['-displayfd', '1', '-screen', '0', '800x600x24', '-nolisten', 'tcp']);
  const children = [display];
  try {
    const [number] = await once(display.stdout, 'data', { signal: AbortSignal.timeout(10000) });
    process.env.DISPLAY = ':' + Number(String(number).trim());
    await run(process.env.HOME, children);
  } finally { for (const child of children.reverse()) child.kill(); }
}

async function run(dir, children) {
  async function launch(name, title) {
    const script = fileURLToPath(new URL('fixtures/computer-form.py', import.meta.url));
    const app = spawn('/usr/bin/python3', ['-I', script, name, title, join(dir, name)]);
    let diagnostics = '';
    app.stderr.on('data', chunk => { diagnostics = (diagnostics + chunk).slice(-2048); });
    children.push(app);
    const signal = AbortSignal.timeout(10000);
    while ((await resolveApplication(name, signal))?.pid !== app.pid) {
      assert.equal(app.exitCode, null, 'GTK exited before registering with AT-SPI2. ' + diagnostics);
      await delay(75, undefined, { signal });
    }
    return app;
  }

  const first = await launch('filmform', 'Clip');
  const { pid } = first;
  const owner = {};
  const session = new AbortController();
  const prompts = [];
  let turn = new AbortController();
  let nextApproval = { pid, decision: 'session' };
  function approveNextTurn(app, decision) {
    turn.abort();
    turn = new AbortController();
    nextApproval = { pid: app.pid, decision };
  }
  let shell;
  writeFileSync(join(dir, 'prefs.json'), JSON.stringify({ plugins: { computer: true } }));
  const host = createConnectors({
    dataDir: dir, defs: () => listConnectors({ home: dir, mine: dir }),
    seal: text => Buffer.from(text), unseal: bytes => bytes.toString(),
    openExternal: () => assert.fail('Unexpected external link'),
    fetch: async () => assert.fail('The system accessibility service requires no downloads'),
    confirmLocal: async ({ id, app, command, setup }) =>
      id === 'computer' && app === 'AT-SPI 2' && command.startsWith('/usr/bin/python3 -I') && !setup,
    confirmTarget: async ({ target, identity }) => {
      prompts.push([target, identity]);
      const approval = nextApproval;
      nextApproval = null;
      return approval && identity === `PID ${approval.pid}` ? approval.decision : 'no';
    },
  });
  try {
    assert.deepEqual(await host.connect('computer'), { ok: true });
    const servers = connectorServers(dir, { mine: dir }).filter(s => s.plugin === 'computer');
    const doors = await host.forSession(servers, session.signal, { owner, conversation: 'clip', turnSignal: () => turn.signal });
    const cwd = join(dir, 'project');
    mkdirSync(cwd);
    const binDir = installOpenfilmCommand(dir);
    process.env.PATH = binDir + ':' + process.env.PATH;
    process.env.OPENFILM_AGENT = 'app:bench';
    process.env.OPENFILM_CONNECTORS = JSON.stringify(doors);
    const { piShell } = await import('../src/pi-shell.mjs');
    const { piPermissions } = await import('../src/pi-permissions.mjs');
    shell = piShell({ binDir });
    // Keep the shell alive to check that even a copied URL stops working when its session expires.
    const permissions = await piPermissions({ cwd, cancelled: () => false });
    const bash = shell.tool(cwd, permissions, request => assert.fail(request._meta.openfilm.reason));
    async function call(app, tool, args = [], expected = 0) {
      const command = ['openfilm', 'computer', tool, '--app', app, ...args].map(word => `'${word}'`).join(' ');
      const result = await bash.execute(tool, { command, timeout: 15 }, new AbortController().signal);
      const text = result.content[0].text;
      assert.equal(result.structuredContent.exit_code, expected, text);
      assert.doesNotMatch(text, /It gave a file:/, 'Linux must not capture the shared display');
      return text;
    }

    const help = await call('filmform', 'click', ['--help']);
    assert.match(help, /--element_index\s+integer\b/);
    assert.doesNotMatch(help, /"(x|y|click_method|window|window_id)"/);
    await call('filmform', 'click', ['--x', '40', '--y', '70'], 1);
    await call('filmform', 'click', ['--element_index', '2', '--click_method', 'global'], 1);
    await call('filmform', 'click', ['--element_index', '1.5'], 2);
    await call('filmform', 'press_key', ['--key', 'Return'], 2);
    assert.equal(prompts.length, 0);
    assert.ok(!existsSync(join(dir, 'filmform')));
    console.log('✔ Coordinates, global clicks and desktop keystrokes are unavailable');

    const state = await call('filmform', 'get_app_state');
    assert.ok(state.includes(`App=filmform (pid ${pid})`), state);
    const field = state.match(/^\s*\[(\d+)\] text\b.*\beditable\b/m)?.[1];
    const button = state.match(/^\s*\[(\d+)\] (?:push )?button "Save clip".*actions=\["click"\]/m)?.[1];
    for (const id of [field, button]) assert.ok(Number.isSafeInteger(Number(id)) && Number(id) > 0, state);
    assert.notEqual(field, button);
    const [grant] = host.targets(owner);
    assert.ok(grant.session && !grant.paused);
    assert.equal(host.controlTarget({}, grant.handle, 'revoke'), false);
    const control = action => assert.ok(host.controlTarget(owner, grant.handle, action));
    control('pause');
    assert.match(await call('filmform', 'click', ['--element_index', button], 1), /paused/i);
    assert.ok(!existsSync(join(dir, 'filmform')));
    control('resume');

    const clip = 'Snow at dusk';
    const edited = await call('filmform', 'set_value', ['--element_index', field, '--value', clip]);
    assert.ok(edited.includes(`value="${clip}"`), edited);
    await call('filmform', 'click', ['--element_index', button]);
    const saved = await call(String(pid), 'get_app_state');
    assert.ok(saved.includes('Saved: ' + clip), saved);
    assert.equal(readFileSync(join(dir, 'filmform'), 'utf8'), clip);
    const revised = 'Rain at dawn';
    await call('filmform', 'set_value', ['--element_index', field, '--value', revised]);
    await call('filmform', 'perform_secondary_action', ['--element_index', button, '--action', 'missing'], 1);
    assert.equal(readFileSync(join(dir, 'filmform'), 'utf8'), clip);
    await call('filmform', 'perform_secondary_action', ['--element_index', button, '--action', 'click']);
    assert.equal(readFileSync(join(dir, 'filmform'), 'utf8'), revised);
    assert.deepEqual(prompts.splice(0), [['filmform', `PID ${pid}`]]);
    console.log('✔ Read, name, save and verify a clip in GTK with one app approval, including pause and resume');

    // Another window's title contains the approved PID. Only that process's tree may be returned.
    const other = await launch('otherform', `Other clip ${pid}`);
    const exact = await call(String(pid), 'get_app_state');
    assert.ok(exact.includes('Saved: ' + revised), exact);
    assert.doesNotMatch(exact, /Other clip/);
    assert.match(await call('otherform', 'get_app_state', [], 1), /denied/i);
    assert.match(await call(String(other.pid), 'click', ['--element_index', button], 1), /denied/i);
    assert.deepEqual(prompts.splice(0), [['otherform', `PID ${other.pid}`]]);
    approveNextTurn(other, 'once');
    assert.match(await call('otherform', 'click', ['--element_index', button], 1), /control is unavailable/i);
    assert.ok(!existsSync(join(dir, 'otherform')));
    assert.equal(readFileSync(join(dir, 'filmform'), 'utf8'), revised);
    console.log('✔ A second app cannot inherit an approval or an element number, even with a matching window title');

    control('revoke');
    assert.equal(host.targets(owner).length, 0);
    assert.match(await call(String(pid), 'get_app_state', [], 1), /denied/i);
    assert.deepEqual(prompts.splice(0), [['otherform', `PID ${other.pid}`]]);
    approveNextTurn(first, 'once');
    await call('filmform', 'get_app_state');
    assert.equal(host.targets(owner).length, 0);
    assert.match(await call('filmform', 'get_app_state', [], 1), /denied/i);
    assert.deepEqual(prompts.splice(0), [['filmform', `PID ${pid}`], ['filmform', `PID ${pid}`]]);
    console.log('✔ Revocation applies to aliases, and a one-time approval permits exactly one call');

    approveNextTurn(first, 'session');
    await call('filmform', 'get_app_state');
    const stopped = once(first, 'exit', { signal: AbortSignal.timeout(10000) });
    first.kill();
    await stopped;
    assert.match(await call(String(pid), 'get_app_state', [], 1), /open the application first/i);
    const restarted = await launch('filmform', 'Clip');
    assert.notEqual(restarted.pid, pid);
    assert.match(await call('filmform', 'get_app_state', [], 1), /denied/i);
    assert.deepEqual(prompts.splice(0), [['filmform', `PID ${pid}`], ['filmform', `PID ${restarted.pid}`]]);
    approveNextTurn(restarted, 'session');
    const fresh = await call('filmform', 'get_app_state');
    assert.ok(fresh.includes(`App=filmform (pid ${restarted.pid})`), fresh);
    assert.match(await call('filmform', 'click', ['--element_index', button], 1), /control is unavailable/i);
    assert.equal(readFileSync(join(dir, 'filmform'), 'utf8'), revised);
    session.abort();
    assert.equal(host.targets(owner).length, 0);
    await call('filmform', 'get_app_state', [], 1);
    assert.deepEqual(prompts, [['filmform', `PID ${restarted.pid}`]]);
    console.log('✔ A restarted app needs fresh access and fresh element numbers. Expired session URLs stop working');
  } finally {
    session.abort();
    await shell?.close();
    await host.close();
  }
}
