---
name: unity
description: Build and animate Unity shots, edit camera cuts and render a silent MP4 for OpenFilm. Inspect saved project files, Timeline clips and editor snapshots.
---

# Unity

Run `openfilm unity editor_status` to locate the Windows editor and the supplied `OpenFilmInspect.cs`. Detecting the editor does not verify activation. Connecting in OpenFilm leaves project files untouched.

If Unity reports no valid license, open **Unity Hub → Preferences → Licenses** and sign in to the Hub. After browser verification, allow the browser to open Unity Hub and check the desktop license list. A missing `unityhub://` handler on Windows can prevent this redirect. Repair the official Hub installation if needed. Eligible Unity Personal users can look for **Add license → Get a free personal license**. Personal has no serial number. Check the account and applicable terms before choosing a plan. Saved files can still be inspected while activation is pending.

## Create a shot

Use an activated Unity Editor on Windows. Choose a new project directory in an existing folder. Unity may run project code and update imported assets. Only open trusted copies of existing projects.

```powershell
openfilm unity create_project --json '{"project":"D:/Films/Pavilion"}'
```

To select a particular installed version, add `"engine":"2022.3.62f3c1"` using the exact version on this computer. New projects declare the Timeline package and include `OpenFilmInspect.cs`, `OpenFilmSession.cs` and `OpenFilmShot.cs` in `Assets/Editor`.

Use matching versions of the three supplied editor scripts. If the connector reports a mismatch after an update, close Unity and back up the project. In a trusted copy, compare the scripts with a new project created by this version of OpenFilm. Preserve local changes and Unity's `.meta` files when updating the scripts. Reopen the copy and check compilation before editing a shot.

Start with the project closed. For **batch mode**, omit `session`. For **a visible editor**, run `openfilm unity open_editor --json '{"project":"D:/Films/Pavilion"}'`. Add the returned `session` to each shot command. A manually opened window cannot accept these commands. Wait for compilation and imports to finish, exit Play mode and resolve any unsaved changes to scenes, prefabs and assets first.

The following batch example uses an absolute project directory and a project-relative scene path. Unity uses metres with X right, Y up and Z forward. Rotations are Euler degrees in X, Y, Z order. Camera `focal_length` is in millimetres on a 36 × 24 mm sensor. Frame numbers start at zero and end frames are exclusive.

```powershell
openfilm unity create_shot --json '{"project":"D:/Films/Pavilion","scene":"Assets/Shots/Scene.unity","frames":48,"fps":{"numerator":24,"denominator":1},"actors":[{"name":"Floor","kind":"cube","location":[0,-0.1,0],"scale":[12,0.2,12],"color":[36,121,137]},{"name":"Orb","kind":"sphere","location":[-0.75,0.5,0],"color":[225,80,60],"keys":[{"frame":0,"location":[-0.75,0.5,0]},{"frame":47,"location":[0.75,0.5,0]}]},{"name":"Sun","kind":"directional_light","rotation":[43,32,0],"intensity":1.1},{"name":"Wide","kind":"camera","location":[0,1,-6],"focal_length":35},{"name":"Detail","kind":"camera","location":[0,1,-3.5],"focal_length":35}],"cuts":[{"frame":0,"camera":"Wide"},{"frame":20,"camera":"Detail"}]}'
openfilm unity edit_shot --json '{"project":"D:/Films/Pavilion","scene":"Assets/Shots/Scene.unity","actors":[{"name":"Orb","kind":"sphere","color":[255,158,56],"keys":[{"frame":0,"location":[-0.75,0.5,0]},{"frame":12,"location":[-0.375,1.5,0]},{"frame":24,"location":[0,0.5,0]},{"frame":36,"location":[0.375,1.5,0]},{"frame":47,"location":[0.75,0.5,0]}]}],"cuts":[{"frame":0,"camera":"Wide"},{"frame":24,"camera":"Detail"}]}'
openfilm unity inspect_shot --json '{"project":"D:/Films/Pavilion","scene":"Assets/Shots/Scene.unity"}'
```

Use unique names and supply a `kind` for each actor. Supported kinds are `cube`, `sphere`, `cylinder`, `capsule`, `plane`, `camera`, `directional_light` and `point_light`. Shape and light colors use integer RGB values from 0 to 255. Each key needs a frame and location. Include rotation and scale when animating them. List keys in increasing order. Start camera cuts at frame zero.

Use `Assets/Shots/<name>.unity` for shot scenes. In this example the companion folder `Assets/Shots/Scene_OpenFilm/` contains the Timeline asset `Shot.playable`, animation clips and materials.

Edit shots created by this connector. Match actor names exactly. Unity adds an actor for each new name. Omit `keys` or `cuts` to keep that track. Supplying either replaces the entire corresponding track. Check actor names, transform keys and camera cut boundaries after saving. The returned `backup` under `OpenFilmBackups/take-*` contains the previous scene, companion folder and their `.meta` files. Close Unity before restoring them together.

## Render and cut

Choose a new MP4 name inside the OpenFilm project's assets folder. Keep the Unity project separate.

```powershell
openfilm unity render_shot --json '{"project":"D:/Films/Pavilion","scene":"Assets/Shots/Scene.unity","width":1920,"height":1080,"output":"D:/Films/MyFilm/assets/Shot01.mp4"}'
```

Check the returned resolution, frame rate and frame count. This example should yield 48 silent H.264 frames at 24 fps. From the OpenFilm project directory, run `openfilm cut add assets/Shot01.mp4` and check the cut at frame 24 before trimming and reordering clips. Give each new render a fresh name.

For an interactive session, finish with `openfilm unity close_editor --json '{"project":"D:/Films/Pavilion","session":"REPLACE_WITH_SESSION"}'`. This closes the Unity window launched by OpenFilm.

## Inspect saved files offline

`openfilm unity inspect_project --json '{"project":"D:/Film/Unity","scene":"Assets/Scenes/Shot.unity"}'`

Use the absolute project directory. Supply only `project` to check the saved editor version and ordered build scenes. Check `enabled` before counting a scene in the build. A scene inspection reports direct camera, PlayableDirector and Animator components, including disabled ones. A GUID identifies an asset reference. Nested prefab contents and unsaved edits require an editor report.

`openfilm unity inspect_project --json '{"project":"D:/Film/Unity","timeline":"Assets/Timelines/Sequence.playable"}'`

Use `timeline` alone or with `scene` to read saved Timeline tracks, parent IDs, mute flags, clip names and times. Each file must use Unity text serialization and be at most 32 MiB. When both are supplied, the connector matches the Timeline’s `.meta` GUID to each director’s `assetGuid` before adding track names to the director’s `bindings`. A null `targetId` means the slot is empty. A target without a name may be an external asset or part of a prefab. Verify unresolved targets and tracks in the editor.

## Export from the open editor

1. Work in a separate trusted copy with the matching licensed Unity Editor. Never add code to the original project automatically.
2. Have the person copy the file from the `script` path reported by `editor_status` into the copy at `Assets/Editor/OpenFilmInspect.cs`. Create the `Editor` directory if needed.
3. Open that copy and the intended scene, let scripts compile, then choose **Tools → OpenFilm → Export Active Scene Report**. The menu reads the active scene without saving it and displays a unique temporary JSON path.
4. Read the snapshot with `openfilm unity read_editor_report --json '{"file":"D:/Temp/openfilm-unity-example.json"}'`, using the actual displayed path.

## Inspect a saved scene in batch mode

Close the separate copy in Unity first. Run `openfilm unity inspect_scene --json '{"project":"D:/Film/Unity-copy","scene":"Assets/Scenes/Shot.unity"}'`. Connecting Unity authorizes this editor launch. Unity may execute project code, resolve packages and update its caches. Only use a trusted copy of the requested project.

Unity can rewrite damaged scenes on import. OpenFilm checks the selected scene's text or binary header before launch and compares its content after a successful run. A header check cannot detect all damage. If the editor changes the file, OpenFilm rejects the result and leaves the copy for review. Keep the original project separate.

Batch mode requires the supplied script to match. The editor location must end in `<project version>/Editor/Unity.exe`. To select that executable manually set `UNITY_EDITOR_PATH` before starting OpenFilm. For an installation without a version directory, use the menu.

Check the returned `scene` and `unityVersion`. Camera paths use the scene hierarchy. Each director reports the playable asset and Timeline tracks when present. Each track reports the director's generic binding, including the hierarchy path for components and objects. A track may have no generic binding. Clip start and duration are seconds on that Timeline. A snapshot represents the scene when exported and does not demonstrate a successful render.
