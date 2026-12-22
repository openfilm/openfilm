---
"openfilm": patch
"@openfilm/desktop": patch
---

Keep verified HEVC pictures available across cancelled seeks on Windows. Pace intermediate GPU frames while scrubbing and let the final timeline position claim a matching in-flight composite. Prevent late writes from replacing the selected frame.
