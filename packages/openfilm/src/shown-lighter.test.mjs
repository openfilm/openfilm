import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shownLighter } from './seekable.mjs';

test('which footage a Mac\'s browser shows lighter than its numbers', () => {
  const mac = (/** @type {Record<string, any>} */ over) => shownLighter({ codec_name: 'h264', height: 1080, pix_fmt: 'yuv420p', color_transfer: 'bt709', ...over }, 'darwin');
  assert.equal(mac({}), true, 'BT.709\'s tones');
  for (const color_transfer of ['smpte170m', 'bt2020-10', undefined, 'unknown']) assert.equal(mac({ color_transfer }), true, `${color_transfer}: read as BT.709's`);
  for (const color_transfer of ['iec61966-2-1', 'arib-std-b67', 'smpte2084', 'linear']) assert.equal(mac({ color_transfer }), false, `${color_transfer}: a curve of its own`);
  assert.equal(mac({ codec_name: 'hevc', height: 240 }), true, 'HEVC is decoded on the chip at any size');
  assert.equal(mac({ codec_name: 'vp9' }), true);
  assert.equal(mac({ codec_name: 'prores', pix_fmt: 'yuv422p10le' }), true, 'played from an H.264 copy that says the same colors');
  assert.equal(mac({ height: 240 }), false, 'decoded on the processor: as it is');
  assert.equal(mac({ codec_name: 'vp8' }), false);
  assert.equal(mac({ codec_name: 'prores', pix_fmt: 'yuva444p12le' }), false, 'its copy with an alpha is VP9');
  assert.equal(shownLighter({ codec_name: 'h264', height: 1080, color_transfer: 'bt709' }, 'win32'), false);
  assert.equal(shownLighter({ codec_name: 'h264', height: 1080, color_transfer: 'bt709' }, 'linux'), false);
  assert.equal(shownLighter(null, 'darwin'), false);
});
