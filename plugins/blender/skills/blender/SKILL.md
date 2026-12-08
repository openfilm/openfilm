---
name: blender
description: Blender on this computer, through Blender Lab's official MCP server (`openfilm blender …`). Read it before you make, change, render or read anything in Blender for the film, such as 3D titles, product shots and scenes.
---

# Blender

`openfilm blender` lists what Blender's server does and says where Blender is on this computer (its path, for the commands below); `openfilm blender <tool> --help` says what a tool takes. A tool that runs code or writes a file is asked of the person first.

## Two ways in

- **The person's open Blender**: `execute_blender_code`, the `get_*` tools without `_for_cli`, the screenshots. Their scene as they see it, for work they asked for in it. Blender must be open with the add-on serving. If a tool says it cannot reach Blender, ask the person to open Blender (or restart it once after connecting), or work headless.
- **Headless**: `execute_blender_code_for_cli` and the `*_for_cli` tools open a .blend in a background Blender and show nothing. Use them for scenes you make yourself. In your code, assign a dict to `result` to get data back.

Look before you change: read the scene (`get_objects_summary`, `get_blendfile_summary_*`) and keep its names and structure. Look up `bpy` calls with `search_api_docs` and `get_python_api_docs` for the version here; Blender 5 renders video with `image_settings.media_type = 'VIDEO'` first.

## Made for the film

- **Size**: the film's stage, film.html's `<meta name="viewport" content="width=…, height=…">`. Render at exactly that (`render.resolution_x`, `resolution_y`, `resolution_percentage = 100`).
- **Frame rate**: 30, unless the film's own footage is another (`ffprobe` one of its videos). Set `render.fps` and the frame range to the seconds the clip needs.
- **Where**: everything stays in the project folder: a .blend you make under `blender/`, renders under `assets/`, as absolute paths inside the project. Never write outside it.
- **What**: an opaque shot is MP4 (`media_type = 'VIDEO'`, `file_format = 'FFMPEG'`, `ffmpeg.format = 'MPEG4'`, `ffmpeg.codec = 'H264'`). A title or an object over other shots is WebM with alpha: `render.film_transparent = True`, `ffmpeg.format = 'WEBM'`, `ffmpeg.codec = 'WEBM'`, `image_settings.color_mode = 'RGBA'`. EEVEE (`BLENDER_EEVEE`) is fast; Cycles only when asked.

## Rendering

A render takes as long as it takes, so never through a tool (a call is waited for five minutes at most). Save the scene, then run Blender headless yourself, in the background, its log beside the render:

    "<Blender>" --background "<project>/blender/title.blend" --python-expr "import bpy; bpy.ops.render.render(animation=True)" > "<project>/blender/title.log" 2>&1 &

`<Blender>` is the path `openfilm blender` says. Settings go into the .blend before (headless code, `bpy.ops.wm.save_mainfile()`), or into a script passed with `--python`. Read the log's end until it says `Blender quit`, then check the file with `ffprobe` (size, frame rate, length) and look at a frame before you use it.

Then put it in the film: `openfilm cut add assets/title.webm` appends it; to place it over another shot or at a moment, write its clip into film.html (the film skill says how).

## Care

- Ask before changing the person's own scene or .blend files beyond what they asked; work on a copy when unsure.
- A .blend made for the film keeps its textures inside the project (`bpy.ops.file.pack_all()` or files under `blender/`), so the project moves whole.
