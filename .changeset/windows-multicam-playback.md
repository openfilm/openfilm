---
'openfilm': patch
'@openfilm/desktop': patch
---

On Windows, scrubbing back and forth through several 4K H.264 clips can reuse decoded frames. Playback resumes more smoothly after a cut. On supported NVIDIA cards, background exports give the preview time to seek and report which acceleration path was used.
