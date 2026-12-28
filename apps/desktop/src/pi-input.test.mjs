import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { AgentSession } from './agents.mjs';
import { logFile } from './chat-store.mjs';
import { registerLocalAgentIpc } from './local-agents-ipc.mjs';

const text = (value) => ({ type: 'text', text: value });
const users = (messages) => messages.filter((m) => m.role === 'user').map((m) =>
  typeof m.content === 'string' ? m.content : m.content.map((c) => c.text).join(''));

/** Hold a real Pi session at the model boundary. No sleeps, model credentials or external service. */
async function modelFixture(t, holds = 1) {
  const root = mkdtempSync(join(tmpdir(), 'openfilm-input-'));
  const calls = [], updates = [];
  const held = Array.from({ length: holds }, () => Promise.withResolvers());
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const part of req) body += part;
    const { messages, model } = JSON.parse(body);
    const n = calls.push(messages);
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const chunk = (delta, finish_reason = null) => 'data: ' + JSON.stringify({
      id: 'answer-' + n, object: 'chat.completion.chunk', created: 0, model, choices: [{ index: 0, delta, finish_reason }],
    }) + '\n\n';
    res.write(chunk({ role: 'assistant', content: n === 1 ? 'Reading.' : 'Done.' }));
    const finish = () => {
      if (n === 1) res.write(chunk({ tool_calls: [{
        index: 0, id: 'read', type: 'function', function: { name: 'read', arguments: '{"path":"brief.txt"}' },
      }] }));
      res.end(chunk({}, n === 1 ? 'tool_calls' : 'stop') + 'data: [DONE]\n\n');
    };
    if (held[n - 1]) held[n - 1].resolve(finish);
    else finish();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  writeFileSync(join(root, 'brief.txt'), 'First take');
  const options = {
    agent: 'byok', cwd: root, onUpdate: (event) => updates.push(event),
    harness: { home: join(root, 'pi'), env: { OPENFILM_BYOK_KEY_test: 'test-only' }, models: [{
      id: 'test', name: 'test', model: 'test', api: 'openai-completions', baseUrl,
      keyEnv: 'OPENFILM_BYOK_KEY_test', levels: ['auto'], effort: 'auto',
    }] },
  };
  t.after(async () => {
    server.closeAllConnections();
    server.close();
    await dispose();
    rmSync(root, { recursive: true, force: true });
  });
  let dispose = () => {};
  return { calls, updates, options, held: (n = 1) => held[n - 1].promise, onClose: (fn) => { dispose = fn; } };
}

async function fixture(t, holds) {
  const { calls, updates, options, held, onClose } = await modelFixture(t, holds);
  let session = new AgentSession(options);
  async function close() { session.close(); await session.ended(); }
  onClose(close);
  const { sessionId, steering, followUp } = await session.start();
  assert.equal(steering, true);
  assert.equal(followUp, true);
  return {
    calls, updates, held,
    prompt: (prompt, extra) => session.prompt(prompt, { turnId: 'original', ...extra }),
    cancel: () => session.cancel(),
    recall: (messageId) => session.recall(messageId),
    async restart() {
      await close();
      session = new AgentSession({ ...options, resume: sessionId });
      assert.equal((await session.start()).resumed, true);
    },
    send: (messageId, behavior, ...prompt) => session.steer(prompt, { behavior, messageId }),
  };
}

test('Pi consumes steering after tools, then follow-up after the answer, even with identical input', { timeout: 30000 }, async (t) => {
  const f = await fixture(t);
  const pending = f.prompt([text('Start')]);
  const finish = await f.held();
  assert.equal(await f.send('later', 'followUp', text('Again')), 'queued');
  assert.equal(await f.send('now', 'steer', text('Again')), 'injected');
  assert.equal(await f.send('now', 'steer', text('Again')), 'injected');
  assert.ok(!f.updates.some((u) => u.sessionUpdate === 'user_message_chunk'));
  finish();
  assert.equal(await pending, 'end_turn');
  assert.deepEqual(f.calls.map(users), [['Start'], ['Start', 'Again'], ['Start', 'Again', 'Again']]);
  assert.equal(f.calls[1].at(-2).role, 'tool');
  assert.equal(f.calls[2].at(-2).role, 'assistant');
  const deliveries = f.updates.filter((u) => u.sessionUpdate === 'user_message_chunk');
  assert.deepEqual(deliveries.map((u) => u._meta.openfilm.inputId), ['now', 'later']);
  const chunks = f.updates.filter((u) => u.sessionUpdate === 'agent_message_chunk');
  const phases = chunks.filter((u) => u._meta?.openfilm.phase);
  assert.deepEqual(phases.map((u) => u._meta.openfilm.phase), ['commentary', 'final_answer', 'final_answer']);
  assert.equal(new Set(phases.map((u) => u.messageId)).size, 3);
  assert.deepEqual(chunks.filter((u) => u.content.text).map((u) => u.messageId), phases.map((u) => u.messageId));
  assert.equal(await f.send('next', 'steer', text('After settlement')), 'promptRequired');
  assert.equal(f.calls.length, 3);
});

test('recall preserves both queues in order, distinguishes identical messages and refuses a delivered input', { timeout: 30000 }, async t => {
  const f = await fixture(t, 4);
  const pending = f.prompt([text('Start')]);
  const finish = await f.held();
  assert.equal(await f.send('a', 'followUp', text('Same')), 'queued');
  assert.equal(await f.send('b', 'followUp', text('Same')), 'queued');
  assert.equal(await f.send('c', 'followUp', text('Last')), 'queued');
  assert.equal(await f.send('now', 'steer', text('Correction')), 'injected');
  assert.equal(await f.recall('now'), false);
  assert.equal(await f.recall('b'), true);
  assert.equal(await f.recall('b'), false);
  assert.equal(await f.send('b', 'followUp', text('Same')), 'failed', 'a retried receipt cannot restore a withdrawn message');
  finish();
  (await f.held(2))();
  const next = await f.held(3);
  assert.equal(await f.recall('a'), false, 'already consumed');
  next();
  const end = await f.held(4);
  assert.equal(await f.recall('c'), false);
  end();
  assert.equal(await pending, 'end_turn');
  assert.deepEqual(f.calls.map(users), [['Start'], ['Start', 'Correction'], ['Start', 'Correction', 'Same'], ['Start', 'Correction', 'Same', 'Last']]);
  assert.deepEqual(f.updates.filter(e => e.sessionUpdate === 'user_message_chunk').map(e => e.messageId), ['now', 'a', 'c']);
});

test('stop clears both Pi queues so a new prompt cannot silently execute pending work', { timeout: 30000 }, async (t) => {
  const f = await fixture(t);
  const pending = f.prompt([text('Start')]);
  await f.held();
  assert.equal(await f.send('one', 'steer', text('Unsent')), 'injected');
  assert.equal(await f.send('two', 'followUp', text('Next')), 'queued');
  await f.cancel();
  assert.equal(await pending, 'cancelled');
  assert.equal(await f.prompt([text('Fresh')], { turnId: 'fresh' }), 'end_turn');
  assert.deepEqual(f.calls.map(users), [['Start'], ['Start', 'Fresh']]);
  assert.ok(!f.updates.some((u) => u.sessionUpdate === 'user_message_chunk'));
});

test('resuming Pi keeps accepted references and images once, without replaying the completed tool', { timeout: 30000 }, async (t) => {
  const f = await fixture(t, 2);
  const pending = f.prompt([text('Start')]);
  const finish = await f.held();
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+xRvUAAAAASUVORK5CYII=';
  assert.equal(await f.send('one', 'steer', text('Check'), { type: 'image', data, mimeType: 'image/png' },
    { type: 'resource_link', uri: 'file:///frame.png', name: 'frame.png' }), 'injected');
  finish();
  await f.held(2);
  await f.cancel();
  assert.equal(await pending, 'cancelled');
  await f.restart();
  assert.equal(await f.prompt([], { recover: true }), 'end_turn');
  assert.deepEqual(users(f.calls.at(-1)), ['Start', 'Check\n@/frame.png']);
  assert.ok(JSON.stringify(f.calls.at(-1)).includes(data));
  assert.equal(f.calls.at(-1).filter((m) => m.role === 'tool').length, 1);
});

async function desktop(t, withContext = false) {
  const f = await modelFixture(t);
  const { cwd, harness } = f.options;
  const events = [], handlers = new Map();
  let browser;
  const api = registerLocalAgentIpc({ handle: (channel, fn) => handlers.set(channel, fn) }, {
    trusted: () => true, harness: async () => harness,
    skills: withContext ? {
      dataDir: cwd, prefsHome: cwd, mine: join(cwd, 'skills'),
      browserDoorFor: async (sender, agent, conversation, signal) => { browser = { sender, agent, conversation, signal }; return null; },
    } : null,
  });
  f.onClose(async () => { await api.release(cwd); api.closeAll(); });
  const event = { sender: { once() {}, isDestroyed: () => false, send: (_, packet) => events.push(packet) } };
  const ipc = (name, params) => handlers.get('desktop:local-agents:' + name)(event, params);
  const { key, info } = await ipc('start', { agent: 'byok', cwd });
  assert.equal(info.followUp, true);
  if (withContext) {
    assert.equal(browser.sender, event.sender);
    assert.equal(browser.agent, 'byok');
    assert.equal(browser.conversation, key);
  }
  return { f, events, ipc, key, browser, release: () => api.release(cwd) };
}

test('stop during project setup cancels the prompt and its supplement before either reaches Pi', { timeout: 30000 }, async t => {
  const { f, ipc, key, browser, release } = await desktop(t, true);
  const turnId = 'local:cancel';
  const done = ipc('prompt', { key, text: 'Start', meta: { turnId } });
  const extra = ipc('steer', { key, turnId, behavior: 'steer', messageId: 'b', label: 'Wait', text: 'Wait' });
  await ipc('cancel', { key, turnId });
  const result = await done;
  assert.equal(result.stopReason, 'cancelled');
  assert.equal(result.unsent, true);
  assert.equal((await extra).outcome, 'failed');
  assert.equal(f.calls.length, 0);
  assert.equal(browser.signal.aborted, false, 'Stop leaves the live session usable');
  await release();
  assert.equal(browser.signal.aborted, true, 'closing the session revokes its browser door');
});

test('desktop keeps Pi inputs on one journal, including delivered state for reload, without exposing the prepared prompt', { timeout: 30000 }, async (t) => {
  const { f, events, ipc, key } = await desktop(t);
  const turnId = 'local:idea';
  const done = ipc('prompt', { key, text: 'Start', meta: { turnId } });
  const finish = await f.held();
  const input = { key, turnId, behavior: 'followUp', messageId: 'b', label: 'Preview', text: 'Preview\nprivate references' };
  assert.equal((await ipc('steer', { ...input, turnId: 'other' })).outcome, 'failed');
  assert.equal((await ipc('steer', input)).outcome, 'queued');
  finish();
  assert.equal((await done).stopReason, 'end_turn');
  const [turn] = await ipc('running');
  assert.equal(turn.meta.turnId, turnId);
  const prompts = (list) => list.filter(e => e.kind === 'input').map(e => [e.id, e.text, e.state]);
  assert.deepEqual(prompts(events), [['b', 'Preview', 'followUp'], ['b', 'Preview', undefined]]);
  assert.deepEqual(prompts(turn.events), prompts(events));
  assert.deepEqual(users(f.calls.at(-1)), ['Start', input.text]);
  assert.equal((await ipc('steer', { ...input, messageId: 'later' })).outcome, 'promptRequired');
  assert.equal(f.calls.length, 3);
});

test('desktop retains a queued draft only for its live page and releases it on recall or delivery', { timeout: 30000 }, async t => {
  const { f, events, ipc, key } = await desktop(t);
  const turnId = 'local:recall';
  const done = ipc('prompt', { key, text: 'Start', meta: { turnId } });
  const finish = await f.held();
  const draft = { text: 'private-composer-state', references: [{ id: 'file1' }] };
  const input = { key, turnId, behavior: 'followUp', label: 'Preview', text: 'Next', draft };
  assert.equal((await ipc('steer', { ...input, messageId: 'a' })).outcome, 'queued');
  assert.equal((await ipc('steer', { ...input, messageId: 'b', text: 'Withdrawn' })).outcome, 'queued');
  assert.deepEqual(events.at(-1).draft, draft);
  const reloaded = async () => (await ipc('running'))[0].events;
  assert.deepEqual((await reloaded()).at(-1).draft, draft);
  assert.equal((await ipc('recall', { key, turnId: 'other', messageId: 'b' })).ok, false);
  const recall = () => ipc('recall', { key, turnId, messageId: 'b' });
  assert.deepEqual((await Promise.all([recall(), recall()])).map(result => result.ok), [true, false]);
  assert.deepEqual(events.at(-1), { key, kind: 'input-recalled', id: 'b' });
  assert.deepEqual((await reloaded()).filter(e => e.draft).map(e => e.id), ['a']);
  finish();
  assert.equal((await done).stopReason, 'end_turn');
  assert.deepEqual(users(f.calls.at(-1)), ['Start', 'Next']);
  assert.equal((await ipc('recall', { key, turnId, messageId: 'a' })).ok, false);
  assert.ok(!(await reloaded()).some(e => e.draft));
  assert.doesNotMatch(readFileSync(logFile(f.options.cwd, turnId), 'utf8'), /private-composer-state/);
});
