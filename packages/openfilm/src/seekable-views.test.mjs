import assert from 'node:assert/strict';
import test from 'node:test';
import { hasAlpha } from './seekable.mjs';

test('two tagged HEVC eyes are opaque while explicit alpha and unknown layers stay protected', () => {
  const video = { codec_name: 'hevc', pix_fmt: 'yuv420p10le', view_ids_available: '0,1' };
  for (const eyes of ['1,2', '2,1']) assert.equal(hasAlpha({ ...video, view_pos_available: eyes }), false);
  for (const extra of [
    {}, { view_pos_available: '' }, { view_pos_available: '1,1' },
    { view_ids_available: '0,0', view_pos_available: '1,2' },
    { view_ids_available: '0,1,2', view_pos_available: '1,2' },
    { codec_name: 'vp9', view_pos_available: '1,2' },
    { tags: { alpha_mode: '1' }, view_pos_available: '1,2' },
    { pix_fmt: 'yuva444p10le', view_pos_available: '1,2' },
  ]) assert.equal(hasAlpha({ ...video, ...extra }), true);
  assert.equal(hasAlpha({ codec_name: 'hevc', pix_fmt: 'yuv420p' }), false);
});
