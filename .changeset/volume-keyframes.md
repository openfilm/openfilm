---
"@openfilm/desktop": patch
---

Cut: volume keyframes. A sound's volume (or a video's own sound) can now rise and fall over its time. On the timeline, ⌘-click (or ⌥-click) a clip's volume line to add a point there; drag a point up or down to change its level and left or right to move it; drag the line between two points to move both; click a point and press Delete to remove it, or right-click it. In the inspector's Sound tab, Volume has a stopwatch and ‹ ◇ › like the Transform: the stopwatch adds the first keyframe at the playhead, a volume changed there sets a keyframe, and the stopwatch off removes them all and keeps the volume at the playhead. Every change is one Undo step. The preview and the exported video play the same levels; exported editor drafts get their own volume keyframes, and XML and FCPXML exports get Audio Levels / volume keyframes. Points stay on the sound they are on when the clip is trimmed, sped up, reversed or split.
