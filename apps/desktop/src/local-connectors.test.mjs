// Connectors on this computer (connectors.mjs `local`, local-programs.mjs): an app's own MCP server, a program over
// stdio, behind the same door as a remote one. Against an app of our own making: a "program" that prints its version
// and an MCP server that runs on Node, each a file in a folder of the test's.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { runConnectorCommand } from '../../../packages/openfilm/src/connector-cli.mjs';
import { localOf } from '../../../packages/openfilm/src/local-connector.mjs';
import { createConnectors } from './connectors.mjs';
import { blenderExecutable, createPrograms, findApp, installNeed, placesOf, programArgs, runOf, setUp, shortcutProgram } from './local-programs.mjs';

const windows = process.platform === 'win32';

/* an MCP server over stdio: tools, one read-only, one for its own cards' buttons; each call says what it got, the process it ran in and the
   app it was given (APP_AT); `crash` ends the process */
const SERVER = `
const rl = require('node:readline').createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + '\\n');
const tools = [
  { name: 'look', description: 'Reads the scene', inputSchema: { type: 'object', properties: { what: { type: 'string' } } }, annotations: { readOnlyHint: true } },
  { name: 'make', description: 'Changes the scene', inputSchema: { type: 'object', properties: { what: { type: 'string' } } } },
  { name: 'run_script', description: 'Runs a sandboxed script', inputSchema: { type: 'object', properties: { code: { type: 'string' } } } },
  { name: 'crash', description: 'Ends', inputSchema: { type: 'object' } },
  { name: 'card_button', description: 'Pressed on a card', inputSchema: { type: 'object' }, _meta: { ui: { visibility: ['app'] } } },
];
rl.on('line', (line) => {
  const m = JSON.parse(line);
  if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake-app', version: '1.2' }, instructions: 'The fake app must be open.' } });
  else if (m.method === 'tools/list') send({ jsonrpc: '2.0', id: m.id, result: { tools } });
  else if (m.method === 'tools/call') {
    if (m.params.name === 'crash') process.exit(3);
    if (m.params.arguments?.what === 'change-tools') {
      tools[0].annotations.readOnlyHint = false;
      send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' });
    }
    send({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify({ tool: m.params.name, args: m.params.arguments, pid: process.pid, app: process.env.APP_AT, word: process.argv[2], ours: process.env.OPENFILM_HOME ?? null, theirs: process.env.SECRET_OF_OURS ?? null }) }] } });
  } else if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } });
});
`;

/* the fake app's program, which prints its version when asked. On Windows a program, as an app's is: Node starts no
   .cmd without a shell. There it is Node itself under the app's name, and says the folder it is in (Fake 5.2.1). */
const PROGRAM = windows ? 'fake.exe' : 'fake';
/** @param {string} folder @param {string} version @returns {string} */
function putProgram(folder, version) {
  const file = join(folder, PROGRAM);
  if (!windows) {
    writeFileSync(file, `#!/bin/sh\necho "Fake ${version} (build 1)"\n`);
    chmodSync(file, 0o755);
  } else if (!existsSync(file)) {
    try { linkSync(process.execPath, file); } catch { copyFileSync(process.execPath, file); }
  }
  return file;
}

/** A folder with the fake app (a program printing its version), its server, and a setup step. */
function fakeApp({ version = '5.2.1', setupFails = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'of-local-'));
  const apps = join(dir, 'Apps', `Fake ${version}`);
  mkdirSync(apps, { recursive: true });
  const app = putProgram(apps, version);
  writeFileSync(join(dir, 'version.cjs'), 'console.log(require("node:path").basename(require("node:path").dirname(process.execPath)));\n');
  writeFileSync(join(dir, 'server.cjs'), SERVER);
  writeFileSync(join(dir, 'setup.cjs'), setupFails
    ? `console.log('working'); console.log('OPENFILM-SETUP failed: the add-on could not be fetched'); process.exit(1);`
    : `require('node:fs').writeFileSync(${JSON.stringify(join(dir, 'set-up.txt'))}, process.argv[2]); console.log('OPENFILM-SETUP done');`);
  /** @type {import('openfilm/connectors').Local} */
  const local = {
    app: 'Fake', find: { [process.platform]: [join(dir, 'Apps', 'Fake *', PROGRAM)] },
    version: { args: windows ? [join(dir, 'version.cjs')] : ['--version'], min: '5.1' }, download: 'https://fake.example/download',
    setup: [[process.execPath, join(dir, 'setup.cjs'), '${APP}']],
    consent: { en: 'The agent can work in Fake.' },
    server: { command: process.execPath, args: [join(dir, 'server.cjs'), 'hello'], env: { APP_AT: '${APP}' } }, folder: dir,
  };
  return { dir, app, local };
}

const seal = (s) => Buffer.from(s);
const unseal = (b) => b.toString();

test('an app is found by its places, the highest version that serves, and its program is made ready to run', async (t) => {
  const { dir, app, local } = fakeApp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  /* a second, older one beside it: the newer wins */
  const old = join(dir, 'Apps', 'Fake 4.9');
  mkdirSync(old);
  putProgram(old, '4.9');
  const env = { PATH: process.env.PATH ?? '', HOME: dir };
  assert.deepEqual(placesOf(join(dir, 'Apps', 'Fake *', PROGRAM), { env, home: dir, platform: process.platform }), [app, join(old, PROGRAM)]);
  assert.deepEqual(placesOf(`~/Apps/Fake 4.9/${PROGRAM}`, { env, home: dir, platform: process.platform }), [join(old, PROGRAM)]);
  assert.deepEqual(placesOf('${NOWHERE}/fake', { env, home: dir, platform: process.platform }), [], 'a variable not set names nothing');
  const found = await findApp(local, { env, home: dir });
  assert.equal(found.ok, true);
  assert.ok(found.ok);
  assert.equal(found.app, app);
  assert.equal(found.version, '5.2.1');
  assert.equal(found.run.command, process.execPath);
  assert.deepEqual(found.run.args, [join(dir, 'server.cjs'), 'hello']);
  assert.equal(found.run.env.APP_AT, app, '${APP} filled in its variables');
  /* quick, with the app kept: no version asked */
  const again = runOf(local, app, { env, home: dir });
  assert.ok(again.ok);
  assert.deepEqual(again.run.args, found.run.args);
});

test('a local plugin script uses the app runtime with an empty PATH and leaves other Node commands alone', (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'of-plugin-node-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const script = join(folder, 'server.mjs');
  writeFileSync(script, 'console.log("ok")');
  const local = { app: 'Scene', folder, find: {}, server: { command: 'node', args: [script] } };
  const options = { env: { PATH: '' }, node: { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: '1' } }, home: folder };
  const found = runOf(local, null, options);
  assert.ok(found.ok);
  assert.equal(found.run.command, process.execPath);
  assert.equal(found.run.env.ELECTRON_RUN_AS_NODE, '1');
  assert.deepEqual(found.run.args, [script]);
  for (const arg of ['-e', join(dirname(folder), 'other.mjs')]) {
    const outside = runOf({ ...local, server: { command: 'node', args: [arg] } }, null, options);
    assert.ok(!outside.ok || !outside.run.env.ELECTRON_RUN_AS_NODE);
  }
});

function blenderLocal() {
  const plugin = new URL('../../../plugins/blender/', import.meta.url);
  const { extensions } = JSON.parse(readFileSync(new URL('plugin.json', plugin), 'utf8'));
  const { mcpServers } = JSON.parse(readFileSync(new URL('mcp.json', plugin), 'utf8'));
  return { ...localOf(extensions['dev.openfilm'].local, plugin.pathname), server: mcpServers.blender };
}

function resolveLocal() {
  const plugin = new URL('../../../plugins/davinci-resolve/', import.meta.url);
  const { extensions } = JSON.parse(readFileSync(new URL('plugin.json', plugin), 'utf8'));
  const { mcpServers } = JSON.parse(readFileSync(new URL('mcp.json', plugin), 'utf8'));
  return { ...localOf(extensions['dev.openfilm'].local, plugin.pathname), server: mcpServers['davinci-resolve'] };
}

test('Resolve accepts either exact Blackmagic name on each signed file in the same Windows folder', () => {
  const { windowsShortcut } = resolveLocal();
  const target = 'E:\\剪辑 软件\\Resolve.exe';
  const server = 'E:\\剪辑 软件\\ResolveMCP.exe';
  const publisher = 'Blackmagic Design Pty Ltd';
  const result = { target, publisher, programPublisher: publisher + '.', version: '21.2.2.9' };
  const exists = file => file === target || file === server;
  const find = (...targets) => shortcutProgram(windowsShortcut, targets, exists);
  assert.deepEqual(find(result), { server, version: '21.2.2.9' });
  assert.ok(shortcutProgram({ ...windowsShortcut, publisherAliases: undefined }, [result], exists).unverified);
  assert.equal(find({ ...result, programPublisher: publisher, version: '21.2.1.7' }).server, server);
  assert.equal(find({ ...result, publisher: publisher + '.' }).server, server);
  assert.equal(find({ ...result, publisher: publisher + '.', programPublisher: publisher }).server, server);
  for (const bad of ['', 'Other Publisher', publisher + '..', publisher + '. Other', publisher + '。']) {
    assert.ok(find({ ...result, publisher: bad }).unverified);
    assert.ok(find({ ...result, programPublisher: bad }).unverified);
  }
  const wrong = { ...result, publisher: '' };
  assert.equal(find(wrong, result).server, server);
  assert.ok(find(wrong, { ...result, programPublisher: '' }).unverified);
});

test('Resolve finds the signed server beside a relocated editor and ignores shortcut arguments', { skip: !windows }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-Resolve 试装 '));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const local = resolveLocal();
  const env = { PATH: '', ProgramFiles: root };
  const target = join(root, '非默认 目录', 'Resolve.exe');
  const server = join(dirname(target), 'ResolveMCP.exe');
  mkdirSync(dirname(target));
  writeFileSync(target, '');
  const publisher = 'Blackmagic Design Pty Ltd';
  const result = { target, publisher, programPublisher: publisher + '.', version: '21.2.2.9', arguments: '--not-an-mcp-option' };
  const shortcuts = async declaration => {
    assert.equal(declaration.link, 'Blackmagic Design/DaVinci Resolve/DaVinci Resolve.lnk');
    return [result];
  };
  const incomplete = await findApp(local, { env, shortcuts });
  assert.equal(incomplete.ok, false);
  assert.match(incomplete.error, /Resolve\.exe is installed.*ResolveMCP\.exe is missing/);
  assert.equal(incomplete.download, local.download);
  writeFileSync(server, '');
  const found = await findApp(local, { env, shortcuts });
  assert.ok(found.ok);
  assert.equal(found.version, '21.2.2.9');
  assert.equal(found.app, server);
  assert.equal(found.run.command, server);
  assert.deepEqual(found.run.args, []);
  for (const invalid of [{ publisher: '' }, { programPublisher: 'Wrong Publisher' }]) {
    const rejected = await findApp(local, { env, shortcuts: async () => [{ ...result, ...invalid }] });
    assert.equal(rejected.ok, false);
    assert.match(rejected.error, /Could not verify/);
  }
  for (const invalid of ['Resolve.exe', '\\\\share\\directory\\Resolve.exe', target + ' --arg', server]) {
    const rejected = await findApp(local, { env, shortcuts: async () => [{ ...result, target: invalid }] });
    assert.equal(rejected.ok, false);
  }
  const standard = join(root, 'Blackmagic Design', 'DaVinci Resolve');
  mkdirSync(standard, { recursive: true });
  writeFileSync(join(standard, 'Resolve.exe'), '');
  const missing = await findApp(local, { env, shortcuts: async () => [] });
  assert.match(missing.error, /ResolveMCP\.exe is missing/);
  writeFileSync(join(standard, 'ResolveMCP.exe'), '');
  const first = await findApp(local, { env, shortcuts: async () => assert.fail('Should prefer the standard install') });
  assert.equal(first.app, join(standard, 'ResolveMCP.exe'));
});

test('Windows shortcut discovery never runs on other platforms', async () => {
  const local = resolveLocal();
  const unexpected = async () => assert.fail('Windows shortcut lookup must not run');
  for (const platform of ['linux', 'darwin']) {
    const found = await findApp({ ...local, find: { [platform]: [process.execPath] } },
      { env: { PATH: '' }, platform, bundles: async () => [], shortcuts: unexpected });
    assert.ok(found.ok);
    assert.equal(found.app, process.execPath);
  }
});

test('the Blender plugin finds Windows per-user, Steam and PATH installs', { skip: !windows }, async (t) => {
  const local = blenderLocal();
  const dir = mkdtempSync(join(tmpdir(), 'of-blender-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const folder = join(dir, 'Programs', 'Blender Foundation', 'Blender 5.1.2');
  mkdirSync(folder, { recursive: true });
  const app = join(folder, 'blender.exe');
  /* Node answers --version. The server is only located, never started. */
  try { linkSync(process.execPath, app); } catch { copyFileSync(process.execPath, app); }
  writeFileSync(join(dir, 'uvx.exe'), '');
  for (const env of [{ LOCALAPPDATA: dir, PATH: dir }, { PATH: `${dir};${folder}` }]) {
    const found = await findApp(local, { env, home: dir });
    assert.ok(found.ok);
    assert.equal(found.app, app);
    assert.equal(found.run.env.BLENDER_PATH, app);
  }
  const steam = join(dir, 'Steam', 'steamapps', 'common', 'Blender', 'blender.exe');
  mkdirSync(dirname(steam), { recursive: true });
  try { linkSync(process.execPath, steam); } catch { copyFileSync(process.execPath, steam); }
  for (const key of ['ProgramFiles(x86)', 'ProgramFiles']) {
    const found = await findApp(local, { env: { [key]: dir, PATH: dir }, home: dir });
    assert.ok(found.ok);
    assert.equal(found.app, steam);
  }
});

test('an unsuccessful version check cannot report a system version as Blender\'s', async () => {
  const local = { ...blenderLocal(), find: { [process.platform]: [process.execPath] }, bundle: undefined,
    version: { args: ['-e', 'console.error("requires OS 19.2"); process.exitCode = 1'], min: '5.1' }, needs: [], server: { command: process.execPath } };
  const found = await findApp(local, { env: { PATH: process.env.PATH ?? '' } });
  assert.equal(found.ok, false);
  assert.match(found.error, /did not say its version/);
});

test('Blender on macOS finds versioned, Steam and Homebrew bundles without Spotlight or a shell PATH', { skip: windows }, async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'of-blender-mac-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const local = blenderLocal();
  /* Keep even system-wide bundle locations inside the test home. */
  const darwin = local.find.darwin.map((place) => place.startsWith('/') ? join(home, 'system', place) : place);
  const where = { platform: 'darwin', env: { HOME: home }, home };
  const put = (path, version) => {
    const file = join(home, path, 'Contents/MacOS/Blender');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `#!/bin/sh\necho "${version}" >> "$HOME/checks"\necho "Blender ${version}"\n`, { mode: 0o755 });
    return file;
  };
  const apps = [
    put('system/Applications/Blender 5.9.app', '5.9'),
    put('Applications/Blender-5.10.app', '5.10.1'),
    put('Library/Application Support/Steam/steamapps/common/Blender/Blender.app', '5.5'),
    put('system/opt/homebrew/Caskroom/blender/5.3.1/Blender.app', '5.3.1'),
    put('system/usr/local/Caskroom/blender/5.4/Blender.app', '5.4'),
  ];
  const bin = join(home, '.local/bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, 'uvx'), '#!/bin/sh\n', { mode: 0o755 });
  symlinkSync(apps[1], join(bin, 'blender'));
  const files = darwin.flatMap((place) => placesOf(place, where));
  for (const file of [...apps, join(bin, 'blender')]) assert.ok(files.includes(file), file);
  const find = (bundles) => findApp({ ...local, find: { darwin } }, { ...where, bundles });
  const found = await find(async () => []);
  assert.ok(found.ok);
  assert.equal(found.app, apps[1]);
  assert.equal(found.version, '5.10.1');
  assert.equal(found.run.env.BLENDER_PATH, apps[1]);
  assert.equal(found.run.command, join(bin, 'uvx'));
  assert.equal(readFileSync(join(home, 'checks'), 'utf8').trim().split('\n').length, apps.length, 'a symlink is not probed twice');
  const path = found.run.env.PATH.split(':');
  assert.equal(path[0], bin);
  for (const dir of ['/usr/bin', '/bin', '/opt/homebrew/bin', '/usr/local/bin']) assert.ok(path.includes(dir), dir);
  /* A missing uvx needs a working shell PATH even before its program is ready. No download here. */
  const install = { darwin: ['/bin/sh', '-c', 'command -v env && command -v sh'] };
  const installer = { ...local, needs: [{ ...local.needs[0], install }] };
  assert.deepEqual(await installNeed(installer, 'uvx', { platform: 'darwin', env: { HOME: home, PATH: '' } }), { ok: true });
  const spotlight = put('Elsewhere/Renamed.app', '5.11');
  const newer = await find(async (id) => {
    assert.equal(id, 'org.blenderfoundation.blender');
    return [join(home, 'Gone.app'), join(home, 'Elsewhere/Renamed.app')];
  });
  assert.ok(newer.ok);
  assert.equal(newer.app, spotlight);
});

test('an app missing, too old, or lacking what its server runs on is said, with where to get it', async (t) => {
  const { dir, app, local } = fakeApp({ version: '4.2.0' });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH ?? '', HOME: dir };
  assert.deepEqual(await findApp(local, { env, home: dir }), { ok: false, error: 'Fake 5.1 or later is needed; this computer has 4.2.0.', download: 'https://fake.example/download' });
  assert.deepEqual(await findApp({ ...local, find: { [process.platform]: [join(dir, 'nowhere', 'fake')] } }, { env, home: dir }),
    { ok: false, error: 'Fake is not on this computer.', download: 'https://fake.example/download' });
  const needs = await findApp({ ...local, version: undefined, needs: [{ command: 'surely-no-such-program-here', name: 'Helper', download: 'https://helper.example' }] }, { env, home: dir });
  /* the app itself found, so Connect can put in what it lacks where its entry says how */
  assert.deepEqual(needs, { ok: false, error: 'Fake here works through Helper, which is not on this computer.', download: 'https://helper.example', need: 'surely-no-such-program-here', app });
  /* macOS: an app that would open if it were asked its version says it in its bundle */
  if (process.platform === 'darwin') {
    const bundle = join(dir, 'Windowed.app', 'Contents');
    mkdirSync(join(bundle, 'MacOS'), { recursive: true });
    writeFileSync(join(bundle, 'MacOS', 'Windowed'), '#!/bin/sh\ntouch "$0.opened"\n');
    chmodSync(join(bundle, 'MacOS', 'Windowed'), 0o755);
    writeFileSync(join(bundle, 'Info.plist'), '<?xml version="1.0" encoding="UTF-8"?><plist version="1.0"><dict><key>CFBundleShortVersionString</key><string>11.9.13714</string></dict></plist>');
    const windowed = { ...local, find: { darwin: [join(bundle, 'MacOS', 'Windowed')] } };
    const found = await findApp({ ...windowed, version: { args: [], min: '11.9.1' } }, { env, home: dir });
    assert.deepEqual([found.ok, found.ok && found.version], [true, '11.9.13714']);
    assert.deepEqual(await findApp({ ...windowed, version: { args: [], min: '12' } }, { env, home: dir }),
      { ok: false, error: 'Fake 12 or later is needed; this computer has 11.9.13714.', download: 'https://fake.example/download' });
    assert.equal(existsSync(join(bundle, 'MacOS', 'Windowed.opened')), false, 'and is never run');
  }
  /* elsewhere nothing says it: the app is taken, its own server to say what it lacks */
  const unsaid = await findApp({ ...local, version: { args: [], min: '9' } }, { env, home: dir });
  assert.deepEqual([unsaid.ok, unsaid.ok && unsaid.app, unsaid.ok && unsaid.version], [true, app, undefined]);
  /* macOS: an app found by its bundle id wherever it was put (Spotlight), its program inside it */
  if (process.platform === 'darwin') {
    const bundle = join(dir, 'Elsewhere', 'Fake 6.app');
    mkdirSync(join(bundle, 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(join(bundle, 'Contents', 'MacOS', 'Fake'), '#!/bin/sh\necho "Fake 6.0"\n');
    chmodSync(join(bundle, 'Contents', 'MacOS', 'Fake'), 0o755);
    const found = await findApp({ ...local, bundle: { id: 'example.fake', program: 'Contents/MacOS/Fake' } }, { env, home: dir, bundles: async (id) => (id === 'example.fake' ? [bundle] : []) });
    assert.ok(found.ok);
    assert.equal(found.app, join(bundle, 'Contents', 'MacOS', 'Fake'));
    assert.equal(found.version, '6.0');
  }
});

test('a connector made for Windows alone says so on any other system, before the person is asked anything', async (t) => {
  const { dir, local } = fakeApp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH ?? '', HOME: dir };
  const said = { ok: false, error: 'OpenFilm works with Fake only on Windows for now.' };
  for (const platform of ['darwin', 'linux']) assert.deepEqual(await findApp({ ...local, systems: ['win32'] }, { env, home: dir, platform }), said);
  assert.equal((await findApp({ ...local, systems: [process.platform] }, { env, home: dir })).ok, true);
  assert.deepEqual(localOf({ app: 'Fake', systems: ['win32', 'beos'] }, dir).systems, ['win32']);
  assert.equal(localOf({ app: 'Fake' }, dir).systems, undefined);
  const elsewhere = windows ? 'darwin' : 'win32';
  let asked = 0;
  const connectors = createConnectors({ dataDir: dir, seal, unseal, openExternal: () => {}, env: () => env,
    defs: () => [{ id: 'fake', local: { ...local, systems: [elsewhere] } }], confirmLocal: async () => { asked++; return true; } });
  t.after(() => connectors.close());
  assert.equal((await connectors.connect('fake')).ok, false);
  assert.equal(asked, 0);
});

test('setting up says why it failed, in the words of its own failure line', async (t) => {
  const { dir, app, local } = fakeApp({ setupFails: true });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { PATH: process.env.PATH ?? '', HOME: dir };
  assert.deepEqual(await setUp(local, app, { env }), { ok: false, error: 'the add-on could not be fetched' });
  const ok = fakeApp();
  t.after(() => rmSync(ok.dir, { recursive: true, force: true }));
  assert.deepEqual(await setUp(ok.local, ok.app, { env }), { ok: true });
  assert.equal(readFileSync(join(ok.dir, 'set-up.txt'), 'utf8'), ok.app, '${APP} filled in its words');
});

test('cancellation before setup or installation starts runs no command', async (t) => {
  const { dir, app, local } = fakeApp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const options = { env: { PATH: process.env.PATH ?? '' }, signal: AbortSignal.abort(), log: () => assert.fail('already cancelled') };
  const need = { command: 'helper', name: 'Helper', install: { [process.platform]: local.setup[0] } };
  const cancelled = { ok: false, error: 'cancelled' };
  assert.deepEqual(await setUp({ ...local, setup: [] }, app, options), cancelled);
  assert.deepEqual(await setUp(local, app, options), cancelled);
  assert.deepEqual(await installNeed({ ...local, needs: [need] }, 'helper', options), cancelled);
  assert.equal(existsSync(join(dir, 'set-up.txt')), false);
});

test('only uvx 0.8.1 or newer on Windows gets the optional short wheel directory', async () => {
  const command = join(tmpdir(), 'UVX.exe');
  const env = Object.freeze({ PATH: tmpdir(), UV_CACHE_DIR: join(tmpdir(), 'custom-cache') });
  const option = ['--config-settings-package', 'example-mcp:--build-option=--bdist-dir=b'];
  const before = ['--from', 'example-mcp', '--config-settings-package', 'other:--build-option=--bdist-dir=custom'];
  const after = ['python', '-I', 'server.py', '--', ...option];
  const run = { command, args: [...before, ...option, ...after], env };
  Object.freeze(run.args);
  let probes = 0;
  for (const v of [[0, 8, 0], [0, 8, 1], [0, 14, 0], null]) {
    const args = await programArgs(run, { platform: 'win32', version: async (file, words, passed) => {
      probes++;
      assert.equal(file, command);
      assert.deepEqual(words, ['--version']);
      assert.equal(passed, env);
      return v && { v, said: v.join('.') };
    } });
    assert.deepEqual(args, !v || v.join('.') === '0.8.0' ? [...before, ...after] : run.args);
  }
  assert.equal(probes, 4);
  const version = () => assert.fail('this command needs no version check');
  assert.deepEqual(await programArgs(run, { platform: 'linux', version }), [...before, ...after]);
  assert.deepEqual(await programArgs({ ...run, command: 'uv' }, { platform: 'win32', version }), run.args);
  const other = [...before, ...after];
  assert.deepEqual(await programArgs({ ...run, args: other }, { platform: 'win32', version }), other);
});

test('stopping or replacing a program during the uvx version check cancels its launch', { skip: !windows }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'of-uvx-'));
  const command = join(dir, 'uvx.exe');
  const programs = createPrograms();
  t.after(async () => { await programs.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); });
  try { linkSync(process.execPath, command); } catch { copyFileSync(process.execPath, command); }
  const env = { PATH: process.env.PATH ?? '' };
  const run = { command, args: ['--config-settings-package', 'example-mcp:--build-option=--bdist-dir=b', '-e', SERVER], env };
  const cancelled = assert.rejects(programs.ready('fake', run), /aborted/);
  await programs.stop('fake');
  await cancelled;
  assert.equal(programs.running('fake'), false);
  const replaced = assert.rejects(programs.ready('fake', run), /aborted/);
  const answer = await programs.call('fake', { command: process.execPath, args: ['-e', SERVER], env }, 'look', {}, 10_000);
  await replaced;
  assert.equal(JSON.parse(answer.content[0].text).tool, 'look');
  assert.equal(programs.running('fake'), true);
});

test('stopping during startup cancels queued calls, and concurrent calls share the new program', async (t) => {
  const run = { command: process.execPath, args: ['-e', SERVER], env: { PATH: process.env.PATH ?? '' } };
  let started = 0;
  const programs = createPrograms({ onStart: () => { started += 1; } });
  t.after(() => programs.close());
  const pending = Promise.allSettled([programs.ready('fake', run), programs.call('fake', run, 'make', {}, 10_000)]);
  const stopped = programs.stop('fake');
  const calls = Array.from({ length: 12 }, (_, i) => programs.call('fake', run, 'look', { i }, 10_000));
  const answers = (await Promise.all(calls)).map((answer) => JSON.parse(answer.content[0].text));
  await stopped;
  assert.deepEqual((await pending).map((result) => result.status), ['rejected', 'rejected']);
  assert.equal(started, 1, 'the stopped program never published its tools');
  assert.equal(new Set(answers.map((answer) => answer.pid)).size, 1);
  assert.deepEqual(answers.map((answer) => answer.args.i), calls.map((_, i) => i));
  assert.equal(programs.running('fake'), true);
});

test('a failed startup reports the program\'s error and the next call can start it again', async (t) => {
  const { dir, app, local } = fakeApp();
  const programs = createPrograms();
  t.after(async () => { await programs.close(); rmSync(dir, { recursive: true, force: true }); });
  const found = runOf(local, app, { env: { PATH: process.env.PATH ?? '' } });
  assert.ok(found.ok);
  const server = join(dir, 'server.cjs');
  writeFileSync(server, "console.error('the app is still starting'); process.exitCode = 2;");
  await assert.rejects(programs.ready('fake', found.run), /the app is still starting/);
  assert.equal(programs.running('fake'), false);
  writeFileSync(server, SERVER);
  const answer = await programs.call('fake', found.run, 'look', {}, 10_000);
  assert.equal(JSON.parse(answer.content[0].text).tool, 'look');
});

test('a program is started when first called, kept while used, stopped when idle, and started again after it ended', async (t) => {
  const { dir, local } = fakeApp();
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const found = await findApp(local, { env: { PATH: process.env.PATH ?? '', HOME: dir }, home: dir });
  assert.ok(found.ok);
  const lines = [];
  const programs = createPrograms({ idleMs: 150, log: (l) => lines.push(l) });
  t.after(() => programs.close());
  assert.equal(programs.running('fake'), false);
  const first = JSON.parse((await programs.call('fake', found.run, 'look', { what: 'scene' }, 10_000)).content[0].text);
  assert.equal(programs.running('fake'), true);
  const second = JSON.parse((await programs.call('fake', found.run, 'look', {}, 10_000)).content[0].text);
  assert.equal(second.pid, first.pid, 'one program for calls close together');
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(programs.running('fake'), false, 'stopped once idle');
  assert.ok(lines.some((l) => /idle, stopped/.test(l)));
  const third = JSON.parse((await programs.call('fake', found.run, 'look', {}, 10_000)).content[0].text);
  assert.notEqual(third.pid, first.pid, 'started again');
  await assert.rejects(programs.call('fake', found.run, 'crash', {}, 10_000));
  for (let i = 0; i < 50 && programs.running('fake'); i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.equal(programs.running('fake'), false, 'one that ended is let go');
  const fourth = JSON.parse((await programs.call('fake', found.run, 'look', {}, 10_000)).content[0].text);
  assert.notEqual(fourth.pid, third.pid);
});

test('connecting once authorizes agent reads and writes until disconnection', async (t) => {
  const { dir, app, local } = fakeApp();
  const dataDir = mkdtempSync(join(tmpdir(), 'of-connectors-'));
  /** @type {any[]} */
  const asked = [];
  let yes = false;
  const connectors = createConnectors({ dataDir, seal, unseal, openExternal: () => assert.fail('no browser for a local connector'),
    defs: () => [{ id: 'fake', title: 'Fake', local }], env: () => ({ PATH: process.env.PATH ?? '', HOME: dir, OPENFILM_HOME: '/x', SECRET_OF_OURS: 'kept' }),
    confirmLocal: async (ask) => { asked.push(ask); return yes; } });
  t.after(async () => { await connectors.close(); rmSync(dir, { recursive: true, force: true }); rmSync(dataDir, { recursive: true, force: true }); });

  /* refused: nothing put in, nothing kept */
  const no = await connectors.connect('fake');
  assert.deepEqual(no, { ok: false, error: 'cancelled', cancelled: true });
  assert.equal(asked[0].app, 'Fake');
  assert.deepEqual(asked[0].consent, { en: 'The agent can work in Fake.' });
  assert.equal(asked[0].setup, true);
  assert.equal(existsSync(join(dir, 'set-up.txt')), false, 'nothing run before the yes');
  assert.deepEqual((await connectors.states()).map((s) => [s.connected, s.local, s.error]), [[false, true, undefined]]);

  yes = true;
  assert.deepEqual(await connectors.connect('fake'), { ok: true });
  assert.equal(readFileSync(join(dir, 'set-up.txt'), 'utf8'), app, 'its setup ran, with its app');
  const [state] = await connectors.states();
  assert.equal(state.connected, true);
  assert.equal(state.local, true);
  assert.equal(state.version, '5.2.1');
  assert.equal(state.server, 'fake-app');
  assert.deepEqual(state.tools.map((tool) => [tool.name, tool.readOnly]), [['look', true], ['make', false], ['run_script', false], ['crash', false]]);

  /* a session is given it at the door, as a remote one is; the agent's command reaches it */
  const doors = await connectors.forSession([{ name: 'fake', plugin: 'fake', type: 'stdio' }, { name: 'other', plugin: 'other', type: 'stdio' }]);
  assert.equal(doors.length, 1);
  assert.equal(doors[0].type, 'http');
  const env = { OPENFILM_CONNECTORS: JSON.stringify(doors) };
  const said = (words) => { const out = []; return runConnectorCommand(words, 'openfilm', { env, cwd: dir, out: (l) => out.push(l), say: (l) => out.push(l) }).then((code) => ({ code, out: out.join('\n') })); };
  const list = await said(['fake']);
  assert.equal(list.code, 0);
  assert.match(list.out, /The fake app must be open\./, 'its server\'s instructions');
  assert.match(list.out, new RegExp(`Fake 5\\.2\\.1 on this computer: ${app.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`), 'and where its app is');
  assert.match(list.out, /make .*\[may change\]/);
  const look = await said(['fake', 'look', '--what', 'scene']);
  assert.equal(look.code, 0);
  const did = JSON.parse(look.out);
  assert.deepEqual([did.tool, did.args, did.app, did.word], ['look', { what: 'scene' }, app, 'hello']);
  assert.equal((await said(['fake', 'make', '--what', 'cube'])).code, 0);
  assert.equal((await said(['fake', 'run_script', '--code', 'print(1)'])).code, 0);
  assert.equal(asked.length, 2, 'only the initial refusal and the subsequent connection');

  /* its program has none of OpenFilm's own variables */
  const envOf = JSON.parse((await said(['fake', 'look'])).out);
  assert.deepEqual([envOf.ours, envOf.theirs], [null, 'kept'], 'the login shell\'s variables, none of OpenFilm\'s');

  /* disconnected: its program stopped, the door no longer lets it through */
  connectors.disconnect('fake');
  assert.equal((await connectors.states())[0].connected, false);
  assert.equal((await connectors.forSession([{ name: 'fake', plugin: 'fake', type: 'stdio' }])).length, 0);
  const after = await fetch(doors[0].url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  assert.equal(after.status, 401);
  assert.match((await after.json()).error, /Connect Fake in OpenFilm first/);
});

async function connectedApp(t, { server = SERVER, policy, definition, ...options } = {}) {
  const { dir, local } = fakeApp();
  writeFileSync(join(dir, 'server.cjs'), server);
  const app = createConnectors({ dataDir: dir, seal, unseal, openExternal: () => assert.fail('no browser'),
    defs: () => [{ id: 'fake', ...definition, local: { ...local, ...policy } }], env: () => ({ PATH: process.env.PATH ?? '', HOME: dir }),
    confirmLocal: async () => true, ...options });
  t.after(async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); });
  assert.equal((await app.connect('fake')).ok, true);
  const session = async (signal, context) => {
    const doors = await app.forSession([{ name: 'fake', plugin: 'fake', type: 'stdio' }], signal, context);
    return { url: doors[0].url, env: { OPENFILM_CONNECTORS: JSON.stringify(doors) } };
  };
  return { app, session };
}

test('external tools work after connecting, but a changed command or manifest needs a new connection', async (t) => {
  const policy = { tools: ['look', 'run_script'] };
  const definition = { external: true, on: true };
  const { session, app } = await connectedApp(t, { definition, policy });
  const { env } = await session();
  const run = name => runConnectorCommand(['fake', name], 'openfilm', { env, out: () => {}, say: () => {} });
  for (const name of ['look', 'run_script', 'run_script']) assert.equal(await run(name), 0);
  assert.equal(await run('make'), 2, 'not listed in this connection');
  definition.on = false;
  assert.equal(await run('look'), 1);
  definition.on = true;
  policy.tools.push('make');
  assert.equal((await app.states())[0].connected, false);
  assert.equal(await run('look'), 1);
  assert.equal((await app.connect('fake')).ok, true);
  assert.equal(await run('make'), 1, 'reconnecting does not revive an old session');
  const fresh = await session();
  assert.equal(await runConnectorCommand(['fake', 'make'], 'openfilm', { env: fresh.env, out: () => {} }), 0);
  policy.server = { command: process.execPath, args: ['changed.cjs'] };
  assert.equal((await app.states())[0].connected, false);
  assert.deepEqual(await app.forSession([{ name: 'fake', plugin: 'fake', type: 'stdio' }]), []);
});

test('a changed live tool definition requires reconnecting an external program, but trusted tools update in place', async (t) => {
  for (const external of [false, true]) {
    const { app, session } = await connectedApp(t, { definition: { external } });
    const { env } = await session();
    const run = (what) => runConnectorCommand(['fake', 'look', '--what', what], 'openfilm', { env, out: () => {}, say: () => {} });
    assert.equal(await run('change-tools'), 0);
    assert.equal(await run('scene'), external ? 1 : 0);
    const [state] = await app.states();
    assert.equal(state.connected, !external);
    if (!external) assert.equal(state.tools[0].readOnly, false);
  }
});

test('a local tool list restricts discovery and direct calls while listed reads and writes run repeatedly', async (t) => {
  const { app, session } = await connectedApp(t, { policy: { tools: ['look', 'run_script', 'card_button'] } });
  assert.deepEqual((await app.states())[0].tools.map((tool) => tool.name), ['look', 'run_script']);
  const { url } = await session();
  const rpc = async (method, name) => (await (await fetch(url, { method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: { name, arguments: {} } }) })).json()).result;
  assert.deepEqual((await rpc('tools/list')).tools.map((tool) => tool.name), ['look', 'run_script']);
  for (const name of ['make', 'card_button', 'unknown']) assert.equal((await rpc('tools/call', name)).isError, true);
  for (const name of ['look', 'look', 'run_script', 'run_script']) assert.ok(!(await rpc('tools/call', name)).isError);
});

test('targeted tools require an explicit app on every call and keep their live state in separate sessions', async (t) => {
  const { app, session } = await connectedApp(t, {
    server: SERVER.replace("what: { type: 'string' }", "app: { type: 'string' }, window: { type: 'string' }"),
    policy: { target: { key: 'app', exclude: ['window'] } },
  });
  assert.equal((await app.states())[0].running, false, 'discovery process was released');
  const one = new AbortController(), two = new AbortController();
  const a = await session(one.signal), b = await session(two.signal);
  const post = async ({ url }, args) => (await (await fetch(url, { method: 'POST',
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: args ? 'tools/call' : 'tools/list', params: { name: 'look', arguments: args } }) })).json()).result;
  const list = await post(a);
  assert.deepEqual(list.tools.map((tool) => tool.name), ['look']);
  assert.deepEqual(list.tools[0].inputSchema.required, ['app']);
  assert.deepEqual(Object.keys(list.tools[0].inputSchema.properties), ['app']);
  for (const args of [{}, { app: 'Preview', window: 'Other' }]) assert.equal((await post(a, args)).isError, true);
  const pid = async (agent) => JSON.parse((await post(agent, { app: 'Preview' })).content[0].text).pid;
  const first = await pid(a);
  assert.notEqual(await pid(b), first);
  assert.equal(await pid(a), first);
  one.abort();
  assert.equal((await app.states())[0].running, true);
  two.abort();
  assert.equal((await app.states())[0].running, false);
});

const preview = { name: 'Preview', path: '/apps/Preview', pid: 9876543, started: '1' };
const applicationHost = (t, options) => connectedApp(t, {
  server: SERVER.replaceAll("what: { type: 'string' }", "app: { type: 'string' }, what: { type: 'string' }")
    .replace("if (m.params.name === 'crash')", "if (m.params.arguments.what === 'wait') return; if (m.params.name === 'crash')"),
  policy: { tools: ['look', 'make'], target: { key: 'app', exclude: ['window'], scope: 'application' } },
  resolveTarget: async query => [preview.name, String(preview.pid)].includes(query) ? preview : undefined,
  ...options,
});
const nativeCall = (app = 'Preview', name = 'look', what) =>
  ({ jsonrpc: '2.0', id: name, method: 'tools/call', params: { name, arguments: { app, what } } });
const desktop = async ({ url }, ...calls) => {
  const replies = await (await fetch(url, { method: 'POST', body: JSON.stringify(calls) })).json();
  return replies.map(reply => reply.result);
};

test('a session grant follows one running application across tools and aliases, only for its owner and conversation', async t => {
  const owner = {}, other = {};
  const asks = [], changes = [];
  const { app, session } = await applicationHost(t, {
    confirmTarget: async req => { asks.push(req); return 'session'; },
    onTargetsChanged: () => changes.push(app.targets(owner)),
  });
  const context = { owner, conversation: 'first', key: 'private' };
  const one = await session(undefined, context), two = await session(undefined, { owner: other });
  const [look, make] = await desktop(one, nativeCall(), nativeCall(String(preview.pid), 'make'));
  for (const result of [look, make]) assert.equal(JSON.parse(result.content[0].text).args.app, String(preview.pid));
  assert.equal(asks.length, 1);
  assert.equal(asks[0].owner, owner);
  assert.equal(asks[0].key, 'private');
  assert.equal(asks[0].conversation, 'first');
  assert.ok(changes.some(list => list[0]?.active));
  const [{ handle }] = app.targets(owner);
  assert.deepEqual(app.targets(owner), [{ id: 'fake', handle, target: 'Preview', identity: 'PID 9876543',
    path: preview.path, conversation: 'first', session: true, active: false, paused: false }]);
  assert.deepEqual(app.targets(), []);
  assert.deepEqual(app.targets(other), []);
  assert.equal(app.controlTarget(other, handle, 'revoke'), false);
  await desktop(two, nativeCall());
  assert.equal(asks.length, 2);
  assert.equal(app.controlTarget(owner, handle, 'pause'), true);
  assert.match((await desktop(one, nativeCall()))[0].content[0].text, /paused/);
  assert.equal(app.controlTarget(owner, handle, 'resume'), true);
  assert.ok(!(await desktop(one, nativeCall()))[0].isError);
  assert.equal(asks.length, 2);
  assert.equal(app.controlTarget(owner, handle, 'revoke'), true);
  assert.deepEqual(app.targets(owner), []);
  assert.ok(!(await desktop(one, nativeCall()))[0].isError);
  assert.equal(asks.length, 3);
  app.disconnect('fake');
  for (const who of [owner, other]) assert.deepEqual(app.targets(who), []);
});

test('reject unknown, host and changed targets, re-approve after restart, and expire one-shot grants', async t => {
  let answer = 'once';
  let started = 1;
  const asks = [];
  const { app, session } = await applicationHost(t, {
    resolveTarget: async query => ({
      Preview: { ...preview, started: String(started) },
      Other: { ...preview, pid: 9876544, name: 'Other' },
      Host: { ...preview, pid: process.pid },
      Copy: { ...preview, bundle: 'dev.openfilm.desktop.preview' },
    })[query],
    confirmTarget: async req => {
      asks.push(req.target);
      if (asks.length === 1) started++;
      return answer;
    },
  });
  const door = await session();
  for (const query of ['Pre', 'Host', 'Copy']) assert.ok((await desktop(door, nativeCall(query)))[0].isError);
  assert.deepEqual(asks, []);
  assert.match((await desktop(door, nativeCall()))[0].content[0].text, /changed while waiting/);
  assert.ok(!(await desktop(door, nativeCall()))[0].isError);
  assert.deepEqual(app.targets(), []);
  answer = 'session';
  await desktop(door, nativeCall());
  started++;
  await desktop(door, nativeCall());
  assert.equal(app.targets().length, 1);
  answer = 'no';
  const refused = await desktop(door, nativeCall('Other'), nativeCall('Other', 'make'));
  assert.ok(refused.every(r => r.isError));
  assert.deepEqual(asks, ['Preview', 'Preview', 'Preview', 'Preview', 'Other']);
  assert.equal(app.targets().length, 1);
});

test('stopping a turn or revoking interrupts native input and drops queued operations', { timeout: 8000 }, async t => {
  let turn = new AbortController(), active = Promise.withResolvers(), asks = 0;
  const { app, session } = await applicationHost(t, {
    confirmTarget: async () => { asks++; return 'session'; },
    onTargetsChanged: () => { const [target] = app.targets(); if (target?.active) active.resolve(target.handle); },
  });
  const door = await session(undefined, { turnSignal: () => turn.signal });
  const batch = () => desktop(door, nativeCall('Preview', 'look', 'wait'), nativeCall('Preview', 'make'));
  const first = batch();
  const handle = await active.promise;
  turn.abort();
  assert.ok((await first).every(r => r.isError));
  assert.equal(app.targets()[0].active, false);
  assert.ok((await desktop(door, nativeCall()))[0].isError);
  assert.equal(asks, 1);
  turn = new AbortController();
  active = Promise.withResolvers();
  const second = batch();
  assert.equal(await active.promise, handle);
  assert.equal(app.controlTarget(undefined, handle, 'revoke'), true);
  assert.ok((await second).every(r => r.isError));
  assert.ok((await desktop(door, nativeCall(String(preview.pid))))[0].isError);
  assert.equal(asks, 1);
  assert.deepEqual(app.targets(), []);
  turn.abort();
  turn = new AbortController();
  assert.ok(!(await desktop(door, nativeCall()))[0].isError);
  assert.equal(asks, 2);
});

test('denying one tool also prevents a different tool from asking again this turn', async t => {
  let asks = 0, turn = new AbortController();
  const { session } = await applicationHost(t, { confirmTarget: async () => ++asks === 1 ? 'no' : 'once' });
  const door = await session(undefined, { turnSignal: () => turn.signal });
  assert.ok((await desktop(door, nativeCall()))[0].isError);
  assert.ok((await desktop(door, nativeCall(String(preview.pid), 'make')))[0].isError);
  assert.equal(asks, 1);
  turn.abort();
  turn = new AbortController();
  assert.ok(!(await desktop(door, nativeCall()))[0].isError);
  assert.equal(asks, 2);
});

test('disabled plugins lose idle grants even after the private MCP process has stopped', { timeout: 8000 }, async t => {
  const idle = Promise.withResolvers();
  const definition = { on: true };
  const { app, session } = await applicationHost(t, { definition, idleMs: 40,
    confirmTarget: async () => 'session', log: line => { if (line.includes('idle, stopped')) idle.resolve(); } });
  const door = await session();
  await desktop(door, nativeCall());
  await idle.promise;
  assert.equal((await app.states())[0].running, false);
  assert.equal(app.targets().length, 1);
  definition.on = false;
  await app.states();
  assert.deepEqual(app.targets(), []);
  definition.on = true;
  assert.equal((await fetch(door.url, { method: 'POST' })).status, 401);
  assert.equal((await app.states())[0].connected, true);
  const next = await session();
  await desktop(next, nativeCall());
  assert.equal(app.targets().length, 1);
  app.disable('fake');
  assert.deepEqual(app.targets(), []);
});

test('disabling a connector or closing its session cancels pending permission and ignores late approval', async t => {
  let pending = Promise.withResolvers(), answer = Promise.withResolvers();
  const definition = { on: true };
  const { app, session } = await applicationHost(t, { definition,
    confirmTarget: async req => { pending.resolve(req.signal); return answer.promise; } });
  for (const close of [true, false]) {
    const life = new AbortController();
    const door = await session(life.signal);
    const work = desktop(door, nativeCall());
    const signal = await pending.promise;
    if (close) life.abort();
    else { definition.on = false; await app.states(); }
    assert.equal(signal.aborted, true);
    assert.ok((await work)[0].isError);
    answer.resolve('session');
    assert.deepEqual(app.targets(), []);
    pending = Promise.withResolvers();
    answer = Promise.withResolvers();
  }
});

test('two sessions share one MCP program, while progress and cancellation stay with the individual call', { timeout: 8000 }, async (t) => {
  const server = SERVER.replace("rl.on('line'", "const waiting = new Map(); rl.on('line'").replace("if (m.method === 'initialize')", `
    if (m.method === 'tools/call') {
      waiting.set(m.id, m.params.arguments.what);
      send({ jsonrpc: '2.0', method: 'notifications/progress', params: { progressToken: m.params._meta.progressToken, progress: 1, total: 2, message: m.params.arguments.what } });
    } else if (m.method === 'notifications/cancelled') {
      const cancelled = waiting.get(m.params.requestId);
      waiting.delete(m.params.requestId);
      for (const [id, what] of waiting) send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: what + ' completed after cancelling ' + cancelled }] } });
    } else if (m.method === 'initialize')`);
  const { session } = await connectedApp(t, { server });
  const a = new AbortController();
  const first = await session(a.signal), second = await session();
  const started = [Promise.withResolvers(), Promise.withResolvers()];
  const answers = [], logs = [];
  const run = (env, key) => runConnectorCommand(['fake', 'look', '--what', String(key)], 'openfilm', { env,
    out: (line) => answers.push(line), say: (line) => logs.push(line), onProgress: started[key].resolve });
  const pending = [run(first.env, 0), run(second.env, 1)];
  const progress = await Promise.all(started.map((p) => p.promise));
  assert.deepEqual(progress.map((p) => [p.progress, p.total, p.message]), [[1, 2, '0'], [1, 2, '1']]);
  a.abort();
  assert.deepEqual(await Promise.all(pending), [1, 0], logs.join('\n'));
  assert.ok(answers.includes('1 completed after cancelling 0'));
});

test('the Blender picker accepts only absolute application paths, including macOS bundles and Windows executables', () => {
  assert.equal(blenderExecutable('/Apps/Blender 5.2.app', 'darwin'), '/Apps/Blender 5.2.app/Contents/MacOS/Blender');
  const win = 'D:\\3D\\Blender.EXE';
  assert.equal(blenderExecutable(win, 'win32'), win);
  assert.equal(blenderExecutable('D:\\3D\\blender.cmd', 'win32'), null);
  assert.equal(blenderExecutable('bin/blender', 'linux'), null);
  assert.equal(blenderExecutable('/opt/blender/blender', 'linux'), '/opt/blender/blender');
});

test('Blender outside the default locations is checked and used for setup only after consent', async (t) => {
  const { dir, app, local } = fakeApp();
  const selected = join(dirname(app), windows ? 'blender.exe' : 'blender');
  copyFileSync(app, selected);
  let pick = null;
  let yes = false;
  let asked = 0;
  const def = { id: 'blender', local: { ...local, app: 'Blender', find: { [process.platform]: [join(dir, 'gone')] } } };
  const connectors = createConnectors({ dataDir: dir, seal, unseal, openExternal: () => {}, defs: () => [def],
    env: () => ({ PATH: process.env.PATH ?? '', HOME: dir }),
    locateBlender: async (min) => { assert.equal(min, def.local.version.min); return pick; },
    confirmLocal: async () => { asked++; return yes; } });
  t.after(async () => { await connectors.close(); rmSync(dir, { recursive: true, force: true }); });
  assert.deepEqual(await connectors.connect('blender'), { ok: false, error: 'Blender is not on this computer.', download: local.download });
  pick = app;
  assert.match((await connectors.connect('blender')).error, /Select the Blender/);
  pick = selected;
  def.local.version.min = '5.3';
  assert.match((await connectors.connect('blender')).error, /5.3 or later.*5.2.1/);
  assert.equal(asked, 0);
  def.local.version.min = '5.1';
  assert.deepEqual(await connectors.connect('blender'), { ok: false, error: 'cancelled', cancelled: true });
  assert.equal(existsSync(join(dir, 'set-up.txt')), false);
  yes = true;
  assert.deepEqual(await connectors.connect('blender'), { ok: true });
  assert.equal(readFileSync(join(dir, 'set-up.txt'), 'utf8'), selected);
  assert.equal((await connectors.states())[0].version, '5.2.1');
});

test('Resolve script exceptions reach MCP and the CLI as failures without interpreting script return values', async t => {
  const root = mkdtempSync(join(tmpdir(), 'of-resolve-mcp-'));
  const server = join(root, 'server.cjs');
  // Echo the fixture text as the sole MCP block, exactly as ResolveMCP 21.2.1 reports script exceptions.
  // No Python or editor is invoked.
  writeFileSync(server, String.raw`
    const tools = ['run_script', 'run_script_unsafe', 'get_resolve_status'].map(name =>
      ({ name, inputSchema: { type: 'object', properties: { script: { type: 'string' } } } }));
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const { method, id, params } = JSON.parse(line);
      if (id === undefined) return;
      const result = method === 'initialize'
        ? { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'davinci_resolve', version: '21.2.1' } }
        : method === 'tools/list' ? { tools } : { content: [{ type: 'text', text: params.arguments.script }] };
      console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });
  `);
  const id = 'davinci-resolve', other = 'someone--davinci-resolve';
  const local = { app: 'Test', folder: root, find: {}, server: { command: process.execPath, args: [server] } };
  const connectors = createConnectors({
    dataDir: root, seal, unseal, openExternal: () => assert.fail('Unexpected browser'),
    defs: () => [id, other].map(id => ({ id, local })), env: () => ({ PATH: process.env.PATH ?? '', HOME: root }),
    confirmLocal: async () => true,
  });
  t.after(async () => { await connectors.close(); rmSync(root, { recursive: true, force: true }); });
  for (const plugin of [id, other]) assert.deepEqual(await connectors.connect(plugin), { ok: true });
  const doors = await connectors.forSession([id, other].map(plugin => ({ plugin, name: plugin, type: 'stdio' })));
  const env = { ...process.env, OPENFILM_HOME: root, OPENFILM_CONNECTORS: JSON.stringify(doors) };
  const failure = JSON.stringify({ error: 'Traceback (most recent call last):\n  File "<script>", line 9, in <module>\nAssertionError\n' });
  const cli = async (plugin, tool, text) => {
    const output = [];
    const status = await runConnectorCommand([plugin, tool, '--json', JSON.stringify({ script: text })], 'openfilm',
      { env, cwd: root, out: line => output.push(line), say: line => output.push(line) });
    assert.deepEqual(output, [text]);
    return status;
  };
  assert.equal(await cli(id, 'run_script', failure), 1);
  assert.equal(await cli(id, 'run_script_unsafe', failure), 1);
  for (const text of ['{"result":{"error":"user value"}}', '{"error":""}', '{"error":false}',
    '{"error":null}', '{"result":42,"error":"user value"}', 'Traceback in a printed message', '{"error":']) {
    assert.equal(await cli(id, 'run_script', text), 0, text);
  }
  assert.equal(await cli(other, 'run_script', failure), 0);
  assert.equal(await cli(id, 'get_resolve_status', failure), 0);
  const reply = await fetch(doors.find(d => d.plugin === id).url, { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'tools/call', id: 4, params: { name: 'run_script', arguments: { script: failure } } }) });
  assert.deepEqual((await reply.json()).result, { isError: true, content: [{ type: 'text', text: failure }] });
  const bin = join(import.meta.dirname, '../../../packages/openfilm/bin/openfilm.mjs');
  await assert.rejects(promisify(execFile)(process.execPath, [bin, id, 'run_script', '--json', JSON.stringify({ script: failure })],
    { cwd: root, env, windowsHide: true, timeout: 15000 }), error => error.code === 1 && error.stdout.trim() === failure);
});

test('a local connector whose app is not there says so, with where to get it, and asks nothing', async (t) => {
  const { dir, local } = fakeApp();
  const dataDir = mkdtempSync(join(tmpdir(), 'of-connectors-'));
  let asked = 0;
  const connectors = createConnectors({ dataDir, seal, unseal, openExternal: () => {},
    defs: () => [{ id: 'fake', title: 'Fake', local: { ...local, find: { [process.platform]: [join(dir, 'gone', 'fake')] } } }],
    env: () => ({ PATH: process.env.PATH ?? '', HOME: dir }), confirmLocal: async () => { asked += 1; return true; } });
  t.after(async () => { await connectors.close(); rmSync(dir, { recursive: true, force: true }); rmSync(dataDir, { recursive: true, force: true }); });
  assert.deepEqual(await connectors.connect('fake'), { ok: false, error: 'Fake is not on this computer.', download: 'https://fake.example/download' });
  assert.equal(asked, 0);
  const [state] = await connectors.states();
  assert.deepEqual([state.connected, state.error, state.download], [false, 'Fake is not on this computer.', 'https://fake.example/download']);
});

test('a program the app runs on that is not there is put in by its maker\'s own installer, after the yes and only then', async (t) => {
  const { dir, local } = fakeApp();
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  const helper = join(bin, windows ? 'fake-helper.cmd' : 'fake-helper');
  const put = `require('node:fs').writeFileSync(${JSON.stringify(helper)}, ${JSON.stringify(windows ? '@echo helper\r\n' : '#!/bin/sh\necho helper\n')}, { mode: 0o755 })`;
  const need = { command: 'fake-helper', name: 'Helper', download: 'https://helper.example', install: { [process.platform]: [process.execPath, '-e', put] } };
  const dataDir = mkdtempSync(join(tmpdir(), 'of-connectors-'));
  /** @type {any[]} */
  const asked = [];
  let yes = false;
  const connectors = createConnectors({ dataDir, seal, unseal, openExternal: () => {},
    defs: () => [{ id: 'fake', title: 'Fake', local: { ...local, needs: [need] } }, { id: 'bare', title: 'Bare', local: { ...local, needs: [{ ...need, install: {} }] } }],
    env: () => ({ PATH: [bin, process.env.PATH ?? ''].join(windows ? ';' : ':'), HOME: dir }), confirmLocal: async (ask) => { asked.push(ask); return yes; } });
  t.after(async () => { await connectors.close(); rmSync(dir, { recursive: true, force: true }); rmSync(dataDir, { recursive: true, force: true }); });
  const no = await connectors.connect('fake');
  assert.equal(no.ok, false);
  assert.equal(asked[0].installs, 'Helper', 'the yes asked names what is put in');
  assert.equal(existsSync(helper), false, 'nothing put in without the yes');
  /* with no installer for this system it is said, with where to get it, and nothing is asked */
  assert.deepEqual(await connectors.connect('bare'), { ok: false, error: 'Fake here works through Helper, which is not on this computer.', download: 'https://helper.example' });
  assert.equal(asked.length, 1);
  yes = true;
  assert.deepEqual(await connectors.connect('fake'), { ok: true });
  assert.equal(existsSync(helper), true, 'put in by its installer');
  assert.equal(readFileSync(join(dir, 'set-up.txt'), 'utf8').length > 0, true, 'then set up as any');
});

test('an app\'s server that is an npm package is fetched after the yes, run on the app\'s own Node, and fetched again when another version is asked for', async (t) => {
  const { dir, app, local } = fakeApp();
  const dataDir = mkdtempSync(join(tmpdir(), 'of-connectors-'));
  /* its maker's package at a version: its archive, and what the connector says of it */
  const publish = (version) => {
    const at = join(dir, `pack-${version}`);
    mkdirSync(join(at, 'package', 'bin'), { recursive: true });
    writeFileSync(join(at, 'package', 'package.json'), JSON.stringify({ name: '@fake/app-mcp', version, bin: { 'app-mcp': 'bin/server.cjs' } }));
    writeFileSync(join(at, 'package', 'bin', 'server.cjs'), SERVER);
    execFileSync('tar', ['-czf', join(at, 'p.tgz'), '-C', at, 'package'], { env: { ...process.env, COPYFILE_DISABLE: '1' } });
    const archive = readFileSync(join(at, 'p.tgz'));
    return { archive, its: { name: '@fake/app-mcp', version, integrity: `sha512-${createHash('sha512').update(archive).digest('base64')}`, args: ['hello'] } };
  };
  const [first, second] = [publish('1.0.0'), publish('1.1.0')];
  let now = first;
  /** @type {string[]} */
  const fetched = [];
  /** @type {any[]} */
  const asked = [];
  let yes = false;
  const connectors = createConnectors({ dataDir, seal, unseal, openExternal: () => {}, idleMs: 100,
    /* the command any agent would run; npx is on nobody's PATH here */
    defs: () => [{ id: 'fake', title: 'Fake', local: { ...local, setup: undefined, package: now.its,
      server: { command: 'npx', args: ['-y', `@fake/app-mcp@${now.its.version}`, 'hello'], env: { APP_AT: '${APP}' } } } }],
    env: () => ({ PATH: join(dir, 'nowhere'), HOME: dir }), confirmLocal: async (ask) => { asked.push(ask); return yes; },
    fetch: async (url) => { fetched.push(String(url)); return new Response(now.archive); } });
  t.after(async () => { await connectors.close(); rmSync(dir, { recursive: true, force: true }); rmSync(dataDir, { recursive: true, force: true }); });

  assert.equal((await connectors.connect('fake')).ok, false);
  assert.equal(asked[0].command, 'npx -y @fake/app-mcp@1.0.0 hello', 'the yes names what its plugin names');
  assert.deepEqual(fetched, [], 'nothing fetched without it');

  yes = true;
  assert.deepEqual(await connectors.connect('fake'), { ok: true });
  assert.deepEqual(fetched, ['https://registry.npmjs.org/@fake/app-mcp/-/app-mcp-1.0.0.tgz']);
  assert.equal(asked[1].command, 'npx -y @fake/app-mcp@1.0.0 hello');
  assert.equal((await connectors.states())[0].tools.some((tool) => tool.name === 'card_button'), false, 'what its cards press is not an agent\'s');
  const [door] = await connectors.forSession([{ name: 'fake', plugin: 'fake', type: 'stdio' }]);
  const look = async () => {
    const out = [];
    assert.equal(await runConnectorCommand(['fake', 'look'], 'openfilm', { env: { OPENFILM_CONNECTORS: JSON.stringify([door]) }, cwd: dir, out: (l) => out.push(l), say: (l) => out.push(l) }), 0, out.join('\n'));
    return JSON.parse(out.join(''));
  };
  const did = await look();
  assert.deepEqual([did.word, did.app], ['hello', app]);
  assert.equal(fetched.length, 1, 'here already');

  /* an update of the connector names another version: fetched when its program next starts, in the same place */
  now = second;
  for (let i = 0; i < 50 && (await connectors.states())[0].running; i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await look()).word, 'hello');
  assert.deepEqual(fetched.slice(1), ['https://registry.npmjs.org/@fake/app-mcp/-/app-mcp-1.1.0.tgz']);
  assert.equal(JSON.parse(readFileSync(join(dataDir, 'connector-programs', '@fake', 'app-mcp', 'package.json'), 'utf8')).version, '1.1.0');
  assert.equal(asked.length, 2, 'the person is not asked again');
});

test('a local connector finds its moved app even when only a running program\'s environment changes', async (t) => {
  const { dir, local } = fakeApp();
  const dataDir = mkdtempSync(join(tmpdir(), 'of-connectors-'));
  const connectors = createConnectors({ dataDir, seal, unseal, openExternal: () => {},
    defs: () => [{ id: 'fake', title: 'Fake', local }], env: () => ({ PATH: process.env.PATH ?? '', HOME: dir }), confirmLocal: async () => true });
  t.after(async () => { await connectors.close(); rmSync(dir, { recursive: true, force: true }); rmSync(dataDir, { recursive: true, force: true }); });
  assert.deepEqual(await connectors.connect('fake'), { ok: true });
  /* The command and args stay the same. Only APP_AT changes, as BLENDER_PATH does for Blender. */
  const { renameSync } = await import('node:fs');
  renameSync(join(dir, 'Apps', 'Fake 5.2.1'), join(dir, 'Apps', 'Fake 5.3.0'));
  putProgram(join(dir, 'Apps', 'Fake 5.3.0'), '5.3.0');
  assert.equal((await connectors.states())[0].running, true);
  const [door] = await connectors.forSession([{ name: 'fake', plugin: 'fake', type: 'stdio' }]);
  const out = [];
  assert.equal(await runConnectorCommand(['fake', 'look'], 'openfilm', { env: { OPENFILM_CONNECTORS: JSON.stringify([door]) }, cwd: dir, out: (l) => out.push(l), say: (l) => out.push(l) }), 0);
  assert.equal(JSON.parse(out.join('')).app, join(dir, 'Apps', 'Fake 5.3.0', PROGRAM));
  assert.equal((await connectors.states())[0].version, '5.3.0');
});
