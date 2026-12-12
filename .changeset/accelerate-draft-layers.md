---
"openfilm": patch
"@openfilm/desktop": patch
---

Speed up Jianying and CapCut draft exports. On Apple silicon, supported SDR clips keep their individual tracks, transparency and masks during hardware rendering. Other effects continue to use the browser. Moving an unchanged layer can reuse its previous export.

Show progress for rendering, processing layers and saving. Automatic concurrency now accounts for the resolution of the original footage.
