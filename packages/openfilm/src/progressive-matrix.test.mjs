import test from 'node:test';
import assert from 'node:assert/strict';
import { asIsColors } from './seekable.mjs';

test('progressive Mac AVC with a declared matrix retains its BT.709 colors at small sizes', {skip: process.platform !== 'darwin'}, () => {
  const clip = {codec_name:'h264',pix_fmt:'yuv420p',width:320,height:180,color_space:'bt709',field_order:'progressive'};
  const declared = {primaries:'bt709',matrix:'bt709'};
  assert.deepEqual(asIsColors(clip),declared);
  assert.deepEqual(asIsColors({...clip,width:640,height:360}),declared);
  assert.notDeepEqual(asIsColors({...clip,field_order:'tt'}),declared);
  assert.notDeepEqual(asIsColors({...clip,field_order:'unknown'}),declared);
  assert.deepEqual(asIsColors({...clip,color_primaries:'bt2020',color_transfer:'arib-std-b67',color_space:'bt2020nc'}),{primaries:'bt2020',matrix:'bt2020nc'});
  assert.equal(asIsColors({...clip,pix_fmt:'yuv422p10le'}),null);
});

test('only the measured full-range UHD HEVC 4:2:2 signaling receives the missing-transfer display copy', () => {
  const clip = { codec_name: 'hevc', pix_fmt: 'yuv422p10le', width: 3840, height: 2160,
    color_range: 'pc', color_primaries: 'bt709', color_space: 'bt709' };
  const colors = process.platform === 'darwin' ? { primaries: 'bt709', matrix: 'bt709' } : null;
  assert.deepEqual(asIsColors(clip), colors);
  assert.deepEqual(asIsColors({ ...clip, field_order: 'progressive', sample_aspect_ratio: '1:1' }), colors);
  for (const other of [
    { width: 1920, height: 1080 }, { field_order: 'tt' }, { sample_aspect_ratio: '4:3' },
    { pix_fmt: 'yuv420p10le' }, { codec_name: 'h264' }, { color_range: 'tv' },
    { color_space: 'bt2020nc' }, { color_primaries: 'bt2020' }, { tags: { alpha_mode: '1' } },
    { view_ids_available: '0,1' }, { side_data_list: [{ side_data_type: 'DOVI configuration record' }] },
    { side_data_list: [{ side_data_type: 'Display Matrix' }] }, { side_data_list: [{ side_data_type: 'Frame Cropping' }] },
  ]) assert.equal(asIsColors({ ...clip, ...other }), null);
});
