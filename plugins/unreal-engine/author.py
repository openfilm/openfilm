"""UE 5.8 shot authoring shared by the commandlet and the editor's main thread."""
from contextlib import nullcontext
from pathlib import Path
import json
import math
import re

import unreal as ue


SHAPES = {s.lower(): "/Engine/BasicShapes/" + s for s in ("Cube", "Sphere", "Cylinder", "Cone", "Plane")}
TINT = "/Engine/BasicShapes/BasicShapeMaterial"
LIGHTS = {"point_light": ue.PointLight, "directional_light": ue.DirectionalLight, "rect_light": ue.RectLight}
CLASSES = {**LIGHTS, "camera": ue.CineCameraActor, "mesh": ue.StaticMeshActor}
AXES = {f"{field.title()}.{axis}": (field, i) for field in ("location", "rotation", "scale")
        for i, axis in enumerate("XYZ")}
# Leave room for the editor response envelope and backup path.
REPORT_LIMIT = 3 * 1024 * 1024 - 16384


def check(condition, message):
    if not condition:
        raise ValueError(message)


def package(path, allow_engine=False):
    name = path.split(".")[0]
    prefix = r"/(?:Game|Engine)/" if allow_engine else "/Game/"
    check(re.fullmatch(prefix + r"(?:[\w-]+/)*[\w-]+", name) and path in (name, object_path(name)),
          "Invalid Unreal asset path: " + path)
    return name


def object_path(name):
    return name + "." + name.rsplit("/", 1)[-1]


def asset(name, cls):
    obj = ue.load_asset(object_path(name))
    check(isinstance(obj, cls) and obj.get_path_name() == object_path(name),
          "Missing or incompatible " + cls.__name__ + ": " + name)
    return obj


def dirty():
    io = ue.EditorLoadingAndSavingUtils
    return {p.get_name() for p in io.get_dirty_map_packages()}, {p.get_name() for p in io.get_dirty_content_packages()}


def vec(v):
    return [v.x, v.y, v.z]


def transform(actor):
    r = actor.get_actor_rotation()
    return {"location": vec(actor.get_actor_location()), "rotation": [r.roll, r.pitch, r.yaw],
            "scale": vec(actor.get_actor_scale3d())}


def kind(actor):
    for name, cls in CLASSES.items():
        if actor.get_class() == cls.static_class():
            if name == "mesh":
                mesh = actor.static_mesh_component.get_editor_property("static_mesh")
                for shape, path in SHAPES.items():
                    if mesh and mesh.get_path_name() == object_path(path):
                        return shape
            return name
    return None


def linear(value):
    x = value / 255.0
    return x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4


def srgb(x):
    return round(255 * (12.92 * x if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055))


def tint(component):
    mat = component.get_material(0)
    if isinstance(mat, ue.MaterialInstanceConstant) and mat.get_outer() == component:
        parent = mat.get_editor_property("parent")
        if parent and parent.get_path_name() == object_path(TINT):
            return mat
    return None


def describe(actor):
    name = kind(actor)
    info = {"name": actor.get_actor_label(), "kind": name, "type": actor.get_class().get_name(), **transform(actor)}
    if name in SHAPES or name == "mesh":
        component = actor.static_mesh_component
        mesh = component.get_editor_property("static_mesh")
        mat = component.get_material(0) if mesh else None
        info.update(mesh=mesh.get_path_name() if mesh else None, material=mat.get_path_name() if mat else None)
        if mat and tint(component):
            rgb = ue.MaterialEditingLibrary.get_material_instance_vector_parameter_value(mat, "Color")
            info["color"] = [srgb(x) for x in (rgb.r, rgb.g, rgb.b)]
    elif name in LIGHTS:
        component = actor.get_component_by_class(ue.LightComponent)
        rgb = component.get_editor_property("light_color")
        info.update(intensity=component.get_editor_property("intensity"), color=[rgb.r, rgb.g, rgb.b])
    elif name == "camera":
        info["focal_length"] = actor.get_cine_camera_component().get_editor_property("current_focal_length")
    return info


def place(spec, actor, meshes, materials):
    name, typ = spec["name"], spec["kind"]
    new = actor is None
    if new:
        actor = ue.get_editor_subsystem(ue.EditorActorSubsystem).spawn_actor_from_class(
            CLASSES.get(typ, ue.StaticMeshActor), ue.Vector(*spec.get("location", [0, 0, 0])))
        check(actor, "Failed to spawn " + name)
        actor.set_actor_label(name)
    actor.modify()
    root = actor.get_editor_property("root_component")
    root.modify()
    if spec.get("keys") or (new and typ in LIGHTS):
        root.set_mobility(ue.ComponentMobility.MOVABLE)
    if "location" in spec:
        actor.set_actor_location(ue.Vector(*spec["location"]), False, True)
    if "rotation" in spec:
        roll, pitch, yaw = spec["rotation"]
        actor.set_actor_rotation(ue.Rotator(roll=roll, pitch=pitch, yaw=yaw), True)
    if "scale" in spec:
        actor.set_actor_scale3d(ue.Vector(*spec["scale"]))
    if typ in SHAPES or typ == "mesh":
        component = actor.static_mesh_component
        if name in meshes:
            component.set_static_mesh(meshes[name])
            check(component.get_editor_property("static_mesh") == meshes[name], "Mesh assignment failed: " + name)
        if "color" in spec:
            # Store the instance inside this actor's map package. Never edit the
            # engine material or a shared material asset.
            lib = ue.MaterialEditingLibrary
            mat = tint(component)
            if mat is None:
                mat = ue.MaterialInstanceConstant(outer=component)
                lib.set_material_instance_parent(mat, materials[name])
            mat.modify()
            color = ue.LinearColor(*[linear(x) for x in spec["color"]], 1.0)
            lib.set_material_instance_vector_parameter_value(mat, "Color", color)
            lib.update_material_instance(mat)
            component.set_material(0, mat)
            check(describe(actor).get("color") == spec["color"], "Material color readback failed for " + name)
        elif "material" in spec:
            component.set_material(0, materials[name])
            check(component.get_material(0) == materials[name], "Material assignment failed: " + name)
    elif typ in LIGHTS:
        component = actor.get_component_by_class(ue.LightComponent)
        component.modify()
        if "color" in spec:
            r, g, b = spec["color"]
            component.set_editor_property("light_color", ue.Color(r=r, g=g, b=b, a=255))
        if "intensity" in spec:
            component.set_editor_property("intensity", spec["intensity"])
    elif "focal_length" in spec:
        camera = actor.get_cine_camera_component()
        camera.modify()
        camera.set_editor_property("current_focal_length", spec["focal_length"])
        check(math.isclose(camera.get_editor_property("current_focal_length"), spec["focal_length"], rel_tol=1e-5),
              "Focal length outside the lens range: " + name)
    return actor


def tracks(binding):
    return [track for track in binding.get_tracks() if isinstance(track, ue.MovieScene3DTransformTrack)]


def channels(section):
    for channel in section.get_all_channels():
        axis = str(channel.get_editor_property("channel_name"))
        if axis in AXES:
            yield channel, *AXES[axis]


def animate(binding, actor, keys, frames):
    for track in tracks(binding):
        binding.remove_track(track)
    if not keys:
        return
    track = binding.add_track(ue.MovieScene3DTransformTrack)
    section = track.add_section()
    section.set_range(0, frames)
    defaults = transform(actor)
    axes = list(channels(section))
    check(len(axes) == 9, "Unrecognized transform channels.")
    for channel, field, i in axes:
        for key in keys:
            result = channel.add_key(ue.FrameNumber(key["frame"]), key.get(field, defaults[field])[i],
                                     interpolation=ue.MovieSceneKeyInterpolation.LINEAR)
            check(result, "Could not add a transform key.")


def ending_early(sequence, before, frames):
    """Transform sections that reached the old end of a shot and stop before its new one. Past its section an actor is
    put back where the map has it, so a longer shot needs them longer: after its last key an actor then stays."""
    return [section for binding in sequence.get_bindings() for track in tracks(binding) for section in track.get_sections()
            if section.has_end_frame() and before <= section.get_end_frame() < frames]


def transform_keys(binding):
    keys = []
    for track in tracks(binding):
        for section in track.get_sections():
            by_frame = {}
            for channel, field, i in channels(section):
                for key in channel.get_keys():
                    t = key.get_time()
                    frame = t.frame_number.value + t.sub_frame
                    if abs(frame - round(frame)) < 1e-5:
                        frame = round(frame)
                    row = by_frame.setdefault(frame, {"frame": frame})
                    row.setdefault(field, [None, None, None])[i] = key.get_value()
            keys.extend(by_frame.values())
    return sorted(keys, key=lambda key: key["frame"])


def camera_tracks(sequence):
    return [track for track in sequence.get_tracks() if isinstance(track, ue.MovieSceneCameraCutTrack)]


def replace_cuts(sequence, bindings, cuts, frames):
    for track in camera_tracks(sequence):
        check(sequence.remove_track(track), "Could not replace the camera cut track.")
    if cuts:
        track = sequence.add_track(ue.MovieSceneCameraCutTrack)
        for i, cut in enumerate(cuts):
            section = track.add_section()
            section.set_range(cut["frame"], cuts[i + 1]["frame"] if i + 1 < len(cuts) else frames)
            section.set_camera_binding_id(sequence.get_binding_id(bindings[cut["camera"]]))


def sample(rows, count):
    if len(rows) <= count:
        return rows
    return [rows[round(i * (len(rows) - 1) / (count - 1))] for i in range(count)]


def trim_keys(binding, count):
    keys = binding["keys"]
    if len(keys) > count:
        binding.setdefault("key_count", len(keys))
        binding["keys_truncated"] = True
        binding["keys"] = sample(keys, count)


def report_size(data):
    # Match openfilm_studio.publish including spaces, Unicode and float precision.
    return len(json.dumps(data, ensure_ascii=False, allow_nan=False).encode("utf-8"))


def limit_report(data):
    """Sample the largest collection first. Keep both endpoints and disclose original counts."""
    if not any(b.get("keys_truncated") for b in data["bindings"]) and report_size(data) <= REPORT_LIMIT:
        return data
    fields = ("actors", "bindings", "cuts")
    counts = {field: len(data[field]) for field in fields}
    counts["keys"] = sum(b.get("key_count", len(b["keys"])) for b in data["bindings"])
    data.update(truncated=True, counts=counts, warnings=[
        "Large shot report sampled. Counts refer to the full shot. Sampling does not remove saved animation keys."
    ])
    while True:
        size = report_size(data)
        if size <= REPORT_LIMIT:
            return data
        # Keep ordinary shots intact. For large animation sets, share the
        # available space across bindings instead of dropping the last actor.
        reducible = {"keys": sum(report_size(b["keys"]) for b in data["bindings"] if len(b["keys"]) > 2)}
        for field in fields:
            if len(data[field]) > 2:
                reducible[field] = report_size(data[field])
        if "bindings" in reducible:
            reducible["bindings"] -= reducible["keys"]
        field = max(reducible, key=reducible.get)
        check(reducible[field] > 0, "Shot report too large. Reduce the scene or sequence before retrying.")
        ratio = max(0, 1 - (size - REPORT_LIMIT * 0.98) / reducible[field])
        if field == "keys":
            for binding in data["bindings"]:
                trim_keys(binding, max(2, int(len(binding["keys"]) * ratio)))
        else:
            data[field] = sample(data[field], max(2, int(len(data[field]) * ratio)))


def report(world, sequence, actors):
    rate = sequence.get_display_rate()
    bindings, cuts = [], []
    bound = {}
    retained = 0
    for binding in sequence.get_bindings():
        objects = list(sequence.locate_bound_objects(binding, world))
        actor = objects[0] if len(objects) == 1 and isinstance(objects[0], ue.Actor) else None
        identity = binding.get_id().to_string()
        bound[identity] = actor
        bindings.append({"id": identity, "name": str(binding.get_display_name()),
                         "actor": actor.get_actor_label() if actor else None, "keys": transform_keys(binding)})
        # Bound intermediate key storage before encoding any long sequence.
        retained += len(bindings[-1]["keys"])
        while retained > 32768 + 2 * len(bindings):
            for row in bindings:
                trim_keys(row, max(2, len(row["keys"]) // 2))
            retained = sum(len(row["keys"]) for row in bindings)
    for track in camera_tracks(sequence):
        for section in track.get_sections():
            binding = sequence.resolve_binding_id(section.get_camera_binding_id())
            identity = binding.get_id().to_string() if binding and binding.is_valid() else None
            camera = bound.get(identity)
            cuts.append({"camera_name": camera.get_actor_label() if camera else None, "camera_id": identity,
                         "start_frame": section.get_start_frame() if section.has_start_frame() else None,
                         "end_frame_exclusive": section.get_end_frame() if section.has_end_frame() else None,
                         "active": section.is_active()})
    return {
        "connector": "unreal-engine", "engine_version": ue.SystemLibrary.get_engine_version(),
        "project": ue.Paths.convert_relative_path_to_full(ue.Paths.get_project_file_path()),
        "map": world.get_path_name(), "sequence": sequence.get_path_name(),
        "start_frame": sequence.get_playback_start(), "end_frame_exclusive": sequence.get_playback_end(),
        "frame_rate": {"numerator": rate.numerator, "denominator": rate.denominator},
        "actors": sorted([describe(a) for a in actors if kind(a)], key=lambda a: a["name"]),
        "bindings": bindings, "cuts": sorted(cuts, key=lambda c: c["start_frame"] or 0)
    }


def validate_frames(rows, frames):
    previous = -1
    for row in rows:
        frame = row["frame"]
        check(type(frame) is int and previous < frame < frames, "Frames must increase within playback bounds.")
        previous = frame


def preflight(request, existing, sequence, world, frames):
    actors, meshes, materials, types, bindings = {}, {}, {}, {}, {}
    for actor in existing:
        label = actor.get_actor_label()
        check(label not in actors, "Ambiguous actor label: " + label)
        actors[label] = actor
        types[label] = kind(actor)
    labels = {name.casefold() for name in actors}
    check(len(labels) == len(actors), "Ambiguous actor labels differ only by case.")
    requested = set()
    keyed = set()
    for spec in request.get("actors", []):
        name, typ = spec["name"], spec["kind"]
        check(name.casefold() not in requested and name.casefold() != "of_sequence" and
              (name.casefold() not in labels or name in actors), "Duplicate or reserved actor name: " + name)
        requested.add(name.casefold())
        check(typ in SHAPES or typ in CLASSES, "Unsupported actor type: " + typ)
        check(name not in actors or types[name] == typ or (typ == "mesh" and types[name] in SHAPES),
              "Actor type conflict: " + name)
        check("mesh" not in spec or typ == "mesh", "Mesh path requires kind mesh: " + name)
        check("material" not in spec or typ in SHAPES or typ == "mesh", "Expected a mesh for material: " + name)
        check("intensity" not in spec or typ in LIGHTS, "Expected a light for intensity: " + name)
        if "focal_length" in spec:
            check(typ == "camera", "Expected a camera for focal length: " + name)
            component = actors[name].get_cine_camera_component() if name in actors else ue.get_default_object(ue.CineCameraComponent)
            lens = component.get_editor_property("lens_settings")
            check(lens.min_focal_length <= spec["focal_length"] <= lens.max_focal_length,
                  "Focal length outside the lens range: " + name)
        types[name] = typ
        if name in actors:
            actor = actors[name]
            check(not actor.is_package_external() and actor.get_outer().get_path_name() == world.get_path_name() + ":PersistentLevel",
                  "Cannot modify an external or sublevel actor: " + name)
            check(not actor.get_attach_parent_actor(), "Cannot edit an attached actor: " + name)
        if "color" in spec:
            check(len(spec["color"]) == 3 and all(type(v) is int and 0 <= v <= 255 for v in spec["color"])
                  and "material" not in spec and typ != "camera", "Invalid color or material conflict: " + name)
        if typ in SHAPES and name not in actors:
            meshes[name] = asset(SHAPES[typ], ue.StaticMesh)
        if typ == "mesh":
            check(name in actors or "mesh" in spec, "Missing static mesh: " + name)
            if "mesh" in spec:
                meshes[name] = asset(package(spec["mesh"], allow_engine=True), ue.StaticMesh)
        if typ in SHAPES or typ == "mesh":
            if "material" in spec:
                materials[name] = asset(package(spec["material"], allow_engine=True), ue.MaterialInterface)
            elif "color" in spec:
                materials[name] = asset(TINT, ue.Material)
        if "keys" in spec:
            validate_frames(spec["keys"], frames)
            keyed.add(name)
    cuts = request.get("cuts", [])
    validate_frames(cuts, frames)
    if cuts:
        check(cuts[0]["frame"] == 0, "Camera cuts must begin at frame zero.")
    for cut in cuts:
        check(types.get(cut["camera"]) == "camera", "Unknown camera: " + cut["camera"])
    if sequence:
        links = [a for a in existing if isinstance(a, ue.LevelSequenceActor) and a.get_sequence() == sequence]
        check(len(links) == 1 and not links[0].is_package_external(), "Expected exactly one local actor linking the map to the sequence.")
        check(not sequence.is_read_only() and sequence.get_playback_start() == 0, "Expected a writable zero-based sequence.")
        if frames != sequence.get_playback_end():
            check(not sequence.is_playback_range_locked(), "Playback range is locked.")
            check("cuts" in request or not camera_tracks(sequence), "Supply cuts when changing the shot duration.")
            check(not any(s.is_locked() for s in ending_early(sequence, sequence.get_playback_end(), frames)),
                  "Unlock the transform tracks before making the shot longer.")
        if "cuts" in request:
            tracks_to_edit = camera_tracks(sequence)
            check(len(tracks_to_edit) <= 1 and not any(s.is_locked() for t in tracks_to_edit for s in t.get_sections()),
                  "Multiple or locked camera tracks.")
        targets = keyed | {c["camera"] for c in cuts}
        for binding in sequence.get_bindings():
            objects = list(sequence.locate_bound_objects(binding, world))
            matches = [a.get_actor_label() for a in objects if isinstance(a, ue.Actor) and a.get_actor_label() in targets]
            label = str(binding.get_display_name())
            if not matches:
                check(label not in targets, "Conflicting or unresolved sequence binding: " + label)
                continue
            name = matches[0]
            check(len(objects) == 1 and name not in bindings, "Ambiguous sequence binding: " + name)
            if name in keyed:
                tr = tracks(binding)
                check(len(tr) <= 1 and not any(s.is_locked() for t in tr for s in t.get_sections()),
                      "Multiple or locked transform tracks: " + name)
            bindings[name] = binding
    return actors, meshes, materials, bindings


def show_shot(sequence, result, saved=False):
    ui = ue.LevelSequenceEditorBlueprintLibrary
    if not saved and sequence in (ui.get_current_level_sequence(), ui.get_focused_level_sequence()):
        return  # Keep the user's focus, viewport and playhead during an inspection.
    check(ui.open_level_sequence(sequence),
          "Saved shot but could not open Sequencer." if saved else "Could not open the shot in Sequencer.")
    ui.refresh_current_level_sequence()
    if result["cuts"]:
        # The camera lock belongs to this Sequencer session.
        ui.set_lock_camera_cut_to_viewport(True)
        ui.set_current_time(result["start_frame"])
        ui.force_update()


def apply(request):
    action = request["action"]
    check(action in ("create_shot", "edit_shot", "inspect_shot"), "Unknown shot action.")
    create, inspect = action == "create_shot", action == "inspect_shot"
    live = request.get("live") is True
    stage, shot = package(request["map"]), package(request["sequence"])
    check(stage.casefold() != shot.casefold(), "Map and sequence must have different package names.")
    levels = ue.get_editor_subsystem(ue.LevelEditorSubsystem)
    actors = ue.get_editor_subsystem(ue.EditorActorSubsystem)
    assets = ue.get_editor_subsystem(ue.EditorAssetSubsystem)
    editor = ue.get_editor_subsystem(ue.UnrealEditorSubsystem)
    ui = ue.LevelSequenceEditorBlueprintLibrary
    content = Path(ue.Paths.convert_relative_path_to_full(ue.Paths.project_content_dir()))
    for path, extension in ((stage, ".umap"), (shot, ".uasset")):
        target = content / path[len("/Game/"):]
        if create:
            check(not any(target.with_suffix(ext).exists() for ext in (".umap", ".uasset"))
                  and not assets.does_asset_exist(path), "Asset already exists: " + path)
        else:
            check(target.with_suffix(extension).is_file(), "Missing package: " + path)
    if live:
        maps, packages = dirty()
        check(not maps and not packages, "Save or discard unsaved map or asset edits in Unreal first.")
        check(not editor.get_game_world(), "Stop Play In Editor first.")
        current = ui.get_current_level_sequence()
        if current and not inspect:
            # Closing restores pre-animated transforms before we read or save actor defaults.
            ui.close_level_sequence()
            check(not ui.get_current_level_sequence(), "Could not close Sequencer.")
            maps, packages = dirty()
            check(not maps and not packages, "Closing Sequencer left unsaved edits.")
    sequence = world = None
    existing = []
    if not create:
        sequence = asset(shot, ue.LevelSequence)
        world = editor.get_editor_world()
        if not world or world.get_path_name() != object_path(stage):
            check(levels.load_level(object_path(stage)), "Cannot load map: " + stage)
            world = editor.get_editor_world()
        check(world and world.get_path_name() == object_path(stage), "Unexpected map after load.")
        existing = list(actors.get_all_level_actors())
        if inspect:
            result = limit_report(report(world, sequence, existing))
            if live:
                show_shot(sequence, result)
            return result
        check(levels.get_current_level().get_path_name() == world.get_path_name() + ":PersistentLevel"
              and not world.get_world_settings().get_editor_property("world_partition"),
              "Editing requires the persistent level of a non-partitioned map.")
    frames = request.get("frames", 48 if create else sequence.get_playback_end())
    fps = request.get("fps", {"numerator": 24, "denominator": 1} if create else None)
    check(type(frames) is int and frames > 0, "Expected a positive frame count.")
    if create:
        # Choose an integral tick count per frame without overflowing the
        # signed 32-bit timeline, even for fractional rates like 30000/1001.
        num, den = fps["numerator"], fps["denominator"]
        check(num > 0 and den > 0, "Expected a positive display rate.")
        base = num // math.gcd(num, den)
        multiplier = min(math.ceil(24000 / base), 2147483647 // (frames * (den // math.gcd(num, den))))
        check(multiplier > 0, "Shot duration exceeds Unreal's frame number range.")
        ticks = base * multiplier
    else:
        resolution = sequence.get_tick_resolution()
        rate = sequence.get_display_rate()
        check(frames * resolution.numerator * rate.denominator <= 2147483647 * rate.numerator * resolution.denominator,
              "Shot duration exceeds Unreal's frame number range.")
    if not create and fps:
        check((rate.numerator, rate.denominator) == (fps["numerator"], fps["denominator"]),
              "Changing an existing frame rate would retime other tracks.")
    index, meshes, materials, bindings = preflight(request, existing, sequence, world, frames)
    if create:
        check(levels.new_level(stage, False), "Cannot create map: " + stage)
        world = editor.get_editor_world()
        check(world and world.get_path_name() == object_path(stage), "Unexpected new map.")
        folder, name = shot.rsplit("/", 1)
        sequence = ue.AssetToolsHelpers.get_asset_tools().create_asset(name, folder, ue.LevelSequence, ue.LevelSequenceFactoryNew())
        check(sequence and sequence.get_path_name() == object_path(shot), "Cannot create sequence: " + shot)
    before = None if create else sequence.get_playback_end()
    change_sequence = (create or frames != before or "cuts" in request
                       or any("keys" in s for s in request.get("actors", [])))
    with ue.ScopedEditorTransaction("OpenFilm shot changes") if live else nullcontext():
        if change_sequence:
            sequence.modify()
            sequence.get_movie_scene().modify()
        if create:
            sequence.set_tick_resolution_directly(ue.FrameRate(numerator=ticks, denominator=1))
            sequence.set_display_rate(ue.FrameRate(numerator=num, denominator=den))
            sequence.set_playback_start(0)
            link = actors.spawn_actor_from_class(ue.LevelSequenceActor, ue.Vector(0, 0, 0))
            check(link, "Cannot add the sequence actor.")
            link.set_actor_label("OF_Sequence")
            link.set_sequence(sequence)
        if create or frames != before:
            for section in [] if create else ending_early(sequence, before, frames):
                section.set_end_frame(frames)
            sequence.set_playback_end(frames)
            duration = sequence.get_playback_end_seconds()
            sequence.set_work_range_end(duration)
            sequence.set_view_range_end(duration)
        cameras = {c["camera"] for c in request.get("cuts", [])}
        for spec in request.get("actors", []):
            name = spec["name"]
            index[name] = place(spec, index.get(name), meshes, materials)
        for name in sorted(cameras | {s["name"] for s in request.get("actors", []) if s.get("keys")}):
            if name not in bindings:
                binding = sequence.add_possessable(index[name])
                check(binding and binding.is_valid(), "Cannot bind " + name)
                binding.set_name(name)
                binding.set_display_name(name)
                bindings[name] = binding
        for spec in request.get("actors", []):
            name = spec["name"]
            if "keys" in spec and name in bindings:
                animate(bindings[name], index[name], spec["keys"], frames)
        if "cuts" in request:
            replace_cuts(sequence, bindings, request["cuts"], frames)
    result = report(world, sequence, actors.get_all_level_actors())
    check(result["end_frame_exclusive"] == frames, "Unexpected playback duration.")
    if "cuts" in request:
        check([(c["camera_name"], c["start_frame"]) for c in result["cuts"]] ==
              [(c["camera"], c["frame"]) for c in request["cuts"]], "Camera cut readback failed.")
    # Never save an edit and only then discover that the caller cannot receive its report.
    result = limit_report(result)
    if change_sequence:
        check(assets.save_loaded_asset(sequence, False), "Could not save the Level Sequence.")
    if create or request.get("actors"):
        check(levels.save_current_level(), "Could not save the map.")
    if live:
        show_shot(sequence, result, saved=True)
    return result
