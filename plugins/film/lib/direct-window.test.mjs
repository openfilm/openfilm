import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { asShown, layersOf } from './direct.mjs';

test('direct inspection bounds concurrent probes, preserves cut order and shares color checks only within a scan', async t => {
  const root = await mkdtemp(join(tmpdir(), 'of-direct-scan-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const names = ['a', 'b', 'a', 'c', 'b', 'd'];
  for (const name of new Set(names)) await writeFile(join(root, name + '.mp4'), '');
  const timeline = '<meta name="viewport" content="width=640,height=360"><section>' +
    names.map((name, i) => `<video id="v${i}" src="${name}.mp4#t=${i},${i + 1}" at="${i}"></video>`).join('') + '</section>';
  const page = { evaluate: async () => ({
    ground: 'rgb(0, 0, 0)', picture: 'none', depth: 'none',
    spans: names.map((_, i) => ({ id: 'v' + i, at: i, end: i + 1, native: 12, w: 640, h: 360 })),
    tracks: [names.map(() => ({ tag: 'VIDEO', plain: true, rect: [0, 0, 640, 360], fit: 'contain' }))],
  }) };
  const visits = [];
  let active = 0, peak = 0;
  const controller = new AbortController();
  const stream = JSON.stringify({ streams: [{ codec_name: 'h264', pix_fmt: 'yuv420p', width: 640, height: 360 }] });
  const mock = t.mock.method(child, 'execFile', (cmd, args, opts, cb) => {
    assert.equal(cmd, 'ffprobe');
    const name = basename(args.at(-1), '.mp4');
    visits.push(name);
    peak = Math.max(peak, ++active);
    (name === 'a' ? setImmediate : queueMicrotask)(() => {
      active--;
      if (opts.signal) controller.abort();
      cb(name === 'd' ? new Error('unreadable') : null, stream);
    });
  });
  t.after(() => { mock.mock.restore(); syncBuiltinESMExports(); });
  syncBuiltinESMExports();
  const inspect = signal => layersOf({ page }, root, 'film.html', undefined, timeline, undefined, signal);
  const scan = await inspect();
  assert.deepEqual(visits, ['a', 'b', 'c', 'd']);
  assert.equal(peak, 3);
  assert.deepEqual(scan.layers.map(l => l.from), [0, 1, 2, 3, 4, 0]);
  assert.equal(scan.layers.at(-1).footage, null);
  assert.notEqual(scan.layers[0].footage, scan.layers[2].footage);
  const queried = [];
  for (const l of scan.layers) if (l.footage) l.footage.tone = 'screen';
  await asShown(scan, async file => {
    const name = basename(file, '.mp4');
    queried.push(name);
    return name === 'a' ? { primaries: 'bt709', matrix: 'bt709' } : null;
  });
  assert.deepEqual(queried, ['a', 'b', 'c']);
  assert.deepEqual(scan.layers.map(l => l.footage?.tone), ['none', 'screen', 'none', 'screen', 'screen', undefined]);
  visits.length = 0;
  await assert.rejects(inspect(controller.signal), { name: 'AbortError' });
  assert.deepEqual(visits, ['a', 'b', 'c']);
});

test('Mac direct calibration keeps layer clocks and probes open-ended clips only if they can start in time', {
  skip: process.platform !== 'darwin',
}, async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'of-range-read-'));
  const names = ['a', 'b', 'c', 'unknown'];
  const timeline = '<meta name="viewport" content="width=640,height=360"><section>' +
    names.map((name, i) => '<video id="' + name + '" src="' + name + '.mp4' +
      (i < 3 ? '#t=0,2' : '') + '" at="' + 2*i + '"></video>').join('') + '</section>';
  const facts = {
    ground: 'rgb(0, 0, 0)', picture: 'none', depth: 'none',
    spans: names.map((id, i) => ({ id, at: 2*i, end: 2*i+2, native: 2, w: 640, h: 360 })),
    tracks: [names.map(() => ({ tag: 'VIDEO', plain: true, rect: [0, 0, 640, 360], fit: 'contain' }))],
  };
  const visited = [];
  const mock = t.mock.method(child, 'execFile', (name, args, opts, callback) => {
    assert.equal(name, 'ffprobe');
    visited.push(basename(args.at(-1), '.mp4'));
    queueMicrotask(() => callback(null, '{"streams":[]}'));
  });
  t.after(async () => {
    mock.mock.restore();
    syncBuiltinESMExports();
    await rm(root, { recursive: true, force: true });
  });
  syncBuiltinESMExports();
  for (const name of names) await writeFile(join(root, name + '.mp4'), '');
  for (const [ranges, sources] of [
    [undefined, names], [[], names], [[[0, 2]], ['a']],
    [[[2, 4]], ['b']], [[[0, 1], [4, 5]], ['a', 'c']],
    [[[1.99, 2.01]], ['a', 'b']], [[[5, 6]], ['c']], [[[0, 1], [7, 8]], ['a', 'unknown']],
  ]) {
    visited.length = 0;
    const result = await layersOf({ page: { evaluate: async () => facts } }, root, 'film.html', undefined, timeline, ranges);
    assert.deepEqual(visited, sources);
    assert.deepEqual(result.layers.map(l => [l.id, l.at, l.end]), names.map((id,i) => [id, 2*i, 2*i+2]));
  }
});
