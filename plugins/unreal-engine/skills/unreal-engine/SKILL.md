---
name: unreal-engine
description: Build and edit Unreal Engine shots in Windows, animate actors and cameras in Sequencer, inspect cuts, render a silent MP4 and edit it in OpenFilm.
---

# Unreal Engine

Start with `openfilm unreal-engine editor_status`. It lists the editor, commandlet executable and bundled Python script. The batch tool matches the project's major and minor engine version against `Engine/Build/Build.version` or the installation directory. For a source build with a custom or missing engine association, set `UNREAL_EDITOR_CMD` to the absolute path of the matching `UnrealEditor-Cmd.exe` before starting OpenFilm. A known version mismatch blocks the launch.

Both the per-user Epic launcher inventory and the older machine-wide installation list are supported on Windows. Wait for the launcher to finish the download and verification, then run `editor_status` again. The per-user inventory can list the editor executable before its modules are ready.

## Create a shot

Use a trusted project copy. Unreal can execute plugins and project code. Authoring was tested on Windows with UE 5.8.4. New projects enable Python Editor Script Plugin, Editor Scripting Utilities, Sequencer Scripting, Level Sequence Editor and Movie Render Queue. For an existing project, check these in the editor first. Creation requires a new directory whose parent exists.

```powershell
openfilm unreal-engine create_project --json '{"project":"D:/Films/Stage/Stage.uproject","engine":"5.8"}'
```

Choose one way to operate the project.

- **Background** — Close the project. Omit `session` from the following calls. Each one uses a fresh UnrealEditor-Cmd process. Rendering needs a GPU.
- **Interactive** — Call `openfilm unreal-engine open_editor --json '{"project":"D:/Films/Stage/Stage.uproject"}'`. Add its returned `session` field to each shot command. If the project is already open manually, run the `editorScript` shown by `editor_status` in Unreal via **Execute Python Script**. Use the session printed in the Output Log. Stop playback and save changes before sending a command. The editor may switch maps and open Sequencer.

The following examples use the background route. Coordinates are centimeters, X forward, Y right and Z up. Rotations use roll, pitch and yaw in degrees. Frame numbers are zero-based and the end is exclusive.

```powershell
openfilm unreal-engine create_shot --json '{"project":"D:/Films/Stage/Stage.uproject","map":"/Game/Maps/Stage","sequence":"/Game/Cinematics/Shot","frames":48,"fps":{"numerator":24,"denominator":1},"actors":[{"name":"Ball","kind":"sphere","location":[0,0,100],"color":[255,158,56],"keys":[{"frame":0,"location":[0,-60,100]},{"frame":47,"location":[0,60,100]}]},{"name":"Sun","kind":"directional_light","rotation":[0,-40,25],"intensity":5},{"name":"Wide","kind":"camera","location":[-600,0,100],"focal_length":35},{"name":"Detail","kind":"camera","location":[-370,0,100],"focal_length":35}],"cuts":[{"frame":0,"camera":"Wide"},{"frame":20,"camera":"Detail"}]}'
openfilm unreal-engine edit_shot --json '{"project":"D:/Films/Stage/Stage.uproject","map":"/Game/Maps/Stage","sequence":"/Game/Cinematics/Shot","actors":[{"name":"Ball","kind":"sphere","color":[35,184,196],"keys":[{"frame":0,"location":[0,-60,100]},{"frame":18,"location":[0,0,149]},{"frame":47,"location":[0,60,100]}]}],"cuts":[{"frame":0,"camera":"Wide"},{"frame":24,"camera":"Detail"}]}'
openfilm unreal-engine inspect_shot --json '{"project":"D:/Films/Stage/Stage.uproject","map":"/Game/Maps/Stage","sequence":"/Game/Cinematics/Shot"}'
```

Use unique actor labels with exact case. Each actor needs a `kind`. Supported shapes include cube, sphere, cylinder, cone and plane. Use a mesh with an existing `mesh` package and optionally a `material` package, or set an RGB `color`. Also supported are camera, directional_light, point_light and rect_light. The asset paths for the map and sequence must both start with `/Game/` and omit the object suffix.

Editing saves the affected packages. It works on a persistent, non-partitioned map with one local LevelSequenceActor linking a writable sequence starting at zero. A new label adds an actor. Omit `keys` or `cuts` to preserve those tracks. Supplying either replaces the entire corresponding track, with linear transform keys. Empty `keys` clears that actor’s transform track. When changing `frames`, include all cuts. Check the backup path, actor labels, keys, frame rate, cut boundaries and any warnings after writing. If an operation fails, check both packages before retrying. Unreal saves them separately. The original .umap and .uasset for each edit are under Saved/OpenFilm/Backups. Restore only with the editor closed.

## Render and cut

Open the requested map in a live session before rendering. For a saved shot use `inspect_shot` to load and review it. Pick a fresh take name in the OpenFilm project’s assets folder.

```powershell
openfilm unreal-engine render_shot --json '{"project":"D:/Films/Stage/Stage.uproject","map":"/Game/Maps/Stage","sequence":"/Game/Cinematics/Shot","width":1920,"height":1080,"output":"D:/Films/MyFilm/assets/Shot01.mp4"}'
```

Movie Render Queue uses the saved sequence frame rate. The temporary job warms up each cut and disables motion blur for clean cut frames. OpenFilm verifies a silent H.264 BT.709 file with FFprobe. Allow for the five-minute connector limit. Use short sequences and check the editor before retrying a timed-out operation. In the OpenFilm project run `openfilm cut add assets/Shot01.mp4` with the returned asset path. Check timing before trimming or reordering clips. Render later revisions under new names.

End the session with `openfilm unreal-engine close_editor --json '{"project":"D:/Films/Stage/Stage.uproject","session":"REPLACE_WITH_SESSION"}'`. This closes an editor launched by OpenFilm. A manually started editor stays open. The bridge requires local access only.

## Inspect files without opening the project

```powershell
openfilm unreal-engine inspect_project --json '{"project":"D:/Films/Demo.uproject"}'
```

Report the engine association, module names and plugin declarations. An enabled entry alone cannot establish that a plugin is installed. Compare the map defaults from `Config/DefaultEngine.ini` with the `.umap` names found under `Content`. If `truncated` is true, the list is incomplete. A missing local map may also belong to the engine or a plugin.

## Inspect a saved Level Sequence

Connecting Unreal Engine authorizes editor tools. Use them only on a trusted copy of the project the person requested. Opening it can execute project and plugin code, generate caches and write logs. The project needs Python Editor Script Plugin and Sequencer Scripting. Keep missing prerequisites explicit. Do not edit the project to enable plugins.

```powershell
openfilm unreal-engine inspect_sequence --json '{"project":"D:/Films/Demo.uproject","sequence":"/Game/Cinematics/Shot01"}'
```

Supply the package path or object path from the Content Browser, such as `/Game/Cinematics/Shot01.Shot01`. The commandlet reads the saved asset. The script does not save changes.

## Inspect the sequence open in the editor

Focus the desired Level Sequence in Sequencer. Run the `openfilm_inspect.py` file shown by `editor_status` using **Execute Python Script** in the Unreal Editor. Copy the unique JSON path from the Output Log and pass it to OpenFilm.

```powershell
openfilm unreal-engine read_editor_report --json '{"file":"D:/Temp/openfilm-unreal-example.json"}'
```

Confirm the project and sequence match the requested shot. A GUI report captures the state when the script ran and may include unsaved edits. Generate a fresh report after changes.

## Check the cut

Read `frame_rate` as numerator divided by denominator. Both playback and camera cuts use inclusive start and exclusive end frames. Compare binding IDs, names, active sections, gaps and overlaps. A null boundary is open-ended. Flag unresolved bindings and report warnings. Inspect nested sequences separately. For the time in seconds from playback start, subtract the playback start frame and multiply by denominator divided by numerator.
