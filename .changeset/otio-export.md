---
"openfilm": minor
---

OpenFilm exports an OpenTimelineIO (`.otio`) project: File ▸ Export ▸ Editing project ▸ OpenTimelineIO. Kdenlive and other OTIO-reading NLEs and pipeline tools open it natively; tracks, cuts, gaps, media links, speed and markers come across — the film's own markers as timeline guides, a clip's on its clip — and media written into the export's folder are named by paths relative to the `.otio`, so moving the folder needs no relinking. Clip placement, sound levels and roles travel in `metadata.openfilm`, and `notes.txt` says what is what. Markers now also reach Premiere Pro and DaVinci Resolve XML.
