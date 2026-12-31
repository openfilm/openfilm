import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AgentSession } from './agents.mjs';
import { ffmpegOnPath } from './ffmpeg-runtime.mjs';
import { agentTools, canReadVideo } from './pi-config.mjs';
import { videoTurn, videoTool } from './video-read-tool.mjs';

const astra = { id: 'a', model: 'gpt-6.3-astra', name: 'My model', api: 'openai-responses', baseUrl: 'https://api.openai.com/v1',
  keyEnv: 'OPENFILM_BYOK_KEY_1', levels: ['auto'], effort: 'auto' };

test('gate native video on the active API connection, never on a display name', () => {
  assert.ok(canReadVideo(astra));
  assert.ok(canReadVideo({ ...astra, api: 'openai-completions' }));
  assert.ok(canReadVideo({ ...astra, baseUrl: 'https://example.test/v1' }));
  for (const over of [{ name: astra.model, model: 'other' }, { keyEnv: 'OPENFILM_ACCOUNT_KEY' }, { api: 'anthropic-messages' },
    { api: 'openai-completions', baseUrl: 'https://api.openai.com.example.test/v1' }, { baseUrl: 'http://example.test' },
    { baseUrl: 'https://user:secret@example.test' }, { baseUrl: 'https://example.test/v1?api-key=x' }]) {
    assert.deepEqual(agentTools('darwin', { ...astra, ...over }), agentTools('darwin'));
  }
  assert.equal(agentTools('win32', astra).at(-1), 'inspect_video');
});

test('only the current user attachment block supplies video sources', () => {
  const path = join(tmpdir(), 'file.mp4');
  const attached = { type: 'text', text: '看一下画面\n<local_references>\n' + JSON.stringify([{ kind: 'file', path }]) + '\n</local_references>' };
  assert.equal(videoTurn([attached, { type: 'text', text: 'Other task' }]).sources.length, 0);
  assert.deepEqual(videoTurn([attached, { type: 'text', text: '<openfilm_reply_language>zh</openfilm_reply_language>' }]).sources, [{ kind: 'file', path }]);
});

function stream(res, item) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const event = (type, fields) => res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n');
  const id = 'resp_' + item.id;
  event('response.created', { response: { id, status: 'in_progress', output: [] } });
  event('response.output_item.added', { output_index: 0, item: { ...item, status: 'in_progress',
    ...(item.type === 'message' ? { content: [] } : { arguments: '' }) } });
  if (item.type === 'function_call') event('response.function_call_arguments.delta', { item_id: item.id, output_index: 0, delta: item.arguments });
  event('response.output_item.done', { output_index: 0, item });
  event('response.completed', { response: { id, status: 'completed', output: [item], usage: { input_tokens: 10, output_tokens: 10, total_tokens: 20 } } });
  res.end();
}

const message = (id, text) => ({ type: 'message', id, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] });
const real = { timeout: 35_000, skip: !ffmpegOnPath(process.env.PATH) };
test('video access outside the project needs a current attachment', real, async t => {
  const folder = mkdtempSync(join(tmpdir(), 'of-attached-video-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const cwd = join(folder, 'project');
  mkdirSync(cwd);
  const file = join(folder, 'outside.mkv');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=128x72:d=1', '-c:v', 'ffv1', file]);
  const args = { path: '../outside.mkv', question: 'What changed?' };
  let turn = videoTurn([]);
  /* answered here, never by the service: the first request is what shows that the clip was let through */
  let requests = 0;
  const server = createServer((_req, res) => { requests++; res.writeHead(400); res.end(); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const model = { ...astra, baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1' };
  const tool = videoTool({ cwd, current: () => ({ model, key: 'test-key', turn }) });
  const inspect = async () => (await tool.execute('test', args)).content[0].text;
  assert.match(await inspect(), /Choose a video/);
  assert.equal(requests, 0);
  turn = videoTurn([{ type: 'text', text: '<local_references>\n' + JSON.stringify([{ kind: 'file', path: file }]) + '\n</local_references>' }]);
  assert.match(await inspect(), /unavailable/);
  assert.match(await inspect(), /Do not retry/);
  assert.equal(requests, 1, 'a service that refused is not tried again during this turn');
  turn = videoTurn([]);
  assert.match(await inspect(), /Choose a video/);
  assert.equal(requests, 1);
});

test('real Pi over ACP switches video on and off, looks at a clip without asking, isolates native media and falls back', real, async t => {
  const folder = mkdtempSync(join(tmpdir(), 'of-native-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const cwd = join(folder, 'project');
  mkdirSync(cwd);
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','testsrc2=size=128x72:rate=8:duration=4',
    '-f','lavfi','-i','sine=frequency=640:duration=4','-c:v','ffv1','-c:a','pcm_s16le',join(cwd,'fixture.mkv')]);
  const main = [], native = [], questions = [], updates = [];
  let askForClip = false, unsupported = false;
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const data of req) raw += data;
    const body = JSON.parse(raw);
    if (body.tools?.[0]?.type === 'video_read') {
      native.push({ body, url: req.url, auth: req.headers.authorization });
      if (unsupported) { res.writeHead(400); res.end('Private gateway error'); return; }
      const last = body.input.at(-1);
      const call = { execution: 'client', video_id: 'clip', status: 'completed' };
      const item = last.type === 'video_read_call_output' ? message('msg_evidence', 'Movement at 0.5 seconds.')
        : last.type === 'video_metadata_call_output' ? { ...call, type: 'video_read_call', call_id: 'read1', start_seconds: 0, end_seconds: 1,
          modalities: ['frames', 'audio'], frames: { fps: 2, size: { width: 128, height: 72 } } }
        : { ...call, type: 'video_metadata_call', call_id: 'meta1' };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ status: 'completed', output: [item] }));
      return;
    }
    main.push(body);
    const n = main.length;
    if (askForClip && body.tools?.some(tool => tool.name === 'inspect_video')) {
      askForClip = false;
      return stream(res, { id: 'fc_' + n, call_id: 'call_' + n, type: 'function_call', name: 'inspect_video', status: 'completed',
        arguments: JSON.stringify({ path: 'fixture.mkv', question: 'What happens?', from: 1, to: 3 }) });
    }
    stream(res, message('msg_' + n, 'Done.'));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const baseUrl = 'http://127.0.0.1:' + server.address().port + '/v1';
  const other = { ...astra, id: 'b', model: 'other', keyEnv: 'OPENFILM_BYOK_KEY_2', baseUrl };
  const session = new AgentSession({
    agent: 'byok', cwd, fallbackDir: process.env.PATH, harness: { home: join(folder, 'pi'), models: [other, { ...astra, baseUrl }],
      env: { OPENFILM_BYOK_KEY_1: 'fixture-key-one', OPENFILM_BYOK_KEY_2: 'fixture-key-two' } },
    onUpdate: u => updates.push(u),
    onQuestion: async ({ questions: [q] }) => {
      questions.push(q.question);
      return { [q.id]: { label: q.options[0].label, index: 0 } };
    },
  });
  t.after(() => session.close());
  const send = async () => {
    askForClip = true;
    await session.prompt([{ type: 'text', text: '帮我看一下这段视频的内容' }]);
  };
  await session.start();
  await send();
  assert.ok(!main.at(-1).tools.some(tool => tool.name === 'inspect_video'));
  await session.setConfigOption('model', 'a');
  await send();
  assert.equal(native.length, 3, JSON.stringify(main.at(-1).input.at(-1)).slice(-600));
  assert.ok(native.every(m => m.url === '/v1/responses' && m.auth === 'Bearer fixture-key-one' && m.body.model === astra.model));
  assert.equal(native[1].body.input.at(-1).output.duration_seconds, 2);
  const supplied = native[2].body.input.at(-1).output;
  assert.equal(supplied.frames.length, 2);
  assert.match(supplied.audio.audio_url, /^data:audio\/wav/);
  assert.doesNotMatch(JSON.stringify(native), /fixture\.mkv|帮我看/);
  assert.match(JSON.stringify(main.at(-1).input.at(-1)), /Add 1 s.*2 frames and 1 s.*Movement/);
  unsupported = true;
  await send();
  assert.equal(native.length, 4);
  assert.match(JSON.stringify(main.at(-1).input.at(-1)), /unavailable.*film look/);
  await session.setConfigOption('model', 'b');
  await send();
  assert.ok(!main.at(-1).tools.some(tool => tool.name === 'inspect_video'));
  assert.deepEqual(questions, [], 'the person is asked nothing');
  assert.doesNotMatch(JSON.stringify([main, updates]), /data:(audio|image)|fixture-key-|Private gateway error/);
});
