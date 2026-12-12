---
"openfilm": patch
---

A frame whose drawing asked for a font or a file it had not loaded yet is drawn again once it has loaded, so the same moment draws the same picture in `film look` and in `film render`.
