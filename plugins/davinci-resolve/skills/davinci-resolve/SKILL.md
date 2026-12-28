---
name: davinci-resolve
description: Use the local DaVinci Resolve Studio connector to inspect timelines, import OpenFilm edits, grade clips, make LUTs and bring renders back into the film.
---

# DaVinci Resolve

`openfilm davinci-resolve` lists the installed tools. Check `openfilm davinci-resolve <tool> --help` for the current schema. Use `--json` for structured arguments.

Connecting authorizes the exposed tools without per-call prompts. Prefer `run_script`. Its Python sandbox limits system access, but scripts can change and save projects and start renders. Work only on the requested project and timeline. Use `run_script_unsafe` only when the task needs full system access. Only write or delete LUT and DCTL files within the requested scope.

## Check the session

1. Run `openfilm davinci-resolve get_resolve_status`. If Resolve is closed, `launch_resolve` waits up to 60 seconds. Check status again. This connector needs Resolve Studio 21.1 or later with **Preferences › System › General › External scripting using** set to **Local**.
2. Check the current project and timeline before any change. For example, run `openfilm davinci-resolve run_script --script "result = project.GetName() if project else None"`, then `describe_timeline`. Use `get_scripting_api`, `search_scripting_api` and `get_docs` for the installed API.
3. Keep calls short and check the exit code and returned JSON. A top-level `error` reports failure. Script values are under `result`. After a timeout or exception, inspect the project and job queue before retrying to avoid duplicate timelines or renders.

If a page change or render stalls, check for a modal dialog. A disconnected display can leave Resolve pointing at an unavailable audio device. If that warning recurs, ask the user to select an available audio output in Resolve and dismiss the warning.

## Import the edit

Use OpenFilm's **Export › Editing project › DaVinci Resolve** preset. It writes Final Cut Pro 7 XML (`.xml`, `xmeml`). Keep its media with it. Pass the absolute XML path and a new timeline name to `run_script` as Python string literals assigned to `path` and `name`.

```python
timeline = project.GetMediaPool().ImportTimelineFromFile(
    path, {"timelineName": name, "importSourceClips": True})
assert timeline, "Timeline import failed"
project.SetCurrentTimeline(timeline)
result = {"imported": timeline.GetName(), "active": project.GetCurrentTimeline().GetName()}
```

Compare the imported and active names. Selecting an already active timeline can return false. Use `describe_timeline` to compare frame rate, tracks, clip order and cuts with the XML. Its `rec` frames are relative to the timeline start and `src` frames use the source rate. Both exclude the end frame.

For each media clip, verify `item.GetMediaPoolItem().GetClipProperty("File Path")`, `item.GetSourceStartFrame()` and `item.GetSourceEndFrame()`. A recut with source ranges `[51,69)`, `[3,21)`, `[27,45)` should give three 18-frame clips in that order at matching frame rates. Resolve missing media or mismatched trims before grading.

## Colour

Inspect colour management and the target node with `describe_grade`. Use `list_luts --kind all` to find LUTs and DCTLs. Give `generate_lut` a new filename so existing grades stay intact. Run `project.RefreshLUTList()`, then `item.GetNodeGraph().SetLUT(node, "MCP/name.cube")` on the requested clips. Nodes start at 1. Verify with `describe_grade` and `get_image` at representative timecodes.

## Renders back into the film

Set `TargetDir` to the OpenFilm project's absolute `assets` directory and choose an unused `CustomName`. Confirm the timeline, range, frame rate, dimensions and audio settings. Check `project.SetRenderSettings(...)`, keep the ID from `job = project.AddRenderJob()`, and start only that job with `project.StartRendering([job])`.

Poll `project.GetRenderJobStatus(job)`. Stop on failure or cancellation. After success, use `ffprobe` to check frame count, rate, dimensions and expected audio. Check frames on both sides of cuts.

If asked to append the render, run `openfilm cut add --end assets/take.mp4` from the film folder using the actual filename. For a recut, place trimmed clips in `film.html` and verify their source ranges and order after importing the new XML into a separate Resolve timeline.
