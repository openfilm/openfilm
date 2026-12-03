---
"@openfilm/desktop": patch
---

A film whose page loads a font or picture that never arrives (a web font blocked where you are, say) no longer fails to update in the preview with "The new film did not draw its first frame in time", nor has Export refused for it. The preview now waits for the new film longer than the film waits for such a file, so the page is drawn without it as an export draws it.
