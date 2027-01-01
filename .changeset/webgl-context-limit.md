---
"openfilm": patch
"@openfilm/desktop": patch
---

Keep multi-canvas WebGL shots from exporting blank when a film opens more than 16 WebGL contexts, and warn in `film look` or stop `film render` when a single frame still exceeds the browser's active WebGL context limit.
