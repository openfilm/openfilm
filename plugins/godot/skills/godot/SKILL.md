---
name: godot
description: Build and animate Godot 4 shots on Windows, adjust camera cuts and render video for OpenFilm. Inspect saved scenes and compare editor snapshots with animation tracks and camera settings.
---

# Godot

Start with `openfilm godot editor_status`. It returns the Windows executable paths and the supplied scripts. Use `GODOT_EDITOR` to select the full path to a particular Godot 4 executable before connecting. The standard Windows build supports GDScript. Verify version and project compatibility separately for .NET or other builds.

## Create a 3D shot

Use Godot 4.8 on Windows. Choose a new absolute directory whose parent exists. Keep a separate copy of any existing project. Opening a project may execute scripts and extensions, so use only trusted copies.

```powershell
openfilm godot create_project --json '{"project":"D:/Films/Sunrise","engine":"4.8"}'
```

The new project contains `project.godot` and the OpenFilm add-on under `res://addons/openfilm/`. Keep the supplied `plugin.cfg`, `session.gd`, `batch.gd` and `shot.gd` together. After a connector update, if the plugin version differs, close Godot and back up the project. Compare these files with a new OpenFilm project, preserve any local changes and test the update in a copy.

For **batch mode**, close the project and omit `session`. For **a visible editor**, start with `openfilm godot open_editor --json '{"project":"D:/Films/Sunrise"}'`. Add its returned `session` to every shot command. A manually opened editor cannot accept these commands. Stop any running game and resolve unsaved scene and script changes before sending a command.

For writing a shot, choose a single `.tscn` filename at the root of the project, such as `res://Shot.tscn`. Coordinates use metres, Y up and the camera looking down negative Z. Supply X, Y and Z angles in degrees. Godot applies its default YXZ order. The animation stores quaternion rotations. Split full turns into successive keys with less than 180 degrees of rotation between them. Camera `focal_length` is in millimetres with a 36 mm horizontal aperture. Frames count from zero and end frames are exclusive.

```powershell
openfilm godot create_shot --json '{"project":"D:/Films/Sunrise","scene":"res://Shot.tscn","frames":48,"fps":{"numerator":24,"denominator":1},"actors":[{"name":"Stage","kind":"cylinder","location":[0,-0.1,0],"scale":[3,0.1,3],"color":[33,58,113]},{"name":"Orb","kind":"sphere","location":[-0.75,0.5,0],"color":[225,80,60],"keys":[{"frame":0,"location":[-0.75,0.5,0]},{"frame":47,"location":[0.75,0.5,0]}]},{"name":"Sun","kind":"directional_light","rotation":[-43,-32,0],"intensity":1.1},{"name":"Wide","kind":"camera","location":[0,1,6],"focal_length":36},{"name":"Detail","kind":"camera","location":[0,1,4],"focal_length":32}],"cuts":[{"frame":0,"camera":"Wide"},{"frame":20,"camera":"Detail"}]}'
openfilm godot edit_shot --json '{"project":"D:/Films/Sunrise","scene":"res://Shot.tscn","actors":[{"name":"Orb","kind":"sphere","color":[255,158,56],"keys":[{"frame":0,"location":[-0.75,0.5,0]},{"frame":12,"location":[-0.375,1.5,0]},{"frame":24,"location":[0,0.5,0]},{"frame":36,"location":[0.375,1.5,0]},{"frame":47,"location":[0.75,0.5,0]}]}],"cuts":[{"frame":0,"camera":"Wide"},{"frame":24,"camera":"Detail"}]}'
openfilm godot inspect_shot --json '{"project":"D:/Films/Sunrise","scene":"res://Shot.tscn"}'
```

Use unique actor names and supply `kind` for each actor. Choose from `cube`, `sphere`, `cylinder`, `plane`, `camera`, `directional_light` and `point_light`. Colors use RGB integers from 0 to 255. Each key needs a frame and location. Include rotation and scale to animate them. List keys in increasing order and start the camera cuts at frame zero.

Use `edit_shot` for scenes created by this connector. Match the actor's exact name and kind. Omit `keys` or `cuts` to preserve those tracks. Supplying either replaces that entire track. Check the saved actor transforms, frame rate and camera cuts. The returned `backup` points to the previous scene under `OpenFilmBackups/take-*`. Keep the `.gdignore` file in place to prevent importing backups. Close the editor before restoring a scene.

## Render and cut

Save the scene first. A separate process uses the GPU to render the saved scene even when a visible session is active. Choose a fresh MP4 filename under the OpenFilm project's assets folder.

```powershell
openfilm godot render_shot --json '{"project":"D:/Films/Sunrise","scene":"res://Shot.tscn","width":1920,"height":1080,"output":"D:/Films/MyFilm/assets/Sunrise01.mp4"}'
```

Check the returned resolution, frame rate and frame count. This example should yield 48 silent H.264 frames at 24 fps. In the OpenFilm project run `openfilm cut add assets/Sunrise01.mp4` and verify the cut at frame 24 before trimming or reordering clips. Choose a new take name for each revision.

Close the editor launched by OpenFilm with `openfilm godot close_editor --json '{"project":"D:/Films/Sunrise","session":"REPLACE_WITH_SESSION"}'`.

## Saved text scene

`openfilm godot inspect_project --json '{"project":"D:/Film/Game","scene":"res://shots/Intro.tscn"}'`

Use an absolute local project directory containing `project.godot`. Omit the scene to try the main scene. This reads saved settings, direct nodes, cameras, animation resources and external references without starting Godot. Check warnings, unresolved UIDs and missing references. Instanced scenes and runtime changes may add nodes.

## Saved scene in Godot

`openfilm godot inspect_scene --json '{"project":"D:/Film/TrustedCopy","scene":"res://shots/Intro.tscn"}'`

Get approval before launching the engine. Use a trusted copy only. Embedded scripts or extensions can execute and the engine may write caches. This runs Godot headless on a saved `.tscn` or `.scn` resource. Check the returned warnings for omitted scripts or truncated tracks. This does not run the game or simulate transitions. A camera's saved current flag alone does not determine the active shot throughout playback.

## Open editor scene

Copy the two files at `script` and `editorScript` from the status result into the same folder in a trusted project copy. Select the scene tab in the desktop editor. Open `openfilm_editor.gd` in the Script workspace and use **File → Run** (Ctrl+Shift+X). The Output panel prints the path of a new local JSON file. No scene save is required.

`openfilm godot read_editor_report --json '{"file":"D:/Reports/openfilm-godot-example.json"}'`

Check the project, scene, version and source of the snapshot. Compare camera paths and keys with the saved scene. Export again after editing. Each file records a single inspection.
