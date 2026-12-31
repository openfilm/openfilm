import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { agentUpdatePlan, createAgentUpdates, deepseekUpdateFeed, latestAgentVersion, UPDATE_PACKAGES } from './agent-updates.mjs';
import { spawn, spawnSync } from 'node:child_process';
import { updateWithReceipt } from './agents.mjs';
import { OWN_AGENT_IDS } from './agent-definitions.mjs';

const json = (data) => new Response(JSON.stringify(data));
const native = { realpath: p => p, read: () => { throw new Error('no package'); }, win: false };
function fixture(t, extra = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'of-agent-updates-'));
  let clock = 100000, current = '1.0.0', busy = false, fetches = 0;
  const agents = [{ id: 'claude', path: '/home/me/.local/bin/claude', status: 'ready' }];
  const launched = [], updated = [], changes = [];
  const opts = { dataDir: dir, getAgents: () => agents, now: () => clock, identity: p => p, plan: a => agentUpdatePlan(a, native),
    readVersion: async (_id, path) => ({ ok: true, version: current, path }), fetch: async () => { fetches++; return json({ stable: '1.0.1', latest: '1.0.2' }); },
    onChange: () => changes.push(1), onUpdated: async id => { updated.push(id); }, isBusy: () => busy,
    openCommand: async (...args) => { launched.push(args); return { ok: true }; }, openDesktop: async () => {}, openLink: async () => {}, ...extra };
  const controller = createAgentUpdates(opts);
  t.after(() => { controller.stop(); rmSync(dir, { recursive: true, force: true }); });
  return { controller, opts, agents, dir, launched, updated, changes, setVersion: v => { current = v; }, setBusy: v => { busy = v; }, advance: ms => { clock += ms; }, fetches: () => fetches };
}

test('each integrated agent has a trusted update action; unknown agents have none', () => {
  for (const id of OWN_AGENT_IDS) assert.ok(agentUpdatePlan({ id, path: '/Users/me/.local/bin/' + id }, native), id);
  assert.deepEqual(agentUpdatePlan({ id: 'openfilm' }), { kind: 'desktop' });
  assert.deepEqual(agentUpdatePlan({ id: 'byok' }), { kind: 'desktop' });
  assert.equal(agentUpdatePlan({ id: 'injected', path: '/x' }, native), null);
  assert.equal(agentUpdatePlan({ id: 'codex' }, native), null);
});

test('updates target the exact native path, npm prefix, or owning app, including spaces and Windows quotes', () => {
  assert.equal(agentUpdatePlan({ id: 'codex', path: "/Users/Zoë's tools/codex" }, native).command, "'/Users/Zoë'\\''s tools/codex' update");
  assert.equal(agentUpdatePlan({ id: 'claude', path: "C:\\Users\\O'Neil\\bin\\claude.exe" }, { ...native, win: true }).command, "& 'C:\\Users\\O''Neil\\bin\\claude.exe' update");
  const real = '/Users/河/.nvm/versions/node/v24/lib/node_modules/@openai/codex/bin/codex.js';
  const read = p => { if (p.endsWith('/@openai/codex/package.json')) return JSON.stringify({ name: '@openai/codex' }); throw new Error('absent'); };
  assert.equal(agentUpdatePlan({ id: 'codex', path: '/usr/local/bin/codex' }, { ...native, realpath: () => real, read }).command,
    "npm install -g --prefix '/Users/河/.nvm/versions/node/v24' @openai/codex@latest");
  assert.equal(agentUpdatePlan({ id: 'claude', path: '/opt/homebrew/Caskroom/claude-code/2.1/bin/claude' }, native).command, 'brew upgrade --cask claude-code');
  assert.equal(agentUpdatePlan({ id: 'codex', path: '/Applications/Codex.app/Contents/Resources/codex' }, native).kind, 'link');
  assert.equal(agentUpdatePlan({ id: 'claude', path: '/Users/me/Library/Application Support/Claude/claude-code/2/bin/claude' }, native).managed, true);
  assert.deepEqual(agentUpdatePlan({ id: 'codex', path: 'C:\\Users\\me\\AppData\\Local\\OpenAI\\Codex\\bin\\9e1da79431da526b\\codex.exe' }, { ...native, win: true }), { kind: 'link', url: 'https://chatgpt.com/download/', managed: true });
  assert.deepEqual(agentUpdatePlan({ id: 'codex', path: 'C:\\Users\\me\\AppData\\Local\\OpenAI\\Codex\\bin\\codex.exe' }, { ...native, win: true }), { kind: 'link', url: 'https://chatgpt.com/download/', managed: true });
  assert.equal(agentUpdatePlan({ id: 'codex', path: 'C:\\Tools\\codex.exe' }, { ...native, win: true }).command, "& 'C:\\Tools\\codex.exe' update");
  const winNpmCodex = 'C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\bin\\codex.js';
  assert.equal(agentUpdatePlan({ id: 'codex', path: winNpmCodex }, { ...native, win: true, read: p => p.endsWith('\\@openai\\codex\\package.json') ? '{"name":"@openai/codex"}' : (() => { throw 0; })() }).command,
    "npm install -g --prefix 'C:\\Users\\me\\AppData\\Roaming\\npm' @openai/codex@latest");
  assert.equal(agentUpdatePlan({ id: 'codex', path: '/opt/openai/codex/bin/codex' }, native).command, "'/opt/openai/codex/bin/codex' update");
  assert.equal(agentUpdatePlan({ id: 'claude', path: 'C:\\OpenAI\\Codex\\bin\\claude.exe' }, { ...native, win: true }).command, "& 'C:\\OpenAI\\Codex\\bin\\claude.exe' update");
  const opencodeManaged = agentUpdatePlan({ id: 'opencode', path: 'C:\\Users\\me\\AppData\\Roaming\\ai.opencode.desktop\\cli\\1.2.3\\opencode-cli.exe' }, { ...native, win: true });
  assert.equal(opencodeManaged.kind, 'link');
  assert.equal(opencodeManaged.managed, true);
  for (const dir of ['cli', 'runtime']) {
    const copilotManaged = agentUpdatePlan({ id: 'copilot', path: `C:\\Users\\me\\AppData\\Local\\github-copilot-sdk\\${dir}\\1.0.0\\copilot.exe` }, { ...native, win: true });
    assert.equal(copilotManaged.kind, 'link');
    assert.equal(copilotManaged.managed, true);
  }
  const v2 = '/usr/local/lib/node_modules/@opencode/cli/bin/opencode';
  assert.match(agentUpdatePlan({ id: 'opencode', path: v2 }, { ...native, read: p => p.endsWith('/@opencode/cli/package.json') ? '{"name":"@opencode/cli"}' : (() => { throw 0; })() }).command, /@opencode\/cli@latest$/);
  const v1 = '/usr/local/lib/node_modules/opencode-ai/bin/opencode';
  assert.match(agentUpdatePlan({ id: 'opencode', path: v1 }, { ...native, read: p => p.endsWith('/opencode-ai/package.json') ? '{"name":"opencode-ai"}' : (() => { throw 0; })() }).command, / opencode-ai@latest$/);
  /* the newer agents' own update commands; Devin Desktop keeps its own copy; Muse Code updates itself */
  assert.equal(agentUpdatePlan({ id: 'mimo', path: '/Users/me/.mimocode/bin/mimo' }, native).command, "'/Users/me/.mimocode/bin/mimo' upgrade");
  assert.equal(agentUpdatePlan({ id: 'kiro', path: '/Users/me/.local/bin/kiro-cli' }, native).command, "'/Users/me/.local/bin/kiro-cli' update");
  assert.equal(agentUpdatePlan({ id: 'atomcode', path: '/Users/me/.local/bin/atomcode' }, native).command, "'/Users/me/.local/bin/atomcode' upgrade");
  assert.equal(agentUpdatePlan({ id: 'devin', path: '/Applications/Devin.app/Contents/Resources/app/extensions/windsurf/devin/bin/devin' }, native).managed, true);
  assert.equal(agentUpdatePlan({ id: 'muse', path: '/Users/me/.local/bin/muse' }, native).kind, 'link');
  const grok = '/usr/local/lib/node_modules/@xai-official/grok/bin/grok';
  assert.match(agentUpdatePlan({ id: 'grok', path: grok }, { ...native, realpath: () => grok, read: p => p.endsWith('/@xai-official/grok/package.json') ? '{"name":"@xai-official/grok"}' : (() => { throw 0; })() }).command, / @xai-official\/grok@latest$/);
});

test('version metadata uses official channels, separate OpenCode majors and platform manifests', async () => {
  const seen = [];
  const get = async url => { seen.push(url); return json({ stable: '2.0.1', latest: '2.0.2', version: '1.5.7' }); };
  for (const id of Object.keys(UPDATE_PACKAGES)) assert.ok(await latestAgentVersion(id, { fetch: get }));
  assert.equal(await latestAgentVersion('claude', { fetch: get }), '2.0.1');
  await latestAgentVersion('opencode', { fetch: get, current: '1.19.6' });
  assert.equal(seen.at(-1), 'https://registry.npmjs.org/-/package/opencode-ai/dist-tags');
  await latestAgentVersion('opencode', { fetch: get, current: '2.2.7' });
  assert.match(seen.at(-1), /%40opencode%2Fcli\/dist-tags$/);
  assert.equal(await latestAgentVersion('antigravity', { fetch: get, platform: 'darwin', arch: 'arm64' }), '1.5.7');
  assert.match(seen.at(-1), /darwin_arm64.json$/);
  assert.equal(await latestAgentVersion('cursor', { fetch: async () => new Response('DOWNLOAD_URL="https://downloads.cursor.com/lab/2026.11.11-b912975/darwin/arm64/file"') }), '2026.11.11-b912975');
  assert.equal(await latestAgentVersion('deepseek', { fetch: () => assert.fail('no public feed') }), null);
  await assert.rejects(latestAgentVersion('claude', { fetch: async () => json({ latest: '$(bad)' }) }), /valid version/);
});

test('checks are read-only, deduplicated, cached, and distinguish stable releases from failures', async t => {
  const f = fixture(t), c = f.controller;
  await Promise.all([c.check('claude'), c.check('claude')]);
  assert.equal(f.fetches(), 1);
  assert.equal(c.state('claude').status, 'available');
  assert.equal(c.state('claude').latestVersion, '1.0.1');
  assert.deepEqual(f.launched, []);
  await c.check('claude'); assert.equal(f.fetches(), 1);
  await c.check('claude', { fresh: true }); assert.equal(f.fetches(), 2);
  f.setVersion('1.0.2'); await c.check('claude', { fresh: true });
  assert.equal(c.state('claude').status, 'current', 'do not downgrade a newer channel');
  assert.deepEqual(f.updated, ['claude'], 'external updates refresh connection/model discovery');
  const failed = fixture(t, { fetch: async () => new Response('', { status: 503 }) });
  await failed.controller.check('claude');
  assert.equal(failed.controller.state('claude').status, 'unknown');
  assert.equal(failed.controller.state('claude').version, '1.0.0');
  assert.match(failed.controller.state('claude').error, /503/);
});

test('all installed agents are checked even if disabled; app-managed and uninstalled choices are honest', async t => {
  const f = fixture(t);
  f.agents.push({ id: 'codex', path: '/codex', shown: false, status: 'off' }, { id: 'qwen', path: null }, { id: 'deepseek', path: '/dsh' });
  await f.controller.checkAll({ fresh: true });
  assert.equal(f.fetches(), 2);
  assert.equal(f.controller.state('codex').status, 'available');
  assert.equal(f.controller.state('qwen').status, 'unchecked');
  assert.equal(f.controller.state('deepseek').status, 'managed');
  assert.equal(f.controller.state('openfilm').action.kind, 'desktop');
});

test('running turns delay updates; only a verified version change refreshes models, once', async t => {
  const f = fixture(t); f.setBusy(true);
  await Promise.all([f.controller.update('claude'), f.controller.update('claude')]);
  assert.equal(f.controller.state('claude').status, 'queued');
  assert.equal(f.launched.length, 0);
  await f.controller.poll(); assert.equal(f.launched.length, 0);
  f.setBusy(false); await f.controller.poll();
  assert.equal(f.launched.length, 1);
  assert.equal(f.controller.state('claude').status, 'updating');
  await f.controller.poll(); assert.deepEqual(f.updated, [], 'opening Terminal alone is not success');
  f.setVersion('1.0.1'); await f.controller.poll();
  assert.equal(f.controller.state('claude').status, 'current');
  assert.deepEqual(f.updated, ['claude']);
  await f.controller.poll(); assert.deepEqual(f.updated, ['claude']);
});

test('failed or cancelled updates stay visible and can be retried', async t => {
  const f = fixture(t, { openCommand: async () => ({ ok: false, error: 'Terminal refused' }) });
  assert.deepEqual(await f.controller.update('claude'), { ok: false, error: 'Terminal refused' });
  assert.equal(f.controller.state('claude').status, 'error');
  const expired = fixture(t); await expired.controller.update('claude'); expired.advance(16 * 60_000); await expired.controller.poll();
  assert.equal(expired.controller.state('claude').status, 'error');
  assert.match(expired.controller.state('claude').error, /No version change/);
  assert.deepEqual(expired.updated, []);
});

test('an installer/app link does not run an arbitrary command, and a changed selected path cancels a queued update', async t => {
  const links = [], desktop = [];
  const f = fixture(t, { openLink: async url => links.push(url), openDesktop: async () => desktop.push(1) });
  f.agents[0].path = '/Applications/Claude.app/Contents/MacOS/claude';
  assert.deepEqual(await f.controller.update('claude'), { ok: true, external: true });
  assert.deepEqual(links, ['https://claude.com/download']);
  await f.controller.update('openfilm'); assert.deepEqual(desktop, [1]);
  f.agents[0].path = '/native/claude'; f.setBusy(true); await f.controller.update('claude');
  f.agents[0].path = '/different/claude'; f.setBusy(false); await f.controller.poll();
  assert.deepEqual(f.launched, []);
  assert.equal(f.controller.state('claude').identity, '/different/claude');
});

test('a stale metadata response cannot overwrite a newly selected installation', async t => {
  let release; const wait = new Promise(done => { release = done; }); let calls = 0;
  const f = fixture(t, { fetch: async () => { if (++calls === 1) await wait; return json({ latest: '1.0.1' }); } });
  const first = f.controller.check('claude');
  await new Promise(done => setImmediate(done));
  f.agents[0].path = '/new/claude'; release(); await first;
  await f.controller.check('claude');
  assert.equal(f.controller.state('claude').identity, '/new/claude');
  assert.equal(calls, 2);
});

test('in-progress cached checks run again after restart; ordinary cached results survive', async t => {
  const f = fixture(t); await f.controller.check('claude');
  let saved = JSON.parse(readFileSync(join(f.dir, 'agent-updates.json'), 'utf8'));
  assert.equal(saved.claude.status, 'available');
  saved.claude.status = 'updating'; writeFileSync(join(f.dir, 'agent-updates.json'), JSON.stringify(saved));
  const restored = createAgentUpdates(f.opts); t.after(() => restored.stop());
  assert.equal(restored.state('claude').status, 'unchecked');
  await restored.checkAll();
  assert.equal(restored.state('claude').status, 'available');
});

test('Windows native manifests, prereleases and same-day Cursor builds use the correct release', async t => {
  let url;
  await latestAgentVersion('antigravity', { platform: 'win32', arch: 'x64', fetch: async u => { url = u; return json({ version: '1.5.7' }); } });
  assert.match(url, /windows_amd64.json$/);
  const f = fixture(t, { readVersion: async () => ({ ok: true, version: '1.0.1-beta.1' }) });
  await f.controller.check('claude'); assert.equal(f.controller.state('claude').status, 'available');
  const cursor = fixture(t, { readVersion: async () => ({ ok: true, version: '2026.11.11-older' }), fetch: async () => new Response('https://downloads.cursor.com/lab/2026.11.11-newer/agent') });
  cursor.agents[0] = { id: 'cursor', path: '/cursor' }; await cursor.controller.check('cursor');
  assert.equal(cursor.controller.state('cursor').status, 'available');
});

test('a verified local update refreshes models even if the latest-version service fails', async t => {
  let fail = false;
  const f = fixture(t, { fetch: async () => { if (fail) throw new Error('offline'); return json({ latest: '1.0.1' }); } });
  await f.controller.update('claude');
  fail = true; f.setVersion('1.0.1'); await f.controller.poll();
  assert.equal(f.controller.state('claude').status, 'unknown');
  assert.deepEqual(f.updated, ['claude']);
});

test('DeepSeek Harness checks its owning app’s official channel, including a newer release candidate', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-harness-updater-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const resources = join(dir, 'DeepSeek Harness.app', 'Contents', 'Resources');
  mkdirSync(join(resources, 'runtime', 'cli'), { recursive: true });
  const program = join(resources, 'runtime', 'cli', 'dsh'); writeFileSync(program, '');
  const config = join(resources, 'app-update.yml');
  writeFileSync(config, 'provider: generic\nurl: https://download.deepseek.com/dsh-desk/feeds/mac-arm64/\nchannel: nightly\n');
  assert.equal(deepseekUpdateFeed(program, { platform: 'darwin' }), 'https://download.deepseek.com/dsh-desk/feeds/mac-arm64/nightly-mac.yml');
  const f = fixture(t, { readVersion: async () => ({ ok: true, version: '0.2.2-rc.1' }), fetch: async () => new Response('version: 0.2.2-rc.2\nfiles: []') });
  f.agents[0] = { id: 'deepseek', path: program };
  await f.controller.check('deepseek');
  assert.equal(f.controller.state('deepseek').latestVersion, '0.2.2-rc.2');
  assert.equal(f.controller.state('deepseek').status, 'available');
  assert.equal(f.controller.state('deepseek').action.kind, 'link');
  writeFileSync(config, 'provider: generic\nurl: https://outside.example/dsh-desk/feeds/mac-arm64/\n');
  assert.equal(deepseekUpdateFeed(program), null, 'never forward account keys or fetch untrusted update hosts');
});

test('completed and failed update terminals stop blocking new turns immediately', async t => {
  for (const code of [1, 0]) {
    const f = fixture(t, { openCommand: async () => ({ ok: true, completion: async () => ({ code }) }) });
    await f.controller.update('claude'); await f.controller.poll();
    assert.equal(f.controller.state('claude').status, 'error', `exit ${code}: installed version is still old`);
    if (code !== 0) assert.match(f.controller.state('claude').error, /exited with code 1/);
    assert.deepEqual(f.updated, []);
  }
  const current = fixture(t, { fetch: async () => json({ stable: '1.0.0' }), openCommand: async () => ({ ok: true, completion: async () => ({ code: 0 }) }) });
  await current.controller.update('claude'); await current.controller.poll();
  assert.equal(current.controller.state('claude').status, 'current', 'already up to date is a successful finished check');
});

test('a closed update terminal is unconfirmed rather than failed and can be retried', async t => {
  for (const started of [true, false]) {
    let attempts = 0;
    const f = fixture(t, { openCommand: async () => { attempts++; return { ok: true, completion: async () => ({ code: null, reason: 'terminal-closed', started }) }; } });
    await f.controller.update('claude'); await f.controller.poll();
    assert.equal(f.controller.state('claude').status, 'unconfirmed');
    assert.ok(f.controller.state('claude').error.includes(started ? 'command started' : 'terminal closed before'));
    assert.match(f.controller.state('claude').error, started ? /could not be confirmed/ : /could be confirmed/);
    assert.deepEqual(f.updated, []);
    await f.controller.update('claude');
    assert.equal(attempts, 2, 'an unconfirmed result does not block a retry');
  }
  const failed = fixture(t, { fetch: async () => new Response('', { status: 503 }),
    openCommand: async () => ({ ok: true, completion: async () => ({ code: null, reason: 'terminal-closed', started: true }) }) });
  await failed.controller.update('claude'); await failed.controller.poll();
  assert.equal(failed.controller.state('claude').status, 'unknown', 'a failed version check keeps its own label');
  assert.match(failed.controller.state('claude').error, /503/);
  const changed = fixture(t, { openCommand: async () => ({ ok: true, completion: async () => ({ code: null, reason: 'terminal-closed', started: true }) }) });
  await changed.controller.update('claude'); changed.setVersion('1.0.1'); await changed.controller.poll();
  assert.equal(changed.controller.state('claude').status, 'current', 'a verified version change wins over a missing receipt');
});

test('a closed terminal cannot overwrite a version that changed between the poll and fresh check', async t => {
  let reads = 0;
  const f = fixture(t, {
    readVersion: async () => ({ ok: true, version: ++reads < 3 ? '1.0.0' : '1.2.0' }),
    fetch: async () => json({ stable: '1.2.0' }),
    openCommand: async () => ({ ok: true, completion: async () => ({ code: null, reason: 'terminal-closed', started: true }) }),
  });
  await f.controller.update('claude');
  assert.equal(f.controller.state('claude').version, '1.0.0');
  await f.controller.poll();
  assert.equal(reads, 3, 'update check, poll and fresh check each read the installed version');
  assert.equal(f.controller.state('claude').status, 'current');
  assert.equal(f.controller.state('claude').version, '1.2.0');
  assert.equal(f.controller.state('claude').latestVersion, '1.2.0');
  assert.ok(!f.controller.state('claude').error);
});

test('terminal completion records started and exit codes, with quoted multilingual receipt paths', t => {
  const dir = mkdtempSync(join(tmpdir(), 'of-update-exit-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const receipt = join(dir, "更新's $(literal).txt"), startedFile = receipt + '.started';
  if (process.platform !== 'win32') {
    const shells = ['/bin/sh']; if (existsSync('/bin/zsh')) shells.push('/bin/zsh');
    for (const shell of shells) for (const code of [0, 7]) {
      const result = spawnSync(shell, ['-c', updateWithReceipt(`printf 'terminal output'; cat "$OF_UPDATE_STARTED"; exit ${code}`, receipt)], {
        encoding: 'utf8', env: { ...process.env, OF_UPDATE_STARTED: startedFile },
      });
      assert.equal(result.status, code);
      assert.equal(result.stdout, 'terminal outputstarted');
      assert.equal(readFileSync(receipt, 'utf8'), String(code));
      assert.equal(existsSync(startedFile), false);
    }
  }
  const windows = updateWithReceipt("& 'C:\\Tools\\claude.exe' update", "C:\\Users\\O'Neil\\update.txt", { win: true });
  assert.match(windows, /'\.started'/);
  assert.match(windows, /'started'/);
  assert.match(windows, /finally/);
  assert.ok(windows.includes("'C:\\Users\\O''Neil\\update.txt'"));
  assert.match(windows, /Get-Variable -Name LASTEXITCODE -ValueOnly -ErrorAction SilentlyContinue/);
  assert.doesNotMatch(windows, /\$LASTEXITCODE/, 'never read bare: an installer\'s strict mode makes an unset one an error');
});

test('Antigravity updates with its own agy update, never its installer, which leaves an installed agy as it is', () => {
  /* the file's own `native` (a Mac or Linux, whatever this test runs on) */
  assert.equal(agentUpdatePlan({ id: 'antigravity', path: '/Users/me/.local/bin/agy' }, native).command, "'/Users/me/.local/bin/agy' update");
  assert.equal(agentUpdatePlan({ id: 'antigravity', path: 'C:\\Users\\you\\AppData\\Local\\agy\\bin\\agy.exe' }, { ...native, win: true }).command,
    "& 'C:\\Users\\you\\AppData\\Local\\agy\\bin\\agy.exe' update");
});

test("Doubao updates with its own doubao update (npm's shim on Windows), and npm's registry says its latest version", async () => {
  /* an npm install on a Mac: the PATH's link to the package's script, which takes `update` itself */
  const real = '/opt/homebrew/lib/node_modules/@bytedance/doubao-cli/scripts/run.cjs';
  const read = (p) => { if (p.endsWith('/@bytedance/doubao-cli/package.json')) return JSON.stringify({ name: '@bytedance/doubao-cli' }); throw new Error('absent'); };
  assert.equal(agentUpdatePlan({ id: 'doubao', path: '/opt/homebrew/bin/doubao' }, { ...native, realpath: () => real, read }).command, "'/opt/homebrew/bin/doubao' update");
  /* Windows: the found program is the script npm's doubao.cmd runs, which PowerShell would open as a document */
  const script = 'C:\\Users\\you\\AppData\\Roaming\\npm\\node_modules\\@bytedance\\doubao-cli\\scripts\\run.cjs';
  assert.equal(agentUpdatePlan({ id: 'doubao', path: script }, { ...native, win: true }).command, "& 'C:\\Users\\you\\AppData\\Roaming\\npm\\doubao.cmd' update");
  assert.equal(UPDATE_PACKAGES.doubao, '@bytedance/doubao-cli');
  let asked;
  const latest = await latestAgentVersion('doubao', { fetch: async (url) => { asked = url; return json({ latest: '2.40.2' }); } });
  assert.equal(asked, 'https://registry.npmjs.org/-/package/%40bytedance%2Fdoubao-cli/dist-tags');
  assert.equal(latest, '2.40.2');
});

test("ZCode's bridge updates through the npm it was installed with, and npm's registry says its latest version", async () => {
  const dir = '/opt/node/lib/node_modules/zcode-acp-server';
  const read = (file) => { if (file === `${dir}/package.json`) return JSON.stringify({ name: 'zcode-acp-server' }); throw new Error('none'); };
  assert.deepEqual(agentUpdatePlan({ id: 'zcode', path: '/opt/node/bin/zcode-acp-server' }, { win: false, realpath: () => `${dir}/dist/cli.js`, read }),
    { kind: 'command', command: "npm install -g --prefix '/opt/node' zcode-acp-server@latest" });
  let asked;
  const get = async (url) => { asked = url; return { ok: true, text: async () => JSON.stringify({ latest: '0.120.1' }) }; };
  assert.equal(await latestAgentVersion('zcode', { fetch: get }), '0.120.1');
  assert.equal(asked, 'https://registry.npmjs.org/-/package/zcode-acp-server/dist-tags');
});

test('terminal completion records an exit code when the wrapper is terminated', async t => {
  if (process.platform === 'win32') return;
  const dir = mkdtempSync(join(tmpdir(), 'of-update-signal-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const shells = ['/bin/sh']; if (existsSync('/bin/zsh')) shells.push('/bin/zsh');
  for (const shell of shells) {
    const receipt = join(dir, shell === '/bin/sh' ? 'sh-exit' : 'zsh-exit'), startedFile = receipt + '.started';
    const child = spawn(shell, ['-c', updateWithReceipt('sleep 30', receipt)], { stdio: 'ignore', detached: true });
    t.after(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already exited */ } });
    let started = false;
    for (let i = 0; i < 200; i++) {
      try { if (readFileSync(startedFile, 'utf8') === 'started') { started = true; break; } } catch { /* not written yet */ }
      await new Promise(done => setTimeout(done, 25));
    }
    assert.equal(started, true, 'the wrapper records started before running the command');
    const exited = new Promise((done, fail) => { child.once('exit', done); child.once('error', fail); });
    process.kill(-child.pid, 'SIGTERM');
    await exited;
    let receiptValue = '';
    for (let i = 0; i < 100; i++) {
      try { receiptValue = readFileSync(receipt, 'utf8'); } catch { /* not written yet */ }
      if (receiptValue === '143' && !existsSync(startedFile)) break;
      await new Promise(done => setTimeout(done, 10));
    }
    assert.equal(receiptValue, '143');
    assert.equal(existsSync(startedFile), false);
  }
});
