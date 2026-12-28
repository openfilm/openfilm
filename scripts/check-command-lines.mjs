// Windows x64, Node 24. Use a dedicated, trusted npm prefix, never the user's own installation.
// npm install -g --prefix <prefix> --ignore-scripts --no-audit --no-fund @box/cli@4.11.1 @asana-api/cli@1.0.1 @shopify/cli@5.2.9 @wecom/cli@1.3.6 https://creator-open.iqiyi.com/cli/iqiyihao.tgz
// node scripts/check-command-lines.mjs <prefix> <results.json>
// These plugins give the agent a skill. There is no OpenFilm-hosted MCP server to call.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

assert(process.platform === 'win32' && process.arch === 'x64' && Number(process.versions.node.split('.')[0]) >= 24,
  'Use Windows x64 and Node 24 or later.');
assert(process.argv.length === 4, 'Expected a dedicated npm prefix and a new report file.');
const prefix = resolve(process.argv[2]);
const report = resolve(process.argv[3]);
assert(!existsSync(report), 'Use a new report file.');
assert(!prefix.includes(';') && !existsSync(join(prefix, 'node.exe')), 'Use a clean npm prefix.');
const root = mkdtempSync(join(dirname(report), '命令行 QA-'));
const guard = join(import.meta.dirname, 'fixtures', 'command-line-offline.cjs');
const home = join(root, 'OpenFilm');
const cwd = join(root, '工作 目录');
mkdirSync(cwd);
writeFileSync(join(cwd, '.env'), '');
process.env.OPENFILM_PLUGINS = resolve(import.meta.dirname, '../plugins');
process.env.OPENFILM_OFFICIAL_SKILLS = join(home, 'official');
process.env.OPENFILM_HOME = home;
const { pluginStates, pluginSkillDir, setPluginOn } = await import('../packages/openfilm/src/plugins.mjs');
const { skillCatalogueFor } = await import('../apps/desktop/src/agent-skills.mjs');

const rounds = 3;
const cases = [
  {
    id: 'box', program: 'box', pkg: '@box/cli', status: 'users:get me --json --fields id,name,login',
    expected: 'No default environment found (exit 2)',
    test(run) {
      assert.match(run('search --help'), /--ancestor-folder-ids/);
      for (const kind of ['files', 'folders']) assert.match(run(kind + ':download --help'), /--\[no-\]overwrite/);
      assert.match(run(this.status, 2), /No default environment found/);
    },
  },
  {
    id: 'asana', program: 'asana-cli', pkg: '@asana-api/cli', status: 'auth status',
    expected: 'MISSING_CREDENTIAL (exit 2)',
    test(run) {
      assert.match(run('attachments download --help'), /--output/);
      assert.match(run('stories list --help'), /--resource-subtype/);
      assert.match(run('tasks get', 2), /missing --task/);
      assert.match(run(this.status, 2), /MISSING_CREDENTIAL/);
    },
  },
  {
    id: 'shopify', program: 'shopify', pkg: '@shopify/cli', status: 'store auth list --json',
    expected: 'sessions=[] (exit 0)',
    test(run) {
      assert.match(run('store execute --help'), /--allow-mutations/);
      const { definitions } = JSON.parse(run('store execute --json-schema'));
      assert(definitions.Result && definitions.Error);
      assert.deepEqual(JSON.parse(run(this.status)).sessions, []);
    },
  },
  { id: 'baidu-netdisk', program: 'bdpan' },
  {
    id: 'iqiyihao', program: 'iqiyihao', pkg: '@iqiyihao/creator-open-cli', status: 'check',
    expected: 'auth=warn (exit 0)',
    test(run) {
      assert.equal(JSON.parse(run('schema bad-example', 2)).error.code, 'BAD_REQUEST');
      assert.equal(JSON.parse(run('schema search')).data.command.name, 'search');
      assert(JSON.parse(run('schema publish')).data.matched.some((cmd) => cmd.name === 'publish <file>'));
      const check = JSON.parse(run(this.status));
      assert(check.ok && check.data.checks.some((c) => c.id === 'auth' && c.status === 'warn'));
    },
  },
  {
    id: 'wecom', program: 'wecom-cli', pkg: '@wecom/cli', status: 'auth show --status',
    expected: 'unauthorized (exit 0)',
    // The native program can look up commands online even for general help. Only use local auth help.
    test(run) {
      assert.match(run('auth show --help'), /--status/);
      assert.equal(run(this.status), 'unauthorized');
    },
  },
];

function runCommand(program, args, profile) {
  // Never evaluate commands from a skill, a result, or user input. Only static cases above.
  assert(/^[a-z0-9-]+$/.test(program) && /^[a-z0-9 :,-]+$/.test(args));
  const { SystemRoot, SystemDrive } = process.env;
  const local = join(profile, 'local');
  const roaming = join(profile, 'roaming');
  const temp = join(profile, 'temp');
  for (const folder of [roaming, local, temp]) mkdirSync(folder, { recursive: true });
  const flags = ['--no-addons', '--permission', '--require=' + guard, '--allow-fs-read=' + guard,
    '--allow-fs-read=' + prefix, '--allow-fs-read=' + cwd, '--allow-fs-read=' + profile, '--allow-fs-write=' + profile];
  // Only the WeCom npm shim needs to invoke a native child. Keep its config empty and route HTTP to loopback.
  if (program === 'wecom-cli') flags.push('--allow-child-process');
  const env = {
    SystemRoot, SystemDrive, WINDIR: SystemRoot, OS: 'Windows_NT', PROCESSOR_ARCHITECTURE: 'AMD64',
    COMSPEC: join(SystemRoot, 'System32', 'cmd.exe'), PATHEXT: '.EXE;.CMD',
    PATH: [prefix, dirname(process.execPath), join(SystemRoot, 'System32')].join(';'),
    HOME: profile, USERPROFILE: profile, LOCALAPPDATA: local, APPDATA: roaming, TEMP: temp, TMP: temp,
    XDG_CONFIG_HOME: roaming, XDG_CACHE_HOME: local, XDG_DATA_HOME: profile, WECOM_CLI_CONFIG_DIR: join(profile, 'wecom'),
    HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1', NO_COLOR: '1', CI: 'true',
    SHOPIFY_CLI_NO_ANALYTICS: '1', SHOPIFY_CLI_NO_AUTOUPDATE: '1', OCLIF_DISABLE_AUTOUPDATE: '1',
    NODE_OPTIONS: flags.map((f) => '"' + f.replaceAll('\\', '/') + '"').join(' '),
  };
  const command = program + '.cmd ' + args;
  const child = spawnSync(env.COMSPEC, ['/d', '/s', '/c', command], {
    env, cwd, windowsHide: true, timeout: 18000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (child.error) throw new Error(command + ' ' + child.error.code);
  return child;
}

async function verify(c) {
  const { id, program, pkg } = c;
  const state = pluginStates(home).find((plugin) => plugin.id === id);
  assert(state?.commandLine === program && !state.mcpServers);
  const skill = readFileSync(join(pluginSkillDir(id, id), 'SKILL.md'), 'utf8');
  const checks = ['OpenFilm skill on/off/on', 'vendor executable mapping'];
  for (const on of [true, false, true]) {
    setPluginOn(id, on, home);
    const { skills } = await skillCatalogueFor({ prefsHome: home, cwd, mine: join(home, 'mine') });
    const matches = skills.filter((s) => s.name === 'openfilm/' + id);
    assert.equal(matches.length, Number(on));
    if (on) assert(matches[0].description.includes(program));
  }
  if (!pkg) {
    assert.match(skill, /on Windows, only inside WSL/);
    return { id, stage: 'unsupported-windows', checks, passed: false,
      limitations: ['No native Windows CLI. No WSL or terms acceptance.'], next: 'Separate WSL test after user setup.' };
  }
  const info = JSON.parse(readFileSync(join(prefix, 'node_modules', pkg, 'package.json'), 'utf8'));
  assert(info.name === pkg && info.bin[program] && existsSync(join(prefix, program + '.cmd')));
  if (id === 'wecom') assert.equal(info.version, '1.3.6', 'Review local-only commands before using another native version.');
  const version = id === 'shopify' ? 'version' : '--version';
  assert(skill.includes(program + ' ' + version) && skill.includes(program + ' ' + c.status));
  const profile = join(root, id);
  const responses = new Map();
  let blocked = false;
  let calls = 0;
  const run = (args, code = 0) => {
    const p = runCommand(program, args, profile);
    assert.equal(p.status, code, program + ' ' + args + ' exit ' + p.status);
    blocked ||= p.stderr.includes('OPENFILM_QA_OFFLINE');
    const body = (code ? p.stdout + p.stderr : p.stdout).trim();
    if (responses.has(args)) assert(responses.get(args) === body, 'Response changed for ' + program + ' ' + args);
    else responses.set(args, body);
    calls++;
    return body;
  };
  assert(run(version).includes(info.version));
  for (let i = 0; i < rounds; i++) {
    c.test(run);
    run(version);
  }
  checks.push('version ' + info.version, rounds + ' rounds, ' + calls + ' calls with stable output and exit codes', c.expected);
  const limitations = ['No sign-in, account data or changes.'];
  if (blocked) limitations.push('Background network attempt intercepted.');
  if (id === 'wecom') limitations.push('Only local auth help. General help may require online discovery.');
  return { id, stage: 'windows-offline', checks, passed: true, limitations,
    next: 'Validate read access with a separately authorized test account.' };
}

const results = [];
for (const c of cases) {
  try { results.push(await verify(c)); }
  catch (error) {
    // Do not print vendor output, profiles or credentials.
    const line = error.stack?.match(/check-command-lines\.mjs:(\d+)/)?.[1];
    results.push({ id: c.id, stage: 'failed', checks: [], passed: false,
      limitations: ['Validation failed at line ' + (line ?? '?')], next: 'Review the isolated fixture.' });
    process.exitCode = 1;
  }
  console.log(c.id, results.at(-1).stage, results.at(-1).limitations.join(' '));
}
writeFileSync(report, JSON.stringify(results, null, 2) + '\n', { flag: 'wx' });
