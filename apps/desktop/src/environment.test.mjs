import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  childEnvironment, environmentCache, expandWindowsVars, lastPathSource, launcherEnvironment, loginShellVariables, macProxy, mergePath,
  nodeVersionDirs, noProxyList, osEnvironment, parseRegQuery, parseScutilProxy, proxyVariables, registryVariables, regQuery,
  shellSubset, shellVariables, windowsFreshPath, windowsProxy, withSystemProxy,
} from './environment.mjs';

const PROFILE = ['C:', 'Users', 'someone'].join('\\');

test('Windows editors receive the shared profile directory needed by Unity Package Manager', () => {
  const source = { ALLUSERSPROFILE: 'C:\\ProgramData', USERPROFILE: PROFILE, EXTRA_SECRET: 'omit' };
  assert.deepEqual(osEnvironment(source, { platform: 'win32' }), {
    ALLUSERSPROFILE: source.ALLUSERSPROFILE, USERPROFILE: PROFILE,
  });
  assert.equal(osEnvironment(source, { platform: 'darwin' }).ALLUSERSPROFILE, undefined);
});

const USER = `\r
HKEY_CURRENT_USER\\Environment\r
    Path    REG_EXPAND_SZ    %USERPROFILE%\\AppData\\Local\\Microsoft\\WindowsApps;%NVM_HOME%;%NVM_SYMLINK%;C:\\Users\\someone\\AppData\\Roaming\\npm\r
    NVM_HOME    REG_SZ    C:\\Users\\someone\\AppData\\Local\\nvm\r
    NVM_SYMLINK    REG_SZ    C:\\nvm4w\\nodejs\r
    OneDrive Consumer    REG_SZ    C:\\Users\\someone\\OneDrive\r
    TEMP    REG_EXPAND_SZ    %USERPROFILE%\\AppData\\Local\\Temp\r
    Count    REG_DWORD    0x1\r
`;

test('reg query output is read: text values by name, other kinds left out', () => {
  const values = parseRegQuery(USER);
  assert.equal(values.NVM_SYMLINK, 'C:\\nvm4w\\nodejs');
  assert.equal(values['OneDrive Consumer'], 'C:\\Users\\someone\\OneDrive');
  assert.match(values.Path, /^%USERPROFILE%\\AppData/);
  assert.equal(values.Count, undefined);
  assert.deepEqual(parseRegQuery(''), {});
});

test('%VARIABLES% are expanded whatever their case; one not set stays as it is', () => {
  assert.equal(expandWindowsVars('%userprofile%\\bin;%NOPE%\\x', { USERPROFILE: PROFILE }), `${PROFILE}\\bin;%NOPE%\\x`);
});

test("the PATH a program started now gets: the system's, the person's (with their own variables), then the app's own", () => {
  const machine = { Path: '%SystemRoot%\\system32;C:\\Program Files\\nodejs\\', SystemRoot: 'C:\\Windows' };
  const user = parseRegQuery(USER);
  const source = { Path: 'C:\\Windows\\System32;C:\\Old\\stale', USERPROFILE: PROFILE };
  assert.equal(windowsFreshPath({ machine, user, source }), [
    'C:\\Windows\\system32', 'C:\\Program Files\\nodejs\\',
    'C:\\Users\\someone\\AppData\\Local\\Microsoft\\WindowsApps', 'C:\\Users\\someone\\AppData\\Local\\nvm', 'C:\\nvm4w\\nodejs', 'C:\\Users\\someone\\AppData\\Roaming\\npm',
    'C:\\Old\\stale',
  ].join(';'));
});

test("the registry's variables are handed on expanded, so an agent finds cmd.exe through ComSpec", () => {
  const machine = { ComSpec: '%SystemRoot%\\system32\\cmd.exe', SystemRoot: 'C:\\Windows', Path: '%SystemRoot%\\system32' };
  const user = parseRegQuery(USER);
  const env = registryVariables({ machine, user, source: { USERPROFILE: PROFILE } });
  assert.equal(env.ComSpec, 'C:\\Windows\\system32\\cmd.exe');
  assert.equal(env.TEMP, `${PROFILE}\\AppData\\Local\\Temp`);
  assert.equal(env.Path, undefined, 'one PATH only');
  assert.match(env.PATH, /^C:\\Windows\\system32;/);
});

test('only REG_EXPAND_SZ values are expanded, as Windows does: a REG_SZ one keeps its %VARIABLE% as it is', () => {
  const machine = new Set();
  const user = new Set();
  const env = registryVariables({
    machine: parseRegQuery([
      '    ComSpec    REG_EXPAND_SZ    %SystemRoot%\\system32\\cmd.exe',
      '    Literal    REG_SZ    %SystemRoot%\\kept',
      '    Path    REG_SZ    %SystemRoot%\\system32;C:\\Tools',
      '    SystemRoot    REG_SZ    C:\\Windows',
    ].join('\r\n'), machine),
    user: parseRegQuery(USER, user),
    source: { USERPROFILE: PROFILE },
    expand: { machine, user },
  });
  assert.deepEqual([...machine], ['ComSpec']);
  assert.equal(env.ComSpec, 'C:\\Windows\\system32\\cmd.exe');
  assert.equal(env.Literal, '%SystemRoot%\\kept');
  assert.equal(env.TEMP, `${PROFILE}\\AppData\\Local\\Temp`);
  assert.match(env.PATH, /^%SystemRoot%\\system32;C:\\Tools;C:\\Users\\someone\\AppData\\Local\\Microsoft\\WindowsApps;/);
});

test('a Windows child gets one current ComSpec even when the launcher and registry use different cases', () => {
  for (const [inherited, registered] of [['COMSPEC', 'ComSpec'], ['ComSpec', 'comspec']]) {
    const source = { [inherited]: 'C:\\old\\cmd.exe', SYSTEMROOT: 'C:\\Windows', EXTRA_SECRET: 'omit' };
    const shell = registryVariables({ machine: { [registered]: '%SystemRoot%\\system32\\cmd.exe' }, source });
    const env = childEnvironment({ platform: 'win32', source, shell });
    assert.deepEqual(Object.keys(env).filter(k => k.toLowerCase() === 'comspec'), ['ComSpec']);
    assert.equal(env.ComSpec, 'C:\\Windows\\system32\\cmd.exe');
    assert.equal(env.SystemRoot, source.SYSTEMROOT);
    assert.equal(env.EXTRA_SECRET, undefined);
  }
});

test("on Windows, an agent given this machine's registry environment starts cmd.exe through ComSpec", { skip: process.platform !== 'win32' }, async () => {
  const env = childEnvironment({ shell: await loginShellVariables({ maxAgeMs: 0 }) });
  assert.equal(lastPathSource(), 'registry');
  const comspec = Object.entries(env).filter(([k]) => k.toLowerCase() === 'comspec');
  assert.equal(comspec.length, 1, 'one ComSpec');
  assert.doesNotMatch(comspec[0][1], /%/);
  assert.ok(existsSync(comspec[0][1]), comspec[0][1]);
  /* what an agent does with it: Node runs a shell command through its own ComSpec */
  const r = spawnSync(process.execPath, ['-e', "process.stdout.write(require('node:child_process').execSync('echo ok', { encoding: 'utf8' }))"], { env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'ok');
});

test("on Windows, a registry value naming folders in Chinese reads as it is, whatever the console's code page", { skip: process.platform !== 'win32' }, async () => {
  const key = `HKCU\\Software\\OpenFilm test ${process.pid}`;
  const path = 'E:\\软件安装;D:\\工具\\bin;C:\\plain';
  const reg = (...args) => spawnSync('reg.exe', args, { windowsHide: true });
  assert.equal(reg('add', key, '/v', 'Path', '/t', 'REG_EXPAND_SZ', '/d', path, '/f').status, 0);
  try {
    const read = await regQuery(key, 10_000);
    assert.equal(read?.values.Path, path);
    assert.ok(read?.expandable.has('Path'));
  } finally {
    reg('delete', key, '/f');
  }
});

test('the environment is read again once it is old, sooner when asked; a failed read keeps the last good one', async () => {
  let clock = 0;
  const reads = [];
  let next = { PATH: '/a' };
  const cache = environmentCache(async () => { reads.push(clock); return next; }, { forMs: 60_000, fallback: () => ({ PATH: '/fallback' }), now: () => clock });
  assert.deepEqual(await cache(), { PATH: '/a' });
  next = { PATH: '/a:/b' };
  clock = 30_000;
  assert.deepEqual(await cache(), { PATH: '/a' }, 'still fresh');
  assert.deepEqual(await cache({ maxAgeMs: 10_000 }), { PATH: '/a:/b' }, 'the agents\' list wants it newer');
  clock = 100_000;
  assert.deepEqual(await cache({ maxAgeMs: 120_000 }), { PATH: '/a:/b' }, 'a caller cannot make it older than its own limit');
  assert.equal(reads.length, 3);
  next = null;
  clock = 200_000;
  assert.deepEqual(await cache(), { PATH: '/a:/b' }, 'the shell failed: the last one read');
  const empty = environmentCache(async () => null, { forMs: 1000, fallback: () => ({ PATH: '/fallback' }), now: () => 0 });
  assert.deepEqual(await empty(), { PATH: '/fallback' });
});

test('reads going on at once are one read', async () => {
  let count = 0;
  let clock = 0;
  const cache = environmentCache(() => new Promise((done) => { count++; setTimeout(() => done({ PATH: '/x' }), 5); }), { forMs: 1000, fallback: () => ({}), now: () => clock });
  const first = cache();
  clock = 5000;
  const second = cache({ maxAgeMs: 0 });
  assert.equal(first, second);
  await Promise.all([first, second]);
  assert.equal(count, 1);
});

test('an old one can be taken at once, the new one read for whoever asks next', async () => {
  let clock = 0;
  let next = { PATH: '/a' };
  const cache = environmentCache(async () => next, { forMs: 60_000, fallback: () => ({}), now: () => clock });
  await cache();
  next = { PATH: '/b' };
  clock = 100_000;
  assert.deepEqual(await cache({ staleOk: true }), { PATH: '/a' });
  assert.deepEqual(await cache(), { PATH: '/b' });
});

test("the agents get all the person's shell sets, but what the shell and its terminal set for themselves; Studio a part", () => {
  const dump = {
    PATH: '/opt/homebrew/bin:/usr/bin', ANTHROPIC_BASE_URL: 'https://gateway.example', GITHUB_TOKEN: 't', NODE_EXTRA_CA_CERTS: '/ca.pem',
    HTTPS_PROXY: 'http://proxy', PWD: '/x', SHLVL: '2', _: '/usr/bin/env', TERM_PROGRAM: 'iTerm.app', ELECTRON_RUN_AS_NODE: '1', OPENFILM_HOME: '/o',
  };
  const all = shellVariables(dump, '/home/me/');
  assert.deepEqual(Object.keys(all).sort(), ['ANTHROPIC_BASE_URL', 'GITHUB_TOKEN', 'HTTPS_PROXY', 'NODE_EXTRA_CA_CERTS', 'PATH']);
  assert.ok(all.PATH.startsWith('/opt/homebrew/bin:/usr/bin'));
  assert.deepEqual(Object.keys(shellSubset(all, '/home/me/')).sort(), ['HTTPS_PROXY', 'PATH']);
});

test("each Node a version manager installed is searched, newest first: nvm's, fnm's and mise's; on Windows fnm's", () => {
  const home = mkdtempSync(join(tmpdir(), 'of-nodes-'));
  const dir = (...p) => { mkdirSync(join(home, ...p), { recursive: true }); return join(home, ...p); };
  const nvm18 = dir('.nvm', 'versions', 'node', 'v18.20.4', 'bin');
  const nvm22 = dir('.nvm', 'versions', 'node', 'v22.1.0', 'bin');
  const nvm9 = dir('.nvm', 'versions', 'node', 'v9.11.2', 'bin');
  dir('.nvm', 'versions', 'node', 'system');
  const fnm = dir('Library', 'Application Support', 'fnm', 'node-versions', 'v20.3.0', 'installation', 'bin');
  const mise = dir('.local', 'share', 'mise', 'installs', 'node', '24.0.1', 'bin');
  assert.deepEqual(nodeVersionDirs(home, { win: false }), [nvm22, nvm18, nvm9, fnm, mise]);
  /* fnm on Windows: no bin folder, the commands sit beside node.exe */
  const winFnm = dir('Roaming', 'fnm', 'node-versions', 'v20.3.0', 'installation');
  assert.deepEqual(nodeVersionDirs(home, { win: true, env: { APPDATA: join(home, 'Roaming'), LOCALAPPDATA: join(home, 'Local') } }), [winFnm]);
  assert.deepEqual(nodeVersionDirs(home, { win: true, env: { FNM_DIR: join(home, 'elsewhere'), APPDATA: join(home, 'Roaming') } }), [], "FNM_DIR is fnm's only folder");
});

test("with the login shell giving nothing, the PATH still has the version managers' folders, after the usual ones", { skip: process.platform === 'win32' }, () => {
  const home = mkdtempSync(join(tmpdir(), 'of-nodes-'));
  const nvm = join(home, '.nvm', 'versions', 'node', 'v22.1.0', 'bin');
  const volta = join(home, '.volta', 'bin');
  for (const d of [nvm, volta]) mkdirSync(d, { recursive: true });
  const dirs = mergePath('', home).split(':');
  assert.ok(dirs.indexOf('/usr/bin') < dirs.indexOf(volta) && dirs.indexOf(volta) < dirs.indexOf(nvm), dirs.join(':'));
  assert.ok(!dirs.includes(join(home, '.asdf', 'shims')), 'a manager not installed adds nothing');
  assert.equal(mergePath('/mine/bin', home).split(':')[0], '/mine/bin', "the shell's own PATH comes first");
});

const SCUTIL = `<dictionary> {
  ExceptionsList : <array> {
    0 : *.local
    1 : 169.254/16
  }
  FTPPassive : 1
  HTTPEnable : 1
  HTTPPort : 7897
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7897
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 0
  __SCOPED__ : <dictionary> {
    en0 : <dictionary> {
      HTTPSEnable : 1
      HTTPSPort : 9999
      HTTPSProxy : 10.0.0.9
    }
  }
}
`;

const INTERNET = `\r
HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings\r
    ProxyEnable    REG_DWORD    0x1\r
    ProxyServer    REG_SZ    127.0.0.1:7897\r
    ProxyOverride    REG_SZ    localhost;127.*;10.*;172.16.*;192.168.*;*.lan;<local>\r
`;

test("macOS's proxy is read from its top settings, not an interface's", () => {
  const found = macProxy(parseScutilProxy(SCUTIL));
  assert.deepEqual(found, { http: '127.0.0.1:7897', https: '127.0.0.1:7897', socks: null, bypass: ['*.local', '169.254/16'] });
  assert.equal(macProxy(parseScutilProxy('<dictionary> {\n  HTTPEnable : 0\n  HTTPSEnable : 0\n}\n')), null);
  assert.equal(macProxy(parseScutilProxy('')), null);
});

test("Windows's proxy is read from the Internet settings: one server for all, or one per kind; off is none", () => {
  const settings = parseRegQuery(INTERNET, undefined, ['REG_SZ', 'REG_DWORD']);
  assert.equal(settings.ProxyEnable, '0x1');
  assert.deepEqual(windowsProxy(settings), {
    http: '127.0.0.1:7897', https: '127.0.0.1:7897', socks: null,
    bypass: ['localhost', '127.*', '10.*', '172.16.*', '192.168.*', '*.lan', '<local>'],
  });
  assert.deepEqual(windowsProxy({ ProxyEnable: '0x1', ProxyServer: 'http=127.0.0.1:8080;https=127.0.0.1:8443;socks=127.0.0.1:1080' }),
    { http: '127.0.0.1:8080', https: '127.0.0.1:8443', socks: '127.0.0.1:1080', bypass: [''] });
  assert.equal(windowsProxy({ ProxyEnable: '0x0', ProxyServer: '127.0.0.1:7897' }), null);
  assert.equal(windowsProxy({ ProxyEnable: '0x1' }), null);
  assert.equal(windowsProxy(), null);
});

test('the exceptions become NO_PROXY: this computer always, wildcards as domains and address ranges', () => {
  assert.equal(noProxyList(['localhost', '127.*', '10.*', '172.16.*', '192.168.*', '*.lan', '<local>', 'intra*', 'example.com', '169.254/16']),
    'localhost,127.0.0.1,::1,127.0.0.0/8,10.0.0.0/8,172.16.0.0/16,192.168.0.0/16,.lan,example.com,169.254.0.0/16');
  assert.equal(noProxyList(), 'localhost,127.0.0.1,::1');
});

test("the system's proxy is given as the variables programs read, in both cases", () => {
  const env = proxyVariables({ http: '127.0.0.1:7897', https: null, socks: null, bypass: ['*.lan'] });
  assert.equal(env.HTTPS_PROXY, 'http://127.0.0.1:7897');
  assert.equal(env.https_proxy, 'http://127.0.0.1:7897');
  assert.equal(env.HTTP_PROXY, 'http://127.0.0.1:7897');
  assert.equal(env.no_proxy, 'localhost,127.0.0.1,::1,.lan');
  assert.equal(env.ALL_PROXY, undefined);
  assert.deepEqual(proxyVariables({ http: null, https: null, socks: '127.0.0.1:1080', bypass: [] }).ALL_PROXY, 'socks5h://127.0.0.1:1080');
  assert.equal(proxyVariables({ http: 'socks5://127.0.0.1:1080', https: null, socks: null, bypass: [] }).HTTPS_PROXY, 'socks5://127.0.0.1:1080');
  assert.deepEqual(proxyVariables(null), {});
});

test("the person's own proxy wins over the system's; with none, the system's is added", () => {
  const proxy = proxyVariables({ http: '127.0.0.1:7897', https: '127.0.0.1:7897', socks: null, bypass: [] });
  const mine = { PATH: '/usr/bin', https_proxy: 'http://10.0.0.1:3128' };
  assert.equal(withSystemProxy(mine, proxy), mine);
  assert.deepEqual(withSystemProxy({ PATH: '/usr/bin', NO_PROXY: 'corp' }, proxy), { ...proxy, PATH: '/usr/bin', NO_PROXY: 'corp' });
  assert.deepEqual(withSystemProxy({ PATH: '/usr/bin' }, {}), { PATH: '/usr/bin' });
});

test("Studio's Node takes the proxy it is given (it goes direct without NODE_USE_ENV_PROXY), never for this computer", async () => {
  const { nodeProxyVariables } = await import('./environment.mjs');
  assert.deepEqual(nodeProxyVariables({ PATH: '/usr/bin' }), {});
  assert.deepEqual(nodeProxyVariables({ https_proxy: 'http://127.0.0.1:7890', NO_PROXY: '.corp.example, localhost' }), {
    NODE_USE_ENV_PROXY: '1', NO_PROXY: '.corp.example,localhost,127.0.0.1,::1', no_proxy: '.corp.example,localhost,127.0.0.1,::1',
  });

  /* a proxy that only notes where it was asked to go; a page on this computer that answers */
  const { createServer } = await import('node:http');
  const asked = [];
  const proxy = createServer().on('connect', (req, socket) => { asked.push(req.url); socket.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); });
  const here = createServer((_req, res) => res.end('here'));
  await Promise.all([proxy, here].map((s) => new Promise((ok) => s.listen(0, '127.0.0.1', ok))));
  try {
    const env = { PATH: process.env.PATH, HTTPS_PROXY: `http://127.0.0.1:${proxy.address().port}` };
    const script = `fetch('https://service.example/v1').then(() => 'reached', (e) => 'refused').then(async (far) => console.log(far, await (await fetch('http://127.0.0.1:${here.address().port}/')).text()))`;
    const run = (more) => new Promise((ok) => {
      const child = spawn(process.execPath, ['-e', script], { env: { ...env, ...more } });
      let out = '';
      child.stdout.on('data', (d) => { out += d; });
      child.on('close', () => ok(out.trim()));
    });
    assert.equal(await run(nodeProxyVariables(env)), 'refused here');
    assert.deepEqual(asked, ['service.example:443']);
  } finally {
    proxy.close();
    here.close();
  }
});

test('on Linux, osEnvironment keeps display, D-Bus and XDG session variables while stripping unrelated caller variables', () => {
  const source = {
    HOME: '/home/me/', DISPLAY: ':0', WAYLAND_DISPLAY: 'wayland-0', XAUTHORITY: '/run/user/1000/gdm/Xauthority',
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/1000/bus', XDG_RUNTIME_DIR: '/run/user/1000',
    XDG_SESSION_TYPE: 'x11', XDG_CURRENT_DESKTOP: 'zorin:GNOME', CLAUDECODE: '1', ANTHROPIC_BASE_URL: 'https://x.test',
  };
  const linuxEnv = osEnvironment(source, { home: '/home/me/', shell: '/bin/bash', platform: 'linux' });
  assert.equal(linuxEnv.DISPLAY, ':0');
  assert.equal(linuxEnv.WAYLAND_DISPLAY, 'wayland-0');
  assert.equal(linuxEnv.XAUTHORITY, '/run/user/1000/gdm/Xauthority');
  assert.equal(linuxEnv.DBUS_SESSION_BUS_ADDRESS, 'unix:path=/run/user/1000/bus');
  assert.equal(linuxEnv.XDG_RUNTIME_DIR, '/run/user/1000');
  assert.equal(linuxEnv.XDG_SESSION_TYPE, 'x11');
  assert.equal(linuxEnv.XDG_CURRENT_DESKTOP, 'zorin:GNOME');
  assert.equal(linuxEnv.CLAUDECODE, undefined);
  assert.equal(linuxEnv.ANTHROPIC_BASE_URL, undefined);

  const macEnv = osEnvironment(source, { home: '/home/me/', shell: '/bin/zsh', platform: 'darwin' });
  assert.equal(macEnv.DISPLAY, undefined);
  assert.equal(macEnv.DBUS_SESSION_BUS_ADDRESS, undefined);

  if (process.platform === 'linux') {
    const launched = launcherEnvironment({ ...source, ELECTRON_OZONE_PLATFORM_HINT: 'auto' }, '/usr/bin');
    assert.equal(launched.DISPLAY, ':0');
    assert.equal(launched.DBUS_SESSION_BUS_ADDRESS, 'unix:path=/run/user/1000/bus');
    assert.equal(launched.ELECTRON_OZONE_PLATFORM_HINT, 'auto');
    assert.equal(launched.CLAUDECODE, undefined);
  }
});

test('the desktop launcher can disable CUDA composition without inheriting program overrides', () => {
  const env = launcherEnvironment({ OPENFILM_CUDA_COMPOSITE: '0', OPENFILM_COMPOSE_EXE: '/tmp/alternate' }, '/usr/bin');
  assert.equal(env.OPENFILM_CUDA_COMPOSITE, '0');
  assert.equal(env.OPENFILM_COMPOSE_EXE, undefined);
});
