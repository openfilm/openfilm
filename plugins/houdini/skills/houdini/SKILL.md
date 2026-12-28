---
name: houdini
description: Build and animate Houdini Apprentice shots, edit camera cuts and render a preview for OpenFilm on Windows. Inspect scene nodes, frame ranges and missing cache frames.
---

# Houdini

Run `openfilm houdini editor_status` first. It reports local executable paths, the bundled inspector script and the current mode. Finding `hython.exe` does not verify a license. A custom installation can be selected with `HOUDINI_HYTHON` set to its absolute executable path before starting OpenFilm.

When hython cannot obtain a license, open Houdini License Administrator and check the configured server. For local Apprentice activation on Windows, verify both the HoudiniServer client and the HoudiniLicenseServer service are running. Apprentice is limited to personal, non-commercial work. Leave an existing studio license configuration in place. If activation is unavailable, keep the native test pending and use the cache check.

## Create a shot in Houdini Apprentice

Use an activated local installation for personal, non-commercial work only. The examples use Houdini 22.0.508. Keep the Apprentice watermark on previews and respect the [SideFX edition limits](https://www.sidefx.com/products/compare/). Use a new project or a trusted copy. A scene may execute code when Houdini opens it.

Choose a new absolute project directory whose parent exists. Supply the installed build as `engine` to select a version explicitly. The connector runs its Python scripts from the plugin directory.

```powershell
openfilm houdini create_project --json '{"project":"D:/Films/Arch","engine":"22.0.508"}'
```

For **batch mode**, close the project and omit `session`. Each shot command uses hython. For **a visible editor**, start with `openfilm houdini open_editor --json '{"project":"D:/Films/Arch"}'`. Pass the returned `session` with every shot command. A manually opened Houdini window cannot accept these commands. Resolve unsaved changes before switching scenes or closing the session.

Use a single `.hipnc` filename in the project root for `scene`. Coordinates use metres, Y up and the camera looking down negative Z. Rotations are XYZ Euler angles in degrees. Camera `focal_length` is in millimetres with a 36 mm horizontal aperture. The connector counts frames from zero with exclusive end frames.

```powershell
openfilm houdini create_shot --json '{"project":"D:/Films/Arch","scene":"Studio.hipnc","frames":48,"fps":{"numerator":24,"denominator":1},"actors":[{"name":"Floor","kind":"cube","location":[0,-0.1,0],"scale":[12,0.2,12],"color":[49,76,108]},{"name":"Orb","kind":"sphere","location":[-0.75,0.5,0],"color":[225,80,60],"keys":[{"frame":0,"location":[-0.75,0.5,0]},{"frame":47,"location":[0.75,0.5,0]}]},{"name":"Sun","kind":"directional_light","rotation":[-43,-32,0],"intensity":0.64},{"name":"Wide","kind":"camera","location":[0,1,6],"focal_length":36},{"name":"Detail","kind":"camera","location":[0,1,4],"focal_length":32}],"cuts":[{"frame":0,"camera":"Wide"},{"frame":20,"camera":"Detail"}]}'
openfilm houdini edit_shot --json '{"project":"D:/Films/Arch","scene":"Studio.hipnc","actors":[{"name":"Orb","kind":"sphere","color":[255,158,56],"keys":[{"frame":0,"location":[-0.75,0.5,0]},{"frame":12,"location":[-0.375,1.5,0]},{"frame":24,"location":[0,0.5,0]},{"frame":36,"location":[0.375,1.5,0]},{"frame":47,"location":[0.75,0.5,0]}]}],"cuts":[{"frame":0,"camera":"Wide"},{"frame":24,"camera":"Detail"}]}'
openfilm houdini inspect_shot --json '{"project":"D:/Films/Arch","scene":"Studio.hipnc"}'
```

Give each actor a unique name. Set its `kind` to a shape (`cube`, `sphere`, `cylinder` or `plane`), a light (`directional_light` or `point_light`) or `camera`. Set each RGB channel to an integer from 0 to 255. Order the keys by increasing frame number. Each key must specify its frame and location, plus rotation and scale if animated. Set the first camera cut at frame zero.

For scenes this connector created, call `edit_shot` with each actor's exact name and kind. Include `keys` only to replace the full transform track and `cuts` only to replace all camera cuts. Omitted tracks stay intact. Check the saved frame rate, actor transforms, keyframes and cut boundaries. The returned `backup` points to the directory containing the previous scene under `OpenFilmBackups/take-*`. Close Houdini before restoring a scene.

## Render and cut

Save the scene before rendering. On Houdini 22.0.508, new shots use the native Flipbook ROP. Each render runs in its own hython process, including jobs submitted from a visible editor. This isolates GPU state between renders of different sizes. Wait for the job to finish before editing.

Use a fresh MP4 filename inside a separate OpenFilm project's assets folder. Start with a short preview. Keep dimensions even and within the Apprentice limit of 1920 × 1080.

```powershell
openfilm houdini render_shot --json '{"project":"D:/Films/Arch","scene":"Studio.hipnc","width":640,"height":360,"output":"D:/Films/MyFilm/assets/Arch01.mp4"}'
```

Check the returned resolution, frame count and frame rate. Expect a silent H.264 preview with 48 frames at 24 fps. Add it to the OpenFilm project with `openfilm cut add assets/Arch01.mp4`. Verify the cut at frame 24 before trimming or reordering clips. Render revisions under new names.

End a visible session with `openfilm houdini close_editor --json '{"project":"D:/Films/Arch","session":"REPLACE_WITH_SESSION"}'`. This closes the window launched by OpenFilm.

## Check files on disk

`check_cache` works without Houdini. Use an absolute local path and one frame token in the filename. Keep the dollar sign literal in PowerShell.

```powershell
openfilm houdini check_cache --json '{"pattern":"D:/Project Files/geo/smoke.$F4.bgeo.sc","start":1,"end":120,"step":1}'
```

The range is inclusive. Use a positive step matching the export and split checks longer than 10,000 frames. `$F` is unpadded. `$F4`, `${F4}` and `####` all give four places. Resolve `$HIP` from a known saved scene directory first. Never execute an expression from a scene or infer a project-specific variable such as `$JOB`.

Report `missing`, `empty` and `invalid` separately. A complete sequence has a non-empty regular file at every expected frame. The check does not decode geometry or verify simulation quality.

## Inspect a trusted scene

For a saved scene, use `openfilm houdini inspect_scene --json '{"file":"D:/Project Files/shot.hip"}'`. It also accepts `.hipnc` and `.hiplc`. Connecting Houdini authorizes scene inspection. Opening a Houdini file may execute embedded code. Only inspect a trusted copy of the requested scene. The inspector starts a separate hython process in manual update mode and does not request a cook or save.

For unsaved edits, have the person run the following in the open scene's **Windows → Python Shell**, replacing the example with the exact `script` path from `editor_status`. The Python Source Editor can embed code in the scene.

```python
import runpy
_ = runpy.run_path(r"C:\path\to\openfilm_inspect.py", run_name="__main__")
```

Use the printed path with `openfilm houdini read_editor_report --file 'C:\path\to\report.json'`. This reads a snapshot. Confirm the source and re-export after changes.

Compare `fps` and the global `frameRange` with the shot. The `playbackRange` may be shorter. Review `warnings` and `truncated` before drawing conclusions. The inventory skips locked internals and deferred definitions. `cacheTemplates` shows raw parameters for common cache nodes, including components of constructed file paths. Check the active settings in Houdini before treating these as filenames.
