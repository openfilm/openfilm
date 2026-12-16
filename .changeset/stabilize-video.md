---
"openfilm": patch
"@openfilm/film": patch
"@openfilm/cut": patch
---

A video clip can be stabilized: Stabilize in the inspector's Properties, with a strength and Auto crop (`--of-stabilize` and `--of-stabilize-crop` in its style). The camera's motion is measured (across, down and turning), its path smoothed by the strength, and each frame moved back onto it, enlarged just enough that no edge shows (by 1.25 at most), or kept its size with black edges when Auto crop is off. It is made once as a copy of the part the clip plays, with any grade, and the preview and every export play that copy; the inspector says how far along it is. It runs on any ffmpeg (#674).
