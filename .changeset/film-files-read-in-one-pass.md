---
"openfilm": patch
---

A film, a caption file or a motion preset built to be slow to read can't stall Studio. Long runs of spaces, dots, digits, dashes or unclosed brackets made some of the patterns that read a film's styles, keyframes, easings, crops, caption looks and file names take seconds or minutes. These are now read in one pass, with the same results as before. One correction is also fixed: changing a caption's words after a stray `<` now changes the word you meant, and the cue's styling is kept.
