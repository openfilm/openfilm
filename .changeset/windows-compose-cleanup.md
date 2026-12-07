---
"openfilm": patch
---

pr: #598
author: @SanguineLoki700
On Windows, an export that composes footage in ffmpeg no longer fails, or hides why it failed, on a folder still held when it ends: ffmpeg is stopped with the programs it started, the folder of the pages' pictures is removed once it is let go (or by a later export), and when the browser drawing the film crashes the export waits for its ffmpeg to stop before clearing up.
