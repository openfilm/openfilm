import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentSession, ownAgentPrompt } from './agents.mjs';

/* which plugins are on is read from Studio's prefs.json: a scratch home, never the person's */
const prefsHome = mkdtempSync(join(tmpdir(), 'of-steady-home-'));
process.env.OPENFILM_HOME = prefsHome;
delete process.env.OPENFILM_SHARED_HOME;
process.env.OPENFILM_OFFICIAL_SKILLS = mkdtempSync(join(tmpdir(), 'of-steady-installed-'));

/** A service on the Chat Completions API that answers "ok" and keeps each request's body. */
async function service() {
  const bodies = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      bodies.push(parsed);
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      const chunk = (choice, extra = {}) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model: parsed.model, choices: [choice], ...extra })}\n\n`;
      res.end(chunk({ index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: null })
        + chunk({ index: 0, delta: {}, finish_reason: 'stop' }, { usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
        + 'data: [DONE]\n\n');
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { bodies, url: `http://127.0.0.1:${server.address().port}/v1`, close: () => server.close() };
}

const own = (url) => ({ id: 'm', name: 'M', api: 'openai-completions', baseUrl: url, keyEnv: 'OPENFILM_BYOK_KEY_m', model: 'm', levels: ['auto'], effort: 'auto' });
const project = () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-steady-project-'));
  writeFileSync(join(dir, 'film.html'), '<!doctype html>');
  return dir;
};
const session = (url, cwd, dataDir) => new AgentSession({
  agent: 'byok', cwd,
  harness: { home: mkdtempSync(join(tmpdir(), 'of-steady-pi-')), models: [own(url)], model: 'm', env: { OPENFILM_BYOK_KEY_m: 'sk' } },
  skills: { dataDir, mine: join(prefsHome, 'Skills'), prefsHome },
});
/** What stays the same from request to request for a cache: the system prompt and the tools, as sent. */
const head = (body) => JSON.stringify({ system: body.messages.filter((m) => m.role === 'system' || m.role === 'developer'), tools: body.tools });
const words = (m) => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text ?? '').join(''));

test("the app's own agent sends one system prompt and five tools, byte for byte, in every project and after a plugin is turned off; what changes is told before the person's message", { timeout: 90_000 }, async () => {
  const model = await service();
  const dataDir = mkdtempSync(join(tmpdir(), 'of-steady-data-'));
  writeFileSync(join(prefsHome, 'prefs.json'), JSON.stringify({ plugins: { canvas: true } }));
  const a = session(model.url, project(), dataDir);
  const b = session(model.url, project(), dataDir);
  try {
    await a.start();
    await a.prompt([{ type: 'text', text: 'hi' }], { turnId: 'turn-1' });
    /* the canvas turned off in the middle of the conversation */
    writeFileSync(join(prefsHome, 'prefs.json'), JSON.stringify({ plugins: { canvas: false } }));
    await a.prompt([{ type: 'text', text: 'again' }], { turnId: 'turn-2' });
    await b.start();
    await b.prompt([{ type: 'text', text: 'hello' }], { turnId: 'turn-3' });
    const [first, second, other] = model.bodies;
    assert.equal(model.bodies.length, 3);
    /* the system prompt is ours alone, and the tools are the five */
    const systems = first.messages.filter((m) => m.role === 'system' || m.role === 'developer');
    assert.equal(systems.length, 1);
    assert.equal(words(systems[0]).trim(), ownAgentPrompt().trim(), 'nothing of Pi\'s added: no skills, folder or AGENTS.md');
    /* commands run in PowerShell on Windows (pi-config.mjs agentTools) */
    assert.deepEqual(first.tools.map((t) => t.function.name).sort(), ['ask', process.platform === 'win32' ? 'powershell' : 'bash', 'edit', 'read', 'write'].sort());
    assert.equal(head(second), head(first), 'the same after a plugin was turned off');
    assert.equal(head(other), head(first), 'the same in another project');
    /* the first message: the context, as every agent is told it (agent-context.mjs), then the person's words */
    const users = (body) => body.messages.filter((m) => m.role === 'user').map(words);
    const [hi] = users(first);
    assert.match(hi, /^<openfilm_context>\nThe project's folder, where you work: /);
    assert.match(hi, /`openfilm\/canvas`/);
    assert.match(hi, /<\/openfilm_context>\nhi$/);
    assert.doesNotMatch(hi, /openfilm_instructions/, 'its guidance is its system prompt');
    /* the second: what was sent before, unchanged (a cache holds it), then the message; a skill turned off is named nowhere */
    const later = users(second);
    assert.equal(later[0], hi);
    assert.equal(later[1], 'again');
    assert.doesNotMatch(users(other)[0], /openfilm\/canvas/, 'the other project is told what is given now');
  } finally {
    a.close();
    b.close();
    model.close();
  }
});
