import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { footageFrames } from './direct.mjs';
import { exactRate, roundedWebmClock } from './rate.mjs';

test('double-speed NTSC WebM includes the new source picture at both half-millisecond boundaries', {
  skip: process.platform !== 'darwin' || spawnSync('ffmpeg', ['-version']).status !== 0,
}, (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'openfilm-ntsc-clock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const movie = join(dir, 'clock.webm');
  const bytes = 16 * 16 * 3 / 2;
  const source = Buffer.alloc(90 * bytes, 128);
  for (let frame = 0; frame < 90; frame++) source.fill(20 + frame * 2, frame * bytes, frame * bytes + 256);
  const run = (args, input) => execFileSync('ffmpeg', ['-hide_banner', '-v', 'error', '-nostdin', ...args], { input });
  run(['-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', '16x16', '-r', '30000/1001', '-i', 'pipe:0', '-c:v', 'libvpx-vp9', '-lossless', '1', movie], source);
  const metadata = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', movie]));
  const packetClock = roundedWebmClock({ ...metadata.streams[0], container: metadata.format.format_name, containerStart: metadata.format.start_time });
  assert.deepEqual(packetClock, { num: 30000, den: 1001, tick: 1000 });
  const rate = exactRate(29.97);
  const cut = footageFrames(movie, { want: 1001 / 30000, speed: 2, frames: 45, packetClock }, rate);
  const rendered = run([...cut.input, '-filter_complex', cut.chain(0) + '[out]', '-map', '[out]', '-c:v', 'rawvideo', '-pix_fmt', 'yuv420p', '-fps_mode', 'passthrough', '-f', 'rawvideo', 'pipe:1']);
  assert.equal(rendered.length, 45 * bytes);
  for (let frame = 0; frame < 45; frame++) {
    const index = 2 * frame + 1;
    assert.deepEqual(rendered.subarray(frame * bytes, (frame + 1) * bytes), source.subarray(index * bytes, (index + 1) * bytes), 'input picture ' + index);
  }
});
