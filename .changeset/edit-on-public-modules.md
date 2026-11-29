---
"openfilm": minor
---

The edit uses Studio's public modules alone, as the canvas, Screening and the 3D stage do: Studio's services, the frame and its wiring, OpenFilm's library and the library drawer's parts come from `openfilm/studio` (and its React layer and controls), the film's own routes from `openfilm/film`'s `filmApi` with the film's types, the library's things on the timeline and the drawer's film panes, and how a film's pictures are graded from a new public module, `openfilm/color`. In Node, `openfilm/studio` now gives the part of Studio's page interface that needs no page, as `openfilm/film`, `openfilm/make` and `openfilm/color` give theirs, so a plugin's code tested in Node imports Studio by the same names as on the page; Studio's server, which Node imported as `openfilm/studio`, is `openfilm/server`.
