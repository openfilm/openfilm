import assert from 'node:assert/strict';
import { test } from 'node:test';
import { conversationAgent, conversationAgentOverrides, conversationPrefs, conversationPrefsAfterTurn, keptPrefs, staysWith } from '../chat/src/lib/conversation-agent.ts';

const roster = (...agents) => agents.map(([id, status, shown = true]) => ({ id, name: id, shown, status }));

test('a conversation goes on with the agent it used, not the one picked last in another project', () => {
  assert.equal(conversationAgent('deepseek', roster(['deepseek', 'ready'], ['codex', 'ready']), 'codex'), 'deepseek');
  /* keep the agent while the roster is loading or the agent is still being checked */
  assert.equal(conversationAgent('deepseek', null, 'codex'), 'deepseek');
  assert.equal(conversationAgent('deepseek', roster(['deepseek', 'checking'], ['codex', 'ready']), 'codex'), 'deepseek');
  /* still signing in, as it can be just after a restart: not gone, so the first message does not move the conversation */
  assert.equal(conversationAgent('deepseek', roster(['deepseek', 'waiting'], ['codex', 'ready']), 'codex'), 'deepseek');
});

test('a new conversation, one that has said nothing yet, takes the agent picked last', () => {
  assert.equal(conversationAgent(undefined, roster(['deepseek', 'ready'], ['codex', 'ready']), 'codex'), 'codex');
});

test('after undoing its only turn, a conversation follows the latest agent and model', () => {
  const session = {
    turns: 0, agent: 'codex', agentPrefs: { codex: { model: 'original' } },
  };
  const picked = { codex: { model: 'new' }, claude: { model: 'opus' } };
  const overrides = conversationAgentOverrides(session);
  assert.equal(conversationAgent(overrides?.agent, roster(['codex', 'ready'], ['claude', 'ready']), 'claude'), 'claude');
  assert.deepEqual(conversationPrefs(picked, overrides?.agentPrefs), picked);
});

test('after undoing a turn, a conversation with earlier turns keeps its agent and model', () => {
  const session = {
    turns: 1, agent: 'codex', agentPrefs: { codex: { model: 'original' } },
  };
  const picked = { codex: { model: 'new' }, claude: { model: 'opus' } };
  const overrides = conversationAgentOverrides(session);
  assert.equal(conversationAgent(overrides?.agent, roster(['codex', 'ready'], ['claude', 'ready']), 'claude'), 'codex');
  assert.deepEqual(conversationPrefs(picked, overrides?.agentPrefs), { codex: { model: 'original' }, claude: { model: 'opus' } });
});

test('the first turn after an undo to zero does not restore discarded model preferences', () => {
  const session = { turns: 0, agentPrefs: { codex: { model: 'original' } } };
  assert.deepEqual(conversationPrefsAfterTurn(session, 'claude', { model: 'opus' }), { claude: { model: 'opus' } });
});

test('a background turn keeps prior options only if the conversation still has turns', () => {
  const agentPrefs = { codex: { model: 'original' } };
  assert.equal(conversationPrefsAfterTurn({ turns: 1, agentPrefs }, 'claude', undefined), agentPrefs);
  assert.equal(conversationPrefsAfterTurn({ turns: 0, agentPrefs }, 'claude', undefined), undefined);
});

test("a conversation stays with its agent while it is held up on its own side, as OpenFilm's while its service is not reached or turns it away", () => {
  assert.equal(conversationAgent('openfilm', roster(['openfilm', 'offline'], ['codex', 'ready']), 'codex'), 'openfilm');
  assert.equal(conversationAgent('openfilm', roster(['openfilm', 'unavailable'], ['codex', 'ready']), 'codex'), 'openfilm');
  const agent = (status, shown = true) => ({ id: 'openfilm', name: 'OpenFilm', shown, status });
  for (const status of ['ready', 'checking', 'waiting', 'offline', 'unavailable']) assert.equal(staysWith(agent(status)), true, status);
  /* gone: signed out, switched off, not found, no key, out of the menu */
  for (const status of ['sign-in', 'off', 'missing', 'key']) assert.equal(staysWith(agent(status)), false, status);
  assert.equal(staysWith(agent('ready', false)), false);
  assert.equal(staysWith(undefined), false);
});

test('a conversation falls back to the latest pick when its agent is missing, signed out or switched off', () => {
  assert.equal(conversationAgent('deepseek', roster(['deepseek', 'sign-in'], ['codex', 'ready']), 'codex'), 'codex');
  assert.equal(conversationAgent('deepseek', roster(['deepseek', 'ready', false], ['codex', 'ready']), 'codex'), 'codex');
  assert.equal(conversationAgent('deepseek', roster(['codex', 'ready']), 'codex'), 'codex');
  /* nothing else to go on with: the one it used, as before */
  assert.equal(conversationAgent('deepseek', roster(['deepseek', 'sign-in']), 'deepseek'), 'deepseek');
});

test("a conversation's own options for an agent stand over the ones picked last for it; the other agents' are left as they are", () => {
  const picked = { codex: { model: 'gpt-6', reasoning_effort: 'high' }, claude: { model: 'opus' } };
  assert.deepEqual(conversationPrefs(picked, { codex: { model: 'gpt-5' } }), { codex: { model: 'gpt-5', reasoning_effort: 'high' }, claude: { model: 'opus' } });
  assert.equal(conversationPrefs(picked, undefined), picked);
});

test('a conversation keeps the model and effort a turn ran on, picked or the agent\'s own, and none of the options the app sets', () => {
  const options = [
    { id: 'model', category: 'model', currentValue: 'gpt-6' },
    { id: 'reasoning_effort', category: 'thought_level', currentValue: 'medium' },
    { id: 'mode', category: 'mode', currentValue: 'auto' },
  ];
  assert.deepEqual(keptPrefs(options, { reasoning_effort: 'high', mode: 'agent-full-access' }), { model: 'gpt-6', reasoning_effort: 'high' });
  assert.deepEqual(keptPrefs(undefined, { model: 'gpt-6' }), {});
});
