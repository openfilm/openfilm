---
"openfilm": patch
"@openfilm/film": patch
---

Cut: mark clips with a color to tell them apart on the timeline (#574). Right-click the selected clips and choose Label: red, orange, yellow, green, teal, blue, purple or pink, or No label to take it off. The clip's bar is drawn in its color, which goes with the clip when it is moved, cut, copied or shared. A label changes nothing in the film. film.html keeps it as the clip's `data-label`, and an agent asked for "the red clips" knows which they are.
