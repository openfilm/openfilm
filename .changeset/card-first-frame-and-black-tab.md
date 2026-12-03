---
"@openfilm/desktop": patch
---

A project's card shows its film's first frame when no cover was chosen in Cut (past a fade in from black) instead of a plain gradient; a film with nothing in it still shows the gradient. A tab raised without a picture (Windows short of memory could leave a black window that answered nothing until the app restarted) is asked to draw again, and if it still shows nothing, loaded again; each step is written to Studio's log.
