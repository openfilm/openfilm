---
"openfilm": patch
---

A 剪映 or CapCut draft of a film with footage the browser does not decode (HEVC on a Windows computer without its decoder, ProRes anywhere) is made again, where the video export of the same film already worked. Looking at the film's footage to place it in the draft (its fades, its motion), the export opened the footage as it was and failed with "this browser can't play its video (PipelineStatus::PIPELINE_ERROR_DECODE)"; it now looks through the copy the video export plays, made once and kept in the project's cache.
