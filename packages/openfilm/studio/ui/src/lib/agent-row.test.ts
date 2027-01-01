import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountOrg, maskedAgentEmail, missingActions, ownModelError, ownNetwork, switchOffer, welcomeAgentOrder } from './agent-row.ts';
import { zhCN } from '../i18n/zh-CN.ts';

test('welcome pins six assistants and leaves the rest in desktop order', () => {
  const roster = ['cursor', 'deepseek', 'codex', 'kimi', 'byok', 'claude', 'copilot', 'openfilm', 'antigravity'] as const;
  assert.deepEqual(roster.map(id => ({ id })).sort(welcomeAgentOrder).map(row => row.id),
    ['openfilm', 'codex', 'claude', 'byok', 'antigravity', 'deepseek', 'cursor', 'kimi', 'copilot']);
});

test('an agent not found offers Locate and its installer, or its install page', () => {
  const host = { locate: true, install: true };
  assert.deepEqual(missingActions({ installer: 'irm https://example.test/install.ps1 | iex', install: 'https://example.test' }, host), { locate: true, install: 'run' });
  assert.deepEqual(missingActions({ install: 'https://example.test' }, host), { locate: true, install: 'page' });
  assert.deepEqual(missingActions({ installer: 'x', install: 'https://example.test' }, { locate: false, install: false }), { locate: false, install: 'page' });
});

test("Claude Code setup avoids reinstalling the app and still lets an existing CLI be selected", () => {
  assert.deepEqual(missingActions({ setupRequired: 'code-tab', install: 'https://example.test' }, { locate: true, install: true }), { locate: true, install: null });
});

test('agent sign-ins mask short and long email addresses and ignore non-email credentials', () => {
  assert.equal(maskedAgentEmail('alice@example.test'), 'a•••e@example.test');
  assert.equal(maskedAgentEmail('bob@example.test'), 'b•••@example.test');
  assert.equal(maskedAgentEmail('x@example.test'), '•••@example.test');
  assert.equal(maskedAgentEmail('unexpected-token'), null);
  assert.equal(maskedAgentEmail('a@example.test other@example.test'), null);
  assert.equal(maskedAgentEmail(), null);
});

test('an organization name cannot reveal the full sign-in email', () => {
  assert.equal(accountOrg({ org: "me@example.test's Organization", email: 'me@example.test' }), null);
  assert.equal(accountOrg({ org: 'Acme Films', email: 'me@example.test' }), 'Acme Films');
  assert.equal(accountOrg({ org: "me@example.test's Organization" }), null);
  assert.equal(accountOrg({ email: 'me@example.test' }), null);
});

test("an own model not saved is said in the person's language, with the address, status or reason; the service's own words as they are", () => {
  const t = (path: string) => path.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], zhCN) as string | undefined ?? path;
  assert.equal(ownModelError({ error: 'in English', code: 'web-page', url: 'https://example.test/v1/responses', status: 405 }, t), 'https://example.test/v1/responses 返回的是网页（405），不是 API：请检查地址和 API 格式。');
  assert.equal(ownModelError({ error: 'in English', code: 'unreachable', reason: 'fetch failed' }, t), '连不上这个服务：fetch failed');
  assert.equal(ownModelError({ error: 'in English', code: 'no-key' }, t), '请粘贴密钥。');
  assert.equal(ownModelError({ error: 'Unknown parameter: max_output_tokens' }, t), 'Unknown parameter: max_output_tokens');
  assert.equal(ownModelError({ error: 'from a newer app', code: 'something-new' }, t), 'from a newer app');
});

test('a connected agent switches account here when it signs out with its own command; else the row says where', () => {
  const host = { switchAccount: true };
  assert.equal(switchOffer({ id: 'claude', status: 'ready', signOut: true }, host), 'here');
  assert.equal(switchOffer({ id: 'deepseek', status: 'ready' }, host), 'elsewhere');
  assert.equal(switchOffer({ id: 'claude', status: 'ready', signOut: true }, { switchAccount: false }), 'elsewhere', 'an older app');
  assert.equal(switchOffer({ id: 'claude', status: 'off', signOut: true }, host), null);
  assert.equal(switchOffer({ id: 'byok', status: 'ready' }, host), null);
  /* CodeBuddy: no sign-out command, its own session opened in Terminal (an older app: told where, as before) */
  assert.equal(switchOffer({ id: 'codebuddy', status: 'ready', switchIn: '/logout' }, host), 'terminal');
  assert.equal(switchOffer({ id: 'codebuddy', status: 'ready', switchIn: '/logout' }, { switchAccount: false }), 'elsewhere');
});

test('an own model on the person\'s own machines, as the address is typed: this computer, or a private address on their network (#674)', () => {
  for (const [address, where] of [
    ['http://localhost:11434/v1', 'computer'], ['http://127.0.0.1:1234/v1', 'computer'], ['http://[::1]:8000', 'computer'],
    ['http://192.168.1.20:11434/v1', 'network'], ['http://10.1.2.3/v1', 'network'], ['http://172.16.0.1/v1', 'network'], ['http://gpu-box.local:8000/v1', 'network'], ['http://[fd00::12]:8000/v1', 'network'],
    ['https://api.openai.com/v1', null], ['http://172.32.0.1/v1', null], ['http://8.8.8.8/v1', null], ['http://local/v1', null], ['', null], ['192.168.1.20:11434', null],
  ] as const) assert.equal(ownNetwork(address), where, address);
});
