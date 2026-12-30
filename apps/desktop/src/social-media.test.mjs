import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { ffmpegOnPath } from './ffmpeg-runtime.mjs';
import { iconSize } from './browser-policy.mjs';
import { registerSocialMediaIpc } from './social-media.mjs';
import { creatorPages } from 'openfilm/kernel/social-profiles';

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'of-social-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const path = join(dataDir, 'test 片.mp4');
  const other = join(dataDir, 'other.mov');
  await writeFile(path, 'movie');
  await writeFile(other, 'other');
  const source = { projectId: 'one_project', jobId: '1234567890ab', path, name: 'Test film', finishedAt: Date.now() };
  const job = { project: source.projectId, id: source.jobId, status: 'done', kind: 'video', outputs: [path], bytes: 5, name: source.name, finishedAt: source.finishedAt };
  const options = {
    dataDir, env: process.env, fromPage: event => event.trusted,
    studioApi: async url => {
      assert.equal(url, '/api/plugins/film/projects/one_project/exports?view=history');
      return { exports: [job, { ...job, id: 'failed', status: 'failed' }, { ...job, id: 'audio', kind: 'audio' },
        { ...job, id: 'part', ask: { clip: 'animation' } }, { ...job, id: 'png', outputs: ['frames.zip'] },
        { ...job, id: 'other', project: 'other-project' }, { ...job, id: 'running', status: 'running' }] };
    },
    windowOf: () => null,
    dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [other] }) },
    shell: { openExternal: async url => { opened.push(url); } },
    app: Object.assign(new EventEmitter(), { getFileIcon: async () => 'icon', getPath: () => dataDir }),
  };
  const opened = [];
  const dragged = [];
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false, startDrag: item => dragged.push(item) });
  function desktop() {
    const handlers = new Map();
    const register = (name, fn) => handlers.set(name, fn);
    registerSocialMediaIpc({ ...options, ipcMain: { handle: register, on: register } });
    return (name, arg, trusted = true, frame = sender) => handlers.get('desktop:social:' + name)({ sender: frame, trusted }, arg);
  }
  return { source, other, desktop, opened, dragged, options, job, sender };
}

test('social: the main process checks the video against its own completed export, never a renderer-supplied file', async t => {
  const { source, other, desktop, dragged, job } = await fixture(t);
  const call = desktop();
  assert.deepEqual(await call('recent', source.projectId), [source]);
  assert.deepEqual(await call('recent', '../exports'), []);
  assert.deepEqual(await call('recent', source.projectId, false), []);
  for (const change of [{ path: other }, { jobId: 'audio' }, { jobId: 'running' }, { finishedAt: 0 }]) {
    assert.equal(await call('authorize-export', { ...source, ...change }), null);
  }
  assert.equal(await call('authorize-export', source, false), null);
  await call('drag-video', source.path);
  assert.deepEqual(dragged, []);
  assert.deepEqual(await call('authorize-export', { ...source, name: 'spoofed name' }), source);
  await desktop()('drag-video', source.path);
  assert.deepEqual(dragged, [{ file: source.path, icon: 'icon' }]);
  job.bytes = 22;
  assert.equal(await call('authorize-export', source), null);
  await rename(other, source.path); // same number of bytes, different file
  await desktop()('drag-video', source.path);
  assert.equal(dragged.length, 1);
});

test('social: only a trusted single file dropped on the picker grants the actual file once', async t => {
  const { desktop, other, source, dragged } = await fixture(t);
  const call = desktop();
  const file = {};
  const listeners = {};
  class Element { closest(selector) { return selector === '[data-social-picker]'; } }
  let native;
  vm.runInNewContext(await readFile(new URL('./preload.cjs', import.meta.url), 'utf8'), {
    process: { isMainFrame: true }, Element, setTimeout,
    addEventListener: (event, fn) => { listeners[event] = fn; },
    require: () => ({
      contextBridge: { exposeInMainWorld: (_name, obj) => { native = obj; } },
      webUtils: { getPathForFile: f => f === file ? other : '' },
      ipcRenderer: { invoke: (channel, arg) => call(channel.slice('desktop:social:'.length), arg) },
    }),
  });
  const drop = (files, isTrusted = true, target = new Element()) => listeners.drop({ isTrusted, target, dataTransfer: { files } });
  assert.equal(await call('drop-video', other, false), null);
  for (const args of [[[file], false], [[file], true, {}], [[file, file]], [[{}]]]) {
    drop(...args);
    assert.equal(await native.social.takeDroppedVideo(other), null);
  }
  drop([file]);
  await new Promise(resolve => setTimeout(resolve, 5));
  assert.equal(await native.social.takeDroppedVideo(), null);
  drop([file]);
  assert.equal(await native.social.takeDroppedVideo(source.path), other);
  assert.equal(await native.social.takeDroppedVideo(), null);
  await call('drag-video', source.path);
  await call('drag-video', other);
  assert.deepEqual(dragged, [{ file: other, icon: 'icon' }]);
});

test('social: a native selection survives a restart and cannot be reused for a replaced file', async t => {
  const { source, other, desktop, dragged, options } = await fixture(t);
  assert.equal(await desktop()('pick-video', null, false), null);
  assert.equal(await desktop()('pick-video'), other);
  const call = desktop();
  await call('drag-video', other, false);
  await call('drag-video', source.path);
  await call('drag-video', other);
  assert.deepEqual(dragged, [{ file: other, icon: 'icon' }]);
  await writeFile(other, 'changed');
  await call('drag-video', other);
  assert.equal(dragged.length, 1);
  options.dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [other] });
  assert.equal(await call('pick-video'), null);
  if (process.platform !== 'win32') {
    await rm(other);
    await symlink(source.path, other);
    options.dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [other] });
    assert.equal(await call('pick-video'), null);
  }
});

test('social: old receipts still work and new receipts catch same-size edits with a restored mtime', async t => {
  const { desktop, options, other, dragged } = await fixture(t);
  const call = desktop();
  const time = new Date(1_700_000_000_000);
  await utimes(other, time, time);
  await call('pick-video');
  const hash = text => createHash('sha256').update(text).digest('hex');
  const receipt = join(options.dataDir, 'social-video-grants', hash(other));
  const s = await stat(other, { bigint: true });
  const legacy = hash(JSON.stringify([other, ...[s.dev, s.ino, s.birthtimeNs, s.mtimeNs, s.size].map(String)]));
  assert.notEqual(await readFile(receipt, 'utf8'), legacy);
  await writeFile(receipt, legacy);
  await call('drag-video', other);
  assert.equal(dragged.length, 1);
  await call('pick-video');
  await writeFile(other, 'edits');
  await utimes(other, time, time);
  const current = await stat(other, { bigint: true });
  assert.deepEqual([current.size, current.mtimeNs], [s.size, s.mtimeNs]);
  if (current.ctimeNs !== s.ctimeNs) {
    await call('drag-video', other);
    assert.equal(dragged.length, 1);
  }
});

test('social: a cover drag accepts a bounded, decoded JPEG only and removes its private files on quit', async t => {
  const { desktop, options, dragged, source } = await fixture(t);
  const prefix = 'data:image/jpeg;base64,';
  // Locally generated, solid blue 16 x 16 JPEG.
  const jpeg = '/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjI4LjEwMgD/2wBDAAgGBgcGBwgICAgICAkJCQoKCgkJCQkKCgoKCgoMDAwKCgoKCgoKDAwMDA0ODQ0NDA0ODg8PDxISEREVFRUZGR//xABMAAEBAAAAAAAAAAAAAAAAAAAABwEBAQAAAAAAAAAAAAAAAAAABQcQAQAAAAAAAAAAAAAAAAAAAAARAQAAAAAAAAAAAAAAAAAAAAD/wAARCAAQABADASIAAhEAAxEA/9oADAMBAAIRAxEAPwCOAL+Kf//Z';
  const valid = prefix + jpeg;
  const tooWide = Buffer.from(jpeg, 'base64');
  tooWide.writeUInt16BE(1601, tooWide.indexOf(Buffer.from([0xff, 0xc0])) + 7);
  let decodes = 0;
  options.nativeImage = { createFromBuffer(bytes) {
    decodes++;
    return { isEmpty: () => bytes.toString('base64') !== jpeg, getSize: () => ({ width: 16, height: 16 }) };
  } };
  const call = desktop();
  call('drag-cover', valid, false);
  for (const invalid of [source.path, { path: source.path }, 'data:image/png;base64,' + jpeg,
    prefix + tooWide.toString('base64'), prefix + 'A'.repeat(440_000), valid + '!', valid.slice(0, -4)]) {
    call('drag-cover', invalid);
  }
  assert.equal(decodes, 0);
  call('drag-cover', valid.replace('AL+K', 'AAAK')); // the decoder rejects it
  assert.equal(decodes, 1);
  assert.equal(dragged.length, 0);
  call('drag-cover', valid);
  call('drag-cover', valid);
  assert.equal(dragged.length, 2);
  assert.notEqual(dragged[0].file, dragged[1].file);
  for (const { file } of dragged) {
    assert.ok(file.startsWith(join(options.dataDir, 'openfilm-cover-')));
    assert.match(file, /[\\/]cover\.jpg$/);
    assert.deepEqual(await readFile(file), Buffer.from(jpeg, 'base64'));
    if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o077, 0);
  }
  options.app.emit('will-quit');
  assert.deepEqual((await readdir(options.dataDir)).filter(name => name.startsWith('openfilm-cover-')), []);
  assert.equal(await readFile(source.path, 'utf8'), 'movie');
});

test('social: external browser fallback allows only fixed creator pages and propagates failed launches', async t => {
  const { desktop, opened, options } = await fixture(t);
  const call = desktop();
  const good = 'https://creator.xiaohongshu.com/publish/publish';
  for (const url of ['file:///tmp', 'http://creator.douyin.com/', 'https://member.bilibili.com.evil.test',
    'https://cp.kuaishou.com:8443/', 'https://x@channels.weixin.qq.com/', 'bad']) await assert.rejects(call('open', url));
  await assert.rejects(call('open', good, false));
  await call('open', good);
  assert.deepEqual(opened, [good]);
  options.shell.openExternal = async () => { throw new Error('unavailable'); };
  await assert.rejects(call('open', good), /unavailable/);
});

test('social: all creator entry points are usable, without granting access to the rest of a shared host', async t => {
  const { desktop, opened } = await fixture(t);
  const call = desktop();
  assert.equal(Object.keys(creatorPages).length, 13);
  for (const { homeUrl, uploadPath, managementUrl } of Object.values(creatorPages)) {
    for (const url of [homeUrl, homeUrl + uploadPath, managementUrl]) {
      assert.equal(new URL(url).protocol, 'https:');
      await call('open', url);
      assert.equal(opened.at(-1), url);
      await assert.rejects(call('open', url, false));
      await assert.rejects(call('open', url + '#redirect'));
      await assert.rejects(call('open', url + '?next=https://example.org'));
    }
    await assert.rejects(call('open', homeUrl + 'redirect'));
  }
  assert.equal(opened.length, 39);
});

test('social: inspect and frame decode a real selected clip, with no access before or after replacement',
  { skip: !ffmpegOnPath(process.env.PATH) }, async t => {
    const { other, desktop } = await fixture(t);
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=1:r=12', '-c:v', 'mpeg4', other]);
    const frame = { path: other, seconds: 0.25 };
    const call = desktop();
    assert.equal(await call('inspect', other), null);
    assert.equal(await call('frame', frame), null);
    assert.equal(await call('pick-video'), other);
    const replay = desktop();
    const { bytes, modified, duration, width, height, codec, stamp } = await replay('inspect', other);
    assert.ok(bytes > 0 && modified > 0 && duration === 1);
    assert.deepEqual([width, height, codec], [320, 180, 'mpeg4']);
    assert.match(stamp, /^[a-f0-9]{64}$/);
    assert.match(await replay('frame', frame), /^data:image\/jpeg;base64,\/9j\//);
    assert.match(await replay('frame', { ...frame, seconds: 0.99 }), /^data:image\/jpeg;base64,\/9j\//);
    assert.equal(await replay('frame', frame, false), null);
    assert.equal(await replay('frame', { ...frame, seconds: -1 }), null);
    await writeFile(other, 'different');
    assert.equal(await replay('inspect', other), null);
    assert.equal(await replay('frame', frame), null);
  });

const realMedia = { skip: !ffmpegOnPath(process.env.PATH), timeout: 45_000 };
function makeClip(path, duration = 1) {
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:d=' + duration + ':r=12',
    '-c:v', 'mpeg4', path]);
}

test('social: displayed size follows the rotation matrix, including in derived copies', realMedia, async t => {
  const { source, other, desktop } = await fixture(t);
  makeClip(source.path);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-display_rotation', '90', '-i', source.path, '-c', 'copy', other]);
  const call = desktop();
  assert.equal(await call('pick-video'), other);
  const info = await call('inspect', other);
  assert.deepEqual([info.width, info.height], [180, 320]);
  const output = await call('derive', { requestId: randomUUID(), source: { ...info, path: other }, frame: '4:5', fill: 'cover' });
  assert.deepEqual([output?.width, output?.height], [1080, 1350]);
});

test('social: fixed-size copies from a completed export honor non-square pixels and leave the original intact', realMedia, async t => {
  const { source, desktop, job } = await fixture(t);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'color=c=blue:s=240x180:d=1:r=12',
    '-vf', 'setsar=4/3', '-c:v', 'mpeg4', source.path]);
  const bytes = await readFile(source.path);
  job.bytes = bytes.length;
  const call = desktop();
  assert.equal(await call('inspect', source.path), null);
  const approved = await call('authorize-export', source);
  const video = { ...approved, ...await call('inspect', approved.path) };
  assert.deepEqual([video.width, video.height], [320, 180]);
  const still = await call('frame', { path: video.path, seconds: 0 });
  assert.equal(iconSize(Buffer.from(still.split(',')[1], 'base64')), 320);
  for (const [frame, width, height] of [['16:9', 1920, 1080], ['3:4', 1080, 1440], ['1:1', 1080, 1080]]) {
    const output = await call('derive', { requestId: randomUUID(), source: video, frame, fill: 'contain' });
    assert.deepEqual([output?.width, output?.height, output?.codec], [width, height, 'h264']);
    assert.ok(!output.projectId && !output.jobId);
    assert.notEqual(output.path, video.path);
  }
  assert.deepEqual(await readFile(source.path), bytes);
});

test('social: derive uses only approved input and fixed delivery frames, validates cache identity and grants', realMedia, async t => {
  const { other, desktop, source, dragged, sender } = await fixture(t);
  makeClip(other);
  const original = await readFile(other);
  const call = desktop();
  assert.equal(await call('pick-video'), other);
  const info = { ...await call('inspect', other), path: other };
  const req = { source: info, frame: '9:16', fill: 'contain' };
  const ask = (patch = {}, target = call) => target('derive', { requestId: randomUUID(), ...req, ...patch });
  for (const patch of [{ frame: '1:999999' }, { fill: 'pad=foo' }, { requestId: 'bad' }, { source: null },
    ...[{ path: source.path }, { bytes: 1 }, { modified: 0 }, { stamp: 'other' }].map(change => ({ source: { ...info, ...change } }))]) {
    assert.equal(await ask(patch), null);
  }
  assert.equal(await call('derive', { ...req, requestId: randomUUID() }, false), null);
  const [first, second] = await Promise.all([ask(), ask()]);
  assert.deepEqual([first?.width, first?.height, first?.codec, first?.duration], [1080, 1920, 'h264', 1]);
  assert.deepEqual(first, second);
  assert.deepEqual(await ask({}, desktop()), first);
  assert.notEqual(first.path, other);
  assert.deepEqual(await readFile(other), original);
  if (process.platform !== 'win32') assert.equal((await stat(first.path)).mode & 0o077, 0);
  assert.match(await call('frame', { path: first.path, seconds: 0 }), /^data:image\/jpeg;base64,/);
  await call('drag-video', { ...first, stamp: 'stale' });
  await call('drag-video', { ...first, bytes: first.bytes + 1 });
  assert.deepEqual(dragged, []);
  await call('drag-video', first);
  assert.equal(dragged[0].file, first.path);
  const crop = await ask({ fill: 'cover' });
  assert.notEqual(crop.path, first.path);
  assert.notDeepEqual(await readFile(crop.path), await readFile(first.path));
  await writeFile(first.path, 'replaced');
  assert.equal(await call('inspect', first.path), null);
  const repaired = await ask();
  assert.ok(repaired && repaired.path !== first.path);
  assert.equal(await readFile(first.path, 'utf8'), 'replaced');
  await writeFile(other, 'changed original');
  assert.equal(await ask(), null);
  assert.ok(await call('inspect', repaired.path));
  assert.equal(sender.listenerCount('did-navigate'), 0);
  assert.equal(sender.listenerCount('destroyed'), 0);
});

test('social: cancellation is scoped, stops a running encode and clears unfinished files', realMedia, async t => {
  const { other, desktop, options, sender } = await fixture(t);
  makeClip(other, 30);
  const call = desktop();
  await call('pick-video');
  const req = { requestId: randomUUID(), source: { ...await call('inspect', other), path: other }, frame: '16:9', fill: 'contain' };
  const active = call('derive', req);
  assert.equal(await call('derive', req), null);
  const waitingId = randomUUID();
  const queued = call('derive', { ...req, requestId: waitingId });
  await call('cancel-derive', waitingId);
  assert.equal(await queued, null);
  await call('cancel-derive', req.requestId, true, new EventEmitter());
  await call('cancel-derive', req.requestId, false);
  const root = join(options.dataDir, 'social-video-variants');
  const contents = () => readdir(root, { recursive: true }).catch(() => []);
  for (let i = 0; i < 500; i++) {
    if ((await contents()).some(file => file.endsWith('building.tmp'))) break;
    await new Promise(done => setTimeout(done, 10));
  }
  assert.ok((await contents()).some(file => file.endsWith('building.tmp')));
  await call('cancel-derive', req.requestId);
  assert.equal(await active, null);
  assert.ok((await contents()).every(file => !file.includes('copy-')));
  const leaving = call('derive', { ...req, requestId: randomUUID() });
  sender.emit('did-navigate');
  assert.equal(await leaving, null);
  assert.equal(sender.listenerCount('destroyed'), 0);
});
