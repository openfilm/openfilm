---
"openfilm": minor
---

Cut puts a LUT of your own on video clips: Import LUT… in the inspector's Adjust tab, on its Basic page under the
filter, takes a `.cube` file of up to 96 MB and puts it on the selected video clips, on top of their filter and their
grade. The file is copied into the project (`looks/luts/`) and kept with it. The inspector names the LUT the clips
wear (Mixed LUTs when the selected clips differ); importing another replaces it, the minus beside it takes it off, and
each change is one undo step. A file that is not a valid `.cube` is refused, saying so.
