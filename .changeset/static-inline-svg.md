---
"openfilm": patch
---

Film reuses simple static inline SVG graphics across frames. On Windows, moving, scaling and fading SVG graphics export faster on their own and over video. WebCodecs exports can draw multiple animated SVG layers over consecutive MP4 clips without waiting for the display refresh. Consecutive segments reuse warm-up captures when the same browser has already drawn those frames.

Parallel Windows WebCodecs exports of animated SVG over video can share GPU initialization across isolated renderers. Packet and image checks run concurrently for each encoded segment.

Windows WebCodecs exports now select the automatic worker count from the duration, segment count and available GPU capacity. They learn when additional workers pay off on the local GPU by comparing verified exports of the same timeline. The segment boundaries and manual worker settings stay unchanged.
