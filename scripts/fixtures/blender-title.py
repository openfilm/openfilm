"""Make a separate transparent title in a background process reading the QA shot."""
import bpy

scene = bpy.context.scene
assert bpy.app.background
scene.timeline_markers.clear()
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete()
bpy.ops.object.camera_add(location=(0, 0, 8))
scene.camera = bpy.context.object
scene.camera.data.type = "ORTHO"
scene.camera.data.ortho_scale = 6
bpy.ops.object.light_add(type="AREA", location=(0, 0, 4))
bpy.context.object.data.energy = 400
bpy.ops.object.text_add()
text = bpy.context.object
text.data.body = "OpenFilm"
text.data.align_x = "CENTER"
text.data.align_y = "CENTER"
text.data.extrude = 0.06
for frame, y in ((1, -0.4), (8, 0.4)):
    text.location.y = y
    text.keyframe_insert("location", frame=frame)
scene.frame_end = 8
scene.frame_set(1)
rd = scene.render
rd.film_transparent = True
rd.image_settings.media_type = "VIDEO"
rd.image_settings.file_format = "FFMPEG"
rd.ffmpeg.format = "WEBM"
rd.ffmpeg.codec = "WEBM"
rd.image_settings.color_mode = "RGBA"
rd.filepath = "//../assets/title.webm"
assert "FINISHED" in bpy.ops.wm.save_as_mainfile(filepath=title_path, relative_remap=False)
result = {"saved": bpy.data.filepath}
