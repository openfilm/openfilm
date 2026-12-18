import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { avcSamples } from './avc-samples.mjs';

const haveTools = ['ffmpeg', 'ffprobe'].every(name => spawnSync(name, ['-version'], { windowsHide: true }).status === 0);
const tools = { skip: !haveTools && 'requires ffmpeg and ffprobe' };
async function temporary(t) {
  const dir = await mkdtemp(join(tmpdir(), 'film-avc-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'source.mp4');
}

function generate(file, ...options) {
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=30:duration=1',
    '-c:v', 'libx264', '-threads', '1', '-bf', '2', '-g', '10', '-x264-params', 'b-adapt=0',
    ...options, file], { windowsHide: true });
}

for (const fragmented of [false, true]) {
  test('AVC index matches decode order, B-frame PTS, edit list and keyframes in ' +
      (fragmented ? 'multi-fragment MP4' : 'an MP4 with VFR and audio'), tools, async t => {
    const file = await temporary(t);
    if (fragmented) generate(file, '-movflags', '+frag_keyframe+delay_moov+default_base_moof');
    else execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=30:duration=1',
      '-f', 'lavfi', '-i', 'anullsrc=r=44100:d=1', '-vf', 'select=not(eq(mod(n\\,5)\\,3))', '-fps_mode', 'vfr',
      '-c:v', 'libx264', '-threads', '1', '-bf', '2', '-g', '10', '-x264-params', 'b-adapt=0', '-c:a', 'aac', file],
      { windowsHide: true });
    const { packets } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v',
      '-show_entries', 'packet=pts_time,pos,size,flags', '-of', 'json', file], { windowsHide: true }));
    const result = await avcSamples(file);
    assert.deepEqual(result.samples, packets.map(p => ({
      offset: Number(p.pos), size: Number(p.size), pts: Math.round(Number(p.pts_time) * 1e6), key: p.flags.startsWith('K'),
    })));
    assert.deepEqual([result.width, result.height], [96, 64]);
    assert.ok(result.samples.filter(s => s.key).length >= 2);
    assert.ok(result.samples.some((s, i, a) => i && s.pts < a[i - 1].pts));
    const bytes = await readFile(file);
    const start = bytes.indexOf('avcC');
    const config = bytes.subarray(start + 4, start - 4 + bytes.readUInt32BE(start - 4));
    assert.equal(result.codec, 'avc1.' + config.toString('hex', 1, 4).toUpperCase());
    assert.deepEqual(Buffer.from(result.description, 'base64'), config);
  });
}

test('unsafe AVC geometry, colours, edits and corrupt sample tables fall back', tools, async t => {
  const file = await temporary(t);
  generate(file, '-movflags', '+write_colr', '-color_primaries', 'bt709', '-colorspace', 'bt709', '-color_trc', 'bt709');
  const data = await readFile(file);
  await avcSamples(file);
  for (const [name, offset, value] of [
    ['mvhd', 36, 0], ['tkhd', 40, 0], ['tkhd', 76, 36 << 16], ['pasp', 0, 2],
    ['colr', 4, 0x10010], ['colr', 4, 0x60006], ['elst', 12, 0],
    ['stco', 8, 0], ['stsz', 8, 0xffffffff], ['avcC', 0, 0], ['stss', 8, 2],
  ]) {
    const copy = Buffer.from(data), index = copy.indexOf(name);
    assert.ok(index >= 4, name);
    copy.writeUInt32BE(value, index + 4 + offset);
    await writeFile(file, copy);
    await assert.rejects(avcSamples(file), undefined, name);
  }
});

test('interlaced AVC and a leading empty edit do not use the progressive decoder', tools, async t => {
  const interlaced = await temporary(t);
  generate(interlaced, '-flags', '+ilme+ildct', '-x264-params', 'interlaced=1');
  await assert.rejects(avcSamples(interlaced), /Unsupported/);
  const later = await temporary(t);
  generate(later, '-output_ts_offset', '0.5');
  await assert.rejects(avcSamples(later), /Unsupported/);
});

test('AVC indexing accepts UNC and mapped paths with bounded reads per fragment', tools, async t => {
  const file = await temporary(t);
  generate(file, '-movflags', '+frag_keyframe+delay_moov+default_base_moof');
  const expected = await avcSamples(file);
  const original = fs.open;
  const paths = [String.raw`\\server\share\拍摄素材.mp4`, String.raw`Z:\拍摄素材.mp4`];
  let opens = 0, reads = 0;
  const stub = t.mock.method(fs, 'open', async (path, mode) => {
    assert.equal(path, paths[opens++]);
    assert.equal(mode, 'r');
    const fd = await original(file, mode);
    const read = fd.read.bind(fd);
    return { close: () => fd.close(), stat: () => fd.stat(), read(...args) { reads++; return read(...args); } };
  });
  syncBuiltinESMExports();
  try {
    for (const path of paths) assert.deepEqual(await avcSamples(path), expected);
    assert.equal(opens, paths.length);
    assert.ok(reads <= paths.length * 3, 'no separate requests for every box and table');
  } finally {
    stub.mock.restore();
    syncBuiltinESMExports();
  }
});

test('large UHD files skip extended-size payloads and keep a bounded metadata budget', tools, async t => {
  const file = await temporary(t);
  generate(file);
  const expected = await avcSamples(file);
  const movie = await readFile(file);
  const header = Buffer.alloc(16);
  header.writeUInt32BE(1);
  header.write('free', 4);
  header.writeBigUInt64BE(5n * 1024n ** 3n, 8);
  const prefix = Buffer.concat([movie, header, Buffer.alloc(8192)]);
  let size = movie.length + 5 * 1024 ** 3, read = 0;
  const stub = t.mock.method(fs, 'open', async () => ({
    stat: async () => ({ size, isFile: () => true }), close: async () => {},
    async read(buf, start, length, pos) {
      read += length;
      return { bytesRead: prefix.copy(buf, start, pos, pos + length) };
    },
  }));
  syncBuiltinESMExports();
  try {
    assert.deepEqual((await avcSamples(file)).samples, expected.samples);
    assert.ok(read < 64 * 1024);
    size = 16 * 1024 ** 3 + 1;
    await assert.rejects(avcSamples(file), /Unsupported/);
  } finally { stub.mock.restore(); syncBuiltinESMExports(); }
});

test('AVC indexing is cancellable and rejects broken or non-file input', async t => {
  const file = await temporary(t);
  await assert.rejects(avcSamples(file, AbortSignal.abort()), { name: 'AbortError' });
  await assert.rejects(avcSamples('https://example.invalid/x.mp4'), /Unsupported/);
  await assert.rejects(avcSamples(String.raw`\\.\pipe\video.mp4`), /Unsupported/);
  await writeFile(file, Buffer.alloc(8));
  await assert.rejects(avcSamples(file), /Unsupported/);
});
