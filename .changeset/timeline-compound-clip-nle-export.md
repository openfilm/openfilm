---
"openfilm": patch
---

A project's second timeline (or any after it) that holds a compound clip exports as an editing project again. Exporting it as Premiere/Resolve XML, FCPXML, .otio or a 剪映/CapCut draft failed with "Cannot inspect the audio in compound clip", and so did a timeline that plays that one as a clip. Because the dialog offers an editing project of all the timelines first, one such timeline made the whole export fail. The compound clip's sound was looked for in the timeline's own folder instead of the project's, where the file is.
