---
"openfilm": minor
---

The film's page side is the film library's own code too (`plugins/film/src`): `openfilm/film` gives the film itself (its model, its player and preview, the player's controls, export jobs, covers, subtitles, `filmApi`), and the editor's own code that shows a film takes it by that name alone. What the editor has of a film beside it moved to the editor's modules: the film's records as Studio answers them (`Film`, `Clip`, `Op`…), the library's things on the timeline, what the chat names of a film's things, the timeline's keys and the film's links are `openfilm/studio`'s, and the drawer's film panes `openfilm/studio/ui`'s. A library's page side builds on `openfilm/studio/base`, the editor's services that never show a film (`pluginApi`, `projectCalls`, `useT`, `Tooltip`…), so the page loads the editor's modules and the film's each once, in order.
