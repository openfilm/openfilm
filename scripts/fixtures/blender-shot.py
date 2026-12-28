"""Run via Blender Lab MCP in a fresh QA scene. The caller supplies the output paths."""
import math

import bpy
from mathutils import Vector

scene = bpy.context.scene
assert sorted(obj.type for obj in scene.objects) == ["CAMERA", "LIGHT", "MESH"]
assert not bpy.data.filepath
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete()


def material(name, rgb, metal=0):
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    shader = mat.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*rgb, 1)
    shader.inputs["Metallic"].default_value = metal
    shader.inputs["Roughness"].default_value = 0.29
    return mat


def finish(mat, bevel):
    obj = bpy.context.object
    obj.data.materials.append(mat)
    modifier = obj.modifiers.new("Edges", 'BEVEL')
    modifier.width, modifier.segments = bevel, 4
    obj.modifiers.new("Normals", 'WEIGHTED_NORMAL')
    return obj


def cylinder(xyz, radius, depth, mat, rotation=(0, 0, 0)):
    bpy.ops.mesh.primitive_cylinder_add(vertices=64, radius=radius, depth=depth,
                                       location=xyz, rotation=rotation)
    return finish(mat, min(0.035, depth / 4, radius / 5))


def aim(obj, target):
    obj.rotation_euler = (Vector(target) - obj.location).to_track_quat('-Z', 'Y').to_euler()


teal = material("Enamel", (0.012, 0.34, 0.32), 0.25)
dark = material("Ink", (0.012, 0.024, 0.046), 0.4)
gold = material("Brass", (0.95, 0.39, 0.065), 0.7)
ivory = material("Ivory", (0.93, 0.76, 0.52), 0.15)
blue = material("Midnight", (0.014, 0.037, 0.076))
cylinder((0, 0, -0.14), 90, 0.2, blue)
cylinder((0, 0, 0.06), 2.1, 0.2, dark)
cylinder((0, 0, 0.17), 2.05, 0.025, gold)
cylinder((0, 0, 0.23), 2.05, 0.1, dark)
bpy.ops.mesh.primitive_cube_add(location=(0, 0, 0.98), scale=(1.04, 0.45, 0.7))
bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
finish(teal, 0.16).name = "OpenFilm Camera"
side = (math.pi / 2, 0, 0)
front = (0, math.pi / 2, 0)
for x in (-0.55, 0.55):
    cylinder((x, 0, 2.04), 0.535, 0.45, dark, side)
    rotor = cylinder((x, -0.24, 2.04), 0.485, 0.07, gold, side)
    cylinder((x, -0.29, 2.04), 0.093, 0.08, ivory, side)
    for n in range(5):
        a = n * math.tau / 5
        slot = cylinder((0.296 * math.cos(a), 0.296 * math.sin(a), 0.038), 0.121, 0.016, dark)
        slot.parent = rotor
    for frame, angle in [(1, 0), (60, -math.pi)]:
        rotor.rotation_euler.y = angle
        rotor.keyframe_insert("rotation_euler", frame=frame)
for x, r, d, mat in [(1.13, .37, .32, dark), (1.28, .405, .09, gold),
                     (1.45, .45, .30, dark), (1.60, .47, .05, gold), (1.63, .37, .04, teal)]:
    cylinder((x, 0, .99), r, d, mat, front)
for i in range(3):
    cylinder((-.69 + i * .20, -.46, .64), .053, .045, ivory, side)

for xyz, energy, color in [((0, -4, 6), 650, (1, .88, .74)), ((-2, 2, 4), 950, (.35, .65, 1)),
                           ((4, 1, 2), 330, (1, .56, .26))]:
    bpy.ops.object.light_add(type='AREA', location=xyz)
    light = bpy.context.object
    light.data.energy, light.data.size, light.data.color = energy, 4, color
    aim(light, (0, 0, 1))

for name, frame, xyz, target in [
    ("Wide", 1, (3.0, -7.6, 3.6), (.13, 0, 1.24)),
    ("Detail", 31, (4.95, -3.2, 2.5), (.9, 0, 1.28)),
]:
    bpy.ops.object.camera_add(location=xyz)
    camera = bpy.context.object
    camera.name = name
    camera.data.lens = 48
    for t, offset in [(1, 0), (60, -1.6)]:
        camera.location.x = xyz[0] + offset
        aim(camera, target)
        camera.keyframe_insert("location", frame=t)
        camera.keyframe_insert("rotation_euler", frame=t)
    scene.timeline_markers.new(name, frame=frame).camera = camera

scene.camera = bpy.data.objects["Wide"]
scene.frame_start, scene.frame_end = 1, 60
scene.frame_set(1)
render = scene.render
render.engine = engine
if engine == "CYCLES":
    # Explicit CPU mode for hosts without a GPU. EEVEE is checked separately.
    scene.cycles.device = "CPU"
    scene.cycles.samples = 4
    scene.cycles.max_bounces = 3
    scene.cycles.use_denoising = True
else:
    scene.eevee.taa_render_samples = 32
render.fps = 30
render.resolution_x, render.resolution_y, render.resolution_percentage = 640, 360, 100
render.image_settings.media_type = "VIDEO"
render.image_settings.file_format = "FFMPEG"
render.ffmpeg.format, render.ffmpeg.codec = "MPEG4", "H264"
render.filepath = "//../assets/shot.mp4"
assert "FINISHED" in bpy.ops.wm.save_as_mainfile(filepath=blend_path, relative_remap=False)
result = {"saved": bpy.data.filepath}
