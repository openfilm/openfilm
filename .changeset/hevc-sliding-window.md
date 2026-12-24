---
"openfilm": patch
"@openfilm/desktop": patch
---

Reuse verified HEVC decoder state across overlapping Windows preview requests. Let partial camera groups rejoin the GPU compositor during frame stepping, reuse surfaces during handoff, and retry the exact target alone when a burst does not fit.
