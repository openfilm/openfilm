---
"openfilm": patch
"@openfilm/film": patch
"@openfilm/cut": patch
---

Film & Cut: fill the whole stage behind a clip when Blur fill (`--of-fill: blur`) is enabled, even if the clip's box is smaller than the stage or matches the picture's own aspect ratio (#720). Previously Blur fill only painted bars inside the clip's own box, forcing editors to stretch the clip box to the stage size first. Also clears the blur canvas immediately when switching a still clip away from Blur fill, and exposes Crop & fill (including Blur fill) in the multi-clip inspector so multiple clips can be toggled together.
