import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, readdir, rename, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { ffmpegOnPath } from './ffmpeg-runtime.mjs';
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
  const sender = { isDestroyed: () => false, startDrag: item => dragged.push(item) };
  function desktop() {
    const handlers = new Map();
    const register = (name, fn) => handlers.set(name, fn);
    registerSocialMediaIpc({ ...options, ipcMain: { handle: register, on: register } });
    return (name, arg, trusted = true) => handlers.get('desktop:social:' + name)({ sender, trusted }, arg);
  }
  return { source, other, desktop, opened, dragged, options, job };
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
    const { bytes, modified, duration } = await replay('inspect', other);
    assert.ok(bytes > 0 && modified > 0 && duration === 1);
    assert.match(await replay('frame', frame), /^data:image\/jpeg;base64,\/9j\//);
    assert.match(await replay('frame', { ...frame, seconds: 0.99 }), /^data:image\/jpeg;base64,\/9j\//);
    assert.equal(await replay('frame', frame, false), null);
    assert.equal(await replay('frame', { ...frame, seconds: -1 }), null);
    await writeFile(other, 'different');
    assert.equal(await replay('inspect', other), null);
    assert.equal(await replay('frame', frame), null);
  });
