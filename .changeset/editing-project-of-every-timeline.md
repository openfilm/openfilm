---
"openfilm": patch
---

An editing project (Export › Editing project) now takes a whole project with several timelines: every timeline, or the ones you tick, in one export. A 剪映 or CapCut draft holds them as the app's own timelines side by side in one draft; the XML for Premiere Pro and DaVinci Resolve holds a sequence for each; FCPXML puts a project for each in one event. Footage and sounds the timelines share are copied once, and a clip two timelines draw alike is drawn once. A timeline used as a clip in another stays a nested sequence in the XML, written inside the sequence that plays it so DaVinci Resolve takes it in too, its sound heard on the timeline that plays it; in FCPXML it is a compound clip with its sound; a draft draws it, now with its sound too. Each timeline's subtitles come beside the XML as their own SRT. With one timeline, nothing changes.
