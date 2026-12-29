---
name: capcut
description: Search CapCut's online catalog, review an existing CapCut cloud draft, or check an OpenFilm editing project exported for CapCut Desktop. Read before using the CapCut connector.
---

# CapCut

Choose the workflow from the user's destination. The connector talks to CapCut's cloud service. OpenFilm can separately export a local desktop draft, including when this connector is disconnected. A cloud session ID and a desktop project folder are different inputs.

## Cloud tools

Connect CapCut in OpenFilm and sign in through the browser. Run `openfilm capcut` for available tools and `openfilm capcut <tool> --help` for their current arguments. The list can be public. To verify an account connection when needed, use `capcut_get_profile` and report only whether access works. For an authorization error, reconnect in OpenFilm. Keep account details, tokens and signed media links private.

- For a catalog request, send a short generic description. For example, `openfilm capcut search_capcut_material --type transition --prompt "gentle fade for a travel montage"`. Check the returned options before recommending one. Searching alone does not apply an effect.
- For an existing cloud draft, use `get_stdraft_snapshot` with the requested `session_id`. Compare timing and clip order with the earlier snapshot if available. Before a requested edit, call `check_stdraft_state` with that session and the saved `local_package_id`. If the web editor has changed the draft, fetch the latest revision and reconcile the differences first.
- Check the CLI exit status and service result. A pending task needs its status checked before retrying. After an edit, read back the saved draft and verify the intended changes.

Keep local media private by default. Do not submit uploads, share project contents, generate media, start renders or spend credits as a connection test. Before any upload or paid action, establish permission for the specific files, destination and cost. If the required approval or billing interface is unavailable, stop before that action. Never bypass a confirmation.

## Local desktop draft

Use OpenFilm’s **Export › Editing project** and confirm **CapCut** is the destination. Choose a new draft name. Copy the media when moving the draft to another computer. Linked media must remain available at its original paths.

Inspect only the selected export and its expected media. Look for `draft_content.json` on Windows or `draft_info.json` on macOS. For each readable OpenFilm draft, including any `Timelines` subfolders, check the canvas size, duration, frame rate and tracks. Follow each media segment's `material_id` to its file and verify it exists and is nonempty. Compare `source_timerange` and `target_timerange` against the intended trims and positions. Their start and duration values are in microseconds.

Keep the originals unchanged. If a native draft is opaque, use the editor to inspect it. Report file checks separately from confirmed playback in CapCut Desktop. Neither requires a cloud upload.

If CapCut Desktop on Windows exits at startup while Jianying is open, save work and close the other editor before trying again. Check the exact project name and its frame rate after reopening. For a local handoff back to OpenFilm, export a new MP4 in CapCut Desktop at the timeline rate. Verify its actual frame count, cut boundaries and audio, then import the local file into OpenFilm. Keep the editor draft for later changes. Publishing or synchronizing it is unnecessary.
