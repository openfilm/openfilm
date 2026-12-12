import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clipKind } from '../../packages/openfilm/src/media-kind.mjs';
import { asIsCopies, partialCopy } from '../../packages/openfilm/src/seekable.mjs';

function frames(path, origin) {
  const output = execFileSync('ffmpeg', ['-v', 'error', '-copyts', '-i', path, '-map', '0:v:0',
    '-fps_mode', 'passthrough', '-enc_time_base', '1/90000', '-hash', 'sha256', '-f', 'framehash', '-'], { encoding: 'utf8' });
  assert.match(output, /#tb 0: 1\/90000/);
  return new Map(output.split('\n').filter(line => /^0,/.test(line)).map(line => {
    const [, , pts, , , sha] = line.split(',').map(value => value.trim());
    return [Number(pts) - origin, sha];
  }));
}

test('Mac camera transport keeps its opening GOP and original display times in sparse copies', {
  skip: process.platform !== 'darwin' || spawnSync('ffmpeg', ['-version']).status !== 0,
  timeout: 60_000,
}, async () => {
  const root = mkdtempSync(join(tmpdir(), 'camera-transport-'));
  try {
    const source = join(root, 'clip.MTS');
    assert.equal(clipKind(source), 'video');
    assert.equal(clipKind('clip.m2ts'), 'video');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=96x64:rate=3:duration=604',
      '-f', 'lavfi', '-i', 'sine=frequency=571:sample_rate=48000:duration=1', '-map', '0:v', '-map', '1:a',
      '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-g', '6', '-bf', '2', '-c:a', 'ac3', '-f', 'mpegts', source]);
    const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=start_time:stream=start_time,codec_type', '-of', 'json', source]));
    const origin = Math.round(Number(probe.format.start_time) * 90000);
    const video = probe.streams.find(stream => stream.codec_type === 'video');
    assert.ok(Number(video.start_time) > Number(probe.format.start_time));
    const ranges = [[0, 1], [300, 301], [601, 602]];
    const reference = frames(source, origin);
    const copy = (await asIsCopies([source], root, { played: new Map([[source, ranges]]) })).get(source);
    assert.ok(copy && partialCopy(copy));
    const actual = frames(copy, 0);
    const selected = [...reference].filter(([pts]) => ranges.some(([from, to]) => pts >= from * 90000 && pts < to * 90000));
    assert.equal(selected.length, 9);
    for (const [pts, sha] of selected) assert.equal(actual.get(pts), sha, `camera frame at tick ${pts}`);
    assert.ok(actual.size < reference.size / 10);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
