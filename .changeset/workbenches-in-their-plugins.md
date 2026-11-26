---
"openfilm": minor
---

Screening and the 3D stage live in their plugins' folders and use Studio's public modules alone, as anyone's workbench would; the editor's page builds them from there. The public modules give what they needed: `openfilm/studio` a plugin's own words (`addPluginWords`) and `project(id).film.subscribe` (told when film.html changed), `openfilm/studio/react` `useT`, a new `openfilm/studio/ui` with Studio's own controls (`Tooltip`), and `openfilm/film` the film's player controls (play, sound level, full screen, speed).
