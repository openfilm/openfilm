---
"openfilm": minor
---

Plugins build on libraries. A plugin whose manifest says `"library": true` is what others build on: it has no workbench, no switch and no place in the person's lists, is on while a plugin on requires it (by name, in `requires`, as a skill is), and gives its skills to agents then. OpenFilm's `film` is the first: how a film is written, read, played and rendered, which the edit, Screening, Motion, Color, Sound and the 3D stage build on, and each of their pages says so ("Builds on Film", five languages). Its page side is `openfilm/film` in the page's import map (`Player`, `Preview`, `filmClipKind`, the film's things as references), and Screening reads the film through it and `openfilm/studio` only.
