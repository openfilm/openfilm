---
"openfilm": patch
---

On Windows, master exports with less than 4 GiB of free memory now prepare one source copy at a time, avoiding overlapping full-source transcodes that could stop an export for low memory.
