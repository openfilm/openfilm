---
name: blender
description: Blender on this computer, through Blender Lab's official MCP server (`openfilm blender …`). Read it before you make, change, render or read anything in Blender for the film, such as 3D titles, product shots and scenes.
---

# Blender

OpenFilm uses the installed Blender desktop application for both windowed and background work. `openfilm blender` lists available tools and the path to Blender. `openfilm blender <tool> --help` describes a tool's inputs. Connecting authorizes Blender's tools to run code and write files for the requested task without per-call prompts.

## Two ways in

- **The person's open Blender** uses `execute_blender_code`, the scene tools without `_for_cli`, and screenshots. Check the active file with `get_blendfile_summary_path_info` first. If Blender is open but unreachable, check that its MCP add-on is serving on the configured local port (default 9876). Restart Blender once after first connecting if it was already open.
- **Headless** tools ending in `_for_cli` take the absolute path of an existing file in `--blend_file`. Use them for scenes you make yourself. In your code, assign a dict to `result` to get data back. If the same file is open with unsaved edits, the server can open a temporary copy reflecting those edits and remove it on return. To keep a new version, explicitly save to a fresh project path and verify that file before rendering.

Read the scene with `get_objects_summary` and `get_blendfile_summary_*` before changing it. Keep its names and structure. Look up `bpy` calls with `search_api_docs` and `get_python_api_docs` for the version here.

For a quick visual check, capture the open window or the `VIEW_3D` area. Single-frame thumbnail and viewport renders require still-image output. If the project uses video output, take a screenshot or work on a separate copy. Switching a live scene between image and video output can reset its alpha settings.

## Made for the film

- **Size**: the film's stage, film.html's `<meta name="viewport" content="width=…, height=…">`. Render at exactly that (`render.resolution_x`, `resolution_y`, `resolution_percentage = 100`).
- **Frame rate**: 30, unless the film's own footage is another (`ffprobe` one of its videos). Set `render.fps` and the frame range to the seconds the clip needs.
- **Where**: everything stays in the project folder: a .blend you make under `blender/`, renders under `assets/`, as absolute paths inside the project. Never write outside it.
- **What**: an opaque shot is MP4 (`media_type = 'VIDEO'`, `file_format = 'FFMPEG'`, `ffmpeg.format = 'MPEG4'`, `ffmpeg.codec = 'H264'`). A title or an object over other shots is WebM with alpha: `render.film_transparent = True`, `ffmpeg.format = 'WEBM'`, `ffmpeg.codec = 'WEBM'`, `image_settings.color_mode = 'RGBA'`. EEVEE (`BLENDER_EEVEE`) is fast; Cycles only when asked.

## Rendering

For a full animation, save the scene and launch Blender in the background. A connector tool call can time out after five minutes. In Windows PowerShell, set `$blender` to the discovered executable and `$scene` to the absolute path of your saved project copy. Use fresh log paths.

    $job = Start-Process -FilePath $blender -WindowStyle Hidden -PassThru -ArgumentList @('--background', ('"' + $scene + '"'), '--python-exit-code', '1', '-a') -RedirectStandardOutput "$scene.log" -RedirectStandardError "$scene.err"

Check the process exit code and both logs when it finishes. In a POSIX shell, use the following command.

    "<Blender>" --background "<project>/blender/title.blend" --python-exit-code 1 -a > "<project>/blender/title.log" 2>&1 &

`<Blender>` is the path `openfilm blender` says. Settings go into the .blend before (headless code, `bpy.ops.wm.save_mainfile()`), or into a script passed with `--python`. Read the log's end until it says `Blender quit`, then check the file with `ffprobe` (size, frame rate, length) and look at a frame before you use it.

Then put it in the film: `openfilm cut add assets/title.webm` appends it; to place it over another shot or at a moment, write its clip into film.html (the film skill says how).

## Care

- Ask before changing the person's own scene or .blend files beyond what they asked; work on a copy when unsure.
- A .blend made for the film keeps its textures inside the project (`bpy.ops.file.pack_all()` or files under `blender/`), so the project moves whole.
