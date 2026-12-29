import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ownAgentPrompt } from './agents.mjs';
import { agentGuidance, catalogueLib } from './agent-context.mjs';
import { agentTools } from './pi-config.mjs';

const count = (text, part) => text.split(part).length - 1;

test("the app's own agent's prompt is OpenFilm's system prompt for an agent in the app: where it is and how it talks; how any work is done is in the skills", () => {
  const prompt = ownAgentPrompt();
  assert.ok(prompt.split(/\s+/).length < 500, 'a few lines');
  for (const word of ['## film.html', 'window.film', '`edit`', 'openfilm film look', 'openfilm look', 'openfilm render', 'openfilm media get']) assert.ok(!prompt.includes(word), `nothing of one kind of work: ${word}`);
  assert.equal(count(prompt, 'numbered links after their message'), 1, 'how Studio is pointed at, once: the system prompt says it');
  assert.equal(count(prompt, 'Reply in the language'), 1);
  assert.match(prompt, /Studio is open beside this chat/);
  assert.match(prompt, /paid video through other tools or websites.*wait for confirmation before submitting/);
  assert.match(prompt, /diagnostic copies.*OPENFILM_SCRATCH.*Never put them beside the project or open them in Studio/);
  assert.match(prompt, /Read required guides together before acting\. `openfilm skill <name>…` prints them, several at once\./);
  assert.match(prompt, /Group independent calls in one response/);
  assert.match(prompt, /Inspect visual changes\. Check the final artifact after the last change/);
  for (const word of ['npx', 'openfilm open']) assert.ok(!prompt.includes(word), `nothing a desktop agent never runs: ${word}`);
});

test('another agent has the same guidance, in its own system prompt or its first message: nothing of how a film is made, nothing it never runs here', async () => {
  const { asRun } = await catalogueLib();
  const guidance = agentGuidance(null, asRun);
  assert.equal(guidance, ownAgentPrompt());
  for (const word of ['window.film', 'openfilm look', 'npx', 'openfilm open', '#t=']) assert.ok(!guidance.includes(word), word);
});

test("the app's own agent's system prompt is one text, byte for byte, whatever its project, skills and plugins: they are told in the conversation", () => {
  /* what a session is given (agents.mjs open: OPENFILM_PI's systemPrompt) takes nothing of the session */
  assert.equal(ownAgentPrompt.length, 0, 'it is given nothing that could make it differ');
  const a = ownAgentPrompt();
  assert.equal(ownAgentPrompt(), a);
  for (const word of ['openfilm-film', 'Read a skill after', 'plugins not on', '<skills>', '<cwd>', 'project_instructions']) assert.ok(!a.includes(word), word);
});

test("the app's own agent has five tools, the same in every session: a plugin's actions, the browser and the connectors are commands", () => {
  assert.deepEqual(agentTools('darwin'), ['read', 'bash', 'edit', 'write', 'ask']);
  assert.deepEqual(agentTools('win32'), ['read', 'powershell', 'edit', 'write', 'ask']);
});
