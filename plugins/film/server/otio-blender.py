"""Open a copied OpenFilm timeline with Blender's native OpenTimelineIO importer on macOS."""
import hashlib
import json
from fractions import Fraction
import os
from pathlib import Path
import sys

import bpy


def media_paths(value):
    if isinstance(value, dict):
        if value.get("OTIO_SCHEMA", "").startswith("ExternalReference."):
            yield Path(value["target_url"])
        for child in value.values():
            yield from media_paths(child)
    elif isinstance(value, list):
        for child in value:
            yield from media_paths(child)


def available_folder(package):
    for number in range(1, sys.maxsize):
        name = "Blender Project" if number == 1 else f"Blender Project ({number})"
        folder = package / name
        try:
            folder.mkdir()
            return folder
        except FileExistsError:
            continue



def video_sources(document):
    # An imported strip has this OpenFilm ID even if Blender has renamed two equal strip names.
    clips = {}
    for track in document["tracks"]["children"]:
        if track.get("kind") != "Video":
            continue
        for clip in track.get("children", []):
            group = clip.get("metadata", {}).get("openfilm", {}).get("link_group")
            if group:
                clips[group] = None if group in clips else clip
    return clips



def known_clock(path, proof, cache):
    if not isinstance(proof, dict) or not isinstance(proof.get("sha256"), str):
        return False
    try:
        stat = path.stat()
        if stat.st_size != proof.get("bytes") or stat.st_size > 8 * 1024 * 1024:
            return False
        key = (path, stat.st_mtime_ns, stat.st_size)
        if key not in cache:
            with path.open("rb") as stream:
                cache[key] = hashlib.file_digest(stream, "sha256").hexdigest()
        return cache[key] == proof["sha256"]
    except OSError:
        return False


def frame_keys(first, total, project_rate):
    # Blender rounds linear retiming to the nearest source frame. Constrain each segment so all
    # whole timeline frames, including those outside the current cut, select the original floor PTS.
    ratio = Fraction(30) / Fraction(project_rate).limit_denominator(1001)
    n, d = ratio.numerator, ratio.denominator
    origin = -(first * d // n)
    if (first * d + origin * n) // d > 0:
        origin -= 1
    end = ((total - first) * d + n - 1) // n
    source = [max(0, (first * d + frame * n) // d) for frame in range(origin, end)] + [total]
    count = len(source)
    cost, previous = [count] * count, [0] * count
    cost[0] = 0
    for i in range(count - 1):
        lo, hi = 0.0, float("inf")
        for j in range(i + 1, count):
            width, rise = j - i, source[j] - source[i]
            slope = rise / width
            if lo < slope < hi and cost[i] + 1 < cost[j]:
                cost[j], previous[j] = cost[i] + 1, i
            # A strict margin avoids single-precision half-frame ties in Blender's sequencer.
            lo = max(lo, (rise - 0.499) / width)
            hi = min(hi, (rise + 0.499) / width)
            if hi <= lo:
                break
    if cost[-1] > 24:
        return None
    nodes = [count - 1]
    while nodes[-1]:
        nodes.append(previous[nodes[-1]])
    return [(origin + i, source[i]) for i in reversed(nodes)]


def restore_fractional_rate(strip, clip, project_fps, cache, linked_clock=None):
    rates = (24000 / 1001, 24, 25) if linked_clock else (25, 24000 / 1001)
    if project_fps not in rates or not clip or clip.get("effects") or strip.retiming_keys or strip.use_reverse_frames:
        return
    ref = clip["media_references"][clip["active_media_reference_key"]]
    proof = linked_clock or ref.get("metadata", {}).get("openfilm", {}).get("constant_30_fps")
    if not isinstance(proof, dict) or not clip.get("source_range") or not ref.get("available_range"):
        return
    start = clip["source_range"]["start_time"]
    duration = clip["source_range"]["duration"]
    available = ref["available_range"]
    total = available["duration"]["value"]
    first, length = start["value"], duration["value"]
    file = Path(ref["target_url"]).resolve()
    if (available["start_time"]["value"] != 0 or {start["rate"], duration["rate"], available["duration"]["rate"]} != {30}
            or not all(v == int(v) for v in (first, length, total)) or not 0 <= first < first + length <= total <= 600
            or total != proof.get("frames") or strip.frame_duration != total or abs(strip.fps - 30) > 0.0001
            or strip.frame_final_duration != round(length * project_fps / 30)
            or Path(strip.filepath).resolve() != file or not known_clock(file, proof, cache)):
        return
    keys = frame_keys(int(first), int(total), project_fps)
    if not keys or (linked_clock and any(a[1] >= b[1] for a, b in zip(keys, keys[1:]))):
        return
    left, right = int(strip.frame_final_start), int(strip.frame_final_end)
    strip.frame_offset_start = 0
    strip.frame_offset_end = 0
    strip.frame_start = 0
    strip.retiming_keys.add(timeline_frame=0)
    for _, source_frame in keys[1:-1]:
        strip.retiming_keys.add(timeline_frame=source_frame)
    for i, (frame, _) in enumerate(keys[1:], 1):
        strip.retiming_keys[i].timeline_frame = frame - keys[0][0]
    strip.frame_start = left + keys[0][0]
    strip.frame_final_start = left
    strip.frame_final_end = right
    return True


def restore_double_rate(strip, clip, project_fps):
    # Blender 5.3 imports a native frame for every scene frame, including at twice the source FPS.
    if not clip or clip.get("effects") or strip.retiming_keys or strip.use_reverse_frames:
        return
    reference = clip["media_references"][clip["active_media_reference_key"]]
    if not reference.get("available_range") or not clip.get("source_range"):
        return
    source = reference["available_range"]
    start = clip["source_range"]["start_time"]
    length = clip["source_range"]["duration"]
    native = start["rate"]
    first, count = start["value"], length["value"]
    total = source["duration"]["value"]
    source_path = Path(reference["target_url"]).resolve()
    if (project_fps != 2 * native or abs(strip.fps - native) > 0.0001
            or length["rate"] != native or source["duration"]["rate"] != native
            or source["start_time"]["value"] != 0 or int(first) != first or int(count) != count
            or not (0 <= first < first + count <= total) or total <= 1
            or strip.frame_duration != total or strip.frame_final_duration != 2 * count
            or Path(strip.filepath).resolve() != source_path):
        return
    left, right = int(strip.frame_final_start), int(strip.frame_final_end)
    strip.frame_offset_start = 0
    strip.frame_offset_end = 0
    strip.frame_start = 0
    strip.retiming_keys.add(timeline_frame=0)
    strip.retiming_keys[-1].timeline_frame = int(2 * total)
    strip.frame_start = left - 2 * first
    strip.frame_final_start = left
    strip.frame_final_end = right
    return True


def cache_linked_audio(strip, frames):
    # Blender's streaming AAC reader can drop the opening samples. Keep the original link and
    # decode this short stereo recording in memory. Gate on untrimmed audio, not just video length.
    sound = strip.sound
    if (sound and sound.samplerate == 48000 and sound.channels == "STEREO"
            and strip.frame_duration == frames and 0 < frames <= 400
            and not strip.frame_offset_start and not strip.frame_offset_end and not strip.sound_offset):
        sound.use_memory_cache = True


def restore_linked_50(scene, strip, clip, proof):
    """The 30-to-50 cadence uses exact source indices. Fractional retiming can slip at a repeated exposure."""
    strips = scene.sequence_editor.strips
    left, right = int(strip.frame_final_start), int(strip.frame_final_end)
    frames = proof["frames"]
    source = clip["media_references"][clip["active_media_reference_key"]]
    if (len(strips) != 2 or not 2 <= frames <= 240 or strip.frame_duration != frames
            or abs(strip.fps - 30) > 0.0001 or strip.retiming_keys or strip.use_reverse_frames
            or clip.get("effects") or clip["source_range"]["start_time"]["value"] != 0
            or clip["source_range"]["duration"]["value"] != frames or left != strip.frame_start
            or Path(strip.filepath).resolve() != Path(source["target_url"]).resolve()
            or left != scene.frame_start or right != scene.frame_end + 1 or right - left != round(frames * 5 / 3)):
        return
    sound = next((s for s in strips if s.type == "SOUND"), None)
    if not sound or (sound.frame_final_start, sound.frame_final_end) != (left, right):
        return
    cache_linked_audio(sound, right - left)
    effect = strips.new_effect(name="OpenFilm 30p to 50p", type="SPEED", channel=max(s.channel for s in strips) + 1,
                               frame_start=left, length=right - left, input1=strip)
    effect.speed_control = "FRAME_NUMBER"
    effect.use_frame_interpolate = False
    for frame in range(right - left):
        effect.speed_frame_number = frame * 3 // 5
        if not effect.keyframe_insert(data_path="speed_frame_number", frame=left + frame):
            return
    return effect.frame_final_start == left and effect.frame_final_end == right


def save_project(timeline):
    package = timeline.parent
    os.chdir(package)
    document = json.loads(timeline.read_text(encoding="utf-8"))
    media = list(media_paths(document))
    media_hashes = {}
    linked_clock = globals().get("OPENFILM_LINKED_CLOCK")
    if linked_clock:
        if bpy.app.version[:2] != (5, 3):
            raise RuntimeError("This linked-media launcher requires Blender 5.3")
        if len(set(media)) != 1 or not known_clock(media[0].resolve(), linked_clock, media_hashes):
            raise RuntimeError("The linked original has changed or moved. Export the project again.")
    for path in media:
        if not path.is_file() or not os.access(path, os.R_OK):
            raise FileNotFoundError(f"Missing or unreadable media: {path}")

    # Blender resolves ordinary relative OTIO media from its working directory while loading.
    # Once stored in a .blend, the same file needs Blender's // notation relative to that .blend.
    window = bpy.context.window
    scene = window.scene
    scene.name = document.get("name") or timeline.stem
    # The native importer fits strips to the receiving scene. Set the stage before it creates them.
    stage = document["metadata"]["openfilm"]["stage"]
    scene.render.resolution_x = stage["w"]
    scene.render.resolution_y = stage["h"]
    scene.render.resolution_percentage = 100
    scene.sequence_editor_create()
    window.workspace.sequencer_scene = scene
    if bpy.ops.wm.otio_import(filepath=str(timeline)) != {"FINISHED"}:
        raise RuntimeError("Blender could not import this timeline")
    area = next((area for area in window.screen.areas if area.type == "VIEW_3D"), None)
    if area:
        area.type = "SEQUENCE_EDITOR"
        area.spaces.active.view_type = "SEQUENCER_PREVIEW"
    scene.frame_set(scene.frame_start)
    output = available_folder(package)
    try:
        packaged = {(package / path).resolve() for path in media if not path.is_absolute()}
        directories = {path.parent for path in packaged}

        def localize(data, key, candidates):
            path = getattr(data, key)
            if not path or path.startswith("//"):
                return
            # Blender may canonicalize a relative input, notably for shared Sound datablocks.
            source = (package / path).resolve()
            if source in candidates:
                setattr(data, key, bpy.path.relpath(str(source), start=str(output)))

        restored = False
        whole_clock = linked_clock
        if not whole_clock and bpy.app.version[:2] == (5, 3) and len(set(media)) == 1:
            # The package may have moved or had its media replaced since export.
            proof = document["metadata"]["openfilm"].get("complete_30_fps")
            if not media[0].is_absolute() and known_clock(media[0].resolve(), proof, media_hashes):
                whole_clock = proof
        pending_50 = None
        clips = video_sources(document)
        project_fps = document["metadata"]["openfilm"]["fps"]
        for strip in scene.sequence_editor.strips_all:
            if strip.type == "MOVIE":
                metadata = strip.get("otio_metadata", {}).get("openfilm")
                if isinstance(metadata, str) and bpy.app.version[:2] == (5, 3):
                    group = json.loads(metadata).get("link_group")
                    clip = clips.get(group)
                    if whole_clock:
                        if (clip and whole_clock["frames"] == strip.frame_duration
                                and clip["source_range"]["start_time"]["value"] == 0):
                            if project_fps in (60, 60000 / 1001):
                                # For verified short 30p footage, both rates repeat each exposure twice.
                                restored = restore_double_rate(strip, clip, 60)
                            elif project_fps == 50:
                                pending_50 = (strip, clip)
                            else:
                                restored = restore_fractional_rate(strip, clip, project_fps, media_hashes, whole_clock)
                    else:
                        restore_double_rate(strip, clip, project_fps)
                        restore_fractional_rate(strip, clip, project_fps, media_hashes)
                # Validate the 50p source path before changing it to Blender's project-relative form.
                if not pending_50 or pending_50[0] != strip:
                    localize(strip, "filepath", packaged)
            elif strip.type == "IMAGE":
                localize(strip, "directory", directories)
            elif strip.type == "SOUND" and strip.sound:
                localize(strip.sound, "filepath", packaged)
                # Blender retains foreign OTIO properties on the strip it actually imported.
                # Apply a constant linear gain only; an automation envelope has different timing semantics.
                metadata = strip.get("otio_metadata", {}).get("openfilm")
                if isinstance(metadata, str):
                    mix = json.loads(metadata)
                    if "gain" in mix and not mix.get("levels"):
                        strip.volume = mix["gain"]

        # Creating a speed effect changes the strip collection. Wait until the importer iteration is done.
        if pending_50:
            restored = restore_linked_50(scene, *pending_50, whole_clock)
            localize(pending_50[0], "filepath", packaged)
        if linked_clock and not restored:
            raise RuntimeError("The linked source or timeline no longer matches the exported clock")
        target = output / (timeline.stem + ".blend")
        if bpy.ops.wm.save_as_mainfile(filepath=str(target), relative_remap=False) != {"FINISHED"}:
            raise RuntimeError(f"Blender could not save {target}")
        print(f"OpenFilm Blender project: {target}", flush=True)
    except Exception:
        if not any(output.iterdir()):
            output.rmdir()
        raise


save_project(Path(sys.argv[sys.argv.index("--") + 1]).resolve())
