---
name: davinci-resolve
description: DaVinci Resolve Studio on this computer, through Resolve's own MCP server (`openfilm davinci-resolve …`). Read it before you take the film into Resolve, grade or make LUTs there, render from it, or read its projects and timelines.
---

# DaVinci Resolve

`openfilm davinci-resolve` lists what Resolve's server does; `openfilm davinci-resolve <tool> --help` says what a tool takes. Its sandboxed scripts (`run_script`) run without asking: the person allowed them when they connected. A script outside the sandbox (`run_script_unsafe`) and deleting or overwriting a LUT or DCTL are asked of them each time.

## Before anything

- `get_resolve_status`: whether Resolve is running and reachable. If it is not, `launch_resolve` opens it (it waits up to a minute).
- If it stays unreachable, Resolve's Preferences › System › General › External scripting using must be Local: ask the person to set it, then try again. Resolve's free edition has no external scripting.
- Write scripts against the API here: `get_scripting_api` and `search_scripting_api` for the calls, `get_scripting_docs` for how they behave. Keep a script short, and read what it returns before the next one.

## The film into Resolve

Resolve takes a cut whole as an editing project: the person exports one from OpenFilm's Export (Editing project, FCPXML) into the project folder, and a script imports it, `project.GetMediaPool().ImportTimelineFromFile(path)`. Without one, build the timeline in a script from film.html's video and sound clips: their files into the media pool (`resolve.GetMediaStorage().AddItemListToMediaPool(paths)`), then `MediaPool.AppendToTimeline` with each clip's in and out frames.

<!-- in a terminal -->
A page or a title of the film is no file Resolve reads: render it first (`openfilm film render`) when it is needed there.

<!-- in the app -->
A page or a title of the film is no file Resolve reads: when it is needed there, the person exports it first, from Studio's Export.

<!-- everywhere -->
Tell the person the timeline's name in Resolve; their own projects stay as they are (a new timeline, or a new project when they asked for one).

## Colour

- `generate_lut` makes a .cube LUT from a Python transform; `list_luts` and `list_dctls` say what is there. A LUT goes on a clip in a script: `project.RefreshLUTList()`, then `item.GetNodeGraph().SetLUT(node, path)` (nodes count from 1).
- Change a grade only where the person asked, and say which clips you changed.

## Renders back into the film

Render to the project folder, never elsewhere: set the render's `TargetDir` to `<project>/assets` and a clear `CustomName`, at the film's stage size (film.html's `<meta name="viewport" content="width=…, height=…">`) unless asked otherwise. A render runs in Resolve: set it (`project.SetRenderSettings({...})`), start it (`job = project.AddRenderJob()`, `project.StartRendering([job])`), then ask `project.IsRenderingInProgress()` until it is done, each call short. Check the file with `ffprobe`, then `openfilm cut add assets/<name>.mov` puts it at the end of the film; to place it elsewhere, write its clip into film.html.
