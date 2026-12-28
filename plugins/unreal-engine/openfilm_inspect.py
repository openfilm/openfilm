"""Read the saved Level Sequence in a commandlet, or the focused sequence in the editor."""
import json
import os
import tempfile

import unreal


def inspect_sequence(asset):
    if asset:
        sequence = unreal.load_asset(asset)
    else:
        editor = unreal.LevelSequenceEditorBlueprintLibrary
        sequence = editor.get_focused_level_sequence() or editor.get_current_level_sequence()
    if not isinstance(sequence, unreal.LevelSequence):
        raise ValueError("Expected a Level Sequence at " + asset if asset else "Open a Level Sequence in Sequencer first.")

    rate = sequence.get_display_rate()
    bindings = {}
    cuts = []
    warnings = []
    # Only direct camera cuts belong to this sequence's display-frame timebase.
    tracks = sequence.get_tracks() if hasattr(sequence, "get_tracks") else sequence.get_master_tracks()
    for track in tracks:
        if not isinstance(track, unreal.MovieSceneCameraCutTrack):
            continue
        for section in track.get_sections():
            start = section.get_start_frame() if section.has_start_frame() else None
            end = section.get_end_frame() if section.has_end_frame() else None
            if start is None or end is None:
                warnings.append("Open-ended camera cut at {} to {}.".format(start, end))
            binding = sequence.resolve_binding_id(section.get_camera_binding_id())
            identity = name = None
            if binding and binding.is_valid():
                identity = binding.get_id().to_string()
                name = str(binding.get_display_name()) or binding.get_name()
                bindings[identity] = {"id": identity, "name": name}
            else:
                warnings.append("Unresolved camera binding at {} to {}.".format(start, end))
            cuts.append({
                "start_frame": start, "end_frame_exclusive": end,
                "camera_id": identity, "camera_name": name, "active": section.is_active(),
            })
    if not cuts:
        warnings.append("No direct camera cuts. Inspect nested shot sequences separately.")
    cuts.sort(key=lambda cut: (cut["start_frame"] is not None, cut["start_frame"] or 0))
    return {
        "project": unreal.Paths.convert_relative_path_to_full(unreal.Paths.get_project_file_path()),
        "engine_version": unreal.SystemLibrary.get_engine_version(),
        "sequence": sequence.get_path_name(),
        "frame_rate": {"numerator": rate.numerator, "denominator": rate.denominator},
        "start_frame": sequence.get_playback_start(),
        "end_frame_exclusive": sequence.get_playback_end(),
        "camera_bindings": list(bindings.values()),
        "cuts": cuts,
        "warnings": warnings,
    }


def main():
    output = os.environ.get("OPENFILM_REPORT")
    report = {"connector": "unreal-engine"}
    try:
        asset = os.environ.get("OPENFILM_UE_SEQUENCE") if output else None
        if output and not asset:
            raise ValueError("Missing OPENFILM_UE_SEQUENCE for the commandlet.")
        report.update(inspect_sequence(asset))
    except Exception as error:
        report["error"] = str(error) or type(error).__name__
    if not output:
        fd, output = tempfile.mkstemp(prefix="openfilm-unreal-", suffix=".json")
        os.close(fd)
    with open(output, "w", encoding="utf-8") as file:
        json.dump(report, file, ensure_ascii=False, allow_nan=False)
    if "error" in report:
        unreal.log_error(report["error"])
    unreal.log("OpenFilm Level Sequence report: " + output)


main()
