---
"openfilm": patch
"@openfilm/desktop": patch
---

Speed up export preparation for footage-based films and OTIO exports with many cuts. Videos and their subtitle files now use a matching available name when an earlier export already exists. A queued video export uses the version of the timeline from when it was submitted even when the renderer reads the footage directly.

Preserve subframe source in points and align keyframes when exporting original footage to Jianying and CapCut drafts.

Keep dense video timelines within decoder and filter limits during export. Place mixed audio clips on the output sample clock so consecutive cuts in a long recording stay aligned.

On macOS, compose dense H.264 cuts in small groups while keeping a continuous encoding window for a requested bitrate. Apply shared scaling and color conversion once when eligible full-frame cuts from the same footage need upscaling.

On desktops that download FFmpeg at first launch, a media export queued during installation waits for the tools. An export can be cancelled while waiting. A later export recognizes tools repaired in the same session.

Export video with square pixels at the requested delivery dimensions so that scaling and letterboxing preserve the displayed frame shape.

Keep copied media reachable when FCPXML packages move. macOS legacy XML packages with bundled media include a relocation tool that generates a new XML for the destination folder.

Keep the desktop responsive while loading a slow timeline for export. Other projects can submit and cancel waiting jobs while the first timeline loads.

Report an unavailable numbered audio track before rendering the selected video range. Resolve media from the outer project when exporting nested timelines, and reduce repeated processing of long audio sources whose clips all start late in the recording.

On macOS, wait for an active first-run rendering tool download before starting an export that needs it. Cancelling an export also cancels its wait. Preserve the intended frame at decimal cut boundaries on frame-marked clips.

Improve export recovery after an interruption, validate delivery folders and report the progress of queued exports. Keep video orientation, audio timing and transparency when preparing editable timelines and video masters.
