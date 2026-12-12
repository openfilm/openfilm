import test from 'node:test';
import assert from 'node:assert/strict';
import { asIsColors } from './seekable.mjs';

test('the Mac display colour copy of an untagged square-pixel 4:4:4 portrait matches its HD preview', { skip: process.platform !== 'darwin' }, () => {
  const source = { codec_name: 'h264', pix_fmt: 'yuv444p', field_order: 'progressive', width: 321, height: 641, sample_aspect_ratio: '1:1' };
  const hd = { primaries: 'bt709', matrix: 'bt709' };
  const sd = { primaries: 'smpte170m', matrix: 'smpte170m' };
  for (const height of [577, 641, 719]) assert.deepEqual(asIsColors({ ...source, height }), hd);
  for (const change of [
    { height: 576 }, { width: 900 }, { width: 641 }, { sample_aspect_ratio: undefined },
    { sample_aspect_ratio: '2:1' }, { field_order: 'tt' }, { pix_fmt: 'yuv444p10le' },
    { color_range: 'pc' }, { tags: { ROTATE: 90 } },
    { side_data_list: [{ side_data_type: 'Display Matrix' }] }, { side_data_list: [{ side_data_type: 'Frame Cropping' }] },
  ]) assert.deepEqual(asIsColors({ ...source, ...change }), sd, JSON.stringify(change));
  assert.equal(asIsColors({ ...source, color_transfer: 'bt709' }), null);
  assert.deepEqual(asIsColors({ ...source, color_primaries: 'bt470bg', color_space: 'smpte170m', color_transfer: 'smpte170m' }),
    { primaries: 'bt470bg', matrix: 'smpte170m' });
});
