"""Render one Level Sequence in a transient Movie Render Queue on the editor thread."""
from pathlib import Path

import unreal


# Keep the executor, its queue and Python delegates alive across editor ticks.
_active = None


def _open_map(editor, levels, level, live):
    world = editor.get_editor_world()
    if live:
        utils = unreal.EditorLoadingAndSavingUtils
        if utils.get_dirty_map_packages() or utils.get_dirty_content_packages():
            raise RuntimeError("Save or revert unsaved changes before rendering.")
    if not world or world.get_path_name().split(".")[0] != level:
        if live:
            raise RuntimeError("Open the requested map in Unreal Editor before rendering.")
        asset = unreal.get_editor_subsystem(unreal.EditorAssetSubsystem).find_asset_data(level)
        if not asset.is_valid() or str(asset.asset_class_path.asset_name) != "World" or not levels.load_level(level):
            raise ValueError("Cannot open map " + level)
        world = editor.get_editor_world()
        if not world or world.get_path_name().split(".")[0] != level:
            raise RuntimeError("Unreal did not load " + level)
    return world


def _check_cuts(sequence, world, start, end):
    # Nested sequences and spawnable cameras resolve at playback time. Check
    # straight cuts here so a missing level actor cannot silently yield a pawn view.
    tracks = sequence.get_tracks()
    if any(isinstance(track, unreal.MovieSceneSubTrack) for track in tracks):
        return
    actors = {b.get_id().to_string() for b in sequence.get_possessables()}
    ranges = []
    for track in tracks:
        if not isinstance(track, unreal.MovieSceneCameraCutTrack):
            continue
        for cut in track.get_sections():
            first = max(start, cut.get_start_frame()) if cut.has_start_frame() else start
            last = min(end, cut.get_end_frame()) if cut.has_end_frame() else end
            if not cut.is_active() or last <= first:
                continue
            binding = sequence.resolve_binding_id(cut.get_camera_binding_id())
            if not binding or not binding.is_valid():
                raise ValueError(f"Missing camera binding at frame {first}.")
            if binding.get_id().to_string() in actors and not sequence.locate_bound_objects(binding, world):
                raise ValueError(f"Camera {binding.get_display_name()} is missing from the requested map.")
            ranges.append((first, last))
    cursor = start
    for first, last in sorted(ranges):
        if first > cursor:
            break
        cursor = max(cursor, last)
    if cursor < end:
        raise ValueError(f"No active camera cut at frame {cursor}.")


def _configure(request):
    if not hasattr(unreal, "MoviePipelinePIEExecutor"):
        raise RuntimeError("Enable the Movie Render Queue plugin and restart Unreal Editor.")
    subsystem = unreal.get_editor_subsystem(unreal.MoviePipelineQueueSubsystem)
    editor = unreal.get_editor_subsystem(unreal.UnrealEditorSubsystem)
    levels = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
    if subsystem.is_rendering() or levels.is_in_play_in_editor() or editor.get_game_world():
        raise RuntimeError("Finish the current render or Play In Editor session first.")

    directory = Path(request["output_dir"])
    if not directory.is_absolute() or not directory.is_dir() or any(directory.iterdir()):
        raise ValueError("Rendering requires an empty absolute output directory.")
    world = _open_map(editor, levels, request["map"], request["live"])
    sequence = unreal.load_asset(request["sequence"])
    if not isinstance(sequence, unreal.LevelSequence):
        raise ValueError("Expected a Level Sequence at " + request["sequence"])
    rate = sequence.get_display_rate()
    start, end = sequence.get_playback_start(), sequence.get_playback_end()
    frames = end - start
    if frames <= 0 or rate.numerator <= 0 or rate.denominator <= 0:
        raise ValueError("The sequence must have a positive frame rate and playback range.")
    _check_cuts(sequence, world, start, end)

    # Never replace or submit the queue owned by the user's MRQ panel.
    queue = unreal.MoviePipelineQueue()
    job = queue.allocate_new_job(unreal.MoviePipelineExecutorJob)
    job.map = unreal.SoftObjectPath(world.get_path_name())
    job.sequence = unreal.SoftObjectPath(sequence.get_path_name())
    config = job.get_configuration()
    output = config.find_or_add_setting_by_class(unreal.MoviePipelineOutputSetting)
    output.output_directory = unreal.DirectoryPath(path=directory.as_posix())
    output.output_resolution = unreal.IntPoint(request["width"], request["height"])
    output.file_name_format = "frame_{frame_number_rel}"
    output.zero_pad_frame_numbers = 4
    output.override_existing_output = False
    output.flush_disk_writes_per_shot = True
    # Build fresh GPU history on the first pose of *each* cut. Do not pre-roll
    # through the previous camera or advance the sequence's output frame range.
    sampling = config.find_or_add_setting_by_class(unreal.MoviePipelineAntiAliasingSetting)
    sampling.use_camera_cut_for_warm_up = False
    sampling.engine_warm_up_count = 4
    sampling.render_warm_up_frames = True
    sampling.render_warm_up_count = 16
    # A moving cut can carry velocity from the previous camera even after
    # warm-up. MRQ restores this job-only override when the pipeline shuts down.
    overrides = config.find_or_add_setting_by_class(unreal.MoviePipelineConsoleVariableSetting)
    if not overrides.add_or_update_console_variable("r.MotionBlurQuality", 0.0):
        raise RuntimeError("Cannot disable motion blur for this render.")
    config.find_or_add_setting_by_class(unreal.MoviePipelineDeferredPassBase)
    config.find_or_add_setting_by_class(unreal.MoviePipelineImageSequenceOutput_PNG)
    executor = unreal.MoviePipelinePIEExecutor(subsystem)
    executor.set_is_rendering_offscreen(True)
    return executor, queue, directory, frames, rate


def start(request, done):
    """Start a render, delivering either frame metadata or an error to done once."""
    global _active
    if _active is not None:
        done({"error": "A render is already in progress."})
        return
    try:
        executor, queue, directory, frames, rate = _configure(request)
        errors = []

        def failed(_executor, _pipeline, fatal, text):
            if fatal:
                errors.append(str(text))

        def finished(completed, success):
            global _active
            if not _active or _active[0] != completed:
                return
            _active = None
            try:
                if errors or not success:
                    raise RuntimeError("; ".join(errors) or "Movie Render Queue failed or was cancelled.")
                for index in range(frames):
                    frame = directory / f"frame_{index:04d}.png"
                    if not frame.is_file() or not frame.stat().st_size:
                        raise RuntimeError("Movie Render Queue missed " + frame.name)
                result = {"fps": {"numerator": rate.numerator, "denominator": rate.denominator}, "frames": frames}
            except Exception as exc:
                result = {"error": str(exc)}
            done(result)

        executor.on_executor_errored_delegate.add_callable_unique(failed)
        executor.on_executor_finished_delegate.add_callable_unique(finished)
    except Exception as exc:
        done({"error": str(exc) or type(exc).__name__})
        return

    _active = (executor, queue, failed, finished)
    try:
        executor.execute(queue)
    except Exception as exc:
        if not _active or _active[0] != executor:
            raise  # A synchronous completion already invoked done.
        _active = None
        done({"error": str(exc) or type(exc).__name__})
