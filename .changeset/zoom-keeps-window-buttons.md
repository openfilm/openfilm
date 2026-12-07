---
"@openfilm/desktop": patch
"openfilm": patch
---

Zooming the app (View > Zoom In / Zoom Out) keeps the window's own buttons inside the top bar: they move with the bar as it grows or shrinks, and the room kept for them grows or shrinks to match. Before, zoomed out, the bar got shorter than the Mac's red, yellow and green buttons and its breadcrumb slid under them. Zoom Out now stops at 53%, the least at which the bar still holds them.
