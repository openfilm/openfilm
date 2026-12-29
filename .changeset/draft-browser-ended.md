---
'openfilm': patch
'@openfilm/desktop': patch
---

A 剪映 or CapCut draft, or an XML project, no longer fails with "page.evaluate: Target page, context or browser has been closed" when the browser reading the film crashes or runs out of memory: it goes on in a new one, and a clip that ends it each time comes over drawn as a video instead.
