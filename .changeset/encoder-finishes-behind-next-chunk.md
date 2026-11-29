---
"openfilm": patch
---

An export's browsers no longer wait while each chunk's encoder finishes. x264 holds back as many frames as it looks ahead (fifty at `slow`), so a chunk was mostly encoded only once its last frame was in, and at 4K each browser then sat idle eleven to fourteen seconds after every chunk: a third of a master export. A chunk's encoder now finishes while its browser draws the next chunk, one encoder at most behind the one being fed. A 4K 60 fps master stretch of ten seconds took 87 s instead of 106 to 135 s, the browsers idle 7% of the time instead of 30 to 35%. The files written are the same.
