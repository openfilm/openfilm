---
"openfilm": minor
---

A plugin's keyboard shortcuts are its manifest's (`shortcuts`): its tabs of Settings › Keyboard shortcuts, its actions with their keys in OpenFilm's, Premiere Pro's and Final Cut Pro X's schemes, and keys that are always the same, each named in five languages. Settings lists them without loading the plugin's code, and a plugin turned off takes its keys with it; a custom scheme keeps what it gave them for when it is on again. The editor keeps only its own: play / pause, the basic edits, adding to the chat and the way of working. Cut's timeline and player keys are Cut's. Paste is now just "Paste" in the editor's own list. "Scroll timeline horizontally" is now "Scroll sideways", for any part of the editor that scrolls that way.

A project of an earlier OpenFilm keeps its folder of Studio's as `.film/`. Studio now moves it to `.openfilm/` when it lists or opens the project, and so does the desktop app when it reads the project's conversations. Where both folders are there, what was in `.film/` is kept. Its conversations, versions and settings come back as they were.

What of a project goes with a film shared to the Community is what each plugin says it keeps there (`shares`) and the files those name: the film library's state goes with the edit, and the canvas's boards and what they show are the canvas's part. An exported project carries every plugin's shared state, all of a canvas's boards too. Arrangements of the page that earlier versions kept in the browser are no longer read.

The kernel's tests that run Studio with the plugins it comes with are the product's (`e2e/`), and the kernel knows no plugin: a test holds that it reaches none of their files, names none of their files, folders, routes or workbenches, and imports none of their packages.

Faster in a large film: opening one no longer opens the audio device on the page's time (its sounds are decoded without it, and it opens once the page is idle, before anything plays), so the film shows sooner; and dragging the playhead over pages not opened yet lays the timeline out once for the pages that open together, not once for each, a third less work while dragging over a 1,740-clip film.
