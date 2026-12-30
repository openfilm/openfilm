import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { getEventListeners } from 'node:events';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { projectsServer } from 'openfilm/kernel/server/pages';
import { sampleRevision } from './avc-samples.mjs';
import { avcPreviewIndexes } from './avc-preview-index.mjs';
import { readWindow } from './hevc-preview-playback.mjs';

async function temporary(t) {
  const root = await mkdtemp(join(tmpdir(), 'openfilm-avc-preview-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

async function fixture(t) {
  const root = await temporary(t);
  const file = join(root, 'clip.mp4');
  await writeFile(file, Buffer.alloc(4096));
  const samples = Array.from({ length: 60 }, (_, i) => ({
    key: i % 30 === 0, pts: i * 33333, offset: 64 + i * 32, size: 32,
  }));
  return { file, track: { samples, width: 3840, height: 2160, limited709: true,
    codec: 'avc1.640033', description: 'AAAA', revision: sampleRevision(await stat(file)) } };
}

test('AVC preview declines unverifiable GOPs, short proxies, unsupported colour and excessive metadata', async t => {
  const { file, track } = await fixture(t);
  const replace = (n, change) => track.samples.map((p, i) => i === n ? { ...p, ...change } : p);
  for (const overrides of [
    { width: 1920, height: 1080 }, { limited709: false }, { revision: 'stale' },
    { samples: track.samples.map(s => ({ ...s, key: true })) },
    { samples: replace(29, { pts: track.samples[31].pts + 1 }) },
    { samples: replace(31, { pts: track.samples[30].pts - 1 }) },
    { samples: replace(10, { size: 13 * 1024 ** 2 }) },
    { description: 'A'.repeat(65537) }, { samples: Array(20001).fill(track.samples[0]) },
  ]) {
    assert.equal(await avcPreviewIndexes(async () => ({ ...track, ...overrides }))(file), null);
  }
});

test('overlapping clips share one AVC index until replacement and cancellation releases just its own reader', async t => {
  const { file, track } = await fixture(t);
  const gate = Promise.withResolvers();
  let loads = 0, shared;
  const get = avcPreviewIndexes(async (_, signal) => {
    loads++;
    shared = signal;
    return gate.promise;
  });
  const a = new AbortController(), b = new AbortController();
  const first = get(file, a.signal), second = get(file, b.signal);
  const both = () => [a, b].every(c => getEventListeners(c.signal, 'abort').length);
  const deadline = Date.now() + 5000;
  while (!both() && Date.now() < deadline) await setImmediate();
  assert.ok(both());
  assert.equal(loads, 1);
  a.abort();
  assert.equal(await first, null);
  assert.equal(shared.aborted, false);
  gate.resolve(track);
  const json = await second;
  assert.equal(JSON.parse(json).packets[31].start, 30);
  assert.equal(getEventListeners(b.signal, 'abort').length, 0);
  assert.equal(await get(file), json);
  assert.equal(loads, 1);
  await writeFile(file, Buffer.alloc(4097));
  assert.equal(await get(file), null);
  assert.equal(loads, 2);
});

test('four distinct AVC builds occupy all slots until their reads finish', { timeout: 5000 }, async t => {
  const root = await temporary(t);
  const gate = Promise.withResolvers();
  let loads = 0;
  const get = avcPreviewIndexes(async () => { loads++; return gate.promise; });
  const files = Array.from({ length: 5 }, (_, i) => join(root, i + '.mp4'));
  await Promise.all(files.map(path => writeFile(path, Buffer.alloc(16))));
  const tasks = files.map(path => get(path));
  assert.equal(await Promise.race(tasks), null);
  assert.equal(loads, 4);
  gate.resolve({ revision: 'stale' });
  await Promise.all(tasks);
  await get(files[0]);
  assert.equal(loads, 5);
});

const haveTools = ['ffmpeg', 'ffprobe'].every(name => spawnSync(name, ['-version'], { windowsHide: true }).status === 0);
test('Studio AVC metadata follows the project boundary and the exact range and presentation clock of its pinned load',
  { skip: !haveTools && 'requires ffmpeg and ffprobe' }, async t => {
    const root = await temporary(t), name = 'screen #1.mp4', file = join(root, name);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=size=3840x2160:rate=30:duration=1.3',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-threads', '1', '-bf', '2', '-g', '30',
      '-vf', 'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709',
      '-color_primaries', 'bt709', '-color_trc', 'bt709', '-colorspace', 'bt709', '-color_range', 'tv', file], { windowsHide: true });
    const server = projectsServer({ editorOrigin: 'http://127.0.0.1:1', rootOf: token => token === 'mine' ? root : null,
      sources: () => [new URL('../server/film-pages.mjs', import.meta.url).href] });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const base = 'http://127.0.0.1:' + server.address().port + '/p/mine/';
    const src = new URL(encodeURIComponent(name) + '?of-load=abc', base);
    const path = new URL('timelines/side/__film/avc-index', base);
    const indexOf = of => {
      const url = new URL(path);
      url.searchParams.set('of', of);
      return url;
    };
    for (const of of ['/p/other/s.mp4', '/p/mine/.openfilm/s.mp4', '/p/mine/%2e%2e/s.mp4', '/p/mine/s.mp4:stream']) {
      assert.equal((await fetch(indexOf(of))).status, 404);
    }
    const duplicate = indexOf(src.pathname);
    duplicate.searchParams.append('of', src.pathname);
    assert.equal((await fetch(duplicate)).status, 404);
    const url = indexOf(src.pathname);
    const index = await (await fetch(url)).json();
    assert.deepEqual(Object.keys(index).sort(), ['avc', 'bytes', 'codec', 'description', 'height', 'identity', 'order', 'packets', 'rotation', 'width']);
    assert.equal(index.avc, true);
    assert.equal(index.rotation, 0);
    const head = await fetch(src, { method: 'HEAD' });
    assert.equal(index.identity, head.headers.get('x-openfilm-media-id'));
    const expected = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'packet=pos,size,pts_time,flags', '-of', 'json', file], { windowsHide: true })).packets;
    let start;
    assert.deepEqual(index.packets, expected.map(({ pos, size, pts_time, flags }, i) => {
      const key = flags.startsWith('K');
      if (key) start = i;
      return { key, pts: Math.round(+pts_time * 1e6), offset: +pos, size: +size, start };
    }));
    assert.deepEqual(index.order, expected.map((_, i) => i).sort((a, b) => expected[a].pts_time - expected[b].pts_time));
    assert.notEqual(index.order[1], 1);
    const window = () => readWindow({ src, index }, index.packets, 30, new AbortController().signal);
    const range = await window();
    assert.deepEqual(Buffer.from(range.bytes), (await readFile(file)).subarray(range.start, range.end));
    await writeFile(file, Buffer.alloc(20));
    assert.equal(await (await fetch(url)).json(), null);
    await assert.rejects(window(), /source changed/);
  });
