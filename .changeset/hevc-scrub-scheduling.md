---
"openfilm": patch
"@openfilm/desktop": patch
---

Reduce repeated reads during multi-camera HEVC scrubbing and limit concurrent 4K seeks. Playback can now present a late frame as soon as it arrives and recover if the video surface stops updating.
