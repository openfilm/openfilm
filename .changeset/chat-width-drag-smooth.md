---
"openfilm": patch
---

Dragging the chat column's edge stays smooth with a library of many files open. Each step of the drag set the column's width on the page's root, which made the browser work out the style of every element of the page again: with the library showing a few hundred cards (a project of many HTML pages), a step took most of a frame and the drag ran at about 40 frames a second, a third of them dropped. The width is now set only on the few elements beside the column, and the media pane draws itself again only when its bar changes form, not on every pixel of width. Measured with 150 pages in the library: 60 frames a second, none dropped, while their pictures load and after.
