---
"@openfilm/desktop": patch
---

The Community's banner no longer flickers on computers set to reduce motion (Windows with its animation effects off or set for best performance, macOS's Reduce motion). It turned to its next slide when its progress ring's animation ended, and such a system ends every animation at once, so it turned at every frame. Slides now turn on a clock of their own, 7 seconds of being shown and played, and the banner still starts paused there.
