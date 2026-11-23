---
"openfilm": minor
---

Heavy pages can take as long as they need. A page calls `filmHost.progress()` as a long frame or `ready` gets further, and the host fails it only after 60 s without progress instead of 60 s in all. `frame(t, { sample, samples, preview })` tells a page which picture of the frame it draws: `render --blur` asks for sample 0 to N−1, each seeded apart (`Math.random` too), and Studio, `look` and thumbnails ask for a preview, so a path-traced shot takes its many samples in an export alone and a film pays for them in that shot only. A render's warm-up frames are drawn as previews, so a heavy shot just before a part is no longer drawn whole twice for nothing.
