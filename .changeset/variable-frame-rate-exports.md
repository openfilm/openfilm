---
"openfilm": patch
---

Exports of phone screen recordings no longer fail with "this browser never showed the film's video frames". Such recordings hold a still screen as one frame for a second or more, and an export took that frame for a missing one: it waited five seconds a frame there, then stopped (often a few percent in). The frame the video holds is now recognised as the right one, and those frames export at full speed. Studio's preview no longer seeks such a frame again and again either.
