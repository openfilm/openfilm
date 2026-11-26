---
"openfilm": minor
---

Screening and the 3D stage live in their plugins' folders and use Studio's public modules alone, as anyone's workbench would; the editor's page builds them from there, and the edit takes what it shares with them from the same modules. The public modules give what they needed: `openfilm/studio` a plugin's own words (`addPluginWords`), `project(id).film.subscribe` (told when film.html changed) and `parseLink`, `openfilm/studio/react` `useT` and `useLanguage`, a new `openfilm/studio/ui` with Studio's own controls (Tooltip, Popover, Card, ContextMenu, MenuSelect, ConfirmDialog, LargeDialog, ColorPicker, the pane dividers), and `openfilm/film` the film's player controls (play, sound level, full screen, speed) and its references as a chat names them (a clip, a range, a moment, a region, a track, a subtitle, a layer, a file).
