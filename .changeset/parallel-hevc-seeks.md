---
"openfilm": patch
"@openfilm/desktop": patch
---

Start each camera's native HEVC seek as soon as its packets arrive. Reuse verified 10-bit frames across direction changes and let the GPU prepare the next requested composite while the editor presents the current one on Windows.
