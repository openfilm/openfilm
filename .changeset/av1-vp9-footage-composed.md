---
"openfilm": patch
---

pr: #597
author: @SanguineLoki700
Exports compose AV1 and VP9 footage (OBS's AV1 recordings among them) in ffmpeg, as they already did H.264 and HEVC, instead of drawing every frame of it in the browser. A computer whose ffmpeg cannot write that codec draws it in the browser as before.
