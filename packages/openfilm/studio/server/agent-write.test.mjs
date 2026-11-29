// Words written by the person's own agent (agent-write.mjs): a canvas's text node, a prompt in the library's
// generation pane.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { agentWriteRoute } from './agent-write.mjs';

test("words are written by the person's agent, from what they ask and what is given with it", async () => {
  const post = (body) => Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), { method: 'POST' });
  const answer = () => { const res = { status: 0, body: '', writeHead(s) { res.status = s; }, end(b) { res.body = b; } }; return res; };
  let asked = '';
  const res = answer();
  const model = { agent: 'codex', options: { model: 'model-b', effort: 'low' } };
  assert.equal(await agentWriteRoute(/** @type {any} */ (post({ prompt: 'a three-shot script', inputs: ['a fox at dawn', 3], model })), /** @type {any} */ (res), 'agent-write',
    async (text, _signal, selected) => { asked = text; assert.deepEqual(selected, model); return '  1. The fox wakes.\n'; }), true);
  assert.deepEqual([res.status, JSON.parse(res.body)], [200, { text: '1. The fox wakes.' }]);
  assert.match(asked, /\[1\] a fox at dawn/);
  assert.match(asked, /a three-shot script$/);
  assert.doesNotMatch(asked, /\[2\]/);
  /* no agent here (a browser's Studio): refused, saying so */
  await assert.rejects(agentWriteRoute(/** @type {any} */ (post({ prompt: 'x' })), /** @type {any} */ (answer()), 'agent-write', undefined),
    (e) => e.status === 409 && e.extra?.code === 'no-agent');
  await assert.rejects(agentWriteRoute(/** @type {any} */ (post({})), /** @type {any} */ (answer()), 'agent-write', async () => ''), (e) => e.status === 400);
  assert.equal(await agentWriteRoute(/** @type {any} */ ({ method: 'GET' }), /** @type {any} */ (answer()), 'agent-write', undefined), false);
});
