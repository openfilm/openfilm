import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createExports } from './exports.mjs';

test('a dense native H.264 delivery keeps the requested raster, aspect and color tags; crop and bars keep their own path', {
  skip: process.platform !== 'darwin' || spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0,
  timeout: 180_000,
}, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'of-delivery-raster-'));
  const bin = join(dir, 'tools'), folder = join(dir, 'out');
  const testHome = process.env.OPENFILM_HOME;
  process.env.OPENFILM_HOME = join(dir, 'state');
  const before = process.env.PATH;
  try {
    mkdirSync(bin); mkdirSync(folder);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x82736E:size=1366x768:r=30:d=1.3,drawbox=x=300:y=200:w=200:h=160:color=white:t=fill',
      '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-colorspace', 'bt709', '-color_trc', 'bt709', '-color_primaries', 'bt709', '-color_range', 'tv', join(dir, 'source.mp4')]);
    const cuts = Array.from({ length: 13 }, (_, i) =>
      `<video id="v${i}" src="source.mp4#t=${i / 10},${(i + 1) / 10}" at="${i / 10}" muted></video>`);
    writeFileSync(join(dir, 'film.html'), '<meta name="viewport" content="width=1366,height=768"><section>' + cuts.join('') + '</section>');
    const tool = join(bin, 'ffmpeg'), marker = tool + '.window';
    writeFileSync(tool, `#!/bin/sh
case "$*" in *'-pixel_format gbrp -video_size '*) echo "$*" >> "$0.window";; esac
PATH=\${PATH#*:} exec ffmpeg "$@"
`, { mode: 0o755 });
    process.env.PATH = bin + ':' + before;
    for (const [frame, fill, shortEdge] of [['native', 'contain', 1080], ['9:16', 'cover', 288], ['9:16', 'contain', 288]]) {
      const result = await new Promise((resolve) => {
        const exports = createExports({ onChange: (job) => {
          if (['done', 'failed', 'cancelled'].includes(job.status)) resolve(job);
        } });
        exports.start({ id: 'test-dense-native', name: 'native-frame', path: dir }, {
          kind: 'video', codec: 'h264', fps: 30, audio: false, bitrate: 1_000_000, maxrate: 1_200_000, frame, fill, shortEdge,
        }, { folder });
      });
      assert.equal(result.status, 'done', result.error);
      const { streams: [s] } = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=nb_frames,width,height,sample_aspect_ratio,display_aspect_ratio,pix_fmt,color_range,color_space,color_transfer,color_primaries',
        '-of', 'json', result.out], { encoding: 'utf8' }));
      assert.equal(s.nb_frames, '39');
      assert.deepEqual([s.pix_fmt, s.color_range, s.color_space, s.color_transfer, s.color_primaries], ['yuv420p', 'tv', 'bt709', 'bt709', 'bt709']);
      assert.equal(s.sample_aspect_ratio, '1:1');
      assert.equal(s.display_aspect_ratio, frame === 'native' ? '16:9' : '9:16');
      if (frame === 'native') {
        assert.match(readFileSync(marker, 'utf8'), /-video_size 1920x1078/);
        assert.deepEqual([s.width, s.height], [1920, 1080]);
        rmSync(marker);
      } else {
        assert.equal(existsSync(marker), false);
        assert.deepEqual([s.width, s.height], [288, 512]);
      }
    }
  } finally {
    if (testHome === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = testHome;
    process.env.PATH = before;
    rmSync(dir, { force: true, recursive: true });
  }
});
