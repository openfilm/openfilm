import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { registerHevcBridge, studioFilmFolder } from './hevc-bridge.mjs';

const preload = readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8');
const studio = { origin: 'http://127.0.0.1:4000', pagesOrigin: 'http://localhost:4001', key: 'test' };
const project = { projectId: 'test' };
const identity = 'a'.repeat(64);
const invalidRefs = [null, '3', [7], [-1], [4096], [1.5], [null], [1, 2, 3], [3, 3], Array(1)];

function desktop(t, request = async () => {}) {
  const mainFrame = { origin: studio.origin };
  const sender = { mainFrame, isDestroyed: () => false };
  const folder = studioFilmFolder(studio, project, sender);
  const frame = { parent: mainFrame, origin: studio.pagesOrigin, url: folder + 'film.html?load=2', isDestroyed: () => false };
  const track = { of: new URL('camera%201.mov', folder).pathname, index: 7, identity };
  const handlers = new Map();
  const ipcMain = { handle: (name, fn) => handlers.set(name, fn), removeHandler: name => handlers.delete(name) };
  const counts = { opened: 0, closed: 0 };
  const close = registerHevcBridge({
    ipcMain, sharedTexture: { sendSharedTexture() {} },
    authorize: event => studioFilmFolder(studio, project, event.sender),
    createNativePreview() {
      counts.opened++;
      return { request, close: () => { counts.closed++; } };
    },
  });
  t.after(close);
  const send = (type, tracks = [track], id = 1) =>
    handlers.get('desktop:hevc-preview')({ senderFrame: frame, sender }, { type, tracks, id });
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
    { of: track.of.replace('mov', 'txt') }, { index: -1 }, { index: 4096 }, { index: 0.5 }, { identity: 'wrong' },
  ]) assert.equal(await send('decode', [{ ...track, ...bad }]), false);
  for (const tracks of [[], Array(7).fill(track), [null]]) assert.equal(await send('decode', tracks), false);
  for (const refs of invalidRefs) assert.equal(await send('decode', [{ ...track, refs }]), false);
  const first = send('decode', [{ ...track, filename: 'ignored' }, { ...track, refs: [0, 4095] }]);
  assert.equal(await send('decode', [track], 2), false);
  gate.resolve();
  assert.equal(await first, true);
  assert.deepEqual(calls, [[frame, 1, [{ ...track, refs: [] }, { ...track, refs: [0, 4095] }], folder]]);
  await send('close');
  assert.equal(await send('decode'), false);
  assert.equal(counts.closed, 1);
});

test('native failures release the session and report fallback without exposing the error', async t => {
  const { send, counts } = desktop(t, () => { throw Error('private helper error'); });
  assert.equal(await send('probe'), true);
  assert.equal(await send('decode'), false);
  assert.equal(await send('decode'), false);
  assert.equal(counts.closed, 1);
});

function child({ nested = false, path = '/p/test/film.html', allowed = true } = {}) {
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
    ipcRenderer: { async invoke(channel, msg) { sent.push({ channel, msg }); return allowed; } },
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
