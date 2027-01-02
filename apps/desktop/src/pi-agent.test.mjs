import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { crc32, createGunzip, deflateSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentSession } from './agents.mjs';
import { installOpenfilmCommand } from './openfilm-command.mjs';
import { agentOffer } from './openfilm-agent.mjs';

const commandTool = process.platform === 'win32' ? 'powershell' : 'bash';
const appendProgress = (word) => commandTool === 'powershell'
  ? `Add-Content -LiteralPath progress.txt -Value '${word}' -Encoding Ascii -ErrorAction Stop`
  : `echo '${word}' >> progress.txt`;

/** A service on the Chat Completions API that answers "ok" and notes the model each request named (and each request, and its key). */
async function service({ broke = false, fails = null, busyOnce = false, limited = { times: 0 }, hold = null, disconnectAt = [], cutAbove = Infinity, interruptToolAt = 0, largest = Infinity, reads = 0, command = null, calls = [], cutUntil = 0, cutStep = null } = {}) {
  const asked = [];
  const bodies = [];
  const keys = [];
  const cut = [];
  const zipped = [];
  const server = createServer((req, res) => {
    let body = '';
    const packed = req.headers['content-encoding'] === 'gzip';
    const from = packed ? req.pipe(createGunzip()) : req;
    /* a line that never carries more than so much of a request */
    let got = 0;
    if (cutAbove < Infinity) req.on('data', (d) => { got += d.length; if (got > cutAbove && !req.destroyed) { cut.push(got); req.destroy(); } });
    from.on('data', (d) => { body += d; });
    from.on('error', () => {});
    from.on('end', () => {
      if (req.destroyed && !req.complete) return;
      zipped.push(packed);
      const { model } = JSON.parse(body || '{}');
      asked.push(model);
      bodies.push(JSON.parse(body || '{}'));
      keys.push(String(req.headers.authorization ?? ''));
      if (disconnectAt.includes(asked.length)) { res.destroy(); return; }
      /* a proxy in front of the service refusing a body past its size, with its own HTML page */
      if (body.length > largest) { res.writeHead(413, { 'content-type': 'text/html' }); res.end('<html><head><title>413 Request Entity Too Large</title></head><body><center><h1>413 Request Entity Too Large</h1></center><hr><center>openresty</center></body></html>'); return; }
      if (broke) {
        const failure = typeof broke === 'object' ? broke : { error: { message: 'Insufficient Balance' } };
        res.writeHead(402, { 'content-type': 'application/json' }).end(JSON.stringify(failure));
        return;
      }
      if (asked.length <= limited.times) {
        res.writeHead(429, { 'content-type': 'application/json', 'retry-after': String(limited.after) }).end('{"statusCode":429,"message":"ThrottlerException: Too Many Requests"}');
        return;
      }
      if (busyOnce && asked.length === 1) {
        const status = typeof busyOnce === 'number' ? busyOnce : 503;
        const failure = status === 524 ? { status, error_name: 'origin_response_timeout', ray_id: 'test-ray' }
          : { error: { message: 'The service is busy.' } };
        res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(failure));
        return;
      }
      if (fails) { res.writeHead(400, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: fails } })); return; }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'x-request-id': 'fixture-model-request' });
      const chunk = (choice, extra = {}) => `data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 0, model, choices: [choice], ...extra })}\n\n`;
      if (asked.length === interruptToolAt) {
        res.write(chunk({ index: 0, delta: { role: 'assistant', tool_calls: [{
          index: 0, id: 'incomplete-tool', type: 'function', function: { name: commandTool, arguments: JSON.stringify({ command: appendProgress('interrupted') }) },
        }] }, finish_reason: null }));
        setTimeout(() => res.destroy(), 50);
        return;
      }
      if (hold && asked.length === hold.at) {
        res.write(chunk({ index: 0, delta: { role: 'assistant', content: 'partial' }, finish_reason: null }));
        hold.started(() => res.destroy());
        return;
      }
      /* the first answers cut at the output limit: all thought, or in the middle of a step */
      if (asked.length <= cutUntil) {
        const delta = cutStep ? { tool_calls: [{ index: 0, id: `cut-${asked.length}`, type: 'function', function: { name: commandTool, arguments: JSON.stringify({ command: cutStep }) } }] }
          : { reasoning_content: 'thinking it all through' };
        res.end(chunk({ index: 0, delta: { role: 'assistant', ...delta }, finish_reason: null })
          + chunk({ index: 0, delta: {}, finish_reason: 'length' }, { usage: { prompt_tokens: 10, completion_tokens: 32_000, total_tokens: 32_010 } }) + 'data: [DONE]\n\n');
        return;
      }
      /* When given a command, the first answer runs it through that platform's tool. */
      if (command && asked.length === 1) {
        res.end(chunk({ index: 0, delta: { role: 'assistant', tool_calls: [{
          index: 0, id: 'command-1', type: 'function', function: { name: commandTool, arguments: JSON.stringify({ command }) },
        }] }, finish_reason: null })
          + chunk({ index: 0, delta: {}, finish_reason: 'tool_calls' }) + 'data: [DONE]\n\n');
        return;
      }
      /* given tool calls, each answer up to their number makes one (`before`: what happens first, as by someone else) */
      if (asked.length <= calls.length) {
        const call = calls[asked.length - 1];
        call.before?.();
        res.end(chunk({ index: 0, delta: { role: 'assistant', tool_calls: [{
          index: 0, id: `call-${asked.length}`, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) },
        }] }, finish_reason: null })
          + chunk({ index: 0, delta: {}, finish_reason: 'tool_calls' }, call.usage && { usage: call.usage }) + 'data: [DONE]\n\n');
        return;
      }
      if (asked.length <= reads) {
        res.end(chunk({ index: 0, delta: { role: 'assistant', tool_calls: [{
          index: 0, id: `read-${asked.length}`, type: 'function',
          function: { name: 'read', arguments: '{"path":"frame.png"}' },
        }] }, finish_reason: null })
          + chunk({ index: 0, delta: {}, finish_reason: 'tool_calls' }) + 'data: [DONE]\n\n');
        return;
      }
      res.end(chunk({ index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: null })
        + chunk({ index: 0, delta: {}, finish_reason: 'stop' }, { usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 } })
        + 'data: [DONE]\n\n');
    });
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  return { asked, bodies, keys, cut, zipped, url: `http://127.0.0.1:${server.address().port}/v1`, close: () => server.close() };
}

/** One of the person's own models, as the roster's harness gives it (pi-config.mjs OwnModel). */
const own = (id, url, over = {}) => ({ id, name: id, api: 'openai-completions', baseUrl: url, keyEnv: `OPENFILM_BYOK_KEY_${id}`, model: id, levels: ['auto'], effort: 'auto', ...over });

test('OpenFilm runs Pi on the shared account, switches cloud models and sends OpenRouter reasoning through the relay', { timeout: 60_000 }, async () => {
  const svc = await service();
  const deepseek = 'deepseek/deepseek-v4.1-flash-1214';
  const haiku = 'anthropic/claude-haiku-5.5';
  const offer = agentOffer({ default: deepseek, data: [
    { id: deepseek, name: 'DeepSeek V4.1 Flash 1214', efforts: ['low', 'high', 'max'], default_effort: 'high', context_length: 1_048_576 },
    { id: haiku, name: 'Claude Haiku 5.5', efforts: ['off', 'low', 'medium', 'high'], default_effort: 'high', context_length: 1_000_000 },
  ] }, svc.url);
  const session = new AgentSession({ agent: 'openfilm', cwd: mkdtempSync(join(tmpdir(), 'of-built-in-')),
    harness: { home: mkdtempSync(join(tmpdir(), 'of-built-in-home-')), ...offer, env: { OPENFILM_ACCOUNT_KEY: 'ofk-test-account' } },
  });
  try {
    const info = await session.start();
    assert.equal(svc.asked.length, 0, 'listing models spends nothing');
    assert.equal(info.configOptions.find((o) => o.id === 'model').currentValue, deepseek);
    await session.prompt([{ type: 'text', text: 'hello' }]);
    await session.setConfigOption('model', haiku);
    await session.setConfigOption('effort', 'off');
    await session.prompt([{ type: 'text', text: 'hello again' }]);
    assert.deepEqual(svc.asked, [deepseek, haiku]);
    assert.deepEqual(svc.keys, ['Bearer ofk-test-account', 'Bearer ofk-test-account']);
    assert.deepEqual(svc.bodies[0].reasoning, { effort: 'high' });
    assert.deepEqual(svc.bodies[1].reasoning, { effort: 'none' });
    assert.ok(svc.bodies[0].tools.length > 0, 'the built-in agent can use its tools');
    assert.ok(svc.bodies[0].messages.some((m) => m.role === 'system'));
  } finally { session.close(); svc.close(); }
});

test('removing an OpenFilm credential stops Pi and prevents a pending launch with the same key', { timeout: 30_000 }, async () => {
  const controller = new AbortController();
  const offer = agentOffer({ data: [{ id: 'test' }] }, 'http://127.0.0.1:9');
  const opts = { agent: 'openfilm', cwd: mkdtempSync(join(tmpdir(), 'of-account-revoked-')),
    harness: { home: mkdtempSync(join(tmpdir(), 'of-account-pi-')), ...offer, env: { OPENFILM_ACCOUNT_KEY: 'fixture' },
      disconnected: controller.signal } };
  const live = new AgentSession(opts);
  const late = new AgentSession(opts);
  try {
    await live.start();
    controller.abort();
    await live.ended();
    assert.ok(live.exited);
    await assert.rejects(late.start());
    assert.ok(!late.child);
  } finally { live.close(); late.close(); }
});

test('a resumed turn and the next prompt keep the same history when effort changes', { timeout: 30_000 }, async () => {
  const paused = Promise.withResolvers();
  const svc = await service({ hold: { at: 2, started: paused.resolve }, calls: [{ name: 'read', args: { path: 'brief.txt' } }] });
  const cwd = mkdtempSync(join(tmpdir(), 'of-pi-history-'));
  const home = mkdtempSync(join(tmpdir(), 'of-pi-history-home-'));
  writeFileSync(join(cwd, 'brief.txt'), 'First take');
  const offer = agentOffer({ default: 'test', data: [{ id: 'test', efforts: ['high', 'max'], default_effort: 'max' }] }, svc.url);
  const opts = { agent: 'openfilm', cwd, harness: { home, ...offer, env: { OPENFILM_ACCOUNT_KEY: 'ofk-test-account' } } };
  let agent = new AgentSession(opts);
  try {
    const { sessionId } = await agent.start();
    const pending = agent.prompt([{ type: 'text', text: 'Check the brief' }], { turnId: 'first' });
    await paused.promise;
    await agent.cancel();
    assert.equal(await pending, 'cancelled');
    agent.close();
    await agent.ended();
    agent = new AgentSession({ ...opts, resume: sessionId });
    assert.equal((await agent.start()).resumed, true);
    await agent.setConfigOption('effort', 'high');
    assert.equal(await agent.prompt([], { turnId: 'first', recover: true }), 'end_turn');
    assert.equal(await agent.prompt([{ type: 'text', text: 'Next' }], { turnId: 'next' }), 'end_turn');
    assert.equal(svc.bodies.length, 4);
    const [, interrupted, resumed, next] = svc.bodies;
    assert.equal(interrupted.reasoning.effort, 'max');
    assert.equal(resumed.reasoning.effort, 'high');
    assert.deepEqual(resumed.tools, interrupted.tools);
    assert.deepEqual(resumed.messages, interrupted.messages);
    assert.deepEqual(next.tools, resumed.tools);
    assert.deepEqual(next.messages.slice(0, resumed.messages.length), resumed.messages);
  } finally {
    agent.close();
    svc.close();
    await agent.ended();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('a paused Pi turn resumes with the selected model and retries disconnects without replaying tools', { timeout: 30_000 }, async () => {
  let firstStarted;
  const began = new Promise((resolve) => { firstStarted = resolve; });
  const svc = await service({ hold: { at: 2, started: firstStarted }, interruptToolAt: 3, disconnectAt: [4], command: appendProgress('first') });
  const cwd = mkdtempSync(join(tmpdir(), 'of-pi-pause-'));
  const home = mkdtempSync(join(tmpdir(), 'of-pi-pause-home-'));
  const progress = () => readFileSync(join(cwd, 'progress.txt'), 'utf8').replaceAll('\r\n', '\n');
  const updates = [];
  const opts = { agent: 'byok', cwd, harness: { home, models: [own('test', svc.url), own('other', svc.url)], env: { OPENFILM_BYOK_KEY_test: 'test-key', OPENFILM_BYOK_KEY_other: 'test-key' } }, onUpdate: (update) => updates.push(update) };
  let agent = new AgentSession(opts);
  try {
    const { sessionId } = await agent.start();
    const pending = agent.prompt([{ type: 'text', text: 'Original edit request' }], { turnId: 'original' });
    await began;
    assert.equal(progress(), 'first\n', 'the first command finished before pausing');
    await agent.cancel();
    assert.equal(await pending, 'cancelled');
    agent.close();
    await agent.ended();
    agent = new AgentSession({ ...opts, resume: sessionId });
    assert.equal((await agent.start()).resumed, true);
    await agent.setConfigOption('model', 'other');
    assert.equal(await agent.prompt([], { turnId: 'original', recover: true }), 'end_turn');
    assert.equal(svc.bodies.length, 5);
    assert.deepEqual(svc.asked, ['test', 'test', 'other', 'other', 'other']);
    for (const { messages } of svc.bodies.slice(2)) {
      assert.deepEqual(messages.filter((message) => message.role === 'user').flatMap((message) => message.content).map((part) => part.text ?? part), ['Original edit request']);
      assert.equal(messages.filter((message) => message.role === 'tool').length, 1);
    }
    assert.equal(updates.filter((update) => update.sessionUpdate === 'notice').length, 0, 'the two retries go unsaid');
    assert.equal(updates.filter((update) => update.sessionUpdate === 'tool_call').length, 1);
    assert.equal(progress(), 'first\n', 'the first command ran exactly once and the interrupted command never ran');
    await assert.rejects(agent.prompt([], { turnId: 'original', recover: true }), /already finished/);
  } finally {
    agent.close();
    svc.close();
    await agent.ended();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('a dropped model stream keeps the partial reply and surfaces the interruption without replay', { timeout: 30_000 }, async () => {
  let disconnect;
  const svc = await service({ hold: { at: 1, started: (drop) => { disconnect = drop; } } });
  const cwd = mkdtempSync(join(tmpdir(), 'of-pi-dropped-stream-'));
  const home = mkdtempSync(join(tmpdir(), 'of-pi-dropped-stream-home-'));
  let reply = '';
  const session = new AgentSession({ agent: 'byok', cwd,
    harness: { home, models: [own('test', svc.url)], env: { OPENFILM_BYOK_KEY_test: 'test-key' } },
    onUpdate: (update) => {
      if (update.sessionUpdate === 'agent_message_chunk') {
        reply += update.content.text;
        disconnect();
      }
    },
  });
  try {
    await session.start();
    await assert.rejects(session.prompt([{ type: 'text', text: 'Hello' }]), (error) => {
      assert.match(error.message, /connection to the model service was interrupted/i);
      const { modelConnection: { bytes, ...modelConnection }, details } = error.data;
      assert.ok(bytes > 100, 'what the request weighed');
      assert.match(details, /terminated|connection error/i);
      assert.deepEqual({ ...modelConnection, elapsedMs: Number.isFinite(modelConnection.elapsedMs) }, {
        phase: 'streaming', host: new URL(svc.url).host, elapsedMs: true, status: 200,
        requestId: 'fixture-model-request', code: 'UND_ERR_SOCKET', retries: 0, partial: true,
      });
      return true;
    });
    assert.equal(reply, 'partial');
    assert.equal(svc.asked.length, 1);
  } finally {
    session.close();
    svc.close();
    await session.ended();
    rmSync(cwd, { recursive: true, force: true });
    rmSync(home, { recursive: true, force: true });
  }
});

test('OpenFilm account model requests follow the configured HTTP proxy', { timeout: 30_000 }, async () => {
  const svc = await service();
  const tunnels = [];
  const sockets = new Set();
  const proxy = createServer();
  proxy.on('connection', (socket) => { sockets.add(socket); socket.once('close', () => sockets.delete(socket)); });
  proxy.on('connect', (req, socket, head) => {
    tunnels.push(req.url);
    const upstream = connect(Number(new URL(svc.url).port), '127.0.0.1', () => {
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      socket.pipe(upstream).pipe(socket);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
    socket.once('close', () => upstream.destroy());
  });
  await new Promise((done) => proxy.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${proxy.address().port}`;
  const model = 'anthropic/claude-opus-5.5';
  const offer = agentOffer({ default: model, data: [{ id: model, name: 'Claude Opus 5.5', efforts: ['high'], default_effort: 'high' }] }, 'http://model.openfilm.invalid/v1');
  const session = new AgentSession({ agent: 'openfilm', cwd: mkdtempSync(join(tmpdir(), 'of-pi-proxy-')),
    /* the person's proxy reaches the agent in its environment (environment.mjs); its models' keys on their own pipe */
    env: { HTTP_PROXY: url, HTTPS_PROXY: url, http_proxy: url, https_proxy: url, NO_PROXY: '', no_proxy: '' },
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-proxy-home-')), ...offer, env: { OPENFILM_ACCOUNT_KEY: 'ofk-test-account' } },
  });
  try {
    await session.start();
    assert.equal(await session.prompt([{ type: 'text', text: 'hello through the system proxy' }]), 'end_turn');
    assert.deepEqual(svc.asked, [model]);
    assert.deepEqual(svc.keys, ['Bearer ofk-test-account']);
    assert.ok(tunnels.includes('model.openfilm.invalid:80'), 'the proxy carries the model request without resolving the target locally');
  } finally {
    session.close();
    for (const socket of sockets) socket.destroy();
    proxy.close();
    svc.close();
  }
});

test('OpenFilm account requests bypass an unavailable proxy for NO_PROXY hosts', { timeout: 30_000 }, async () => {
  const svc = await service();
  const model = 'anthropic/claude-opus-5.5';
  const offer = agentOffer({ default: model, data: [{ id: model, name: 'Claude Opus 5.5' }] }, svc.url);
  const session = new AgentSession({ agent: 'openfilm', cwd: mkdtempSync(join(tmpdir(), 'of-pi-no-proxy-')),
    env: { HTTP_PROXY: 'http://127.0.0.1:1', HTTPS_PROXY: 'http://127.0.0.1:1',
      http_proxy: 'http://127.0.0.1:1', https_proxy: 'http://127.0.0.1:1', NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' },
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-no-proxy-home-')), ...offer, env: { OPENFILM_ACCOUNT_KEY: 'ofk-test-account' } },
  });
  try {
    await session.start();
    assert.equal(await session.prompt([{ type: 'text', text: 'hello directly' }]), 'end_turn');
    assert.deepEqual(svc.asked, [model]);
  } finally { session.close(); svc.close(); }
});

test('HTTPS model requests reach the configured HTTPS proxy before connecting to the target', { timeout: 30_000 }, async () => {
  const tunnels = [];
  const proxy = createServer();
  proxy.on('connect', (req, socket) => {
    tunnels.push(req.url);
    socket.end('HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
  });
  await new Promise((done) => proxy.listen(0, '127.0.0.1', done));
  const url = `http://127.0.0.1:${proxy.address().port}`;
  const session = new AgentSession({ agent: 'byok', cwd: mkdtempSync(join(tmpdir(), 'of-pi-https-proxy-')),
    env: { HTTPS_PROXY: url, https_proxy: url, HTTP_PROXY: '', http_proxy: '', NO_PROXY: '', no_proxy: '' },
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-https-proxy-home-')), models: [own('a', 'https://model.openfilm.invalid/v1')], model: 'a',
      env: { OPENFILM_BYOK_KEY_a: 'sk-test' } },
  });
  try {
    await session.start();
    const asked = session.prompt([{ type: 'text', text: 'hello through the HTTPS proxy' }]);
    for (let n = 0; n < 200 && !tunnels.length; n += 1) await new Promise((done) => setTimeout(done, 50));
    assert.ok(tunnels.length > 0);
    await session.cancel();
    assert.equal(await asked, 'cancelled', 'the person can stop it while it tries again');
    assert.ok(tunnels.every((target) => target === 'model.openfilm.invalid:443'));
  } finally { session.close(); proxy.close(); }
});

test("the own key's models, each on its own service and key, are the session's model option; a turn after a switch goes to the other service", { timeout: 60_000 }, async () => {
  const first = await service();
  const second = await service();
  const session = new AgentSession({
    agent: 'byok',
    cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: {
      home: mkdtempSync(join(tmpdir(), 'of-pi-home-')),
      models: [own('a', first.url, { name: 'Vision', model: 'vision' }), own('b', second.url, { name: 'Big', model: 'big' })],
      model: 'a',
      env: { OPENFILM_BYOK_KEY_a: 'sk-first', OPENFILM_BYOK_KEY_b: 'sk-second' },
    },
  });
  try {
    const info = await session.start();
    const option = info.configOptions.find((o) => o.id === 'model');
    assert.equal(option.category, 'model');
    assert.equal(option.currentValue, 'a', 'the first model to begin with');
    assert.deepEqual(option.options, [{ value: 'a', name: 'Vision' }, { value: 'b', name: 'Big' }], 'by their names');
    await session.prompt([{ type: 'text', text: 'hi' }]);
    const switched = await session.setConfigOption('model', 'b');
    assert.equal(switched.configOptions[0].currentValue, 'b');
    await session.prompt([{ type: 'text', text: 'again' }]);
    assert.deepEqual([first.asked, first.keys], [['vision'], ['Bearer sk-first']], 'the first on its own service, with its key');
    assert.deepEqual([second.asked, second.keys], [['big'], ['Bearer sk-second']], 'the other on its own, with its own');
    await assert.rejects(session.setConfigOption('model', 'other'), 'a model not set up is refused');
  } finally {
    session.close();
    first.close();
    second.close();
  }
});

test('a model\'s efforts are the session\'s effort option: Auto sends no reasoning setting, a level sends that level', { timeout: 60_000 }, async () => {
  const svc = await service();
  const session = new AgentSession({
    agent: 'byok',
    cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: {
      home: mkdtempSync(join(tmpdir(), 'of-pi-home-')),
      models: [own('thinker', svc.url, { levels: ['auto', 'off', 'low', 'high'], effort: 'low' }), own('plain', svc.url)],
      model: 'thinker',
      env: { OPENFILM_BYOK_KEY_thinker: 'sk-test', OPENFILM_BYOK_KEY_plain: 'sk-test' },
    },
  });
  const effortOf = (options) => options.find((o) => o.id === 'effort');
  try {
    const info = await session.start();
    const effort = effortOf(info.configOptions);
    assert.equal(effort.category, 'thought_level');
    assert.deepEqual(effort.options.map((o) => o.value), ['auto', 'off', 'low', 'high'], 'only the efforts it was given');
    assert.equal(effort.currentValue, 'low', 'the one it starts on');
    await session.prompt([{ type: 'text', text: 'one' }]);
    assert.equal(svc.bodies.at(-1).reasoning_effort, 'low');

    await session.setConfigOption('effort', 'high');
    await session.prompt([{ type: 'text', text: 'two' }]);
    assert.equal(svc.bodies.at(-1).reasoning_effort, 'high');

    await session.setConfigOption('effort', 'auto');
    await session.prompt([{ type: 'text', text: 'three' }]);
    assert.equal(svc.bodies.at(-1).reasoning_effort, undefined, 'Auto: nothing about reasoning');
    await assert.rejects(session.setConfigOption('effort', 'max'), 'an effort it was not given is refused');

    /* a model given no efforts offers none, and is asked with none */
    const plain = await session.setConfigOption('model', 'plain');
    assert.equal(effortOf(plain.configOptions), undefined);
    await session.prompt([{ type: 'text', text: 'four' }]);
    assert.equal(svc.bodies.at(-1).model, 'plain');
    assert.equal(svc.bodies.at(-1).reasoning_effort, undefined);
  } finally {
    session.close();
    svc.close();
  }
});

test('a service with no balance left is named for the model the turn was on, not the first one', { timeout: 60_000 }, async () => {
  const first = await service();
  const second = await service({ broke: true });
  const session = new AgentSession({
    agent: 'byok',
    cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: {
      home: mkdtempSync(join(tmpdir(), 'of-pi-home-')),
      models: [own('a', first.url), own('b', second.url)],
      model: 'a',
      env: { OPENFILM_BYOK_KEY_a: 'sk-first', OPENFILM_BYOK_KEY_b: 'sk-second' },
    },
  });
  try {
    await session.start();
    await session.setConfigOption('model', 'b');
    const error = await session.prompt([{ type: 'text', text: 'hi' }]).then(() => null, (e) => e);
    assert.equal(error?.code, 'balance');
    assert.equal(error.balance.provider, new URL(second.url).host);
  } finally {
    session.close();
    first.close();
    second.close();
  }
});

for (const requiredCredits of [24, 500]) {
  test(`OpenFilm reports a balance error without retrying when the request needs ${requiredCredits} credits`, { timeout: 60_000 }, async () => {
    const svc = await service({ broke: {
      message: `This request needs at least ${requiredCredits} OpenFilm credits. You have 10 available. Try a shorter conversation or a lower-cost model.`,
      type: 'request_over_budget',
      code: 'request_over_budget',
      metadata: { available_credits: 10, required_credits: requiredCredits, reserve_credits: 0 },
    } });
    const model = 'deepseek/deepseek-v4.1-flash-1214';
    const offer = agentOffer({ default: model, data: [{ id: model, name: 'DeepSeek V4.1 Flash 1214' }] }, svc.url);
    const session = new AgentSession({
      agent: 'openfilm',
      cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
      harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), ...offer, env: { OPENFILM_ACCOUNT_KEY: 'ofk-test-account' } },
    });
    try {
      await session.start();
      const error = await session.prompt([{ type: 'text', text: 'hi' }]).then(() => null, (e) => e);
      assert.equal(error?.code, 'balance');
      assert.equal(svc.asked.length, 1);
    } finally {
      session.close();
      svc.close();
    }
  });
}

test("the app's own agent's key goes to its model's service, never to a command it runs: not in its environment, nor Pi's", { timeout: 60_000 }, async () => {
  const KEY = `sk-hidden-${randomBytes(8).toString('hex')}`;
  /* what a command sees: its own environment, and Pi's as another program of this user reads it (ps; the BSD form, read on Linux too) */
  const svc = await service({ command: 'env > seen.txt; ps ewwp $PPID >> seen.txt 2>&1; echo done >> seen.txt' });
  const cwd = mkdtempSync(join(tmpdir(), 'of-pi-env-'));
  const session = new AgentSession({
    agent: 'byok', cwd,
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: KEY } },
  });
  try {
    await session.start();
    await session.prompt([{ type: 'text', text: 'look around' }]);
    const seen = readFileSync(join(cwd, 'seen.txt'), 'utf8');
    assert.match(seen, /PATH=/);
    assert.match(seen, /done/);
    assert.ok(!seen.includes(KEY), 'the key is in no environment a command can see');
    assert.deepEqual(svc.keys, [`Bearer ${KEY}`, `Bearer ${KEY}`], 'the service gets it, each request');
  } finally {
    session.close();
    svc.close();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('a turn that fails says why, as the service said it, not "Internal error"', { timeout: 60_000 }, async () => {
  const svc = await service({ fails: 'The model `big` does not exist.' });
  const session = new AgentSession({
    agent: 'byok',
    cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } },
  });
  try {
    await session.start();
    const error = await session.prompt([{ type: 'text', text: 'hi' }]).then(() => null, (e) => e);
    assert.match(error?.message ?? '', /The model `big` does not exist\./);
    assert.equal(error.code, -32603);
  } finally {
    session.close();
    svc.close();
  }
});

test('a conversation too long for the model says so, and where its context is set', { timeout: 60_000 }, async () => {
  const svc = await service({ fails: "This model's maximum context length is 1000 tokens. However, you requested about 2000 tokens." });
  const session = new AgentSession({
    agent: 'byok',
    cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } },
  });
  try {
    await session.start();
    const error = await session.prompt([{ type: 'text', text: 'hi' }]).then(() => null, (e) => e);
    assert.equal(error?.message, "The conversation is too long for the model. The model's context may be smaller than set in Settings: lower it there.");
    assert.match(error.data?.details ?? '', /maximum context length is 1000 tokens/, 'what the service said goes too');
  } finally {
    session.close();
    svc.close();
  }
});

test('a service that fails and is tried again says nothing in the chat, and the turn goes on', { timeout: 60_000 }, async () => {
  const svc = await service({ busyOnce: true });
  const updates = [];
  const session = new AgentSession({
    agent: 'byok',
    cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } },
    onUpdate: (update) => updates.push(update),
  });
  try {
    await session.start();
    assert.equal(await session.prompt([{ type: 'text', text: 'hi' }]), 'end_turn');
    assert.equal(svc.asked.length, 2, 'asked twice');
    assert.equal(updates.filter((u) => u.sessionUpdate === 'notice').length, 0, 'no notice: the retry is the app\'s own business');
  } finally {
    session.close();
    svc.close();
  }
});

test('a connection lost three times over is taken up again by itself, said once', { timeout: 60_000 }, async () => {
  const svc = await service({ disconnectAt: [1, 2, 3] });
  const updates = [];
  const session = new AgentSession({
    agent: 'byok', cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } },
    onUpdate: (update) => updates.push(update),
  });
  try {
    await session.start();
    assert.equal(await session.prompt([{ type: 'text', text: 'hi' }]), 'end_turn');
    assert.equal(svc.asked.length, 4);
    const notices = updates.filter((u) => u.sessionUpdate === 'notice');
    assert.deepEqual(notices.map((n) => n._meta?.openfilm?.noticeKey), ['composer.modelConnectionRetry']);
  } finally { session.close(); svc.close(); }
});

test('a line that cuts every large upload gets the request with fewer pictures, and the turn goes on', { timeout: 60_000 }, async () => {
  const svc = await service({ cutAbove: 8 * 1024 * 1024 });
  const session = new AgentSession({
    agent: 'byok', cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } },
  });
  const pictures = Array.from({ length: 28 }, () => ({ type: 'image', mimeType: 'image/png', data: noisePng(400, 300).toString('base64') }));
  try {
    await session.start();
    assert.equal(await session.prompt([{ type: 'text', text: 'look' }, ...pictures]), 'end_turn');
    assert.equal(svc.cut.length, 2, 'cut twice as it was');
    assert.equal(svc.bodies.length, 1);
    assert.equal((JSON.stringify(svc.bodies[0]).match(/left out of this request to keep it small/g) ?? []).length, 14, 'then with half of the pictures, the newest');
  } finally { session.close(); svc.close(); }
});

test("OpenFilm's own service gets a long request compressed, a person's own service as it always was", { timeout: 60_000 }, async () => {
  const words = 'the same words again '.repeat(3000);
  const ask = async (agent, harness, svc) => {
    const session = new AgentSession({ agent, cwd: mkdtempSync(join(tmpdir(), 'of-pi-')), harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), ...harness } });
    try {
      await session.start();
      assert.equal(await session.prompt([{ type: 'text', text: words }]), 'end_turn');
      assert.ok(JSON.stringify(svc.bodies[0]).includes(words.trim()), 'whole');
      return svc.zipped;
    } finally { session.close(); svc.close(); }
  };
  const ours = await service();
  const model = 'anthropic/claude-opus-5.5';
  assert.deepEqual(await ask('openfilm', { ...agentOffer({ default: model, data: [{ id: model, name: 'Claude Opus 5.5' }] }, ours.url), env: { OPENFILM_ACCOUNT_KEY: 'ofk-test-account' } }, ours), [true]);
  const theirs = await service();
  assert.deepEqual(await ask('byok', { models: [own('a', theirs.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } }, theirs), [false]);
});

/** One prompt to a service whose first answers are cut; what came of it. */
async function cutTurn(options) {
  const svc = await service(options);
  const updates = [];
  const cwd = mkdtempSync(join(tmpdir(), 'of-pi-'));
  const session = new AgentSession({
    agent: 'byok', cwd,
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } },
    onUpdate: (update) => updates.push(update),
  });
  try {
    await session.start();
    const ended = await session.prompt([{ type: 'text', text: 'hi' }]);
    const last = () => JSON.stringify(svc.bodies.at(-1).messages.at(-1));
    const first = { ended, asked: svc.asked.length, last: last(), cwd, updates: [...updates], bodies: [...svc.bodies] };
    return { ...first, again: async () => ({ ended: await session.prompt([{ type: 'text', text: 'go on' }]), asked: svc.asked.length }), close: () => { session.close(); svc.close(); } };
  } catch (e) { session.close(); svc.close(); throw e; }
}

test('a successful command with repeated errors is shortened once before storage and replay', { timeout: 30_000 }, async () => {
  const message = 'Error: invalid sample';
  const command = commandTool === 'powershell'
    ? `1..100 | ForEach-Object { Write-Output '${message}' }`
    : `for i in {1..100}; do echo '${message}'; done`;
  const turn = await cutTurn({ calls: [{ name: commandTool, args: { command } }, { name: commandTool, args: { command: 'echo done' } }] });
  try {
    assert.equal(turn.ended, 'end_turn');
    const result = turn.bodies[1].messages.at(-1);
    assert.equal(result.role, 'tool');
    assert.match(result.content, /98 of 100 identical errors/);
    assert.equal(result.content.split(message).length - 1, 2);
    assert.deepEqual(turn.bodies[2].messages.slice(0, turn.bodies[1].messages.length), turn.bodies[1].messages);
    const dir = join(turn.cwd, '.openfilm', 'chat', 'agent');
    const file = readdirSync(dir).find(name => name.endsWith('.jsonl'));
    const saved = readFileSync(join(dir, file), 'utf8').trim().split('\n').map(line => JSON.parse(line).message)
      .find(m => m?.role === 'toolResult');
    assert.equal(saved.isError, false);
    assert.equal(saved.content[0].text, result.content);
  } finally { turn.close(); }
});

test('Pi brings the goal back after substantial new context, once and only on the existing tool loop', { timeout: 60_000 }, async () => {
  const calls = [40_000, 41_000, 72_000, 73_000].map(prompt_tokens => ({
    name: commandTool, args: { command: 'echo evidence' },
    usage: { prompt_tokens, completion_tokens: 10, total_tokens: prompt_tokens + 10 },
  }));
  const turn = await cutTurn({ calls });
  try {
    assert.deepEqual([turn.ended, turn.asked], ['end_turn', 5]);
    const notes = body => JSON.stringify(body.messages).match(/Context grew by/g)?.length ?? 0;
    assert.deepEqual(turn.bodies.map(notes), [0, 0, 0, 1, 1]);
    assert.match(JSON.stringify(turn.bodies[3].messages.at(-1)), /32010 tokens/);
    assert.deepEqual(turn.bodies[4].messages.slice(0, turn.bodies[3].messages.length), turn.bodies[3].messages);
    assert.doesNotMatch(JSON.stringify(turn.updates), /Context grew by/);
  } finally { turn.close(); }
});

test('an answer cut at the output limit while it only thought goes on by itself, the model told to', { timeout: 60_000 }, async () => {
  const turn = await cutTurn({ cutUntil: 1 });
  try {
    assert.deepEqual([turn.ended, turn.asked], ['end_turn', 2]);
    assert.match(turn.last, /reached the output limit and was cut off/);
    assert.doesNotMatch(turn.last, /in the middle of a step/);
    assert.equal(turn.updates.filter((u) => u.sessionUpdate === 'notice').length, 0);
    assert.doesNotMatch(JSON.stringify(turn.updates), /output limit/, 'what the model is told is not shown');
  } finally { turn.close(); }
});

test('cut again and again, a turn stops after two more tries and says why; the next message has its own', { timeout: 60_000 }, async () => {
  const turn = await cutTurn({ cutUntil: 5 });
  try {
    assert.deepEqual([turn.ended, turn.asked], ['max_tokens', 3]);
    assert.match(turn.last, /Change approach/);
    assert.match(JSON.stringify(turn.bodies[1]), /smallest useful part/);
    assert.doesNotMatch(JSON.stringify(turn.bodies[1]), /Change approach/);
    assert.deepEqual(await turn.again(), { ended: 'end_turn', asked: 6 });
  } finally { turn.close(); }
});

test('a step cut in the middle is not run, and the model is told to make it in parts', { timeout: 60_000 }, async () => {
  const turn = await cutTurn({ cutUntil: 1, cutStep: appendProgress('cut') });
  try {
    assert.deepEqual([turn.ended, turn.asked], ['end_turn', 2]);
    assert.match(turn.last, /in the middle of a step/);
    assert.deepEqual(readdirSync(turn.cwd).filter((name) => name === 'progress.txt'), []);
  } finally { turn.close(); }
});

test('a Cloudflare 524 retries once without a notice', { timeout: 60_000 }, async () => {
  const svc = await service({ busyOnce: 524 });
  const updates = [];
  const session = new AgentSession({
    agent: 'byok',
    cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } },
    onUpdate: (update) => updates.push(update),
  });
  try {
    await session.start();
    assert.equal(await session.prompt([{ type: 'text', text: 'hi' }]), 'end_turn');
    assert.equal(svc.asked.length, 2);
    assert.equal(updates.filter((update) => update.sessionUpdate === 'notice').length, 0);
  } finally {
    session.close();
    svc.close();
  }
});

/** One prompt to a service that refuses its first requests as too many (429), saying when to ask again. */
async function limitedTurn(limited) {
  const svc = await service({ limited });
  const updates = [];
  const session = new AgentSession({
    agent: 'byok',
    cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } },
    onUpdate: (update) => updates.push(update),
  });
  const started = Date.now();
  try {
    await session.start();
    const ended = await session.prompt([{ type: 'text', text: 'hi' }]).catch((e) => e);
    return { ended, asked: svc.asked.length, ms: Date.now() - started, notices: updates.filter((u) => u.sessionUpdate === 'notice').length };
  } finally { session.close(); svc.close(); }
}

test('a service refusing for a while (429) is asked again when it said to, and the turn goes on', { timeout: 60_000 }, async () => {
  const turn = await limitedTurn({ times: 3, after: 1 });
  assert.equal(turn.ended, 'end_turn');
  assert.equal(turn.asked, 4);
  assert.ok(turn.ms >= 3_000, `waited a second each time, ${turn.ms} ms in all`);
  assert.equal(turn.notices, 0);
});

test('a refusal for an hour is not waited out: the turn ends at once, in plain words', { timeout: 60_000 }, async () => {
  const turn = await limitedTurn({ times: 9, after: 3600 });
  assert.equal(turn.asked, 1);
  assert.match(turn.ended.message, /Too many requests to the model service just now/);
});

/** A picture of noise, which no encoding makes smaller: `w` × `h`, RGB, as a PNG. */
function noisePng(w, h) {
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Buffer.concat(Array.from({ length: h }, () => Buffer.concat([Buffer.from([0]), randomBytes(w * 3)])));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(rows, { level: 0 })), chunk('IEND', Buffer.alloc(0))]);
}

test('the own agent writes a whole file only as it last read it: never over a change someone else made meanwhile (stale-writes.mjs)', { timeout: 60_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-pi-stale-'));
  const page = join(root, 'page.html');
  writeFileSync(page, '<h1>one</h1>\n');
  const svc = await service({ calls: [
    { name: 'write', args: { path: 'page.html', content: '<h1>blind</h1>\n' } },
    { name: 'read', args: { path: 'page.html' } },
    /* another conversation's agent (or the person, in Studio) changes it meanwhile */
    { name: 'write', args: { path: 'page.html', content: '<h1>stale</h1>\n' }, before: () => writeFileSync(page, '<h1>one</h1>\n<p>theirs</p>\n') },
    { name: 'read', args: { path: 'page.html' } },
    { name: 'write', args: { path: 'page.html', content: '<h1>one</h1>\n<p>theirs</p>\n<p>mine</p>\n' } },
    { name: 'write', args: { path: 'new.html', content: '<p>new</p>\n' } },
  ] });
  const session = new AgentSession({
    agent: 'byok', cwd: root, onUpdate: () => {},
    harness: { home: join(root, 'home'), models: [own('stale_stub', svc.url)], model: 'stale_stub', env: { 'OPENFILM_BYOK_KEY_stale_stub': 'sk' } },
  });
  try {
    await session.start();
    await session.prompt([{ type: 'text', text: 'Change the page' }], { turnId: 'local-stale-test' });
    const toolText = (n) => JSON.stringify(svc.bodies[n].messages.at(-1));
    /* told before it meets the rule: Pi's write, one of it, its description saying it */
    const tools = svc.bodies[0].tools.map((t) => t.function ?? t);
    assert.equal(tools.filter((t) => t.name === 'write').length, 1);
    assert.match(tools.find((t) => t.name === 'write').description, /one you have already read with read\. Overwriting an existing file you have not read with read \(cat or other shell output does not count\)/);
    assert.match(toolText(1), /not read it in this conversation\. Here it is as it is now;.*<h1>one<\/h1>/, 'never read: refused, with the file as it is');
    assert.match(toolText(3), /changed since you last read it/, 'changed since read: refused');
    assert.equal(readFileSync(page, 'utf8'), '<h1>one</h1>\n<p>theirs</p>\n<p>mine</p>\n', 'their change kept, its own on it');
    assert.equal(readFileSync(join(root, 'new.html'), 'utf8'), '<p>new</p>\n', 'a new file freely');
  } finally {
    session.close();
    svc.close();
    await session.ended();
    rmSync(root, { recursive: true, force: true });
  }
});

test("what the person changed in Studio meanwhile is in the result of the agent's next step, once, and told only then; its commands leave it to the agent (OPENFILM_HOST_NOTES)", { timeout: 60_000, skip: process.platform === 'win32' }, async () => {
  const root = mkdtempSync(join(tmpdir(), 'of-pi-notes-'));
  mkdirSync(join(root, '.openfilm'));
  writeFileSync(join(root, '.openfilm', 'id'), 'notes-test\n');
  writeFileSync(join(root, 'film.html'), '<section></section>\n');
  const home = join(root, 'studio-home');
  mkdirSync(home);
  /* a Studio with one note for the agent, then none */
  const line = 'The person changed these in Studio since you last looked: clip music volume over time.';
  const asked = [];
  const said = [];
  const studio = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      const url = new URL(req.url, 'http://studio');
      res.writeHead(200, { 'content-type': 'application/json' });
      if (url.pathname === '/api/health') return res.end(JSON.stringify({ product: 'openfilm-studio', version: 'test' }));
      if (url.pathname === '/api/kept') {
        asked.push(url.searchParams.get('agent'));
        return res.end(JSON.stringify(asked.length === 1 ? { id: 'note-1', line } : { line: null }));
      }
      if (url.pathname === '/api/kept/said') { said.push(JSON.parse(body).id); return res.end('{"ok":true}'); }
      res.end('{}');
    });
  });
  await new Promise((done) => studio.listen(0, '127.0.0.1', done));
  writeFileSync(join(home, 'run.json'), JSON.stringify({ origin: `http://127.0.0.1:${studio.address().port}`, key: 'k', keyKind: 'agent' }));
  const svc = await service({ calls: [
    { name: 'read', args: { path: 'film.html' } },
    { name: commandTool, args: { command: 'printf %s "$OPENFILM_HOST_NOTES" > host.txt' } },
  ] });
  const session = new AgentSession({
    agent: 'byok', cwd: root, onUpdate: () => {},
    env: { OPENFILM_HOME: home, OPENFILM_AGENT: 'app:notes-test' },
    harness: { home: join(root, 'home'), models: [own('notes_stub', svc.url)], model: 'notes_stub', env: { 'OPENFILM_BYOK_KEY_notes_stub': 'sk' } },
  });
  try {
    await session.start();
    await session.prompt([{ type: 'text', text: 'Add a voice-over' }], { turnId: 'local-notes-test' });
    const toolText = (n) => JSON.stringify(svc.bodies[n].messages.at(-1));
    assert.ok(toolText(1).includes(`<studio_note>${line}</studio_note>`), 'in the result of the step after it');
    assert.ok(!toolText(2).includes('<studio_note>'), 'once');
    assert.deepEqual(said, ['note-1'], 'told once it is in a result');
    assert.ok(asked.length >= 2 && asked.every((a) => a === 'app:notes-test'), 'asked after each step, by the conversation');
    assert.equal(readFileSync(join(root, 'host.txt'), 'utf8'), '1', 'its commands leave the note to it');
  } finally {
    session.close();
    svc.close();
    studio.close();
    await session.ended();
    rmSync(root, { recursive: true, force: true });
  }
});

test('12 screenshot reads: Pi encodes each once within the model\'s limit, and every request keeps the earlier ones as they were', { timeout: 60_000 }, async () => {
  const svc = await service({ reads: 12 });
  const root = mkdtempSync(join(tmpdir(), 'of-pi-previews-'));
  const updates = [];
  const session = new AgentSession({
    agent: 'byok', cwd: root, onUpdate: update => updates.push(update),
    harness: { home: join(root, 'home'), models: [own('vision_stub', svc.url)], model: 'vision_stub', env: { 'OPENFILM_BYOK_KEY_vision_stub': 'sk' } },
  });
  try {
    /* noise, which no encoding makes much smaller: Pi sends it as a JPEG within 512 KB, smaller on its sides too
       (pi-config.mjs PICTURE_LIMIT) */
    writeFileSync(join(root, 'frame.png'), noisePng(1100, 760));
    await session.start();
    await session.prompt([{ type: 'text', text: 'Check the film' }], { turnId: 'local-preview-test' });
    assert.equal(svc.bodies.length, 13);
    const last = JSON.stringify(svc.bodies.at(-1));
    assert.doesNotMatch(last, /was left out of this request/);
    const images = [...last.matchAll(/data:image\/[^;]+;base64,([a-z0-9+/=]+)/gi)];
    assert.equal(images.length, 12, 'read pictures are kept while the request is within its limits');
    assert.ok(images.every(([, data]) => data.length <= 512 * 1024), 'each within 512 KB as sent');
    assert.equal((last.match(/\[Image: original 1100x760, displayed at \d+x\d+\./g) ?? []).length, 12, 'Pi notes the original\'s size beside each');
    const stored = join(root, '.openfilm', 'chat', 'agent');
    const transcript = readFileSync(join(stored, readdirSync(stored).find(name => name.endsWith('.jsonl'))), 'utf8');
    assert.ok(transcript.length < 7 * 1024 * 1024, 'the stored conversation holds each picture once, as sent');
    for (let i = 1; i < svc.bodies.length; i++) {
      const previous = svc.bodies[i - 1].messages;
      assert.deepEqual(svc.bodies[i].messages.slice(0, previous.length), previous, `request ${i + 1} appends without rewriting earlier screenshots`);
    }
    assert.equal(updates.filter(update => update.sessionUpdate === 'notice' && /Older pictures/.test(update.title)).length, 0);
    const logged = readFileSync(join(root, '.openfilm', 'logs', 'local-preview-test.model.jsonl'), 'utf8');
    assert.doesNotMatch(logged, /"imageContext"/, 'no cleanup or cache rebuild was necessary');
  } finally {
    session.close();
    svc.close();
    /* Windows will not remove a folder a process still works in */
    await session.ended();
    rmSync(root, { recursive: true, force: true });
  }
});

test('batch omissions are stored outside model context and survive restarting the agent', { timeout: 60_000 }, async () => {
  const svc = await service();
  const root = mkdtempSync(join(tmpdir(), 'of-pi-image-resume-'));
  const options = { agent: 'byok', cwd: root,
    harness: { home: join(root, 'home'), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } } };
  const first = new AgentSession(options);
  let resumed;
  const picture = { type: 'image', mimeType: 'image/png', data: noisePng(1, 1).toString('base64') };
  const countPictures = (body) => (JSON.stringify(body).match(/data:image\//g) ?? []).length;
  try {
    const info = await first.start();
    await first.prompt([{ type: 'text', text: 'Compare these pictures' }, ...Array.from({ length: 101 }, () => picture)], { turnId: 'image-batch' });
    assert.equal(countPictures(svc.bodies[0]), 50, 'the count guard clears a batch with room for future pictures');
    const stored = join(root, '.openfilm', 'chat', 'agent');
    const transcript = readFileSync(join(stored, readdirSync(stored).find(name => name.endsWith('.jsonl'))), 'utf8');
    assert.match(transcript, /"customType":"openfilm-image-context"/);
    assert.doesNotMatch(JSON.stringify(svc.bodies[0]), /openfilm-image-context/, 'extension state is not sent to the model');
    const logged = readFileSync(join(root, '.openfilm', 'logs', 'image-batch.model.jsonl'), 'utf8');
    assert.match(logged, /"pruned":51,"reason":"count"/, 'the local model log explains the one cache rebuild');
    first.close();
    resumed = new AgentSession({ ...options, resume: info.sessionId });
    assert.equal((await resumed.start()).resumed, true);
    await resumed.prompt([{ type: 'text', text: 'One more picture' }, picture]);
    assert.equal(countPictures(svc.bodies[1]), 51, 'old pictures remain omitted and the newly attached picture is visible');
    const previous = svc.bodies[0].messages;
    assert.deepEqual(svc.bodies[1].messages.slice(0, previous.length), previous, 'restoration preserves the previously sent prefix');
  } finally {
    first.close();
    resumed?.close();
    svc.close();
    await Promise.all([first.ended(), resumed?.ended()]);
    rmSync(root, { recursive: true, force: true });
  }
});

test('a request refused as too large is tried again at once with half of its pictures, and the turn goes on', { timeout: 60_000 }, async () => {
  const svc = await service({ largest: 8 * 1024 * 1024 });
  const session = new AgentSession({
    agent: 'byok',
    cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } },
  });
  /* twenty-eight pictures of 0.48 MB each, within a model's 512 KB (pi-config.mjs PICTURE_LIMIT), so Pi sends them as
     they are: 13 MB, past this service's 8 MB */
  const pictures = Array.from({ length: 28 }, () => ({ type: 'image', mimeType: 'image/png', data: noisePng(400, 300).toString('base64') }));
  try {
    await session.start();
    await session.prompt([{ type: 'text', text: 'look' }, ...pictures]);
    assert.equal(svc.bodies.length, 2, 'refused once, then tried again');
    const last = JSON.stringify(svc.bodies.at(-1));
    assert.ok(last.length < 8 * 1024 * 1024, 'the request tried again is within the service\'s size');
    assert.equal((last.match(/left out of this request to keep it small/g) ?? []).length, 14, 'half of the pictures left out, the oldest');
    const prefix = svc.bodies.at(-1).messages;
    await session.prompt([{ type: 'text', text: 'Continue' }]);
    assert.deepEqual(svc.bodies.at(-1).messages.slice(0, prefix.length), prefix, 'the following request retains the recovered prefix');
  } finally {
    session.close();
    svc.close();
  }
});

test('a request still too large when tried again with half of its pictures says so, and the next message goes on with fewer', { timeout: 60_000 }, async () => {
  const svc = await service({ largest: 4 * 1024 * 1024 });
  const session = new AgentSession({
    agent: 'byok',
    cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } },
  });
  const pictures = Array.from({ length: 28 }, () => ({ type: 'image', mimeType: 'image/png', data: noisePng(400, 300).toString('base64') }));
  try {
    await session.start();
    const error = await session.prompt([{ type: 'text', text: 'look' }, ...pictures]).then(() => null, (e) => e);
    assert.match(error?.message ?? '', /too large for the model service, even with older pictures left out/);
    await session.prompt([{ type: 'text', text: 'go on' }]);
    assert.ok(JSON.stringify(svc.bodies.at(-1)).length < 4 * 1024 * 1024, 'the next message goes with fewer pictures still');
  } finally {
    session.close();
    svc.close();
  }
});

test('a request too large with no pictures in it is not tried again, and says so', { timeout: 60_000 }, async () => {
  const svc = await service({ largest: 10 });
  const session = new AgentSession({
    agent: 'byok',
    cwd: mkdtempSync(join(tmpdir(), 'of-pi-')),
    harness: { home: mkdtempSync(join(tmpdir(), 'of-pi-home-')), models: [own('a', svc.url)], model: 'a', env: { OPENFILM_BYOK_KEY_a: 'sk' } },
  });
  try {
    await session.start();
    const error = await session.prompt([{ type: 'text', text: 'hi' }]).then(() => null, (e) => e);
    assert.match(error?.message ?? '', /too large for the model service/);
    assert.equal(svc.bodies.length, 1, 'not tried again');
  } finally {
    session.close();
    svc.close();
  }
});

test('Pi works with full access: commands and files anywhere, with nothing asked but its own questions', { timeout: 40_000 }, async t => {
  const area = mkdtempSync(join(tmpdir(), 'of-pi-access-'));
  const cwd = join(area, 'project');
  mkdirSync(cwd);
  const outside = join(area, 'notes.txt');
  const unread = join(area, 'unread.txt');
  writeFileSync(outside, 'outside-body');
  writeFileSync(unread, 'as it was');
  const shell = word => ({ name: commandTool, args: { command: appendProgress(word) } });
  const read = path => ({ name: 'read', args: { path } });
  /* a command that reaches a service on this computer, as `openfilm` reaches Studio */
  const local = createServer((_req, res) => { reached += 1; res.end('ok'); });
  let reached = 0;
  await new Promise(done => local.listen(0, '127.0.0.1', done));
  const web = { name: commandTool, args: { command: `node -e "fetch('http://127.0.0.1:${local.address().port}').then(r => r.text()).then(console.log)"` } };
  const calls = [{ name: commandTool, args: { command: 'openfilm skill openfilm/film' } }, shell('first'), read(outside),
    { name: 'edit', args: { path: outside, oldText: 'outside-body', newText: 'changed' } },
    { name: 'write', args: { path: unread, content: 'blind overwrite' } }, web];
  const svc = await service({ calls });
  const requests = [];
  const questions = [];
  const opts = {
    agent: 'byok', cwd, binDir: installOpenfilmCommand(area),
    onPermission: async request => { requests.push(request.toolCall.title); return null; },
    onQuestion: async question => { questions.push(question.message); return { q0: { index: 0, label: 'Vertical' } }; },
    harness: { home: join(area, 'home'), models: [own('p', svc.url)], env: { OPENFILM_BYOK_KEY_p: 'sk-test' } },
  };
  let session = new AgentSession(opts);
  t.after(async () => { session.close(); await session.ended(); svc.close(); local.close(); rmSync(area, { recursive: true, force: true }); });
  const { sessionId } = await session.start();
  await session.prompt([{ type: 'text', text: 'Go' }], { turnId: 'first' });
  assert.match(JSON.stringify(svc.bodies[1].messages.at(-1)), /# Making a film/);
  assert.match(JSON.stringify(svc.bodies[3].messages.at(-1)), /outside-body/);
  assert.equal(readFileSync(outside, 'utf8'), 'changed');
  assert.equal(readFileSync(unread, 'utf8'), 'as it was', 'a whole file it has not read is still not written over');
  assert.equal(reached, 1);
  session.close();
  assert.ok(session.lifetime.signal.aborted);
  await session.ended();
  session = new AgentSession({ ...opts, resume: sessionId });
  await session.start();
  calls[svc.asked.length] = shell('reopened');
  calls.push({ name: 'ask', args: { questions: [{ question: 'What format?', options: [{ label: 'Vertical' }, { label: 'Square' }] }] } });
  await session.prompt([{ type: 'text', text: 'Reopen' }], { turnId: 'second' });
  assert.deepEqual(questions, ['What format?']);
  assert.deepEqual(requests, []);
  assert.match(JSON.stringify(svc.bodies.at(-1).messages.at(-1)), /Answer: Vertical/);
  assert.equal(readFileSync(join(cwd, 'progress.txt'), 'utf8').replaceAll('\r\n', '\n'), 'first\nreopened\n');
});

test('Pi answer-only requests expose no tools, even if a model invents a command', { timeout: 20_000 }, async t => {
  const cwd = mkdtempSync(join(tmpdir(), 'of-pi-answer-'));
  const svc = await service({ command: appendProgress('bad') });
  let asked = false;
  const session = new AgentSession({
    agent: 'byok', cwd, answerOnly: true, onPermission: async () => { asked = true; return 'session'; },
    harness: { home: join(cwd, 'home'), models: [own('p', svc.url)], env: { OPENFILM_BYOK_KEY_p: 'sk-test' } },
  });
  t.after(async () => { session.close(); await session.ended(); svc.close(); rmSync(cwd, { recursive: true, force: true }); });
  await session.start();
  await session.prompt([{ type: 'text', text: 'Just answer' }]);
  assert.deepEqual(svc.bodies[0].tools ?? [], []);
  assert.equal(asked, false);
  assert.ok(!readdirSync(cwd).includes('progress.txt'));
});
