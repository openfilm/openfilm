import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quickAsk, quickRequest } from './agent-quick-ask.mjs';
import { lightestEffort } from './effort-levels.mjs';
import { agentOffer } from './openfilm-agent.mjs';

const offer = agentOffer({ default: 'deepseek/deepseek-v4.1-flash-1214', data: [
  { id: 'deepseek/deepseek-v4.1-flash-1214', name: 'DeepSeek V4.1 Flash', efforts: ['off', 'low', 'high', 'max'], default_effort: 'high' },
  { id: 'google/gemini-4-carbon', name: 'Gemini 4 Carbon', efforts: ['low', 'medium', 'high'], default_effort: 'high' },
  { id: 'tencent/hy4-flash', name: 'Hy4 Flash', efforts: ['off', 'on'], default_effort: 'on' },
] }, 'https://openfilm.test/v1/agent');
const harness = { ...offer, env: { OPENFILM_ACCOUNT_KEY: 'ofk-test' } };

test('sign-out aborts a running quick request and blocks a late start with its old key', async () => {
  const controller = new AbortController();
  let requests = 0;
  const ask = () => quickAsk({ harness: { ...harness, disconnected: controller.signal }, text: 'hello',
    signal: new AbortController().signal, fetch: async (_, { signal }) => {
      requests++;
      return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    } });
  const current = ask();
  controller.abort();
  await assert.rejects(current, { name: 'AbortError' });
  await assert.rejects(ask(), { name: 'AbortError' });
  assert.equal(requests, 1);
});

test('the lightest effort: off where offered, else the least; auto and names of its own are not ranked', () => {
  assert.equal(lightestEffort(['low', 'high', 'max']), 'low');
  assert.equal(lightestEffort(['auto', 'off', 'low']), 'off');
  assert.equal(lightestEffort(['high', 'minimal', 'medium']), 'minimal');
  assert.equal(lightestEffort(['auto']), null);
  assert.equal(lightestEffort(['default', 'think']), null);
});

test('quick work asks the model straight at its lightest thinking, unless an effort was chosen', () => {
  const quick = quickRequest(harness, {}, true);
  assert.equal(quick?.url, 'https://openfilm.test/v1/agent/chat/completions');
  assert.equal(quick?.key, 'ofk-test');
  assert.deepEqual(quick?.body, { model: 'deepseek/deepseek-v4.1-flash-1214', stream: true, reasoning: { effort: 'none' } }, 'off is sent as none');
  assert.deepEqual(quickRequest(harness, { model: 'google/gemini-4-carbon' }, true)?.body.reasoning, { effort: 'low' });
  assert.deepEqual(quickRequest(harness, { model: 'tencent/hy4-flash' }, true)?.body.reasoning, { effort: 'none' });
  assert.deepEqual(quickRequest(harness, { effort: 'high' }, true)?.body.reasoning, { effort: 'high' }, 'an effort chosen is kept');
  assert.deepEqual(quickRequest(harness, {}, false)?.body.reasoning, { effort: 'high' }, 'not quick work: its own default');
  assert.equal(quickRequest({ ...harness, env: {} }, {}, true), null, 'no key: the agent is asked');
  assert.equal(quickRequest({ models: [{ ...offer.models[0], api: 'anthropic-messages' }], env: harness.env }, {}, true), null, 'another API: the agent is asked');
});

test('the answer is read from the stream as it comes; a refusal is said in the service\'s words', async () => {
  const sent = [];
  const stream = (lines) => new Response(new ReadableStream({ start(c) { for (const l of lines) c.enqueue(new TextEncoder().encode(l)); c.close(); } }), { status: 200 });
  const pieces = [];
  const answer = await quickAsk({ harness, text: 'Translate', light: true, onText: (p) => pieces.push(p), fetch: async (url, init) => {
    sent.push({ url, init });
    return stream([
      `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'hm' } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: '{"lines": ' } }] })}\n\ndata: ${JSON.stringify({ choices: [{ delta: { content: '["Hallo"]}' } }] })}`,
      '\n\ndata: [DONE]\n\n',
    ]);
  } });
  assert.equal(answer, '{"lines": ["Hallo"]}');
  assert.deepEqual(pieces, ['{"lines": ', '["Hallo"]}']);
  assert.equal(sent[0].init.headers.authorization, 'Bearer ofk-test');
  assert.deepEqual(JSON.parse(sent[0].init.body).messages, [{ role: 'user', content: 'Translate' }]);

  await assert.rejects(quickAsk({ harness, text: 'x', light: true, fetch: async () => new Response(JSON.stringify({ error: { message: 'Not enough credits.' } }), { status: 402 }) }),
    (e) => e.message === 'Not enough credits.' && e.status === 402);
});
