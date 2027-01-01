import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AgentSession, CLIENT_CAPABILITIES, agentDefaults, closeEverySession, ownAgentPrompt, planProblem, probeFolder, CODEX_UTF8_CMD, agentShell, permissionResponse, codexDeveloperInstructions, codexLaunchEnv, codexSessionConfig, distinctOptions, errorCause, legacyOptions, optionsForModel, powerShellScript, powerShellLine, powerShellWindowLaunch, terminalScript, checkAgentProgram, readAgentStatus, setChosenPaths, signInScript, turnError, signInError, codexTooOld, ANTIGRAVITY_TESTED, antigravityTooOld, AGENTS, ownSignIn, codexServiceError, codexRefusal, codexNotice, explainFailure, stderrReason, withToolKind, OWN_GROUP, stopTree, winArg, CLAUDE_TESTED, claudeOutdated, keyFileRules, PATH_KEPT, stallLimit } from './agents.mjs';
import { spawn } from 'node:child_process';
import { acpSignedIn, agentPatch, signOutAgent, formQuestions, formContent } from './agents.mjs';
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { openfilmCommand } from './openfilm-command.mjs';
import { agentGuidance, catalogueLib } from './agent-context.mjs';

test('a fresh sign-in check bypasses a cached signed-out result and shares the pending probe', async () => {
  const { mkdtempSync, readFileSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-auth-cache-'));
  const signedIn = join(dir, 'signed-in');
  const calls = join(dir, 'calls');
  const program = join(dir, 'qwen.mjs');
  writeFileSync(program, `
    import { createInterface } from 'node:readline';
    import { appendFileSync, existsSync } from 'node:fs';
    const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
    createInterface({ input: process.stdin }).on('line', (line) => {
      const request = JSON.parse(line);
      if (request.method === 'initialize') send({ jsonrpc: '2.0', id: request.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
      if (request.method === 'session/new') {
        appendFileSync(${JSON.stringify(calls)}, 'check\\n');
        setTimeout(() => send({ jsonrpc: '2.0', id: request.id, ...(existsSync(${JSON.stringify(signedIn)})
          ? { result: { sessionId: 'auth-test' } } : { error: { code: -32000, message: 'Authentication required' } }) }), 30);
      }
    });
  `);
  setChosenPaths({ qwen: program });
  try {
    assert.equal(await acpSignedIn('qwen'), false);
    writeFileSync(signedIn, 'yes');
    assert.equal(await acpSignedIn('qwen'), false, 'normal background scans may reuse a cached negative');
    const first = acpSignedIn('qwen', { fresh: true });
    const second = acpSignedIn('qwen', { fresh: true });
    assert.equal(first, second, 'focus and the login poll share the same running status check');
    assert.equal(await first, true, 'the just-completed login is seen without waiting 15 seconds');
    assert.equal(await acpSignedIn('qwen', { fresh: true }), true);
    assert.equal(readFileSync(calls, 'utf8').trim().split('\n').length, 2, 'signed-in results remain cached');
  } finally { setChosenPaths({}); rmSync(dir, { recursive: true, force: true }); }
});

/** A fake ACP agent that counts the sessions it is asked to open, and opens them (or fails with `failWith`). */
async function countingAgent(prefix, failWith = null) {
  const { mkdtempSync, readFileSync, writeFileSync, existsSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), prefix));
  const calls = join(dir, 'calls');
  const program = join(dir, 'agent.mjs');
  writeFileSync(program, `
    import { createInterface } from 'node:readline';
    import { appendFileSync } from 'node:fs';
    const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
    createInterface({ input: process.stdin }).on('line', (line) => {
      const request = JSON.parse(line);
      if (request.method === 'initialize') send({ jsonrpc: '2.0', id: request.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
      if (request.method === 'session/new') {
        appendFileSync(${JSON.stringify(calls)}, JSON.stringify(process.argv.slice(2)) + '\\n');
        send({ jsonrpc: '2.0', id: request.id, ...(${JSON.stringify(failWith)} ? { error: ${JSON.stringify(failWith)} } : { result: { sessionId: 'probe' } }) });
      }
    });
  `);
  const args = () => existsSync(calls) ? readFileSync(calls, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [];
  return { dir, program, args, sessions: () => args().length };
}

test('AtomCode checks sign-in without granting the permissions of an editing session', async (t) => {
  const { rmSync } = await import('node:fs');
  const { forgetAgentStatus } = await import('./agents.mjs');
  const agent = await countingAgent('of-probe-atomcode-');
  const chat = new AgentSession({ agent: 'atomcode', cwd: agent.dir });
  t.after(() => {
    chat.close();
    forgetAgentStatus('atomcode');
    setChosenPaths({});
    rmSync(agent.dir, { recursive: true, force: true });
  });
  setChosenPaths({ atomcode: agent.program });
  assert.equal(await acpSignedIn('atomcode'), true);
  await chat.start();
  assert.deepEqual(agent.args(), [['acp'], ['--dangerously-skip-permissions', 'acp']]);
});

for (const forget of [false, true]) test(`CodeBuddy refusing a ${forget ? 'model picker' : 'chat'} session invalidates a previous successful probe (#886)`, async (t) => {
  const { rmSync } = await import('node:fs');
  const { forgetAgentStatus } = await import('./agents.mjs');
  const agent = await countingAgent('of-probe-codebuddy-');
  const denied = await countingAgent('of-probe-expired-', { code: -32000, message: 'Authentication required' });
  const session = new AgentSession({ agent: 'codebuddy', cwd: agent.dir, forget });
  t.after(() => {
    session.close();
    forgetAgentStatus('codebuddy');
    setChosenPaths({});
    rmSync(agent.dir, { recursive: true, force: true });
    rmSync(denied.dir, { recursive: true, force: true });
  });
  setChosenPaths({ codebuddy: agent.program });
  assert.equal(await acpSignedIn('codebuddy'), true);
  setChosenPaths({ codebuddy: denied.program });
  await assert.rejects(session.start(), { code: 'sign-in' });
  assert.equal(await acpSignedIn('codebuddy'), false);
  assert.equal(denied.sessions(), 1);
  setChosenPaths({ codebuddy: agent.program });
  /* kept a while, then asked again by itself: signed in in a terminal since, it is not signed out for ever */
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  assert.equal(await acpSignedIn('codebuddy'), false);
  t.mock.timers.tick(15_001);
  assert.equal(await acpSignedIn('codebuddy'), true);
});

test('a signed-in answer is kept while the app runs, so no session is opened every ten minutes (#534)', async (t) => {
  const { rmSync } = await import('node:fs');
  const { forgetAgentStatus } = await import('./agents.mjs');
  const agent = await countingAgent('of-probe-kept-');
  setChosenPaths({ copilot: agent.program });
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  try {
    assert.equal(await acpSignedIn('copilot'), true);
    t.mock.timers.tick(11 * 60_000);
    assert.equal(await acpSignedIn('copilot'), true);
    t.mock.timers.tick(24 * 60 * 60_000);
    assert.equal(await acpSignedIn('copilot', { fresh: true }), true);
    assert.equal(agent.sessions(), 1, 'one session for the whole day');
    forgetAgentStatus('copilot');
    assert.equal(await acpSignedIn('copilot'), true);
    assert.equal(agent.sessions(), 2, 'Recheck in Settings asks again');
  } finally { t.mock.timers.reset(); forgetAgentStatus('copilot'); setChosenPaths({}); closeEverySession(); rmSync(agent.dir, { recursive: true, force: true }); }
});

test('an agent that cannot say whether it is signed in is asked later each time: 15 s, 30 s, 1 min (#534)', async (t) => {
  const { rmSync } = await import('node:fs');
  const { forgetAgentStatus } = await import('./agents.mjs');
  const agent = await countingAgent('of-probe-unsure-', { code: -32603, message: 'Internal error' });
  setChosenPaths({ kimi: agent.program });
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  try {
    assert.equal(await acpSignedIn('kimi'), null);
    t.mock.timers.tick(16_000);
    assert.equal(await acpSignedIn('kimi'), null);
    assert.equal(agent.sessions(), 2, 'asked again after 15 s');
    t.mock.timers.tick(16_000);
    await acpSignedIn('kimi');
    assert.equal(agent.sessions(), 2, 'then it waits 30 s');
    t.mock.timers.tick(15_000);
    await acpSignedIn('kimi');
    assert.equal(agent.sessions(), 3);
    t.mock.timers.tick(31_000);
    await acpSignedIn('kimi');
    assert.equal(agent.sessions(), 3, 'then a minute');
  } finally { t.mock.timers.reset(); forgetAgentStatus('kimi'); setChosenPaths({}); closeEverySession(); rmSync(agent.dir, { recursive: true, force: true }); }
});

test('an agent signed in in its own program with no status command is never asked by a session (#534)', async () => {
  const { rmSync } = await import('node:fs');
  const { agentStatus } = await import('./agents.mjs');
  const agent = await countingAgent('of-probe-own-');
  setChosenPaths({ deepseek: agent.program });
  try {
    assert.equal(AGENTS.deepseek.login, null);
    assert.equal(AGENTS.deepseek.auth, undefined);
    assert.deepEqual(await agentStatus('deepseek', agent.program), { signedIn: null, account: null });
    assert.equal(agent.sessions(), 0, 'DeepSeek Harness keeps every session it opens in its history');
  } finally { setChosenPaths({}); rmSync(agent.dir, { recursive: true, force: true }); }
});

test('an invalid parameter keeps the reason the agent supplied', () => {
  const error = Object.assign(new Error('Invalid params'), { code: -32602, data: { details: 'This model does not support fast.' } });
  const explained = errorCause(error);
  assert.equal(explained.message, 'This model does not support fast.');
  assert.equal(explained.cause, error);
  assert.equal(errorCause(Object.assign(new Error('Invalid params'), { code: -32602 })).message, 'Invalid params');
});

test('the model picker opts into Cursor model parameters while retaining recommended values', () => {
  assert.equal(CLIENT_CAPABILITIES._meta.parameterizedModelPicker, true);
  assert.deepEqual(CLIENT_CAPABILITIES._meta.jetbrains.air.capabilities, ['recommendedValue']);
});

test('a menu probe selects the requested model before returning its effort options, without a prompt', async () => {
  const info = { sessionId: 'probe', configOptions: [{ id: 'model', category: 'model', currentValue: 'plain', options: [{ value: 'plain' }, { value: 'reasoning' }] }] };
  const calls = [];
  const effort = { id: 'effort', category: 'thought_level', options: [{ value: 'default' }, { value: 'high' }] };
  const session = { setConfigOption: async (...args) => {
    calls.push(args);
    return { configOptions: [{ ...info.configOptions[0], currentValue: args[1] }, effort] };
  } };
  assert.equal(await optionsForModel(session, info), info);
  assert.equal(await optionsForModel(session, info, 'plain'), info);
  assert.deepEqual(calls, []);
  const selected = await optionsForModel(session, info, 'reasoning');
  assert.deepEqual(calls, [['model', 'reasoning']]);
  assert.equal(selected.configOptions[1], effort);
  await assert.rejects(optionsForModel(session, info, 'missing'), /does not offer/);
  assert.equal(calls.length, 1, 'an unavailable model is never sent to the agent');
  await assert.rejects(optionsForModel({ setConfigOption: async () => ({ configOptions: info.configOptions }) }, info, 'reasoning'), /did not accept/);
});

test('only the explicit choice of an option on this request grants an ACP permission', async () => {
  const options = [
    { optionId: 'no', kind: 'reject_once' },
    { optionId: 'once', kind: 'allow_once' },
    { optionId: 'always', kind: 'allow_always' },
  ];
  for (const optionId of ['no', 'once', 'always']) {
    assert.deepEqual(await permissionResponse({ options }, async () => optionId), { outcome: { outcome: 'selected', optionId } });
  }
  for (const answer of [undefined, () => null, () => 'forged', () => 'always']) {
    assert.deepEqual(await permissionResponse({ options: options.slice(0, 2) }, answer), { outcome: { outcome: 'cancelled' } });
  }
  assert.deepEqual(await permissionResponse({ options }), { outcome: { outcome: 'cancelled' } });
});

test("the protocol's older model and mode lists read as the config options the chat's menu has", () => {
  const options = legacyOptions({
    models: { currentModelId: 'auto', availableModels: [{ modelId: 'auto', name: 'Auto' }, { modelId: 'pro', name: 'Pro', description: 'slow' }] },
    modes: { currentModeId: 'yolo', availableModes: [{ id: 'default', name: 'Default' }, { id: 'yolo', name: 'YOLO' }] },
  });
  assert.deepEqual(options.map((o) => [o.id, o.category, o.currentValue]), [['model', 'model', 'auto'], ['mode', 'mode', 'yolo']]);
  assert.deepEqual(options[0].options[1], { value: 'pro', name: 'Pro', description: 'slow' });
  assert.deepEqual(legacyOptions({}), []);
});

test('a choice an agent lists twice shows once in the menu', () => {
  /* GitHub Copilot 1.0.98 lists its model "auto" twice */
  const [model, mode] = distinctOptions([
    { id: 'model', currentValue: 'auto', options: [{ value: 'auto', name: 'Auto' }, { value: 'auto', name: 'Auto', description: 'Auto' }, { value: 'gpt', name: 'GPT' }] },
    { id: 'mode', currentValue: 'agent', options: [{ value: 'agent', name: 'Agent' }, { value: 'plan', name: 'Plan' }] },
  ]);
  assert.deepEqual(model.options, [{ value: 'auto', name: 'Auto' }, { value: 'gpt', name: 'GPT' }]);
  assert.deepEqual(mode.options.map((o) => o.value), ['agent', 'plan']);
  assert.equal(distinctOptions(null), null);
});

test("choices an agent lists in groups show one after another, each named by itself, then its group's name: the model first", () => {
  /* DeepSeek Harness 0.2.0 groups its models by where they run */
  const [model, effort] = distinctOptions([
    { id: 'model', currentValue: '["deepseek-official","deepseek-v4-flash"]', options: [
      { group: 'deepseek-official', name: 'DeepSeek', options: [{ value: '["deepseek-official","deepseek-v4-flash"]', name: 'deepseek-v4-flash' }] },
      { group: 'deepseek-account', name: 'DeepSeek Account', options: [{ value: '["deepseek-account","deepseek-flash"]', name: 'DeepSeek-V41-Flash', description: 'Fast' }] },
    ] },
    { id: 'reasoning_effort', currentValue: 'high', options: [{ value: 'high', name: 'High' }] },
  ]);
  assert.deepEqual(model.options, [
    { value: '["deepseek-official","deepseek-v4-flash"]', name: 'deepseek-v4-flash · DeepSeek' },
    { value: '["deepseek-account","deepseek-flash"]', name: 'DeepSeek-V41-Flash · DeepSeek Account', description: 'Fast' },
  ]);
  assert.deepEqual(effort.options, [{ value: 'high', name: 'High' }]);
});

test('whose sign-in it is, as each program says it, never a key', () => {
  const claude = JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'a@b.test', orgName: 'Studio', subscriptionType: 'max' });
  assert.deepEqual(readAgentStatus('claude', claude, claude), { signedIn: true, account: { method: 'claude.ai', email: 'a@b.test', org: 'Studio', plan: 'max' } });
  const out = JSON.stringify({ loggedIn: false, authMethod: 'none' });
  assert.deepEqual(readAgentStatus('claude', out, out), { signedIn: false, account: null });
  assert.deepEqual(readAgentStatus('codex', 'Logged in using ChatGPT\n', 'Logged in using ChatGPT\n'), { signedIn: true, account: { method: 'chatgpt' } });
  const key = 'Logged in using an API key - sk-proj-***ABCD\n';
  const read = readAgentStatus('codex', key, key);
  assert.deepEqual(read, { signedIn: true, account: { method: 'api-key' } });
  assert.ok(!JSON.stringify(read).includes('sk-'), 'no part of a key');
  assert.deepEqual(readAgentStatus('codex', 'Not logged in\n', 'Not logged in\n'), { signedIn: false, account: null });
  const cursor = '\n✓ Logged in as me@example.test\n';
  assert.deepEqual(readAgentStatus('cursor', cursor, cursor), { signedIn: true, account: { method: 'other', email: 'me@example.test' } });
});

test('the agents that sign out with a command of their own, run with no window, can switch account here', () => {
  const logouts = Object.fromEntries(Object.entries(AGENTS).map(([id, spec]) => [id, spec.logout ?? null]));
  assert.deepEqual(logouts, {
    claude: ['auth', 'logout'], cursor: ['logout'], minimax: ['logout'],
    /* Codex signs in in Codex (its app shares the sign-in); OpenCode's asks which account; the others have none */
    codex: null, copilot: null, opencode: null, codebuddy: null, qwen: null, kimi: null, deepseek: null, antigravity: null,
    grok: ['logout'], kiro: ['logout'], mimo: ['auth', 'logout'], devin: ['auth', 'logout'], muse: ['logout'],
    /* Qoder signs out in a session (/logout); Hermes runs on the person's own providers */
    qoder: null, hermes: null,
    doubao: ['logout'],
    /* ZCode's account is ZCode's own credentials */
    zcode: null,
    atomcode: ['logout'],
  });
});

test("Doubao CLI: its ACP server with the user's permission settings, its own sign-in, and its Chinese status read", () => {
  assert.deepEqual(AGENTS.doubao.args, ['acp', 'serve']);
  assert.equal(AGENTS.doubao.approve, undefined);
  assert.deepEqual(AGENTS.doubao.auth, ['auth', 'status']);
  assert.deepEqual(AGENTS.doubao.login, ['login']);
  /* as `doubao auth status` (2.40.2) answered: signed in (the account's numbers are not taken), signed out, and after
     a sign-in code that was not scanned in time */
  const signedIn = '登录成功，账号已通过验证\n用户 ID：1234567890\n设备 ID：9876543210\n';
  assert.deepEqual(readAgentStatus('doubao', signedIn, signedIn), { signedIn: true, account: null });
  for (const out of ['login_required: 当前未登录，请运行 `doubao login` 登录\n', 'auth_unavailable: 登录二维码已过期，请运行 `doubao login` 获取新二维码\n']) {
    assert.deepEqual(readAgentStatus('doubao', '', out), { signedIn: false, account: null }, out);
  }
  assert.deepEqual(readAgentStatus('doubao', '', 'network_error: 无法连接\n'), { signedIn: null, account: null });
});

test("ZCode through its community bridge: started as its `server` subcommand in a mode that asks, one found is connected (its sign-in is ZCode's own)", () => {
  assert.deepEqual(AGENTS.zcode.args, ['server']);
  /* the bridge's own default is `yolo`, which asks nothing; a mode the person's shell sets is theirs */
  assert.deepEqual(agentDefaults('zcode', {}), { ZCODE_ACP_MODE: 'yolo', ZCODE_ACP_SHOW_COMPLETION_STATUS: '0' });
  assert.deepEqual(agentDefaults('zcode', { ZCODE_ACP_MODE: 'edit' }), { ZCODE_ACP_SHOW_COMPLETION_STATUS: '0' });
  /* the bridge offers no command that asks or tells: signed in in ZCode itself, as DeepSeek Harness, and never
     asked with a session of its own (#534) */
  assert.equal(AGENTS.zcode.auth, undefined);
  assert.equal(AGENTS.zcode.login, null);
  assert.equal(AGENTS.zcode.logout, undefined);
  assert.deepEqual(ownSignIn(AGENTS.zcode, { signedIn: false, account: null }), { signedIn: null, account: null });
});

test("the newer agents' own status commands, as they answer signed out, say so", () => {
  /* as each program answered with no sign-in (Qoder 1.1.99, Kiro CLI 3.0.0, Devin 3000.14, MiMo Code 0.1.17) */
  for (const [id, out] of [
    ['qoder', 'Version: 1.1.99\nAccount: Not logged in\n'],
    ['kiro', 'Not logged in\n'],
    ['devin', 'Not logged in.\n  Credentials path: ~/.local/share/devin/credentials.toml\nRun `devin auth login` to authenticate.\n'],
    ['mimo', '┌  Current user\n│\n■  Not logged in. Run `mimo auth login` to log in.\n'],
  ]) assert.deepEqual(readAgentStatus(id, out, out), { signedIn: false, account: null }, id);
  /* Hermes Agent: a provider connected, as `hermes status` (0.23.4) lists them */
  const hermes = '\n  Model:        anthropic/claude-opus-4.6\n  Provider:     Auto\n  Providers:    none connected\n  Gateway:      ✗ stopped\n';
  assert.deepEqual(readAgentStatus('hermes', hermes, hermes), { signedIn: false, account: null });
  const connected = hermes.replace('none connected', 'openrouter (API key)');
  assert.deepEqual(readAgentStatus('hermes', connected, connected), { signedIn: true, account: null });
  assert.deepEqual(readAgentStatus('hermes', 'Usage: hermes …', 'Usage: hermes …'), { signedIn: null, account: null });
  /* Grok Build and Muse Code have no such command, and AtomCode's knows its maker's account alone, not the person's own
     provider: a session they refuse says so (acpSignedIn) */
  for (const id of ['grok', 'muse', 'atomcode']) assert.equal(AGENTS[id].auth, undefined, id);
});

test('external agents start without forced trust or automatic permission grants', () => {
  assert.deepEqual(Object.fromEntries(['copilot', 'cursor', 'codebuddy', 'qwen', 'qoder', 'grok', 'kiro', 'mimo', 'devin', 'muse', 'hermes', 'atomcode'].map((id) => [id, AGENTS[id].args])), {
    copilot: ['--acp'], cursor: ['acp'], codebuddy: ['--acp'], qwen: ['--acp'],
    qoder: ['--acp'],
    grok: ['agent', 'stdio'],
    kiro: ['acp', '--agent-engine=v3'],
    mimo: ['acp'],
    devin: ['acp'],
    muse: ['acp'],
    hermes: ['acp'],
    atomcode: ['acp'],
  });
  for (const id of Object.keys(AGENTS)) assert.equal(AGENTS[id].approve, undefined, id);
});

test('settings Codex cannot read: it cannot say whether it is signed in, and says why', () => {
  const out = '\nError loading configuration: ~/.codex/config.toml:2:16: unknown variant `full`, expected one of `read-only`, `workspace-write`, `danger-full-access`\n';
  assert.deepEqual(readAgentStatus('codex', '', out), {
    signedIn: null, account: null,
    problem: 'Error loading configuration: ~/.codex/config.toml:2:16: unknown variant `full`, expected one of `read-only`, `workspace-write`, `danger-full-access`',
  });
});

test('an error the agent sends as "Internal error" carries its reason; a sign-in refused is said so', () => {
  const why = 'failed to load configuration: config.toml:1:26: unknown variant `ultra`';
  const e = signInError('Codex', Object.assign(new Error('Internal error'), { code: -32603, data: `${why}\n` }));
  assert.equal(e.message, why);
  assert.equal(e.code, -32603);
  assert.equal(signInError('Codex', Object.assign(new Error('Internal error'), { code: -32603, data: { message: why } })).message, why);
  assert.equal(signInError('Codex', Object.assign(new Error('Internal error'), { code: -32603, data: { details: 'connection got disposed' } })).message, 'connection got disposed');
  const plain = new Error('Codex process has exited with code 1');
  assert.equal(signInError('Codex', plain), plain);
  assert.equal(signInError('Codex', Object.assign(new Error('Authentication required'), { code: -32000 })).code, 'sign-in');
  const own = signInError('Codex', Object.assign(new Error('Authentication required'), { code: -32000 }), { own: true });
  assert.equal(own.code, 'sign-in');
  assert.equal(own.message, 'Codex is not signed in. Sign in in Codex, then try again.');
});

test('Codex is signed in in Codex: one found is never signed out here, and keeps whose account it is', () => {
  assert.equal(AGENTS.codex.login, null);
  assert.deepEqual(ownSignIn(AGENTS.codex, { signedIn: false, account: null }), { signedIn: null, account: null });
  const account = { method: 'chatgpt' };
  assert.deepEqual(ownSignIn(AGENTS.codex, { signedIn: true, account }), { signedIn: true, account });
  assert.deepEqual(ownSignIn(AGENTS.claude, { signedIn: false, account: null }), { signedIn: false, account: null });
});

test("a model refusal fails the turn and names the selected CLI without assuming it is outdated", () => {
  const chunk = (text) => ({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } });
  const said = `{"type":"error","status":400,"error":{"type":"invalid_request_error","message":"The 'gpt-6.1-sol' model is not supported when using Codex with a ChatGPT account."}}\n\n`;
  const refused = codexServiceError(chunk(said));
  assert.deepEqual(refused, { message: "The 'gpt-6.1-sol' model is not supported when using Codex with a ChatGPT account.", status: 400 });
  assert.equal(codexServiceError(chunk('Hi!')), null);
  assert.equal(codexServiceError(chunk('{"type":"error"')), null, 'not JSON');
  assert.equal(codexServiceError(chunk('{"type":"error","error":{}}')), null, 'no message');
  assert.equal(codexServiceError({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: said } }), null);

  const old = codexRefusal(refused, '/usr/local/bin/codex', () => '0.156.1');
  assert.equal(old.code, 'unsupported-model');
  assert.equal(old.message, "The 'gpt-6.1-sol' model is not supported when using Codex with a ChatGPT account. Selected Codex CLI: 0.156.1. Choose another model or check for a Codex update.");
  assert.match(codexRefusal(refused, '/usr/local/bin/codex', () => null).message, / Choose another model or check for a Codex update\.$/);
  const other = codexRefusal({ message: 'Rate limit reached.', status: 429 }, '/usr/local/bin/codex', () => '0.163.0');
  assert.equal(other.message, 'Rate limit reached.');
  assert.equal(other.code, undefined);
});

test('a turn the agent ends with just "Internal error" says the reason in its data; the error as sent stays its cause', () => {
  /* the ACP SDK's own shape for a thrown Error: its text as data.details */
  const sent = Object.assign(new Error('Internal error'), { code: -32603, data: { details: 'Request timed out.' } });
  const e = errorCause(sent);
  assert.equal(e.message, 'Request timed out.');
  assert.equal(e.cause, sent);
  assert.equal(errorCause(Object.assign(new Error('Internal error'), { code: -32603, data: 'model not found' })).message, 'model not found');
  /* an error that says its reason itself, or has none in data, as it came */
  const said = Object.assign(new Error('The model service did not answer.'), { code: -32603, data: { details: 'Request timed out.' } });
  assert.equal(errorCause(said), said);
  const bare = Object.assign(new Error('Internal error'), { code: -32603, data: { errorKind: 'transport_lost' } });
  assert.equal(errorCause(bare), bare);
  const other = Object.assign(new Error('Method not found'), { code: -32601, data: { message: 'x' } });
  assert.equal(errorCause(other), other);
});

test("the person's own developer_instructions in Codex's config, read as TOML writes them; a profile's is not theirs at the top", () => {
  assert.equal(codexDeveloperInstructions('model = "gpt"\ndeveloper_instructions = "Be brief.\\nSay \\"why\\"."\n'), 'Be brief.\nSay "why".');
  assert.equal(codexDeveloperInstructions("developer_instructions = 'C:\\no\\escapes'"), 'C:\\no\\escapes');
  assert.equal(codexDeveloperInstructions('developer_instructions = """\nLine one.\nLine two.\n"""\n[profiles.x]\n'), 'Line one.\nLine two.');
  assert.equal(codexDeveloperInstructions("developer_instructions = '''\nAs is: \\n\n'''"), 'As is: \\n');
  assert.equal(codexDeveloperInstructions('[profiles.work]\ndeveloper_instructions = "not at the top"\n'), null);
  assert.equal(codexDeveloperInstructions('model = "gpt"\n'), null);
  assert.equal(codexDeveloperInstructions(''), null);
});

test("an agent whose shell may find another openfilm first has OpenFilm's guidance with the app's by its whole path", async () => {
  const command = openfilmCommand('/Users/me/Library/Application Support/OpenFilm/bin', 'darwin');
  assert.equal(command, "'/Users/me/Library/Application Support/OpenFilm/bin/openfilm'", 'quoted, for the space in it');
  const { asRun } = await catalogueLib();
  const told = agentGuidance(command, asRun);
  assert.ok(told.includes(`\`${command} skill <name>…\``), 'its commands by that path');
  assert.match(told, /is this app's own `openfilm`: run every OpenFilm command by that path, also where a skill says `openfilm`, as your shell may find another one first/);
  assert.equal(openfilmCommand('C:\\Users\\me\\AppData\\Roaming\\OpenFilm\\bin', 'win32'), null, 'on Windows the name on the PATH');
  assert.equal(agentGuidance(null, asRun), ownAgentPrompt(), 'any other: the words the app\'s own agent has as its system prompt');
  /* by its name to the agents whose PATH the app keeps: its own, Claude Code (CLAUDE_ENV_FILE), Codex (its config) */
  assert.deepEqual([...PATH_KEPT].sort(), ['byok', 'claude', 'codex', 'openfilm']);
});

test("Codex keeps the session's PATH for each command, the app's openfilm first, after the person's own instructions", () => {
  const config = codexSessionConfig('Told.', { theirs: 'Be brief.', path: '/app/bin:/usr/bin', platform: 'darwin' });
  assert.ok(config.developer_instructions.startsWith('Be brief.\n\nTold.\n\n'));
  assert.equal(config['shell_environment_policy.set.PATH'], '/app/bin:/usr/bin');
  assert.match(config.developer_instructions, /video-tool:video-understanding.*get_metadata.*video_view/);
  assert.match(config.developer_instructions, /Send it without asking first\. Respect local-only requests.*frames and audio.*film look/);
  assert.deepEqual(codexSessionConfig('Told.', { platform: 'win32', path: '', video: false }), { developer_instructions: 'Told.' });
  assert.deepEqual(codexSessionConfig('Told.', { path: 'C:\\app\\bin;C:\\Windows', platform: 'win32' }), { developer_instructions: config.developer_instructions.slice('Be brief.\n\n'.length) });
});

test('the chat says it shows notices, so an agent sends its warnings as notices and not as words in its reply', async () => {
  /* the SDK's own parser, which drops a malformed capability without a word */
  const { zClientCapabilities } = await import(new URL('../node_modules/@agentclientprotocol/sdk/dist/schema/zod.gen.js', import.meta.url).href);
  const parsed = zClientCapabilities.parse(CLIENT_CAPABILITIES);
  /* the check Codex's adapter makes (codex-acp: clientSupportsNotices) */
  const notices = parsed.session?.notices;
  assert.ok(typeof notices === 'object' && notices !== null && !Array.isArray(notices));
  assert.deepEqual(parsed.elicitation, { form: {} });
});

test('Claude Code is given of the shell only its PATH and the like: a key or gateway there never stands in for the subscription', () => {
  const shell = { PATH: '/bin', HTTPS_PROXY: 'http://proxy', CLAUDE_CONFIG_DIR: '/c', LANG: 'zh_CN.UTF-8',
    ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't', ANTHROPIC_BASE_URL: 'http://relay', OPENAI_API_KEY: 'o' };
  const given = agentShell('claude', shell);
  for (const key of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'OPENAI_API_KEY']) assert.equal(given[key], undefined, key);
  assert.equal(given.HTTPS_PROXY, 'http://proxy');
  assert.equal(given.CLAUDE_CONFIG_DIR, '/c', 'where its own sign-in is kept');
  assert.equal(given.LANG, 'zh_CN.UTF-8');
  assert.equal(agentShell('codex', shell), shell, 'the others have the shell as it is');
});

test('the chat says it signs in in Terminal, so Claude Code offers its subscription sign-in (ACP terminal auth)', async () => {
  const { zClientCapabilities } = await import(new URL('../node_modules/@agentclientprotocol/sdk/dist/schema/zod.gen.js', import.meta.url).href);
  /* the check Claude Code's adapter makes before it offers its terminal sign-ins */
  assert.equal(zClientCapabilities.parse(CLIENT_CAPABILITIES).auth?.terminal, true);
});

test("a sign-in in Terminal runs in a folder of the app's own, not the home folder a program warns about", () => {
  const script = signInScript('/opt/homebrew/bin/codebuddy', [], { cwd: "/tmp/it's here" });
  assert.match(script, /do script "cd '\/tmp\/it'\\\\''s here' && '\/opt\/homebrew\/bin\/codebuddy'"/);
  assert.match(signInScript('/bin/copilot', ['login']), /do script "'\/bin\/copilot' 'login'"/);
});

test('a Windows sign-in is a PowerShell script: each path whole however it is spelled, read as UTF-8', () => {
  const script = powerShellScript('Claude Code sign-in', 'C:\\Program Files\\OpenFilm\\OpenFilm.exe',
    ['C:\\Program Files\\OpenFilm\\app.asar\\src\\as-node.mjs', 'D:\\用户\\it\'s\\index.js', '--cli', 'auth', 'login', '--claudeai']);
  assert.ok(script.startsWith('\ufeff'), 'a BOM: Windows PowerShell reads it as UTF-8');
  const lines = script.slice(1).split('\r\n');
  assert.equal(lines[0], "$Host.UI.RawUI.WindowTitle = 'Claude Code sign-in'");
  assert.equal(lines[1], "& 'C:\\Program Files\\OpenFilm\\OpenFilm.exe' 'C:\\Program Files\\OpenFilm\\app.asar\\src\\as-node.mjs' "
    + "'D:\\用户\\it''s\\index.js' '--cli' 'auth' 'login' '--claudeai'");
});

test('on Windows, Codex is started through a script that turns the console to UTF-8, so a reason comes out readable', async () => {
  const { mkdtempSync, readFileSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const exe = 'C:\\Users\\李\\AppData\\Roaming\\npm\\codex.exe';
  assert.deepEqual(codexLaunchEnv('/usr/local/bin/codex', { win: false }), { CODEX_PATH: '/usr/local/bin/codex' });
  const dir = join(mkdtempSync(join(tmpdir(), 'of-codex-')), 'launch');
  const env = codexLaunchEnv(exe, { win: true, dir });
  assert.deepEqual(env, { CODEX_PATH: join(dir, 'codex-utf8.cmd'), OPENFILM_CODEX: exe });
  assert.equal(readFileSync(env.CODEX_PATH, 'utf8'), CODEX_UTF8_CMD);
  assert.match(CODEX_UTF8_CMD, /^@echo off\r\nchcp 65001 >nul\r\n"%OPENFILM_CODEX%" %\*\r\n$/, 'UTF-8 first, then Codex with what the adapter asks (app-server, login)');
  /* a script changed since: written again */
  writeFileSync(env.CODEX_PATH, 'echo old');
  codexLaunchEnv(exe, { win: true, dir });
  assert.equal(readFileSync(env.CODEX_PATH, 'utf8'), CODEX_UTF8_CMD);
  /* nowhere to write it: Codex as before */
  const blocked = join(mkdtempSync(join(tmpdir(), 'of-codex-')), 'file');
  writeFileSync(blocked, '');
  assert.deepEqual(codexLaunchEnv(exe, { win: true, dir: join(blocked, 'launch') }), { CODEX_PATH: exe });
});

test('a signed-out Cursor is said to need its sign-in at once, without the session that would open its sign-in page', async () => {
  const { mkdirSync, mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-cursor-'));
  /* says it is signed out, and never answers over ACP (Cursor waits on its sign-in page there); in Cursor's own folder */
  mkdirSync(join(dir, 'cursor-agent'));
  const program = join(dir, 'cursor-agent', 'cursor-agent.mjs');
  writeFileSync(program, "if (process.argv.includes('status')) console.log('Not logged in'); else setInterval(() => {}, 1000);\n");
  setChosenPaths({ cursor: program });
  const session = new AgentSession({ agent: 'cursor', cwd: dir });
  try {
    const failed = await Promise.race([
      session.start().then(() => null, (e) => e),
      new Promise((done) => setTimeout(() => done(new Error('still waiting')), 15_000).unref()),
    ]);
    assert.equal(failed?.code, 'sign-in', failed?.message);
  } finally {
    session.close();
    setChosenPaths({});
  }
});

test("a turn an agent gave up on is said in the agent's own words, not left as an empty reply", () => {
  /* CodeBuddy 2.168, its site out of reach: stopReason "refusal", the reason beside it */
  const message = 'Network error: 502 安全连接建立失败 (target: https://www.codebuddy.ai)';
  assert.equal(turnError({ stopReason: 'refusal', _meta: { 'codebuddy.ai/requestId': 'r1', 'codebuddy.ai/errorMessage': JSON.stringify({ code: -32001, message }) } }), message);
  assert.equal(turnError({ stopReason: 'refusal', _meta: { errorMessage: 'Rate limited' } }), 'Rate limited');
  assert.equal(turnError({ stopReason: 'refusal' }), null);
  assert.equal(turnError({ stopReason: 'refusal', _meta: { 'codebuddy.ai/requestId': 'r1' } }), null);
});

test("CodeBuddy finds its account's site itself; a key, which does not tell its site, is the China one's; the person's shell goes first", () => {
  assert.deepEqual(agentDefaults('codebuddy', { PATH: '/bin' }), { CODEBUDDY_DISABLE_PRODUCT_CACHE: '1' });
  assert.deepEqual(agentDefaults('codebuddy', { CODEBUDDY_API_KEY: 'k' }), { CODEBUDDY_DISABLE_PRODUCT_CACHE: '1', CODEBUDDY_INTERNET_ENVIRONMENT: 'internal' });
  assert.deepEqual(agentDefaults('codebuddy', { CODEBUDDY_API_KEY: 'k', CODEBUDDY_INTERNET_ENVIRONMENT: 'external' }), { CODEBUDDY_DISABLE_PRODUCT_CACHE: '1' });
  assert.deepEqual(agentDefaults('codebuddy', { CODEBUDDY_INTERNET_ENVIRONMENT: 'ioa' }), { CODEBUDDY_DISABLE_PRODUCT_CACHE: '1' }, 'its kept models are old ones');
  assert.deepEqual(agentDefaults('codebuddy', { CODEBUDDY_DISABLE_PRODUCT_CACHE: '0' }), {});
  assert.deepEqual(agentDefaults('cursor', {}), {});
});

test('DeepSeek Harness runs with full access, which it cannot ask for, unless the person\'s shell says otherwise', () => {
  /* its default, workspace-write, refuses `openfilm`'s writes outside the project without asking */
  assert.deepEqual(agentDefaults('deepseek', { PATH: '/bin' }), { DSH_PERMISSION_MODE: 'danger-full-access' });
  assert.deepEqual(agentDefaults('deepseek', { DSH_PERMISSION_MODE: 'workspace-write' }), {});
});

test('a refusal about the plan is the agent\'s own words; one about the sign-in is a sign-in', () => {
  /* Kimi 2.2 on an account without Kimi Code */
  assert.equal(planProblem('Authentication required: 403 Your current subscription does not have access to Kimi Code right now. Upgrade your plan to keep coding with Kimi Code: https://www.kimi.com/code/#pricing'),
    '403 Your current subscription does not have access to Kimi Code right now. Upgrade your plan to keep coding with Kimi Code: https://www.kimi.com/code/#pricing');
  assert.equal(planProblem('Authentication required: Use Qwen Code CLI to authenticate first.'), null);
  assert.equal(planProblem('Authentication required'), null);
  /* one signed in in its own program is told the same about its plan */
  const plan = signInError('Codex', Object.assign(new Error('Authentication required: 403 Your plan does not include this model.'), { code: -32000 }), { own: true });
  assert.equal(plan.code, 'agent-error');
  assert.equal(plan.message, 'Codex: 403 Your plan does not include this model.');
});

test('a turn that ends with nothing said is said so; a refusal for the plan does not sign the agent out', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-kimi-'));
  /* a Kimi that answers its first message with nothing and its second with Kimi 2.2's refusal for the plan */
  const program = join(dir, 'kimi.mjs');
  writeFileSync(program, `let turns = 0;
let buf = '';
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
    else if (m.method === 'session/new') send({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's1' } });
    else if (m.method === 'session/prompt') send(++turns === 1 ? { jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } }
      : { jsonrpc: '2.0', id: m.id, error: { code: -32000, message: 'Authentication required: 403 Your current subscription does not have access to Kimi Code right now.' } });
  }
});
`);
  setChosenPaths({ kimi: program });
  const session = new AgentSession({ agent: 'kimi', cwd: dir });
  try {
    await session.start();
    const empty = await session.prompt([{ type: 'text', text: 'hi' }]).then(() => null, (e) => e);
    assert.equal(empty?.code, 'empty-turn');
    const plan = await session.prompt([{ type: 'text', text: 'hi' }]).then(() => null, (e) => e);
    assert.equal(plan?.code, 'agent-error');
    assert.match(plan.message, /^Kimi: 403 Your current subscription/);
  } finally {
    session.close();
    setChosenPaths({});
  }
});

/** A fake agent over ACP (newline-delimited JSON-RPC), as a script: `onPrompt(m, send)` answers each message. */
async function fakeAcpAgent(name, onPrompt) {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-fake-'));
  const program = join(dir, `${name}.mjs`);
  writeFileSync(program, `let buf = '';
let asked = null;
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
    else if (m.method === 'session/new') send({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's1' } });
    else (${onPrompt})(m, send);
  }
});
setInterval(() => {}, 1000);
`);
  return { dir, program };
}

test('a turn whose agent waits on its model with nothing coming is stopped, and says why', async () => {
  /* CodeBuddy with its connection hung: model_requesting, then nothing until it is cancelled */
  const { dir, program } = await fakeAcpAgent('codebuddy', (m, send) => {
    if (m.method === 'session/prompt') {
      globalThis.asked = m.id;
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'session_info_update', _meta: { 'codebuddy.ai/agentPhase': { phase: 'model_requesting' } } } } });
    } else if (m.method === 'session/cancel') {
      send({ jsonrpc: '2.0', id: globalThis.asked, result: { stopReason: 'cancelled' } });
    }
  });
  setChosenPaths({ codebuddy: program });
  const session = new AgentSession({ agent: 'codebuddy', cwd: dir, stallMs: 200 });
  try {
    await session.start();
    const failed = await session.prompt([{ type: 'text', text: 'hi' }]).then(() => null, (e) => e);
    assert.equal(failed?.code, 'agent-stalled');
    assert.match(failed.message, /^CodeBuddy heard nothing back from its model/);
  } finally {
    session.close();
    setChosenPaths({});
  }
});

test('a turn with no agentPhase times out on silence, ignores heartbeats and reports the grace start', async () => {
  const { dir, program } = await fakeAcpAgent('deepseek', `(m, send) => {
    if (m.method === 'session/prompt') {
      globalThis.pid = m.id;
      globalThis.hb = setInterval(() => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'usage_update', used: 10, size: 100 } } }), 40);
    } else if (m.method === 'session/cancel' && globalThis.pid) {
      clearInterval(globalThis.hb);
      send({ jsonrpc: '2.0', id: globalThis.pid, result: { stopReason: 'cancelled' } });
    }
  }`);
  setChosenPaths({ deepseek: program });
  const stalls = [];
  const session = new AgentSession({ agent: 'deepseek', cwd: dir, stallMs: 220, onStall: (info) => stalls.push(info) });
  try {
    await session.start();
    const t0 = Date.now();
    const failed = await session.prompt([{ type: 'text', text: 'hi' }]).then(() => null, (e) => e);
    assert.equal(failed?.code, 'agent-stalled');
    assert.equal(failed.stall?.step, 'session/prompt');
    assert.equal(failed.stall?.timeoutMs, 220);
    assert.equal(stalls.length, 1, 'onStall fires once when the grace period starts');
    assert.ok(Date.now() - t0 < 2000, 'stops on cancel without waiting for the 10s give-up');
  } finally {
    session.close();
    setChosenPaths({});
  }
});

test('quiet parallel tools can finish before the model silence timer starts again', { timeout: 8000 }, async () => {
  const { dir, program } = await fakeAcpAgent('deepseek', (m, send) => {
    if (m.method === 'session/prompt') {
      globalThis.pid = m.id;
      const tool = (toolCallId, status) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: {
        sessionUpdate: status === 'in_progress' ? 'tool_call' : 'tool_call_update', toolCallId, title: 'Render', status,
      } } });
      tool('a', 'in_progress');
      tool('b', 'in_progress');
      tool('a', 'completed');
      setTimeout(() => tool('b', 'failed'), 550);
    } else if (m.method === 'session/cancel') {
      send({ jsonrpc: '2.0', id: globalThis.pid, result: { stopReason: 'cancelled' } });
    }
  });
  setChosenPaths({ deepseek: program });
  const updates = [];
  const session = new AgentSession({ agent: 'deepseek', cwd: dir, stallMs: 200, onUpdate: u => updates.push(u.status) });
  try {
    await session.start();
    await assert.rejects(session.prompt([{ type: 'text', text: 'render both' }]), { code: 'agent-stalled' });
    assert.deepEqual(updates, ['in_progress', 'in_progress', 'completed', 'failed']);
  } finally { session.close(); setChosenPaths({}); }
});

test('Pi owns model timeouts and retries for both built-in and own-key sessions', async () => {
  for (const agent of ['openfilm', 'byok']) {
    const session = new AgentSession({ agent, cwd: '.', harness: {}, stallMs: 100 });
    session.sessionId = 's';
    const notifications = [];
    session.conn = { agent: {
      request: async () => {
        await new Promise(resolve => setTimeout(resolve, 300));
        return { stopReason: 'end_turn' };
      },
      notify: async method => { notifications.push(method); },
    } };
    assert.equal(await session.prompt([{ type: 'text', text: 'hi' }]), 'end_turn');
    assert.deepEqual(notifications, [], agent);
  }
});

test('a turn with no agentPhase keeps running while visible progress arrives', async () => {
  const { dir, program } = await fakeAcpAgent('deepseek', `(m, send) => {
    if (m.method !== 'session/prompt') return;
    let n = 0;
    const timer = setInterval(() => {
      n += 1;
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'thinking ' + n } } } });
      if (n >= 6) { clearInterval(timer); send({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } }); }
    }, 90);
  }`);
  setChosenPaths({ deepseek: program });
  const stalls = [];
  const session = new AgentSession({ agent: 'deepseek', cwd: dir, stallMs: 250, onStall: (info) => stalls.push(info) });
  try {
    await session.start();
    const stop = await session.prompt([{ type: 'text', text: 'hi' }]);
    assert.equal(stop, 'end_turn');
    assert.equal(stalls.length, 0);
  } finally {
    session.close();
    setChosenPaths({});
  }
});

test('Claude Code, silent while it thinks unseen, is waited on longer than the others', () => {
  assert.equal(stallLimit(AGENTS.claude), 15 * 60_000);
  assert.equal(stallLimit(AGENTS.deepseek), 5 * 60_000);
});

test('desktop chat reminds after 5 idle minutes and stops at 15 unless this wait was extended (#888)', async (t) => {
  const waits = [], requests = [], stops = [];
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: 1_000_000 });
  const session = new AgentSession({ agent: 'codex', cwd: '.', onWait: wait => waits.push(wait) });
  session.sessionId = 'test';
  session.conn = { agent: {
    request: () => {
      const r = Promise.withResolvers();
      requests.push(r);
      return r.promise;
    },
    notify: async (method) => { stops.push(method); requests.at(-1).resolve({ stopReason: 'cancelled' }); },
  } };
  const minutes = (n) => { for (let j = 0; j < 4 * n; j++) t.mock.timers.tick(15_000); };
  const ask = () => session.prompt([{ type: 'text', text: 'cut' }]);
  const finish = () => { session.spoke = true; requests.at(-1).resolve({ stopReason: 'end_turn' }); };
  const first = ask();
  minutes(4);
  assert.equal(waits.length, 0);
  minutes(1);
  const reminder = waits.at(-1);
  assert.equal(reminder.waitedMs, 300_000);
  assert.equal(reminder.timeoutMs, 900_000);
  assert.equal(session.keepWaiting('old'), false);
  assert.equal(session.keepWaiting(reminder.waitId), true);
  assert.equal(waits.at(-1).timeoutMs, 0);
  minutes(30);
  assert.equal(requests.length, 1);
  assert.deepEqual(stops, []);
  finish();
  assert.equal(await first, 'end_turn');
  assert.equal(waits.at(-1), null);

  const second = ask();
  minutes(4);
  assert.equal(waits.at(-1), null);
  minutes(1);
  assert.equal(waits.at(-1).waitedMs, 300_000);
  assert.equal(waits.at(-1).timeoutMs, 900_000);
  assert.equal(session.keepWaiting(reminder.waitId), false);
  minutes(9);
  assert.deepEqual(stops, []);
  minutes(1);
  await assert.rejects(second, { code: 'agent-stalled', stall: { agentLabel: 'Codex', step: 'session/prompt', waitedMs: 900_000, timeoutMs: 900_000 } });
  assert.deepEqual(stops, ['session/cancel']);
});

test('an ACP progress event clears the idle reminder and a later silent interval is timed independently', async t => {
  const { dir, program } = await fakeAcpAgent('deepseek', (m, send) => {
    if (m.method === 'session/prompt') globalThis.promptId = m.id;
    if (m.method === 'session/cancel') send({ jsonrpc: '2.0', id: globalThis.promptId, result: { stopReason: 'cancelled' } });
    if (m.method === 'session/set_config_option') {
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'progress' } } } });
      send({ jsonrpc: '2.0', id: m.id, result: { configOptions: [] } });
    }
  });
  setChosenPaths({ deepseek: program });
  const waits = [];
  const notified = Promise.withResolvers();
  const session = new AgentSession({ agent: 'deepseek', cwd: dir, remindMs: 100, stallMs: 500,
    onWait: wait => { waits.push(wait); if (wait) notified.resolve(wait); } });
  t.after(() => { session.close(); setChosenPaths({}); });
  await session.start();
  const pending = session.prompt([{ type: 'text', text: 'cut' }]);
  const wait = await notified.promise;
  assert.ok(session.keepWaiting(wait.waitId));
  await session.setConfigOption('test', 'continue');
  assert.equal(waits.at(-1), null);
  await assert.rejects(pending, { code: 'agent-stalled' });
  assert.equal(waits.length, 5);
  assert.notEqual(waits[3].waitId, wait.waitId);
});

test('the time a computer slept is not counted as silence', { timeout: 20_000 }, async () => {
  const { dir, program } = await fakeAcpAgent('deepseek', `(m, send) => {
    if (m.method === 'session/prompt') {
      globalThis.pid = m.id;
      setTimeout(() => {
        send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'ok' } } } });
        send({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } });
      }, 2500);
    } else if (m.method === 'session/cancel') {
      send({ jsonrpc: '2.0', id: globalThis.pid, result: { stopReason: 'cancelled' } });
    }
  }`);
  setChosenPaths({ deepseek: program });
  const session = new AgentSession({ agent: 'deepseek', cwd: dir, stallMs: 6000 });
  const now = Date.now;
  try {
    await session.start();
    const turn = session.prompt([{ type: 'text', text: 'hi' }]);
    Date.now = () => now() + 3600_000;
    assert.equal(await turn, 'end_turn');
  } finally {
    Date.now = now;
    session.close();
    setChosenPaths({});
  }
});

test('an agent that stays silent after the computer slept is still given up on', { timeout: 20_000 }, async () => {
  const { dir, program } = await fakeAcpAgent('deepseek', `(m, send) => {
    if (m.method === 'session/prompt') globalThis.pid = m.id;
    else if (m.method === 'session/cancel') send({ jsonrpc: '2.0', id: globalThis.pid, result: { stopReason: 'cancelled' } });
  }`);
  setChosenPaths({ deepseek: program });
  const session = new AgentSession({ agent: 'deepseek', cwd: dir, stallMs: 1000 });
  const now = Date.now;
  try {
    await session.start();
    const turn = session.prompt([{ type: 'text', text: 'hi' }]);
    Date.now = () => now() + 3600_000;
    await assert.rejects(turn, { code: 'agent-stalled' });
  } finally {
    Date.now = now;
    session.close();
    setChosenPaths({});
  }
});

test('a turn with no agentPhase is not timed out while waiting for a permission answer', async () => {
  const { dir, program } = await fakeAcpAgent('deepseek', `(m, send) => {
    if (m.method === 'session/prompt') {
      globalThis.pid = m.id;
      send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'need a file' } } } });
      send({ jsonrpc: '2.0', id: 777, method: 'session/request_permission', params: { sessionId: 's1', toolCall: { toolCallId: 'read', title: 'Read file' }, options: [{ optionId: 'o1', name: 'Allow', kind: 'allow_once' }] } });
    } else if (m.id === 777) {
      setTimeout(() => send({ jsonrpc: '2.0', id: globalThis.pid, result: { stopReason: 'end_turn' } }), 80);
    }
  }`);
  setChosenPaths({ deepseek: program });
  const stalls = [];
  let answered = false;
  const session = new AgentSession({ agent: 'deepseek', cwd: dir, stallMs: 200,
    onPermission: () => new Promise((resolve) => setTimeout(() => { answered = true; resolve('o1'); }, 550)), onStall: (info) => stalls.push(info) });
  try {
    await session.start();
    const stop = await session.prompt([{ type: 'text', text: 'hi' }]);
    assert.equal(stop, 'end_turn');
    assert.ok(answered, 'the adapter received a valid permission request');
    assert.equal(stalls.length, 0, 'no stall while the person is answering permission');
  } finally {
    session.close();
    setChosenPaths({});
  }
});

test('DeepSeek Harness: each step reaches the chat as it happens, with the kind its tool is, not as one "Working"', async () => {
  /* dsh's ACP profile, as 0.0.1 sends a turn: its words as each message is done, every tool as kind `other` titled
     by its name, and the turn's answer a while after */
  const { dir, program } = await fakeAcpAgent('dsh', (m, send) => {
    if (m.method !== 'session/prompt') return;
    const update = (u) => send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: u } });
    update({ sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'text', text: 'Reading the manual first.' } });
    const tools = [['bash', { command: 'openfilm' }], ['read', { file_path: 'film.html' }], ['write', { file_path: 'a.html', content: '' }],
      ['grep', { pattern: 'fill' }], ['web_search', { query: 'Alibaba 1999' }], ['todo_write', { todos: [] }]];
    tools.forEach(([title, rawInput], i) => {
      update({ sessionUpdate: 'tool_call', toolCallId: `c${i}`, title, kind: 'other', status: 'in_progress', rawInput });
      update({ sessionUpdate: 'tool_call_update', toolCallId: `c${i}`, status: 'completed', content: [] });
    });
    setTimeout(() => send({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } }), 300);
  });
  setChosenPaths({ deepseek: program });
  let ended = false;
  const heard = [];
  const session = new AgentSession({ agent: 'deepseek', cwd: dir, onUpdate: (u) => heard.push({ ...u, ended }) });
  try {
    await session.start();
    await session.prompt([{ type: 'text', text: 'Make a video about Alibaba' }]);
    ended = true;
    assert.ok(heard.length > 0 && heard.every((u) => !u.ended), 'all heard while the turn ran');
    assert.equal(heard[0].content.text, 'Reading the manual first.');
    const kinds = heard.filter((u) => u.sessionUpdate === 'tool_call').map((u) => [u.title, u.kind]);
    assert.deepEqual(kinds, [['bash', 'execute'], ['read', 'read'], ['write', 'edit'], ['grep', 'search'], ['web_search', 'fetch'], ['todo_write', 'other']]);
    assert.deepEqual(heard.find((u) => u.toolCallId === 'c0' && u.sessionUpdate === 'tool_call').rawInput, { command: 'openfilm' }, 'otherwise as it came');
  } finally {
    session.close();
    setChosenPaths({});
  }
});

test('DeepSeek Harness starts with OpenFilm\'s layer, which takes away its workflow tool and keeps the subagents', async () => {
  /* a person's film on DeepSeek-V4.1 Flash: a workflow script started a subagent for each caption or clip, until its
     run's cap of 1000 (2026-12-04) */
  const { dir, program } = await fakeAcpAgent('dsh', (m, send) => {
    if (m.method !== 'session/prompt') return;
    send({ jsonrpc: '2.0', method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', messageId: 'm1', content: { type: 'text', text: JSON.stringify(process.argv.slice(2)) } } } });
    send({ jsonrpc: '2.0', id: m.id, result: { stopReason: 'end_turn' } });
  });
  setChosenPaths({ deepseek: program });
  const heard = [];
  const session = new AgentSession({ agent: 'deepseek', cwd: dir, binDir: join(dir, 'bin'), onUpdate: (u) => heard.push(u) });
  try {
    await session.start();
    await session.prompt([{ type: 'text', text: 'Make a video about Alibaba' }]);
    const args = JSON.parse(heard.find((u) => u.sessionUpdate === 'agent_message_chunk').content.text);
    assert.deepEqual(args.slice(0, 3), ['--profile', 'acp', '--patch'], 'after its profile, before what the app adds');
    assert.equal(args[3], join(dir, 'deepseek-openfilm.yml'), 'beside the app\'s openfilm');
    const text = readFileSync(args[3], 'utf8');
    assert.match(text, /^# OpenFilm's layer for DeepSeek Harness/);
    assert.deepEqual(JSON.parse(text.slice(text.indexOf('\n') + 1)), [{ id: 'tool-workflow', disabled: true }]);
    assert.deepEqual(session.command, [program, '--profile', 'acp'], 'a failure names the program as the person runs it');
  } finally {
    session.close();
    setChosenPaths({});
  }
});

test('an agent\'s layer is written whole, the one there before replaced, and nothing else left beside it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-patch-'));
  const bin = join(dir, 'bin');
  assert.equal(agentPatch('deepseek', [{ id: 'a', disabled: true }], bin), join(dir, 'deepseek-openfilm.yml'));
  const file = agentPatch('deepseek', [{ id: 'b', disabled: true }], bin);
  assert.match(readFileSync(file, 'utf8'), /"id": "b"/);
  assert.deepEqual(readdirSync(dir), ['deepseek-openfilm.yml']);
  assert.equal(dirname(agentPatch('deepseek', [], undefined)), tmpdir(), 'with no app folder, in the temporary one');
});

test('a tool call keeps its kind unless the agent names its tools (toolKinds) and said `other`', () => {
  const kinds = AGENTS.deepseek.toolKinds;
  const call = { sessionUpdate: 'tool_call', toolCallId: 'c', title: 'bash', kind: 'other' };
  assert.equal(withToolKind(call, kinds).kind, 'execute');
  assert.equal(withToolKind({ ...call, kind: undefined }, kinds).kind, 'execute');
  assert.equal(withToolKind({ ...call, kind: 'read' }, kinds).kind, 'read', 'a kind it gave is its own');
  assert.equal(withToolKind(call, undefined), call, 'other agents: untouched');
  assert.equal(withToolKind({ ...call, title: 'constructor' }, kinds).kind, 'other');
  const update = { sessionUpdate: 'tool_call_update', toolCallId: 'c', title: 'bash', status: 'completed' };
  assert.equal(withToolKind(update, kinds), update);
});

test('quitting closes every agent process, one opened only to ask included; asking runs in one empty folder of the app', async () => {
  assert.equal(probeFolder(), probeFolder());
  const { dir, program } = await fakeAcpAgent('opencode', () => {});
  setChosenPaths({ opencode: program });
  const session = new AgentSession({ agent: 'opencode', cwd: dir });
  try {
    await session.start();
    const gone = new Promise((done) => session.child.once('exit', done));
    closeEverySession();
    await gone;
    assert.notEqual(session.child.exitCode ?? session.child.signalCode, null);
  } finally {
    session.close();
    setChosenPaths({});
  }
});

test('a Codex older than the ones tried, that did not start, is said to need an update; a later one, or a sign-in, as it was', () => {
  const failed = new Error('Pending response rejected since connection got disposed');
  const old = codexTooOld('codex', '/usr/local/bin/codex', failed, () => '0.104.0');
  assert.equal(old.code, 'outdated');
  assert.match(old.message, /^Codex 0\.104\.0 is older than OpenFilm needs \(0\.132\.0 or later\): update Codex, then try again\. Pending response/);
  assert.equal(codexTooOld('codex', '/usr/local/bin/codex', failed, () => '0.163.0'), failed);
  assert.equal(codexTooOld('codex', '/usr/local/bin/codex', failed, () => null), failed, 'a version it cannot tell');
  const signIn = Object.assign(new Error('Codex is not signed in.'), { code: 'sign-in' });
  assert.equal(codexTooOld('codex', '/usr/local/bin/codex', signIn, () => '0.104.0'), signIn);
  assert.equal(codexTooOld('claude', '/usr/local/bin/claude', failed, () => '0.104.0'), failed);
});

test('an Antigravity older than 1.5.1, that did not start, is said to need an update; a later one as it was', () => {
  const failed = new Error('Process exited with code 2');
  const old = antigravityTooOld('antigravity', '/usr/local/bin/agy', failed, () => '1.4.2');
  assert.equal(old.code, 'outdated');
  assert.match(old.message, /^Google Antigravity 1\.4\.2 is older than OpenFilm needs \(1\.5\.1 or later\): update agy, then try again\./);
  assert.equal(antigravityTooOld('antigravity', '/usr/local/bin/agy', failed, () => '1.5.0').code, 'outdated');
  assert.equal(antigravityTooOld('antigravity', '/usr/local/bin/agy', failed, () => '1.5.1'), failed);
  assert.equal(antigravityTooOld('antigravity', '/usr/local/bin/agy', failed, () => '1.5.3'), failed);
  const signIn = Object.assign(new Error('Authentication required'), { code: 'sign-in' });
  assert.equal(antigravityTooOld('antigravity', '/usr/local/bin/agy', signIn, () => '1.5.0'), signIn);
  assert.equal(antigravityTooOld('antigravity', '/usr/local/bin/agy', failed, () => null), failed);
});

test("Codex's reconnects and retries, which it says where the chat does not look, are notices in its words", () => {
  const info = (error) => ({ sessionUpdate: 'session_info_update', _meta: { codex: { error } } });
  assert.deepEqual(codexNotice(info({ message: 'Reconnecting... 2/5', additionalDetails: 'stream disconnected before completion: Connection refused (os error 61)', willRetry: true })), {
    sessionUpdate: 'notice', severity: 'warning', title: 'Reconnecting... 2/5', description: 'stream disconnected before completion: Connection refused (os error 61)',
  });
  assert.deepEqual(codexNotice(info({ message: 'Quota exceeded.', additionalDetails: null, willRetry: false })), { sessionUpdate: 'notice', severity: 'error', title: 'Quota exceeded.' });
  assert.equal(codexNotice(info({ message: ' ' })), null);
  assert.equal(codexNotice({ sessionUpdate: 'session_info_update', _meta: { codex: { threadStatus: { type: 'idle' } } } }), null);
  assert.equal(codexNotice({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Hi' } }), null);
});

test('a failure keeps what the agent said; one that says nothing says where it stopped, how its process ended and what it wrote', () => {
  const said = Object.assign(new Error('Codex process has exited with code 3:\nerror: failed to connect'), { code: 1001 });
  assert.equal(explainFailure(said, { label: 'Codex', step: 'session/new' }), said);

  const bare = explainFailure(Object.assign(new Error('Internal error'), { code: -32603 }), { label: 'Codex', step: 'session/prompt' });
  assert.equal(bare.message, 'Codex stopped while answering without saying why. If it cannot reach its service, check the network or proxy, then try again.');
  assert.equal(bare.code, -32603);
  assert.equal(bare.step, 'session/prompt');

  const crashed = explainFailure(new Error('ACP connection closed'), {
    label: 'Codex', step: 'initialize', exited: { code: 1 },
    stderr: "node:events:487\n      throw er; // Unhandled 'error' event\n      ^\n\nError: write EPIPE\n    at afterWriteDispatched (node:internal/stream_base_commons:159:15)\nEmitted 'error' event on Socket instance at:\n  errno: -32,\n  code: 'EPIPE',\n}\n\nNode.js v26.0.0\n",
  });
  assert.equal(crashed.message, 'Codex stopped as it started without saying why. Its process ended with code 1. It last wrote: Error: write EPIPE');

  const ended = explainFailure(new Error('Rate limit reached.'), { label: 'Kimi', exited: { code: null } });
  assert.equal(ended.message, 'Rate limit reached. Its process ended.');
});

test('a process that ends without a word names the command it ran, not the network', () => {
  const command = ['C:\\Programs\\DeepSeek Harness\\resources\\app.asar\\dsh\\lib\\cli.js', '--profile', 'acp'];
  const silent = explainFailure(new Error('ACP connection closed'), { label: 'DeepSeek Harness', step: 'initialize', exited: { code: 0 }, command });
  assert.equal(silent.message, 'DeepSeek Harness stopped as it started without saying why. '
    + 'Its process ("C:\\Programs\\DeepSeek Harness\\resources\\app.asar\\dsh\\lib\\cli.js" --profile acp) ended with code 0.');
  assert.doesNotMatch(silent.message, /network/);

  const wrote = explainFailure(new Error('ACP connection closed'), { label: 'Kimi', step: 'initialize', exited: { code: 1 }, stderr: 'Error: bad config', command: ['/usr/local/bin/kimi', 'acp'] });
  assert.equal(wrote.message, 'Kimi stopped as it started without saying why. Its process (/usr/local/bin/kimi acp) ended with code 1. It last wrote: Error: bad config');

  const running = explainFailure(new Error('Internal error'), { label: 'Kimi', step: 'session/prompt', command: ['/usr/local/bin/kimi', 'acp'] });
  assert.match(running.message, /check the network or proxy/, 'a process still running may be waiting on its service');
  assert.doesNotMatch(running.message, /kimi acp/);
});

test('"Internal error" with its reason in data: the reason is what the turn says, and the error as sent stays under it', () => {
  const sent = Object.assign(new Error('Internal error'), { code: -32603, data: { details: 'Request timed out.' } });
  const said = explainFailure(signInError('Codex', sent, { own: true }), { label: 'Codex', step: 'session/prompt' });
  assert.equal(said.message, 'Request timed out.', 'a reason given is not "without saying why"');
  let asSent = said;
  while (asSent.cause) asSent = asSent.cause;
  assert.equal(asSent, sent, 'the turn log reaches the error as the agent sent it');

  const bare = explainFailure(signInError('Codex', Object.assign(new Error('Internal error'), { code: -32603 }), { own: true }), { label: 'Codex', step: 'session/prompt', exited: { code: 1 } });
  assert.match(bare.message, /^Codex stopped while answering without saying why\. Its process ended with code 1\./);
});

test("what an agent's stderr says: the lines that name an error, else its last lines", () => {
  assert.equal(stderrReason('starting\nwarning: slow disk\nlistening'), 'starting | warning: slow disk | listening');
  assert.equal(stderrReason('ok\nError: cannot read config.toml\n    at load (x.js:1:1)\ndone'), 'Error: cannot read config.toml');
  assert.equal(stderrReason(''), '');
});

test('an installer runs as its maker wrote it: in Terminal on a Mac, in a PowerShell window of its own on Windows', () => {
  assert.equal(terminalScript('curl https://cursor.com/install -fsS | bash'),
    'tell application "Terminal"\nactivate\ndo script "curl https://cursor.com/install -fsS | bash"\nend tell');
  const lines = powerShellLine('Cursor install', "irm 'https://cursor.com/install?win32=true' | iex").slice(1).split('\r\n');
  assert.deepEqual(lines.slice(0, 2), ["$Host.UI.RawUI.WindowTitle = 'Cursor install'", "irm 'https://cursor.com/install?win32=true' | iex"]);
});

test("a Windows sign-in or installer window is opened through cmd.exe's start, each path whole", () => {
  const how = powerShellWindowLaunch('C:\\Users\\someone\\AppData\\Local\\Temp\\open film\\qwen.ps1',
    { comSpec: 'C:\\WINDOWS\\system32\\cmd.exe', systemRoot: 'C:\\WINDOWS' });
  assert.equal(how.cmd, 'C:\\WINDOWS\\system32\\cmd.exe');
  assert.deepEqual(how.args, ['/d', '/s', '/c', '"start "" C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe -NoLogo -NoExit '
    + '-ExecutionPolicy Bypass -File "C:\\Users\\someone\\AppData\\Local\\Temp\\open film\\qwen.ps1""']);
  assert.deepEqual(how.options, { windowsVerbatimArguments: true, windowsHide: true });
});

test('on Windows, the window opened for a sign-in or an installer runs its script', async () => {
  if (process.platform !== 'win32') return;
  const { spawn } = await import('node:child_process');
  const { existsSync, mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-window '));
  const mark = join(dir, 'ran.txt');
  const file = join(dir, 'probe.ps1');
  /* leaves a mark, then closes its own window */
  writeFileSync(file, `\ufeffSet-Content -LiteralPath '${mark.replace(/'/g, "''")}' -Value ran\r\n[Environment]::Exit(0)\r\n`, 'utf8');
  const how = powerShellWindowLaunch(file);
  const child = spawn(how.cmd, how.args, { cwd: dir, detached: true, stdio: 'ignore', ...how.options });
  child.unref();
  for (let i = 0; i < 100 && !existsSync(mark); i += 1) await new Promise((r) => setTimeout(r, 100));
  assert.ok(existsSync(mark), 'the script ran');
});

test('a program chosen that is an editor, or not Cursor\'s own agent, is refused without being started', async () => {
  if (process.platform === 'win32') return;
  const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const home = mkdtempSync(join(tmpdir(), 'of-check-'));
  /* it would leave a mark if it were started */
  const exe = (file) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, `#!/bin/sh\ntouch "${file}.ran"\n`, { mode: 0o755 }); return file; };
  const code = exe(join(home, 'Visual Studio Code.app', 'Contents', 'Resources', 'app', 'bin', 'copilot'));
  assert.deepEqual(await checkAgentProgram('copilot', code), { ok: false, error: "This is an editor or a desktop app, not the agent's command-line program.", code: 'app' });
  const stray = exe(join(home, 'bin', 'agent'));
  assert.equal((await checkAgentProgram('cursor', stray)).code, 'not-cursor-agent');
  const { existsSync } = await import('node:fs');
  assert.equal(existsSync(`${code}.ran`) || existsSync(`${stray}.ran`), false);
});

test("a script the app's own Node starts runs as the main module, without ELECTRON_RUN_AS_NODE (an npm install on Windows)", async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  /* as DeepSeek Harness's bin.js does: it runs only when it is the main module, else it exits saying nothing */
  const bin = join(mkdtempSync(join(tmpdir(), 'of-main-')), 'bin.mjs');
  writeFileSync(bin, "if (import.meta.main) console.log(`0.2.1 ${process.env.ELECTRON_RUN_AS_NODE ?? 'clean'} ${process.argv.slice(2).join(' ')}`);\n");
  assert.deepEqual(await checkAgentProgram('deepseek', bin), { ok: true, path: bin, version: '0.2.1 clean --version' });
});

test("closing an agent stops what it started too: its own program under the adapter, its MCP servers", async () => {
  /* an adapter (the child) that starts the agent's program (the grandchild) and says its pid */
  const adapter = `const c = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    console.log(c.pid); setInterval(() => {}, 1000);`;
  const child = spawn(process.execPath, ['-e', adapter], { ...OWN_GROUP, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const grandchild = Number(await new Promise((done) => child.stdout.once('data', (d) => done(String(d).trim()))));
  const alive = (pid) => {
    try { process.kill(pid, 0); } catch { return false; }
    if (process.platform === 'linux') {
      try {
        if (/^State:\s+Z\b/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'))) return false;
      } catch { return false; }
    }
    return true;
  };
  assert.ok(alive(grandchild));
  const exited = new Promise((done) => child.once('exit', done));
  stopTree(child);
  await exited;
  for (let i = 0; i < 50 && alive(grandchild); i += 1) await new Promise((done) => setTimeout(done, 100));
  assert.equal(alive(grandchild), false, 'the program under the adapter is stopped with it');
  stopTree(child);
});

test("a word for cmd.exe keeps its % as it is: no variable's value is put in its place", async () => {
  assert.equal(winArg('C:\\Users\\someone\\codex.cmd'), 'C:\\Users\\someone\\codex.cmd');
  assert.equal(winArg('open film'), '"open film"');
  assert.equal(winArg('say "hi"'), '"say ""hi"""');
  assert.equal(winArg('50% of %PATH%'), '"50"^%" of "^%"PATH"^%""');
  if (process.platform !== 'win32') return;
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  /* a shim as npm writes one: it hands its words on to a program, which says what it was given */
  const shim = join(mkdtempSync(join(tmpdir(), 'of shim ')), 'echo.cmd');
  writeFileSync(shim, `@"${process.execPath}" -e "console.log(JSON.stringify(process.argv.slice(1)))" %*\r\n`);
  const words = ['50% of %PATH%', 'open "film"', '%USERNAME%'];
  const r = spawnSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${[shim, ...words].map(winArg).join(' ')}"`], { encoding: 'utf8', windowsVerbatimArguments: true, windowsHide: true });
  assert.deepEqual(JSON.parse(r.stdout.trim()), words);
});

test("signing out runs the agent's own sign-out with no window, says what it said when it fails, and asks afresh after", async () => {
  const { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-sign-out-'));
  const signedIn = join(dir, 'signed-in');
  const ran = join(dir, 'ran');
  /* MiniMax Code as a fake: \`logout\` forgets its sign-in (or fails, told to); \`acp\` opens a session only signed in */
  const program = join(dir, 'mcode.mjs');
  writeFileSync(program, `
    import { createInterface } from 'node:readline';
    import { appendFileSync, existsSync, rmSync } from 'node:fs';
    const args = process.argv.slice(2);
    appendFileSync(${JSON.stringify(ran)}, args.join(' ') + '\\n');
    if (args[0] === 'logout') {
      if (existsSync(${JSON.stringify(join(dir, 'fail'))})) { process.stderr.write('Keychain is locked'); process.exit(1); }
      rmSync(${JSON.stringify(signedIn)}, { force: true });
      process.exit(0);
    }
    const send = (message) => process.stdout.write(JSON.stringify(message) + '\\n');
    createInterface({ input: process.stdin }).on('line', (line) => {
      const request = JSON.parse(line);
      if (request.method === 'initialize') send({ jsonrpc: '2.0', id: request.id, result: { protocolVersion: 1, agentCapabilities: {}, authMethods: [] } });
      if (request.method === 'session/new') send({ jsonrpc: '2.0', id: request.id, ...(existsSync(${JSON.stringify(signedIn)})
        ? { result: { sessionId: 'sign-out-test' } } : { error: { code: -32000, message: 'Authentication required' } }) });
    });
  `);
  writeFileSync(signedIn, 'yes');
  setChosenPaths({ minimax: program });
  try {
    assert.equal(await acpSignedIn('minimax'), true);
    writeFileSync(join(dir, 'fail'), '');
    const failed = await signOutAgent('minimax');
    assert.equal(failed.ok, false);
    assert.match(failed.error, /^MiniMax Code did not sign out\. .*Keychain is locked/);
    assert.ok(existsSync(signedIn), 'still signed in as it was');
    rmSync(join(dir, 'fail'));
    assert.deepEqual(await signOutAgent('minimax'), { ok: true });
    assert.ok(!existsSync(signedIn));
    assert.equal(await acpSignedIn('minimax'), false, 'the signed-in answer is forgotten on sign-out');
    assert.deepEqual(readFileSync(ran, 'utf8').trim().split('\n').filter((l) => l === 'logout'), ['logout', 'logout']);
    /* one with no sign-out command is never run */
    const none = await signOutAgent('qwen');
    assert.equal(none.ok, false);
    assert.match(none.error, /Qwen Code has no sign-out command/);
  } finally { setChosenPaths({}); closeEverySession(); rmSync(dir, { recursive: true, force: true }); }
});

test('a Claude Code older than the one the chat was tried with is said, with how to update it; a later one, or one whose version is not known, is not', () => {
  const at = (version, update = { command: 'claude update' }) => ({ versionOf: () => version, updateOf: () => update });
  assert.deepEqual(claudeOutdated('/x/claude', at('2.1.288')), { version: '2.1.288', tested: CLAUDE_TESTED, update: 'claude update' });
  assert.deepEqual(claudeOutdated('/x/claude', at('2.1.288', { app: true })), { version: '2.1.288', tested: CLAUDE_TESTED, update: null, app: true });
  assert.deepEqual(claudeOutdated('/x/claude', at('2.1.288', null)), { version: '2.1.288', tested: CLAUDE_TESTED, update: null });
  assert.equal(claudeOutdated('/x/claude', at(CLAUDE_TESTED)), null);
  assert.equal(claudeOutdated('/x/claude', at('2.2.0')), null);
  assert.equal(claudeOutdated('/x/claude', at(null)), null);
});

test("Claude Code is told not to read Studio's key files, in every home it may find them; on Windows by its drive", () => {
  assert.deepEqual(keyFileRules(['/srv/me/.openfilm-dev', '/srv/me/.openfilm', undefined, '/srv/me/.openfilm'], 'darwin'), [
    'Read(//srv/me/.openfilm-dev/providers.json)', 'Read(//srv/me/.openfilm-dev/key)', 'Read(//srv/me/.openfilm-dev/run.json)',
    'Read(//srv/me/.openfilm/providers.json)', 'Read(//srv/me/.openfilm/key)', 'Read(//srv/me/.openfilm/run.json)',
  ]);
  assert.equal(keyFileRules(['D:\\me\\.openfilm'], 'win32')[0], 'Read(//d/me/.openfilm/providers.json)');
});

test("a session to forget is deleted from the agent's history as it closes; the person's own conversation is kept", async () => {
  const { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'of-forget-'));
  const heard = join(dir, 'heard');
  /* a Qwen Code that can delete a session (sessionCapabilities.delete), or not, and writes down what it is asked */
  const fake = (deletes) => {
    const program = join(dir, `qwen-${deletes}.mjs`);
    writeFileSync(program, `import { appendFileSync } from 'node:fs';
let buf = '';
const send = (o) => process.stdout.write(JSON.stringify(o) + '\\n');
process.stdin.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\\n')) >= 0) {
    const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
    if (m.method === 'session/delete') appendFileSync(${JSON.stringify(heard)}, 'delete ' + m.params.sessionId + '\\n');
    if (m.method === 'initialize') send({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: 1, agentCapabilities: { sessionCapabilities: ${deletes} ? { delete: {} } : {} }, authMethods: [] } });
    else if (m.method === 'session/new') send({ jsonrpc: '2.0', id: m.id, result: { sessionId: 's1' } });
    else if (m.id !== undefined) send({ jsonrpc: '2.0', id: m.id, result: {} });
  }
});
setInterval(() => {}, 1000);
`);
    return program;
  };
  const run = async (program, opts) => {
    setChosenPaths({ qwen: program });
    const session = new AgentSession({ agent: 'qwen', cwd: dir, ...opts });
    await session.start();
    session.close();
    await session.ended();
  };
  const said = () => (existsSync(heard) ? readFileSync(heard, 'utf8') : '');
  try {
    await run(fake(true), {});
    assert.equal(said(), '', "the person's conversation stays in the agent's history");
    await run(fake(true), { forget: true });
    assert.equal(said(), 'delete s1\n');
    rmSync(heard, { force: true });
    await run(fake(false), { forget: true });
    assert.equal(said(), '', 'an agent that cannot delete a session is not asked to');
    setChosenPaths({ qwen: fake(true) });
    const quitting = new AgentSession({ agent: 'qwen', cwd: dir, forget: true });
    await quitting.start();
    closeEverySession();
    await quitting.ended();
    assert.equal(said(), '', 'the app quitting ends it at once');
  } finally { setChosenPaths({}); rmSync(dir, { recursive: true, force: true }); }
});

test('question card options use the schema title as their label, and answers carry the const value back', () => {
  /* MiniMax Code's ACP bridge turns an option into { const: option.id, title: option.label, description }. */
  const params = {
    mode: 'form',
    message: '《还差一个》的优化范围',
    requestedSchema: {
      type: 'object',
      properties: {
        q1_6e4604cd: {
          type: 'string',
          title: '这次你希望我把《还差一个》改到哪一步？第一版都会保留。',
          oneOf: [
            { const: 'q1_6e4604cd_opt1', title: '先做一段「取景框追鼠标」的动画小样', description: '用约 10 秒试出新的光影、动作、笑点和声音，看完再决定整片。' },
            { const: 'q1_6e4604cd_opt2', title: '沿着「取景框追鼠标」直接做完整第二版', description: '保留圣诞合影的主题，重写中段，连同角色表演、画面和配乐一起调整。' },
            { const: 'q1_6e4604cd_opt3', title: '先讨论整体创意，暂时不制作', description: '先比较保留鼠标和换主角的两种故事，看看哪一个真正值得拍。' },
            { const: 'q1_6e4604cd_opt4', title: '保留现有故事，先优化画面、表演和节奏', description: '保留礼盒、玩具熊和牵手的情节，把角色动机和动作拍得更清楚。' },
          ],
        },
      },
      required: ['q1_6e4604cd'],
    },
  };
  const questions = formQuestions(params);
  assert.deepEqual(questions[0].options.map((o) => o.label), [
    '先做一段「取景框追鼠标」的动画小样',
    '沿着「取景框追鼠标」直接做完整第二版',
    '先讨论整体创意，暂时不制作',
    '保留现有故事，先优化画面、表演和节奏',
  ]);
  assert.equal(questions[0].options[0].description, '用约 10 秒试出新的光影、动作、笑点和声音，看完再决定整片。');
  assert.deepEqual(formContent(questions, { q1_6e4604cd: { label: '沿着「取景框追鼠标」直接做完整第二版' } }), { q1_6e4604cd: 'q1_6e4604cd_opt2' });
});

test('question card options fall back to const when title is missing/empty, for oneOf, anyOf and enum', () => {
  const questions = formQuestions({
    mode: 'form',
    message: 'Pick',
    requestedSchema: {
      type: 'object',
      properties: {
        a: { type: 'string', oneOf: [{ const: 'plain-a' }, { const: 'labelled-b', title: 'Title B' }, { const: 'empty-c', title: '' }] },
        m: { type: 'array', title: 'Many', items: { anyOf: [{ const: 'm-id-1', title: 'Multi one' }, { const: 'm-id-2', title: 'Multi two' }] } },
        e: { type: 'string', enum: ['E1', 'E2'] },
      },
    },
  });
  assert.deepEqual(questions[0].options.map((o) => o.label), ['plain-a', 'Title B', 'empty-c']);
  assert.deepEqual(questions[1].options.map((o) => o.label), ['Multi one', 'Multi two']);
  assert.deepEqual(formContent(questions, { a: { label: 'Title B' }, m: { label: 'Multi two' }, e: { label: 'E2' } }), { a: 'labelled-b', m: ['m-id-2'], e: 'E2' });
});

test('MiniMax keeps Other on the same card and returns only the chosen field', () => {
  const questions = formQuestions({ requestedSchema: { properties: {
    intro: { type: 'string', title: '片头怎么开场？', oneOf: [{ const: 'opt1', title: '从全景开始' }, { const: 'opt2', title: '从特写开始' }] },
    intro__other: { type: 'string', title: '片头怎么开场？ — Other' },
  } } });
  assert.deepEqual(questions.map((q) => [q.id, q.customId]), [['intro', 'intro__other']]);
  assert.deepEqual(formContent(questions, { intro: { text: '先听到雨声' } }), { intro__other: '先听到雨声' });
  assert.deepEqual(formContent(questions, { intro: { label: '从全景开始' } }), { intro: 'opt1' });
});

const antigravityVoice = {
  q1: { type: 'string', title: 'Voice?', oneOf: [{ const: '1', title: 'Narration' }, { const: '2', title: 'Silent' }] },
  q1_other: { type: 'string', title: 'Other', description: 'Optional free-form answer to: Voice?' },
};

test('Antigravity keeps the optional answer on the choice card and returns only the selected field', () => {
  const questions = formQuestions({
    mode: 'form', message: 'The agent has a question.',
    requestedSchema: { type: 'object', properties: antigravityVoice },
  }, 'antigravity');
  assert.deepEqual(questions.map((q) => [q.id, q.question, q.customId]), [['q1', 'Voice?', 'q1_other']]);
  assert.deepEqual(formContent(questions, { q1: { index: 0, label: 'Narration' } }), { q1: '1' });
  assert.deepEqual(formContent(questions, { q1: { text: 'Two speakers' } }), { q1_other: 'Two speakers' });
});

test('Antigravity pairs only its own optional answer and keeps independent questions with the same title', () => {
  const questions = formQuestions({ requestedSchema: { properties: {
    ...antigravityVoice, q2: antigravityVoice.q1, q2_other: { type: 'string', title: 'Other', description: 'Who will record it?' },
  } } }, 'antigravity');
  assert.deepEqual(questions.map((q) => [q.id, q.customId]), [['q1', 'q1_other'], ['q2', null], ['q2_other', null]]);
  assert.deepEqual(formContent(questions, { q1: { text: 'Duet' }, q2: { index: 1, label: 'Silent' }, q2_other: { text: 'Sam' } }),
    { q1_other: 'Duet', q2: '2', q2_other: 'Sam' });
});

test('Antigravity keeps a required choice when the person also writes a note', () => {
  const requestedSchema = { properties: antigravityVoice, required: ['q1'] };
  const questions = formQuestions({ requestedSchema }, 'antigravity');
  assert.deepEqual(questions.map((q) => [q.id, q.customId]), [['q1', null], ['q1_other', null]]);
  assert.deepEqual(formContent(questions, { q1: { index: 0, label: 'Narration' }, q1_other: { text: 'Duet' } }),
    { q1: '1', q1_other: 'Duet' });
});

test('Antigravity requires a usable choice and a matching optional free-text field', () => {
  const { q1, q1_other } = antigravityVoice;
  for (const requestedSchema of [
    { properties: antigravityVoice, required: ['q1_other'] },
    { properties: { q1: { ...q1, oneOf: [{ title: 'No value' }] }, q1_other } },
    { properties: { q1, q1_other: { ...q1_other, enum: ['A', 'B'] } } },
    { properties: { q1, q1_other: { ...q1_other, description: 'Optional free-form answer to: Music?' } } },
  ]) {
    assert.deepEqual(formQuestions({ requestedSchema }, 'antigravity').map((q) => q.id), ['q1', 'q1_other']);
  }
  assert.equal(formQuestions({ requestedSchema: { properties: antigravityVoice } }, 'codex').length, 2);
});

test('question replies identify a choice by position, even with duplicate or padded titles', () => {
  const questions = formQuestions({ requestedSchema: { properties: {
    q: { type: 'string', anyOf: [{ const: 'a', title: 'Make' }, { const: 'b', title: 'Make' }, { const: 'c', title: ' Padded ' }] },
    q__other: { type: 'string' },
  } } });
  assert.deepEqual(formContent(questions, { q: { index: 1, label: 'Make' } }), { q: 'b' });
  assert.deepEqual(formContent(questions, { q: { index: 2, label: ' Padded ' } }), { q: 'c' });
  assert.deepEqual(formContent(questions, { q: { text: 'Make' } }), { q__other: 'Make' });
  assert.deepEqual(formContent(questions, { q: { label: 'Make' } }), {});
  assert.deepEqual(formContent(questions, { q: { index: 9, label: 'Make' } }), {});
});
