---
"@openfilm/desktop": patch
---

Switching conversations checks that the window is still drawing, even in the same project. An empty or stalled view gets a redraw and, if needed, a reload while it is still in front.
