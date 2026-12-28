import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dictate, MAX_SECONDS } from '../chat/src/lib/dictation.ts';

const asr = { id: 'voice', kind: 'asr', installed: true, on: true };
const catalog = { models: [{ ...asr, id: 'other' }, asr], preferredAsr: asr.id };

// The only microphone in these tests is an in-memory fake.
function fixture(t, { models = catalog, microphone, transcript = () => Response.json({ text: ' 你好 ' }) } = {}) {
  const requests = [];
  let opened = 0, released = 0;
  const stream = { getTracks: () => [{ stop: () => { released++; } }] };
  const saved = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices');
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    getUserMedia: async options => {
      assert.deepEqual(options, { audio: true });
      opened++;
      if (microphone) await microphone();
      return stream;
    },
  } });
  globalThis.MediaRecorder = class {
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      this.ondataavailable({ data: new Blob(['audio']) });
      this.onstop();
    }
  };
  t.after(() => {
    if (saved) Object.defineProperty(navigator, 'mediaDevices', saved);
    else delete navigator.mediaDevices;
    delete globalThis.MediaRecorder;
  });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push(url);
    assert.equal(init.mode, 'same-origin');
    assert.equal(init.redirect, 'error');
    if (url === '/api/local-models') return Response.json(models);
    assert.equal(init.method, 'POST');
    assert.equal(init.body.type, 'audio/webm;codecs=opus');
    assert.equal(await init.body.text(), 'audio');
    assert.equal(released, 1, 'microphone released before recognition starts');
    return transcript(init.signal);
  });
  return { requests, opened: () => opened, released: () => released };
}

const run = (controller = new AbortController(), start = stop => stop()) => dictate(controller.signal, start, () => {});

test('records only after checking the selected local model and returns text without sending', async t => {
  const { requests } = fixture(t);
  assert.equal(await run(), '你好');
  assert.deepEqual(requests, ['/api/local-models', '/api/local-models/voice/dictate']);
});

for (const model of [{ ...asr, installed: false }, { ...asr, on: false }, { ...asr, kind: 'tts' }, null]) {
  test('no microphone or provider fallback for ' + JSON.stringify(model), async t => {
    const models = model ? { models: [model], preferredAsr: asr.id } : { ...catalog, preferredAsr: null };
    const { requests, opened } = fixture(t, { models });
    await assert.rejects(run(), error => error === 'setup');
    assert.deepEqual(requests, ['/api/local-models']);
    assert.equal(opened(), 0);
  });
}

for (const [name, problem] of [['NotAllowedError', 'denied'], ['NotFoundError', 'missing']]) {
  test(name + ' never retries or submits anything', async t => {
    const { opened, requests } = fixture(t, { microphone: () => { throw new DOMException('', name); } });
    await assert.rejects(run(), error => error === problem);
    assert.equal(opened(), 1);
    assert.equal(requests.length, 1);
  });
}

for (const code of ['busy', 'unavailable', 'too_long']) {
  test('reports ' + code + ' without trying another service', async t => {
    const { requests } = fixture(t, {
      transcript: () => Response.json({ code }, { status: code === 'too_long' ? 413 : 409 }),
    });
    await assert.rejects(run(), error => error === (code === 'unavailable' ? 'setup' : code));
    assert.equal(requests.length, 2);
  });
}

for (const step of ['permission', 'recording', 'recognition']) {
  test('cancel during ' + step + ' drops the result and releases the microphone', async t => {
    const controller = new AbortController();
    const { requests, released } = fixture(t, {
      microphone: () => { if (step === 'permission') controller.abort(); },
      transcript: () => { controller.abort(); return Response.json({ text: 'discard this' }); },
    });
    await assert.rejects(run(controller, stop => step === 'recording' ? controller.abort() : stop()), { name: 'AbortError' });
    assert.equal(released(), 1);
    assert.equal(requests.length, step === 'recognition' ? 2 : 1);
  });
}

test('recording stops automatically at one minute', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { released } = fixture(t);
  const started = Promise.withResolvers();
  const result = run(undefined, started.resolve);
  await started.promise;
  assert.equal(MAX_SECONDS, 60);
  t.mock.timers.tick(59_999);
  assert.equal(released(), 0);
  t.mock.timers.tick(1);
  assert.equal(await result, '你好');
});

test('empty speech never inserts text', async t => {
  fixture(t, { transcript: () => Response.json({ text: '  ' }) });
  await assert.rejects(run(), error => error === 'empty');
});
