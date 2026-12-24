import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { registerHevcBridge, studioFilmFolder } from './hevc-bridge.mjs';

const preload = readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8');
const studio = { origin: 'http://127.0.0.1:4000', pagesOrigin: 'http://localhost:4001', key: 'test' };
const project = { projectId: 'test' };
const identity = 'a'.repeat(64);
const invalidRefs = [null, '3', [7], [-1], [65536], [1.5], [null], [1, 2, 3], [3, 3], Array(1)];
const layer = lane => Object.assign(Array(64).fill(0), { 60: lane });
const scene = [2, 0, 1].map(layer);
const badOptions = [
  { scene: null }, { scene: [] }, { scene: scene.slice(1) }, { scene: [layer(0), ...scene.slice(1)] },
  ...[3, -1, 2.5, NaN].map(lane => ({ scene: [layer(lane), ...scene.slice(1)] })),
  ...[Array(64), Array(63).fill(0), Array(65).fill(0),
    ...[Infinity, 1e40, null, '1'].map(x => Object.assign(layer(2), { 3: x }))].map(row => ({ scene: [row, ...scene.slice(1)] })),
  ...[0, 1.5, -1, 0x80000000, '1', null].flatMap(stream => [{ stream }, { scene, stream }]),
];

function desktop(t, request = async () => {}, effects = false) {
  const mainFrame = { origin: studio.origin };
  const sender = { mainFrame, isDestroyed: () => false };
  const folder = studioFilmFolder(studio, project, sender);
  const frame = { parent: mainFrame, origin: studio.pagesOrigin, url: folder + 'film.html?load=2', isDestroyed: () => false };
  const track = { of: new URL('camera%201.mov', folder).pathname, index: 7, identity };
  const handlers = new Map();
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn), removeHandler: name => handlers.delete(name) };
  const counts = { opened: 0, closed: 0 };
  const previous = process.env.OPENFILM_GPU_EFFECTS;
  if (effects === 'auto') delete process.env.OPENFILM_GPU_EFFECTS;
  else process.env.OPENFILM_GPU_EFFECTS = effects ? '1' : '0';
  let close;
  try {
    close = registerHevcBridge({
      ipcMain, sharedTexture: { sendSharedTexture() {} },
      authorize: event => studioFilmFolder(studio, project, event.sender),
      createNativePreview() {
        counts.opened++;
        return { request, retire: () => { counts.retired = (counts.retired ?? 0) + 1; return true; }, close: () => { counts.closed++; } };
      },
    });
  } finally {
    if (previous === undefined) delete process.env.OPENFILM_GPU_EFFECTS;
    else process.env.OPENFILM_GPU_EFFECTS = previous;
  }
  t.after(close);
  const send = (type, tracks = [track], id = 1, options) =>
    handlers.get('desktop:hevc-preview')({ senderFrame: frame, sender }, { type, tracks, id, ...options });
  return { mainFrame, sender, frame, folder, track, counts, send };
}

test('only the owning Studio project and a direct Film child can negotiate native surfaces', async t => {
  const { sender, mainFrame, frame, folder, send, counts } = desktop(t);
  const original = { ...frame };
  for (const change of [
    { parent: null }, { parent: { parent: mainFrame } }, { detached: true }, { isDestroyed: () => true },
    { origin: 'null' }, { url: folder + 'index.html' }, { url: folder + 'other/film.html' },
    { url: studioFilmFolder(studio, { projectId: 'another' }, sender) + 'film.html' },
    { url: 'http://localhost:42/film.html' }, { url: 'https://example.com/film.html' },
  ]) {
    Object.assign(frame, original, { detached: false }, change);
    assert.equal(await send('probe'), false);
  }
  Object.assign(frame, original);
  mainFrame.origin = 'http://localhost:4000';
  assert.equal(await send('probe'), false);
  mainFrame.origin = studio.origin;
  assert.equal(counts.opened, 0);
  frame.url = folder + 'timelines/a/film.html';
  assert.equal(await send('probe'), true);
  assert.equal(await send('probe'), true);
  assert.equal(counts.opened, 1);
  frame.url = folder + 'timelines/b/film.html';
  assert.equal(await send('decode'), false);
  assert.equal(counts.closed, 1);
});

test('a native request passes only bounded, same-project camera metadata and permits one group at a time', async t => {
  const gate = Promise.withResolvers();
  const calls = [];
  const { send, frame, folder, track, counts } = desktop(t, (...args) => { calls.push(args); return gate.promise; });
  assert.equal(await send('decode'), false);
  assert.equal(await send('probe'), true);
  for (const bad of [
    { of: '//example.com/camera.mov' }, { of: '/p/another/camera.mov' }, { of: track.of + '?cache=1' },
    { of: track.of.replace('camera', '%2e%2e/camera') }, { of: track.of.replace('camera', '%5ccamera') },
    { of: track.of.replace('mov', 'txt') }, { index: -1 }, { index: 65536 }, { index: 0.5 }, { identity: 'wrong' },
  ]) assert.equal(await send('decode', [{ ...track, ...bad }]), false);
  for (const tracks of [[], Array(7).fill(track), [null]]) assert.equal(await send('decode', tracks), false);
  for (const refs of invalidRefs) assert.equal(await send('decode', [{ ...track, refs }]), false);
  const first = send('decode', [{ ...track, filename: 'ignored' }, { ...track, refs: [0, 4095] }]);
  assert.equal(await send('decode', [track], 2), false);
  gate.resolve();
  assert.equal(await first, true);
  assert.equal(calls.length, 1);
  const signal = calls[0][5];
  assert.ok(signal instanceof AbortSignal && !signal.aborted);
  assert.deepEqual(calls[0], [frame, 1, [{ ...track, refs: [] }, { ...track, refs: [0, 4095] }], folder, undefined, signal, undefined, false]);
  await send('close');
  assert.equal(await send('decode'), false);
  assert.equal(counts.closed, 1);
});

test('retiring an idle decoder preserves the authorized session and cannot interrupt a draw', async t => {
  const gate = Promise.withResolvers();
  const { send, counts } = desktop(t, () => gate.promise);
  assert.equal(await send('idle'), false);
  assert.equal(await send('probe'), true);
  const drawing = send('decode');
  assert.equal(await send('idle'), false);
  gate.resolve();
  assert.equal(await drawing, true);
  assert.equal(await send('idle'), true);
  assert.equal(await send('decode'), true);
  assert.deepEqual(counts, { opened: 1, closed: 0, retired: 1 });

  const { post, sent } = child();
  await post('gpu-idle');
  await post('gpu-probe');
  await post('gpu-idle');
  await post('gpu-decode', { id: 21, tracks: [{ of: '/p/test/a.mov', identity, index: 0 }] });
  await post('gpu-idle');
  await post('gpu-cancel', { id: 21 });
  assert.deepEqual(sent.map(o => o.msg.type), ['probe', 'idle', 'decode', 'cancel']);
});

test('a native failure reports fallback without exposing the error, and the same session can be asked again', async t => {
  let fails = 2;
  const { send, counts } = desktop(t, async () => { if (fails-- > 0) throw Error('private helper error'); });
  assert.equal(await send('probe'), true);
  assert.equal(await send('decode'), false);
  assert.equal(await send('decode'), false);
  assert.equal(await send('decode'), true);
  assert.deepEqual(counts, { opened: 1, closed: 0 });
  assert.equal(await send('close'), true);
  assert.equal(counts.closed, 1);
});

test('main validates scene and playback bounds, cancels only the matching request, and retains plain decode on F16 failure', async t => {
  const gate = Promise.withResolvers();
  const calls = [];
  const { send, track, counts } = desktop(t, (...args) => {
    calls.push(args);
    if (args[1] === 8) return gate.promise;
    if (args[1] === 9) throw Error('fp16 unsupported');
  }, true);
  assert.deepEqual(await send('probe'), { gpuEffects: true });
  const tracks = Array(3).fill(track);
  for (const options of badOptions) assert.equal(await send('decode', tracks, 5, options), false);
  assert.equal(await send('decode', tracks.slice(1), 5, { scene: [layer(0), layer(1)] }), false);
  assert.equal(await send('decode', [{ ...track, refs: [1] }, track, track], 5, { scene }), false);
  assert.equal(calls.length, 0);
  const first = send('decode', tracks, 8, { scene, stream: 12 });
  assert.equal(await send('cancel', [], 7), false);
  const [, , , , layers, signal, stream] = calls[0];
  assert.deepEqual(layers, scene);
  assert.equal(stream, 12);
  assert.equal(signal.aborted, false);
  assert.equal(await send('cancel', [], 8), true);
  assert.ok(signal.aborted);
  assert.equal(await send('decode', tracks, 9, { scene }), false);
  gate.reject(Error('stale IPC'));
  assert.equal(await first, false);
  assert.equal(await send('decode', tracks, 10), true);
  assert.deepEqual(counts, { opened: 1, closed: 0 });
});

function child({ nested = false, path = '/p/test/film.html', allowed = true, decoded = allowed } = {}) {
  const sent = [], replies = [], exposed = [], listeners = new Map();
  const top = {};
  const location = new URL(path, studio.pagesOrigin);
  const window = {
    top, parent: nested ? {} : top,
    addEventListener: (type, fn) => listeners.set(type, fn),
    postMessage: (msg, origin, transfer) => replies.push({ msg, origin, transfer }),
  };
  const sharedTexture = { setSharedTextureReceiver(fn) { this.receive = fn; } };
  const electron = {
    sharedTexture,
    contextBridge: { exposeInMainWorld: key => exposed.push(key) },
    ipcRenderer: { async invoke(channel, msg) { sent.push({ channel, msg }); return msg.type === 'decode' ? decoded : allowed; } },
  };
  class VideoFrame {
    constructor(input, init) { this.input = input; Object.assign(this, init); }
    close() { this.closed = true; }
  }
  runInNewContext(preload, {
    process: { platform: 'win32', isMainFrame: false, sandboxed: true, contextIsolated: true },
    require: () => electron, window, location, VideoFrame, setTimeout, clearTimeout,
  });
  const post = (type, data, overrides) => listeners.get('message')?.({
    origin: location.origin, source: window, data: { source: 'openfilm-film', type, ...data }, ...overrides,
  });
  return { post, window, listeners, sharedTexture, replies, exposed, sent };
}

test('subframes never gain Studio IPC, even a Film frame must pass the main-process probe', async () => {
  for (const opts of [{ nested: true }, { path: '/unrelated.html' }]) {
    const { post, sent, exposed } = child(opts);
    await post('gpu-probe');
    assert.deepEqual(exposed, []);
    assert.deepEqual(sent, []);
  }
  const { post, sent, exposed, sharedTexture, replies } = child({ allowed: false });
  await post('gpu-probe', {}, { source: {} });
  await post('gpu-probe', {}, { origin: 'null' });
  assert.deepEqual(sent, []);
  await post('gpu-probe');
  assert.deepEqual(exposed, []);
  assert.equal(sharedTexture.receive, undefined);
  assert.equal(replies[0].msg.type, 'failed');
  assert.deepEqual(sent.map(o => o.channel), ['desktop:hevc-preview']);
});

test('the isolated receiver transfers only matching frames and cleans up stale, failed and successful imports', async () => {
  const { post, sharedTexture, replies, listeners, sent } = child();
  const tracks = [{ of: '/p/test/camera.mov', identity, index: 0 }];
  await post('gpu-probe');
  assert.equal(replies[0].msg.type, 'ready');
  await post('gpu-decode', { id: 1, tracks });
  let released = 0, closed = 0;
  const texture = { getVideoFrame: () => ({ close() { closed++; } }), release() { released++; } };
  const receive = id => sharedTexture.receive({ importedSharedTexture: texture }, { id, lane: 0, pts: 33333, rotation: 90 });
  await receive(0);
  assert.equal(replies.length, 1);
  await receive(1);
  const { msg, origin, transfer } = replies[1];
  assert.equal(origin, studio.pagesOrigin);
  assert.equal(transfer[0], msg.frame);
  assert.deepEqual([msg.source, msg.type, msg.id, msg.lane, msg.slot, msg.frame.timestamp, msg.frame.rotation],
    ['openfilm-gpu', 'picture', 1, 0, 0, 33333, 90]);
  assert.ok(msg.frame.closed);
  assert.equal(closed, 1);
  await post('gpu-decode', { id: 2, tracks });
  texture.getVideoFrame = () => { throw Error('device lost'); };
  await receive(2);
  assert.deepEqual([replies[2].msg.type, replies[2].msg.id], ['failed', 2]);
  listeners.get('pagehide')();
  assert.deepEqual(sent.map(o => o.msg.type), ['probe', 'decode', 'decode', 'close']);
  assert.equal(released, 3);
});

test('reference slots stay with their lane across out-of-order delivery and reject invalid requests before IPC', async () => {
  const { post, sharedTexture, replies, sent } = child();
  await post('gpu-probe');
  const track = { of: '/p/test/camera.mov', identity, index: 7 };
  for (const refs of invalidRefs) {
    await post('gpu-decode', { id: 1, tracks: [{ ...track, refs }] });
    assert.equal(replies.at(-1).msg.type, 'failed');
  }
  assert.equal(sent.length, 1);
  const tracks = [track, { ...track, refs: [2] }, { ...track, refs: [0, 6] }];
  await post('gpu-decode', { id: 2, tracks });
  assert.deepEqual(JSON.parse(JSON.stringify(sent.at(-1).msg.tracks)), [{ ...track, refs: [] }, ...tracks.slice(1)]);
  let released = 0;
  const receive = (id, lane, slot) => sharedTexture.receive({
    importedSharedTexture: { getVideoFrame: () => ({ close() {} }), release() { released++; } },
  }, { id, lane, slot, pts: lane * 100 + slot, rotation: 90 });
  const slots = [[2, 1], [0, 0], [2, 0], [1, 0], [2, 2], [1, 1]];
  for (const [lane, slot] of slots) await receive(2, lane, slot);
  assert.deepEqual(replies.slice(-6).map(({ msg }) => [msg.id, msg.lane, msg.slot, msg.frame.timestamp]),
    slots.map(([lane, slot]) => [2, lane, slot, lane * 100 + slot]));
  // Out-of-range slots must never alias the next or previous lane.
  for (const [lane, slot] of [[0, 3], [1, -1], [0, 1], [7, 0], [1, 1.5]]) {
    await post('gpu-decode', { id: 3, tracks });
    await receive(3, lane, slot);
    assert.equal(replies.at(-1).msg.type, 'failed');
  }
  await post('gpu-decode', { id: 4, tracks });
  await receive(4, 2, 2);
  await receive(4, 2, 2);
  assert.equal(replies.at(-1).msg.type, 'failed');
  assert.equal(released, 13);
});

test('sandbox transfers only lane zero for composite groups, releases cancelled imports and rejects the wrong mode or rotation', async () => {
  const { post, sharedTexture, replies, sent } = child({ allowed: { gpuEffects: true } });
  const tracks = Array(3).fill({ of: '/p/test/clip.mov', identity, index: 2, refs: [1, 0] });
  await post('gpu-probe');
  assert.equal(replies[0].msg.gpuEffects, true);
  for (const options of badOptions) {
    await post('gpu-decode', { id: 1, tracks, ...options });
    assert.equal(replies.at(-1).msg.type, 'failed');
  }
  assert.equal(sent.length, 1);
  const run = id => post('gpu-decode', { id, tracks, scene, stream: 7 });
  await run(2);
  assert.deepEqual(sent.at(-1).msg.scene, scene);
  assert.equal(sent.at(-1).msg.stream, 7);
  await post('gpu-cancel', { id: 99 });
  assert.equal(sent.length, 2);
  await post('gpu-cancel', { id: 2 });
  assert.equal(sent.at(-1).msg.type, 'cancel');
  let releases = 0, frames = 0;
  const receive = (id, slot, overrides) => sharedTexture.receive({
    importedSharedTexture: {
      getVideoFrame() { frames++; return { close() {} }; },
      release() { releases++; },
    },
  }, { id, lane: 0, slot, pts: slot + 1, composite: true, rotation: 0, ...overrides });
  await run(3);
  await receive(2, 1);
  for (const slot of [1, 2, 0]) await receive(3, slot);
  assert.deepEqual(replies.slice(-3).map(({ msg }) => [msg.id, msg.lane, msg.slot, msg.composite, msg.frame.rotation]),
    [[3, 0, 1, true, 0], [3, 0, 2, true, 0], [3, 0, 0, true, 0]]);
  for (const overrides of [{ lane: 1 }, { rotation: 90 }, { composite: false }]) {
    await run(4);
    await receive(4, 0, overrides);
    assert.equal(replies.at(-1).msg.type, 'failed');
  }
  await post('gpu-decode', { id: 5, tracks });
  await receive(5, 0);
  assert.equal(replies.at(-1).msg.type, 'failed');
  assert.equal(frames, 3);
  assert.equal(releases, 8);
});

test('automatic GPU composition requires a supported display and a marked float scene', async t => {
  const { send, track } = desktop(t, async () => {}, 'auto');
  const tracks = Array(3).fill(track);
  const allowed = await send('probe');
  assert.deepEqual(allowed, { gpuEffects: true, standardDisplayOnly: true });
  assert.equal(await send('decode', tracks, 1, { scene }), false);
  const desktopScene = scene.map(row => row.slice());
  desktopScene[0][63] = 1;
  assert.equal(await send('decode', tracks, 2, { scene: desktopScene }), true);
  for (const [high, wide] of [[false, false], [true, false], [false, true]]) {
    const { post, window, replies, sent } = child({ allowed });
    window.matchMedia = query => ({ matches: query.includes('standard') || query.includes('srgb') || (query.includes('high') ? high : wide) });
    await post('gpu-probe');
    assert.equal(replies[0].msg.gpuEffects, !(high || wide));
    await post('gpu-decode', { id: 5, tracks, scene });
    assert.equal(replies.at(-1).msg.type, 'failed');
    await post('gpu-decode', { id: 6, tracks, scene: desktopScene });
    assert.equal(sent.length, high || wide ? 1 : 2);
    if (!high && !wide) await post('gpu-cancel', { id: 6 });
  }
});

test('an explicit P010 preference rejects compositor requests at both boundaries', async t => {
  const { send, track } = desktop(t);
  const tracks = Array(3).fill(track);
  assert.equal(await send('probe'), true);
  assert.equal(await send('decode', tracks, 1, { scene, gpuEffects: true }), false);
  assert.equal(await send('decode', tracks, 2, { scene, stream: 1 }), false);
  assert.equal(await send('decode', tracks, 3), true);
  const { post, replies, sent } = child();
  await post('gpu-probe', { gpuEffects: true });
  assert.equal(replies[0].msg.gpuEffects, false);
  await post('gpu-decode', { id: 4, tracks, scene, gpuEffects: true });
  assert.equal(replies.at(-1).msg.type, 'failed');
  assert.equal(sent.length, 1);
});

test('P010 streaming admits only 3–6 matching one or two-frame cameras without enabling effects', async t => {
  const calls = [];
  const { send, track } = desktop(t, (...args) => { calls.push(args); });
  const { post, sent, replies, sharedTexture } = child();
  await send('probe');
  await post('gpu-probe');
  const pair = { ...track, refs: [8] };
  for (const tracks of [Array(2).fill(pair), [track, pair, pair], Array(3).fill({ ...track, refs: [8, 9] })]) {
    assert.equal(await send('decode', tracks, 1, { stream: 2 }), false);
    await post('gpu-decode', { id: 1, tracks, stream: 2 });
    assert.equal(replies.at(-1).msg.type, 'failed');
  }
  assert.equal(calls.length, 0);
  assert.equal(sent.length, 1);
  const tracks = Array(6).fill(pair);
  assert.equal(await send('decode', tracks, 2, { stream: 2 }), true);
  assert.equal(calls[0][4], undefined);
  assert.equal(calls[0][6], 2);
  await post('gpu-decode', { id: 2, tracks, stream: 2 });
  assert.equal(sent.at(-1).msg.stream, 2);
  assert.ok(!('scene' in sent.at(-1).msg));
  for (let lane = 5; lane >= 0; lane--) for (const slot of [1, 0]) {
    await sharedTexture.receive({
      importedSharedTexture: { getVideoFrame: () => ({ close() {} }), release() {} },
    }, { id: 2, lane, slot, pts: 500 + slot, rotation: 90 });
    const msg = replies.at(-1).msg;
    assert.deepEqual([msg.type, msg.lane, msg.slot, msg.composite, msg.frame.rotation],
      ['picture', lane, slot, undefined, 90]);
  }
  await post('gpu-decode', { id: 3, tracks: Array(3).fill(track), stream: 2 });
  assert.equal(sent.at(-1).msg.id, 3);
  await post('gpu-cancel', { id: 3 });
});

test('only non-stream compositing can use slots 3–7, and lane 1 cannot alias lane 0 slot 3', async t => {
  const calls = [];
  const { send, track } = desktop(t, (...args) => calls.push(args), true);
  const tracks = Array(3).fill({ ...track, refs: [3, 2, 4, 1, 5, 0, 6] });
  const { post, replies, sent, sharedTexture } = child({ allowed: { gpuEffects: true } });
  await send('probe');
  await post('gpu-probe');
  const tooMany = tracks.map(t => ({ ...t, refs: [...t.refs, 8] }));
  for (const [rows, options] of [[tracks, {}], [tracks, { scene, stream: 1 }], [tooMany, { scene }]]) {
    assert.equal(await send('decode', rows, 1, options), false);
    await post('gpu-decode', { id: 1, tracks: rows, ...options });
    assert.equal(replies.at(-1).msg.type, 'failed');
  }
  assert.equal(sent.length, 1);
  assert.equal(await send('decode', tracks, 2, { scene }), true);
  assert.equal(calls[0][7], false);
  await post('gpu-decode', { id: 2, tracks, scene });
  const receive = (id, lane, slot) => sharedTexture.receive({
    importedSharedTexture: { getVideoFrame: () => ({ close() {} }), release() {} },
  }, { id, lane, slot, pts: slot, composite: true, rotation: 0 });
  await receive(2, 1, 0);
  assert.equal(replies.at(-1).msg.type, 'failed');
  await post('gpu-decode', { id: 3, tracks, scene });
  const slots = [7, 3, 2, 1, 0, 4, 5, 6];
  for (const slot of slots) await receive(3, 0, slot);
  assert.deepEqual(replies.slice(-8).map(r => r.msg.slot), slots);
  assert.ok(replies.slice(-8).every(r => !('early' in r.msg)));
});

test('a capacity refusal is retryable only for a multi-picture composite seek', async t => {
  const { send, track } = desktop(t, () => 'pressure', true);
  await send('probe');
  const tracks = Array(3).fill({ ...track, refs: [1] });
  assert.equal(await send('decode', tracks, 3, { scene }), 'pressure');
  assert.equal(await send('decode', tracks, 4, { scene, stream: 5 }), false);
  assert.equal(await send('decode', tracks, 5), false);
  assert.equal(await send('decode', Array(3).fill(track), 6, { scene }), false);

  const { post, replies, sent } = child({ allowed: { gpuEffects: true }, decoded: 'pressure' });
  await post('gpu-probe');
  await post('gpu-decode', { id: 4, tracks, scene });
  assert.equal(replies.at(-1).msg.type, 'pressure');
  assert.equal(replies.at(-1).msg.id, 4);
  await post('gpu-decode', { id: 5, tracks: Array(3).fill(track), scene });
  assert.equal(sent.at(-1).msg.type, 'decode');
  assert.equal(sent.at(-1).msg.id, 5);
});

test('only an explicit early target consumer enables a checkpoint on a 4–8 picture drag', async t => {
  const calls = [];
  const { send, track } = desktop(t, (...args) => calls.push(args), true);
  const { post, sent } = child({ allowed: { gpuEffects: true } });
  await send('probe');
  await post('gpu-probe');
  for (const [n, options, enabled] of [
    [4, { scene }, false],
    [4, { scene, early: false }, false],
    [4, { scene, early: 'true' }, false],
    [4, { scene, early: 1 }, false],
    [3, { scene, early: true }, false],
    [3, { scene, stream: 1, early: true }, false],
    [2, { early: true }, false],
    [4, { scene, early: true }, true],
    [8, { scene, early: true }, true],
  ]) {
    const id = calls.length + 1;
    const tracks = Array(3).fill({ ...track, refs: Array.from({ length: n - 1 }, (_, i) => i) });
    assert.equal(await send('decode', tracks, id, options), true);
    assert.equal(calls.at(-1)[7], enabled);
    await post('gpu-decode', { id, tracks, ...options });
    assert.equal(sent.at(-1).msg.type, 'decode');
    assert.equal(sent.at(-1).msg.early, enabled || undefined);
    await post('gpu-cancel', { id });
  }
});

test('early metadata is valid only for the active opted-in composite target', async () => {
  const { post, replies, sharedTexture } = child({ allowed: { gpuEffects: true } });
  const tracks = Array(3).fill({ of: '/p/test/clip.mov', identity, index: 7, refs: [3, 2, 1] });
  await post('gpu-probe');
  let releases = 0, frames = 0;
  const receive = (id, slot, early) => sharedTexture.receive({
    importedSharedTexture: {
      getVideoFrame() { frames++; return { close() {} }; },
      release() { releases++; },
    },
  }, { id, lane: 0, slot, pts: 1000 + slot, composite: true, rotation: 0, early });
  await post('gpu-decode', { id: 1, tracks, scene, early: true });
  await post('gpu-cancel', { id: 1 });
  await post('gpu-decode', { id: 2, tracks, scene, early: true });
  await receive(1, 0, true);
  assert.equal(replies.length, 1);
  await receive(2, 0, true);
  for (const slot of [3, 1, 2]) await receive(2, slot);
  assert.deepEqual(replies.slice(1).map(({ msg }) => [msg.id, msg.slot, msg.early]), [
    [2, 0, true], [2, 3, undefined], [2, 1, undefined], [2, 2, undefined],
  ]);
  for (const [id, optIn, slot, marker] of [
    [3, undefined, 0, true], [4, true, 1, true], [5, true, 0, 1], [6, true, undefined, true],
  ]) {
    await post('gpu-decode', { id, tracks, scene, early: optIn });
    await receive(id, slot, marker);
    assert.deepEqual([replies.at(-1).msg.type, replies.at(-1).msg.id], ['failed', id]);
  }
  assert.equal(frames, 4);
  assert.equal(releases, 9);
});

test('the isolated preload and the project bridge preserve global HEVC ordinals only below 65536', async t => {
  let checked;
  const { send, track } = desktop(t, (_frame, _id, tracks) => { checked = tracks; });
  const { post, sent, listeners, replies } = child();
  t.after(() => listeners.get('pagehide')());
  await post('gpu-probe');
  assert.equal(await send('probe'), true);
  for (const invalid of [{ index: 65536 }, { index: 0, refs: [65536] }]) {
    const tracks = [{ ...track, ...invalid }];
    await post('gpu-decode', { id: 1, tracks });
    assert.equal(replies.at(-1).msg.type, 'failed');
    assert.equal(await send('decode', tracks), false);
  }
  assert.equal(sent.length, 1);
  const tracks = [{ ...track, index: 65535, refs: [4096, 65534] }];
  await post('gpu-decode', { id: 2, tracks });
  const message = structuredClone(sent.at(-1).msg);
  assert.deepEqual(message.tracks, tracks);
  assert.equal(await send('decode', message.tracks, message.id), true);
  assert.deepEqual(checked, tracks);
});
