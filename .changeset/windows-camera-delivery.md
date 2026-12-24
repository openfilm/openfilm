---
"openfilm": patch
"@openfilm/desktop": patch
---

Windows previews prepare the first seconds around the playhead sooner on compatible NVIDIA hardware. Multi-camera HEVC scrubbing reuses verified seek data and GPU resources across direction changes. Holding an arrow key lets 4K pictures arrive even when the player takes longer than a key repeat.

On Windows, the desktop loads some dependencies on first use and checks the video tools in parallel. Studio scans large folders faster and limits how much media metadata and thumbnail data it retains. Long HEVC clips reuse the previous verified seek page when you scrub back. MP4 exports can check encoder support while the browser starts, and resumed exports verify small groups of saved chunks in parallel.

Cut finds selected clips and plans their destination tracks faster when copying and pasting large groups.
