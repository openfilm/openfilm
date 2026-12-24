---
"openfilm": patch
"@openfilm/desktop": patch
---

Adjust multi-camera HEVC preview to the editor's input cadence and measured frame delivery time on Windows. Start each camera's random seek as its input arrives and reuse compressed samples across reversals when memory allows.
