import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hardwareVideoToolbox, render } from './render.mjs';
import { compositionName } from '../server/composition-summary.mjs';

test('explicit zero software flags are hardware, never a requested or allowed software session', () => {
  for (const codec of ['h264', 'hevc']) {
    const video = ['-c:v', codec + '_videotoolbox', '-allow_sw', '0', '-require_sw', '0'];
    assert.ok(hardwareVideoToolbox(video));
    for (const flag of ['-allow_sw', '-require_sw', '-alpha_quality']) {
      assert.equal(hardwareVideoToolbox([...video, flag, '1']), false);
      assert.equal(hardwareVideoToolbox([...video, flag]), false);
    }
  }
});

test('apple-only refuses a software or ambiguous format before opening the project', async () => {
  const video = ['-c:v', 'h264_videotoolbox', '-allow_sw', '0', '-require_sw', '0'];
  for (const format of [undefined, { video: ['-c:v', 'libx264'] }, { video: video.slice(0, -2) },
    { video: [...video, '-require_sw', '1'] }, { video, ceiling: { video: ['-c:v', 'libx264'] } }]) {
    await assert.rejects(render([], { encoderMode: 'apple-only', format }), /hardware-only/);
  }
});

test('a proposed or failed compositor is never displayed as the actual path', () => {
  const event = { route: 'composition', reason: 'metal', state: 'started' };
  assert.equal(compositionName(event), undefined);
  assert.equal(compositionName({ ...event, state: 'fallback' }), undefined);
  assert.equal(compositionName({ ...event, state: 'completed' }), 'Metal');
  assert.equal(compositionName({ route: 'browser', reason: 'metal-fallback', state: 'completed' }), 'Browser (Metal unavailable)');
});

test('strict VideoToolbox exits immediately on a graph failure, including the first stall', async () => {
  const { graphFailure } = await import('./encoder-wait.mjs');
  const stall = Object.assign(new Error('ffmpeg: stopped responding'), { code: 'ENCODER_STALLED' });
  for (const codec of ['h264', 'hevc']) {
    const video = ['-c:v', codec + '_videotoolbox', '-allow_sw', '0', '-require_sw', '0'];
    assert.throws(() => graphFailure(null, stall, video, 'darwin'), error => error === stall);
  }
});

test('short browser exports use complete GOPs without changing fractional clocks, tails or long rate windows', async () => {
  const { appleBrowserWindow } = await import('./render.mjs');
  const rate = ['-g', '50'];
  assert.equal(appleBrowserWindow(100, 25, rate, 5), 2);
  assert.equal(appleBrowserWindow(144, 24, ['-g', '48'], 5), 2);
  for (const end of [49, 75, 99, 101, 250, 1000]) assert.equal(appleBrowserWindow(end, 25, rate, 5), 5);
  assert.equal(appleBrowserWindow(100, 25, ['-g', '48'], 5), 5);
  assert.equal(appleBrowserWindow(120, 29.97, ['-g', '60'], 5), 5);
  assert.equal(appleBrowserWindow(100, 25, rate, 10), 10);
});
