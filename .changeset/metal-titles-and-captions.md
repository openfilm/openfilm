---
"openfilm": patch
"@openfilm/film": patch
"@openfilm/desktop": patch
---

On Apple silicon, supported H.264 and HEVC exports now use Metal to combine footage, CSS titles and WebVTT captions, including word highlights. The renderer reuses a title while it stands still and starts its animation on the film clock so parallel exports agree on the first frame.

Overlapping captions keep their stacking order when seeking backward. Exports also preserve caption fades and keep captions behind footage that covers them.
