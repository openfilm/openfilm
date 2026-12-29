import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

function png(path) {
  const bytes = readFileSync(path);
  assert.equal(bytes.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
}

// Work only in the throwaway window. The saved file must keep its original video settings.
export async function checkPreviews({ run, execute }) {
  for (const [tool, args] of [
    ['get_screenshot_of_window_as_image', {}],
    ['get_screenshot_of_area_as_image', { area_ui_type: 'VIEW_3D' }],
  ]) {
    const shot = await run(tool, args);
    assert.match(shot, /^It gave a file: .*\.png$/);
    assert.ok(png(shot.slice('It gave a file: '.length)).every((side) => side > 0));
    console.log(tool, shot);
  }

  const settings = 'result = {"path": rd.filepath, "width": rd.resolution_x, "height": rd.resolution_y, ' +
    '"scale": rd.resolution_percentage, "simplify": rd.use_simplify, "samples": bpy.context.scene.cycles.samples}';
  const setup = await execute([
    'rd = bpy.context.scene.render',
    'rd.image_settings.media_type = "IMAGE"',
    'rd.image_settings.file_format = "PNG"',
    settings,
  ].join('\n'));
  for (const tool of ['render_thumbnail_to_path', 'render_viewport_to_path']) {
    const { filepath } = (await run(tool, { output_path: tool + '.png' })).result;
    assert.deepEqual(png(filepath), tool === 'render_viewport_to_path' ? [640, 360] : [320, 180], tool);
    const current = (await execute('rd = bpy.context.scene.render\n' + settings)).result;
    assert.deepEqual(current, setup.result);
  }
  const missing = await execute([
    'img = bpy.data.images.new("QA texture", width=8, height=8)',
    'img.source = "FILE"',
    'img.filepath = "//缺失贴图.png"',
    'result = {"path": bpy.path.abspath(img.filepath)}',
  ].join('\n'));
  const { missing_files } = (await run('get_blendfile_summary_missing_files')).result;
  assert.ok(missing_files.some((item) => item.id_name === 'QA texture' && item.path === missing.result.path));
}
