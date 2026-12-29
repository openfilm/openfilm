---
name: after-effects
description: Create and revise animated titles in After Effects, render H.264 video with source audio, or check layers, footage and camera cuts in XML projects and composition snapshots.
---

# After Effects

Run `openfilm after-effects editor_status` first. It locates the Windows editor and the standalone `OpenFilmInspect.jsx` script without starting After Effects. Check `trusted` and `signature.status`. A detected path alone does not establish trust or activation. To select a specific installation, set `AFTER_EFFECTS_PATH` to the full path of `AfterFX.exe` before starting OpenFilm.

## Create a title, revise it and render

Connecting After Effects authorizes these three tools. Use licensed After Effects on Windows and only the trusted local footage the person requested. Check that the editor allows script file writes and has a built-in H.264 output module template. Leave the user's preferences unchanged. If the signature check fails, stop native work. The four read-only tools remain available.

Use absolute paths. Each `--output` must name a **directory that does not exist yet**. Keep the original footage in place because the project links to it. This example uses a 24 fps clip longer than two seconds.

```powershell
openfilm after-effects create_shot --source "D:/Film/Dawn.mov" --output "D:/Film/Title v1" --title "First light" --accent "#33C0F0" --enterFrames 8 --cutFrame 36 --mode batch --render false
openfilm after-effects edit_shot --project "D:/Film/Title v1/OpenFilm.aep" --output "D:/Film/Title v2" --title "Daybreak" --accent "#FFC552" --enterFrames 8 --cutFrame 36 --render true
openfilm after-effects render_shot --project "D:/Film/Title v2/OpenFilm.aep" --output "D:/Film/Separate render"
```

- `create_shot` takes an MP4, MOV or AVI with at least three frames. The editable composition has six native layers named Title, Accent, Plate, Camera A, Camera B and Source. Source audio is enabled when present.
- `edit_shot` saves a new version. Both tools require a title of 1–60 characters. Optionally specify an accent in `#RRGGBB` format, the title entrance duration in frames and the zero-based frame where Camera B takes over. Use positive frame counts below the clip length. In the example the cut occurs at 1.5 seconds.
- Both tools default to a separate background process (`AfterFX.com -m -noui`). Use `--mode editor` only when the user wants to work in the visible editor. It runs JSX through `AfterFX.com -r` and changes the active project. Creation requires a clean empty project. Editing accepts a clean empty project or the exact unmodified input project already open. Never discard work to satisfy these conditions.
- Creation and editing write `OpenFilm.aep` and `report.json`. Use `--render true` to also render `Video.mp4` through the built-in queue. The last example is optional. It uses a separate `aerender` process to render a saved version later. Both editing and separate rendering require an unmodified project made by this tool. Keep its accompanying files together.

Verify the returned paths and report before handing off the project. For video, check that the MP4 plays, the title enters and the audio matches the source. A camera switch alone may leave a 2D video layer visually unchanged. If an operation fails, preserve any partial output and retry in a new directory.

## Read a saved project

Use a local XML copy made with **File → Save As → Save a Copy As XML**. Keep the original binary `.aep` project in After Effects. See [Adobe’s project format guide](https://helpx.adobe.com/after-effects/desktop/work-with-projects/after-effects-projects/projects.html).

`openfilm after-effects inspect_project --project "D:/Film/Shot.aepx"`

This reads saved UTF-8 XML up to 32 MiB, including composition and layer names written explicitly in the file. A null name means the XML did not expose it. File references are strings from the project. `inspect_project` never follows these paths or checks whether that media is available. It does not decode binary chunks, expressions, effects or layer timing. Use an editor snapshot for the active composition.

## Export a snapshot

1. In a licensed copy of After Effects, select a single composition and move the playhead to the desired frame. Unsaved edits are included.
2. Choose **File → Scripts → Run Script File** and select the `OpenFilmInspect.jsx` path returned as `script` by `editor_status`. This standalone export works independently of the shot tools, including on other projects.
3. Read the new temporary JSON path shown by the script. The report includes project and footage paths, so keep it local. The script does not save the project or change its playhead. If writing is disabled, leave the user's preferences unchanged. The relevant After Effects option is **Scripting & Expressions → Allow Scripts To Write Files And Access Network**. Use XML inspection if permission is unavailable.

`openfilm after-effects read_editor_report --file "D:/Temp/openfilm-after-effects-example.json"`

Use the actual report path in place of the example. Confirm the composition name, time and project before relying on the snapshot. An unsaved project can have a null path. A new export is needed to reflect later changes.

## Inspect a cut

`openfilm after-effects inspect_scene --file "D:/Temp/openfilm-after-effects-example.json" --time 1.0`

Omit `time` for After Effects’ captured active camera and layers. A different time in seconds from the composition start returns `timing_estimate`. It uses the layer order, enabled and solo switches, and intervals that include the start and exclude the end. Frame indices start at zero regardless of displayed timecode. Treat the listed layers as candidates. Effects, masks, visibility, nested compositions and final rendered pixels need verification in After Effects.
