import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exactRate, ffmpegRate, footageClock } from './rate.mjs';

test('the NTSC rates are their exact rates; another rate is kept as it is', () => {
  for (const [fps, num] of [[23.976, 24000], [23.98, 24000], [29.97, 30000], [30000 / 1001, 30000], [47.952, 48000], [59.94, 60000], [119.88, 120000]]) {
    assert.deepEqual(exactRate(fps), { fps: num / 1001, num, den: 1001 }, `${fps}`);
    assert.equal(ffmpegRate(exactRate(fps)), `${num}/1001`);
  }
  for (const fps of [1, 12.5, 24, 25, 30, 60, 240]) assert.deepEqual(exactRate(fps), { fps, num: fps, den: 1 }, `${fps}`);
  assert.equal(ffmpegRate(exactRate(29.97), 8), '240000/1001');
  assert.equal(ffmpegRate(exactRate(12.5), 2), '25');
});

test('Windows narrows the seek offset only on exact zero-based NTSC AVC clocks', () => {
  const base = { codec_name: 'h264', container: 'mov,mp4,m4a,3gp,3g2,mj2', containerStart: '0.0', start_time: '0.0',
    avg_frame_rate: '30000/1001', r_frame_rate: '30000/1001', time_base: '1/30000' };
  for (const num of [24000, 30000, 48000, 60000, 120000]) {
    const rate = num + '/1001';
    assert.deepEqual(footageClock({ ...base, avg_frame_rate: rate, r_frame_rate: rate, time_base: '1/' + num }, 'win32'), { windowsNtsc: true });
  }
  for (const changes of [{ codec_name: 'hevc' }, { codec_name: 'vp9' }, { container: 'matroska,webm', time_base: '1/1000' },
    { container: 'matroska,webm' }, { containerStart: '0.15' }, { start_time: '0.04' }, { time_base: '1/1000' },
    { time_base: undefined }, { avg_frame_rate: '27000/1001' }, { avg_frame_rate: '30/1', r_frame_rate: '30/1' }]) {
    assert.equal(footageClock({ ...base, ...changes }, 'win32'), null, JSON.stringify(changes));
  }
  for (const platform of ['darwin', 'linux']) assert.equal(footageClock(base, platform), null);
});
