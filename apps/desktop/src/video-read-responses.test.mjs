import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeVideo } from './video-read-responses.mjs';

const connection = { model: 'gpt-6.3-astra', baseUrl: 'https://api.openai.test/v1/', key: 'test-private-key', question: 'When is the door shut?' };
const metadata = { duration_seconds: 20, width: 1280, height: 720, source_fps: 24, has_audio: true };
const meta = { type: 'video_metadata_call', execution: 'client', video_id: 'clip', call_id: 'meta' };
const read = { type: 'video_read_call', status: 'completed', call_id: 'read', video_id: 'clip', compression: 0.05,
  modalities: ['frames', 'audio'], frames: { fps: 2, size: { width: 768, height: 432 } }, start_seconds: 1, end_seconds: 3 };
const frame = { timestamp_seconds: 1, image_url: 'data:image/jpeg;base64,AA==' };
const video = { metadata, read: async () => ({ frames: [frame] }) };
const answer = { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'At 1 s.' }] };
const completed = (...output) => Response.json({ status: 'completed', output });
const fail = /Native video analysis unavailable/;

test('client video reads replay the full stateless output in call order, including implicit client reads', async () => {
  const requests = [];
  const reasoning = { type: 'reasoning', id: 'r1', summary: [], encrypted_content: 'opaque' };
  const frames = [1, 1.5, 2, 2.5].map(timestamp_seconds => ({ ...frame, timestamp_seconds }));
  const audio = { start_seconds: 1, audio_url: 'data:audio/wav;base64,AA==' };
  const media = { metadata: { ...metadata, file: '/private/project.mov' }, read: async call => {
    assert.deepEqual(call, { ...read, execution: 'client' });
    return { frames, audio };
  } };
  const result = await analyzeVideo({ ...connection, video: media, fetchImpl: async (url, init) => {
    requests.push({ url, ...init, body: JSON.parse(init.body) });
    return [completed(reasoning, meta), completed(read), completed(answer)][requests.length - 1];
  } });
  assert.deepEqual(result, { text: 'At 1 s.', frames: 4, audioSeconds: 2 });
  assert.equal(requests.length, 3);
  for (const request of requests) {
    assert.equal(request.url, 'https://api.openai.test/v1/responses');
    assert.equal(request.redirect, 'error');
    assert.equal(request.headers.authorization, 'Bearer ' + connection.key);
    const { body } = request;
    assert.equal(body.model, connection.model);
    assert.equal(body.store, false);
    assert.equal(body.parallel_tool_calls, false);
    assert.deepEqual(body.tools, [{ type: 'video_read', execution: 'client' }]);
    assert.deepEqual(body.include, ['reasoning.encrypted_content']);
    assert.doesNotMatch(JSON.stringify(body), /private|previous_response_id/);
  }
  const first = [{ role: 'user', content: [{ type: 'input_text', text: connection.question },
    { type: 'input_video_reference', execution: 'client', video_id: 'clip' }] }];
  const second = [...first, reasoning, meta, { type: 'video_metadata_call_output', execution: 'client', call_id: 'meta', output: metadata }];
  assert.deepEqual(requests[0].body.input, first);
  assert.deepEqual(requests[1].body.input, second);
  assert.deepEqual(requests[2].body.input, [...second, { ...read, execution: 'client' },
    { type: 'video_read_call_output', execution: 'client', status: 'completed', call_id: 'read', output: { frames, audio } }]);
});

test('short decoder diagnostics are returned alongside successful reads, keeping the order and actual coverage', async () => {
  const requests = [];
  const audioOnly = { ...read, call_id: 'audio', modalities: ['audio'], frames: undefined };
  const result = await analyzeVideo({ ...connection, video: { metadata: { ...metadata, has_audio: false },
    read: async call => call.call_id === 'audio' ? 'No audio track.' : { frames: [frame] } },
    fetchImpl: async (_, init) => {
      requests.push(JSON.parse(init.body).input);
      return requests.length === 1 ? completed(audioOnly, read) : completed(answer);
    } });
  assert.deepEqual(result, { text: 'At 1 s.', frames: 1, audioSeconds: 0 });
  assert.deepEqual(requests[1].slice(-2).map(item => [item.call_id, item.output]), [['audio', 'No audio track.'], ['read', { frames: [frame] }]]);
});

test('invalid video calls, excessive batches and unknown references are rejected before decoding any media', async () => {
  let decodes = 0;
  for (const batch of [
    [read, { ...meta, video_id: 'other' }], [{ ...read, file_id: 'file-1' }], [{ ...read, status: 'in_progress' }],
    [{ ...read, execution: 'server' }], [{ ...read, call_id: '' }], [read, read],
    Array.from({ length: 5 }, (_, i) => ({ ...read, call_id: String(i) })),
  ]) {
    await assert.rejects(analyzeVideo({ ...connection, video: { metadata, read: async () => { decodes++; } },
      fetchImpl: async () => completed(...batch) }), fail);
  }
  assert.equal(decodes, 0);
});

test('unsupported or failed connections and empty coverage fall back without exposing provider or decoder details', async () => {
  const secret = 'test-private-key /private/project.mov';
  for (const fetchImpl of [
    async () => new Response(secret, { status: 400 }), async () => new Response(secret, { status: 401 }),
    async () => new Response(secret, { status: 302 }), async () => { throw new Error(secret); },
    async () => new Response(secret), async () => Response.json({ status: 'incomplete', output: [read] }),
    async () => completed(answer), async () => completed(read),
    async () => completed({ ...answer, extra: 'x'.repeat(512 * 1024) }),
  ]) {
    await assert.rejects(analyzeVideo({ ...connection, video: { metadata, read: async () => { throw new Error(secret); } }, fetchImpl }),
      err => fail.test(err.message) && !err.cause && !err.message.includes(secret));
  }
  let sent = 0;
  await assert.rejects(analyzeVideo({ ...connection, video: { metadata, read: async () => 'Request less.' },
    fetchImpl: async () => ++sent === 1 ? completed(read) : completed(answer) }), fail);
  assert.equal(sent, 2);
});

test('user cancellation prevents a first request or any follow-up with the decoded clip', async () => {
  for (const before of [true, false]) {
    const controller = new AbortController();
    if (before) controller.abort();
    let sent = 0;
    await assert.rejects(analyzeVideo({ ...connection, signal: controller.signal, video: { metadata, read: async () => {
      controller.abort(new Error('/private/clip.mov'));
      return { frames: [frame] };
    } }, fetchImpl: async (_, init) => { sent++; assert.equal(init.signal, controller.signal); return completed(read); } }), { name: 'AbortError' });
    assert.equal(sent, before ? 0 : 1);
  }
});

test('an endless sequence of reads is bounded by rounds and by the cumulative size of replayed requests', async () => {
  for (const large of [false, true]) {
    let rounds = 0;
    let sent = 0;
    const image_url = large ? frame.image_url + 'x'.repeat(8 * 1024 * 1024) : frame.image_url;
    await assert.rejects(analyzeVideo({ ...connection,
      video: { metadata, read: async () => ({ frames: [{ ...frame, image_url }] }) },
      fetchImpl: async (_, init) => {
        sent += Buffer.byteLength(init.body);
        return completed({ ...read, call_id: String(++rounds) });
      } }), fail);
    assert.equal(rounds, large ? 5 : 8);
    assert.ok(sent <= 36 * 1024 * 1024);
  }
});

test('the reported audio coverage excludes time after a shorter soundtrack ends', async () => {
  const wav = Buffer.alloc(44 + 48_000);
  wav.write('RIFF');
  wav.writeUInt32LE(32_000, 28);
  wav.write('data', 36);
  wav.writeUInt32LE(48_000, 40);
  const audio = { start_seconds: 1, audio_url: 'data:audio/wav;base64,' + wav.toString('base64') };
  let sent = 0;
  const result = await analyzeVideo({ ...connection, video: { metadata, read: async () => ({ audio }) },
    fetchImpl: async () => ++sent === 1 ? completed({ ...read, modalities: ['audio'], frames: undefined }) : completed(answer) });
  assert.deepEqual(result, { text: 'At 1 s.', frames: 0, audioSeconds: 1.5 });
});
