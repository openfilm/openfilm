import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { tmpdir } from 'node:os';
import child from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { layersOf } from './direct.mjs';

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
